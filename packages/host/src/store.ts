import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type {
  ActivityRecord,
  AppendActivityInput,
  JsonValue,
} from '@screwllum/core';
import type {} from './contracts.js';
import { webActivityKind } from './web-result-presenters.js';

export interface StorePluginConfig {
  path: string;
}

export const StorePluginConfigSchema = Schema.object({
  path: Schema.string().required(),
});

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'm0_activity',
    sql: `
      CREATE TABLE activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        occurred_at TEXT NOT NULL,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        task_id TEXT,
        message TEXT NOT NULL,
        data_json TEXT
      );
      CREATE INDEX activity_occurred_at_idx ON activity (occurred_at);
    `,
  },
  {
    version: 2,
    name: 'm1_domain',
    sql: `
      CREATE TABLE engagements (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        authorization_ref TEXT NOT NULL,
        status TEXT NOT NULL,
        scope_version INTEGER NOT NULL,
        allow_json TEXT NOT NULL,
        deny_json TEXT NOT NULL,
        ports_json TEXT,
        allowed_risks_json TEXT NOT NULL,
        auto_approve_risks_json TEXT NOT NULL,
        allowed_capabilities_json TEXT NOT NULL,
        not_before TEXT,
        not_after TEXT,
        budget_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        engagement_id TEXT NOT NULL REFERENCES engagements(id) ON DELETE RESTRICT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX tasks_engagement_idx ON tasks (engagement_id);

      CREATE TABLE goals (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        vuln_class TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX goals_task_idx ON goals (task_id);

      CREATE TABLE intents (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        status TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        dedupe_key TEXT,
        revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX intents_task_idx ON intents (task_id);

      CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        engagement_id TEXT NOT NULL REFERENCES engagements(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        canonical_value TEXT NOT NULL,
        props_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (engagement_id, kind, canonical_value)
      );
    `,
  },
  {
    version: 3,
    name: 'm1_budget',
    sql: `
      CREATE TABLE budget_accounts (
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        unit TEXT NOT NULL,
        limit_value INTEGER NOT NULL,
        used_value INTEGER NOT NULL DEFAULT 0,
        reserved_value INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (scope_kind, scope_id, unit)
      );

      CREATE TABLE budget_reservations (
        id TEXT PRIMARY KEY,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        amounts_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX budget_reservations_scope_idx
        ON budget_reservations (scope_kind, scope_id);
    `,
  },
  {
    version: 4,
    name: 'm2_engine_runtime',
    sql: `
      ALTER TABLE intents ADD COLUMN claim_token TEXT;
      ALTER TABLE intents ADD COLUMN claimed_by TEXT;
      ALTER TABLE intents ADD COLUMN lease_expires_at TEXT;

      CREATE TABLE task_runtime (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
        plan_dirty INTEGER NOT NULL DEFAULT 0,
        planner_no_progress INTEGER NOT NULL DEFAULT 0,
        planner_round INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE facts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        intent_id TEXT REFERENCES intents(id) ON DELETE SET NULL,
        source TEXT NOT NULL,
        confidence TEXT NOT NULL,
        summary TEXT NOT NULL,
        detail TEXT,
        evidence_refs_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX facts_task_idx ON facts (task_id);

      CREATE TABLE evidence (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
        sha256 TEXT NOT NULL,
        media_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX evidence_task_idx ON evidence (task_id);
      CREATE INDEX evidence_sha_idx ON evidence (sha256);

      CREATE TABLE approvals (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        intent_id TEXT,
        capability TEXT NOT NULL,
        action_digest TEXT NOT NULL,
        risk TEXT NOT NULL,
        summary TEXT NOT NULL,
        details_json TEXT NOT NULL,
        status TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        decided_at TEXT,
        decided_by TEXT,
        decision_reason TEXT
      );
      CREATE INDEX approvals_task_idx ON approvals (task_id);
      CREATE INDEX approvals_status_idx ON approvals (status);
    `,
  },
  {
    version: 5,
    name: 'm2b_wrapup',
    sql: `
      ALTER TABLE task_runtime ADD COLUMN wrapup_phase TEXT NOT NULL DEFAULT 'exploring';
      ALTER TABLE task_runtime ADD COLUMN wrapup_reason TEXT;
      ALTER TABLE task_runtime ADD COLUMN wrapup_started_at TEXT;
      ALTER TABLE task_runtime ADD COLUMN wrapup_completed_at TEXT;

      CREATE TABLE task_checkpoints (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        details_json TEXT NOT NULL,
        origin TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX task_checkpoints_task_created_idx
        ON task_checkpoints (task_id, created_at);
    `,
  },
  {
    version: 6,
    name: 'm3_findings',
    sql: `
      CREATE TABLE findings (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        severity TEXT NOT NULL,
        vuln_class TEXT,
        goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL,
        status TEXT NOT NULL,
        evidence_refs_json TEXT NOT NULL,
        fact_refs_json TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX findings_task_status_idx ON findings (task_id, status);

      CREATE TABLE finding_verifications (
        id TEXT PRIMARY KEY,
        finding_id TEXT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        verdict TEXT NOT NULL,
        note TEXT NOT NULL,
        evidence_refs_json TEXT NOT NULL,
        verified_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX finding_verifications_finding_idx
        ON finding_verifications (finding_id, created_at);
    `,
  },
  {
    version: 7,
    name: 'chat_sessions',
    sql: `
      CREATE TABLE chat_sessions (
        id TEXT PRIMARY KEY,
        title TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        engagement_id TEXT REFERENCES engagements(id),
        task_id TEXT UNIQUE REFERENCES tasks(id),
        pi_session_file TEXT,
        model TEXT,
        budget_envelope_json TEXT NOT NULL,
        budget_state_json TEXT NOT NULL,
        active_turn_id TEXT,
        turn_lease_expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_activity_at TEXT NOT NULL,
        archived_at TEXT
      );

      CREATE TABLE chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(session_id, turn_id, seq)
      );
      CREATE INDEX chat_messages_session_turn_idx
        ON chat_messages (session_id, turn_id, seq);

      CREATE TABLE chat_tool_calls (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL,
        call_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        arguments_json TEXT NOT NULL,
        result_json TEXT,
        is_error INTEGER,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        UNIQUE(session_id, turn_id, call_id)
      );
      CREATE INDEX chat_tool_calls_session_turn_idx
        ON chat_tool_calls (session_id, turn_id);
    `,
  },
  {
    version: 8,
    name: 'chat_operator_policy',
    sql: `
      ALTER TABLE chat_sessions ADD COLUMN approval_mode TEXT NOT NULL DEFAULT 'human';
      ALTER TABLE chat_sessions ADD COLUMN loop_mode TEXT NOT NULL DEFAULT 'single';
      ALTER TABLE chat_sessions ADD COLUMN max_loop_iterations INTEGER NOT NULL DEFAULT 8;
    `,
  },
  {
    version: 9,
    name: 'multi_task_artifacts',
    sql: `
      ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'general';
      ALTER TABLE chat_sessions ADD COLUMN active_task_id TEXT;

      CREATE TABLE chat_session_engagements (
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        engagement_id TEXT NOT NULL REFERENCES engagements(id),
        created_at TEXT NOT NULL,
        PRIMARY KEY (session_id, engagement_id)
      );

      CREATE TABLE chat_session_tasks (
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id),
        created_at TEXT NOT NULL,
        PRIMARY KEY (session_id, task_id),
        UNIQUE (task_id)
      );

      CREATE TABLE chat_task_budgets (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id),
        allocated_turns INTEGER NOT NULL DEFAULT 0,
        allocated_tool_calls INTEGER NOT NULL DEFAULT 0,
        topups INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE artifacts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id),
        filename TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX artifacts_session_idx ON artifacts (session_id, created_at);
      CREATE INDEX artifacts_task_idx ON artifacts (task_id);

      INSERT INTO chat_session_engagements (session_id, engagement_id, created_at)
      SELECT id, engagement_id, updated_at
      FROM chat_sessions
      WHERE engagement_id IS NOT NULL;

      INSERT INTO chat_session_tasks (session_id, task_id, created_at)
      SELECT id, task_id, updated_at
      FROM chat_sessions
      WHERE task_id IS NOT NULL;

      UPDATE chat_sessions
      SET active_task_id = task_id
      WHERE task_id IS NOT NULL AND active_task_id IS NULL;
    `,
  },
  {
    version: 10,
    name: 'web_runtime_foundation',
    sql: `
      CREATE TABLE workspace_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        session_id TEXT,
        task_id TEXT,
        turn_id TEXT,
        node_id TEXT,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX events_occurred_at_idx ON events (occurred_at);
      CREATE INDEX events_type_idx ON events (type);

      CREATE TABLE idempotency_records (
        scope_key TEXT PRIMARY KEY,
        request_hash TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX idempotency_records_expires_idx
        ON idempotency_records (expires_at);

      ALTER TABLE chat_sessions ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE chat_sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 11,
    name: 'web_batch_b_catalog',
    sql: `
      ALTER TABLE engagements ADD COLUMN owner TEXT NOT NULL DEFAULT '';
      ALTER TABLE engagements ADD COLUMN scope TEXT NOT NULL DEFAULT '';
      ALTER TABLE engagements ADD COLUMN exclusions_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE engagements ADD COLUMN valid_from TEXT;
      ALTER TABLE engagements ADD COLUMN valid_to TEXT;
      ALTER TABLE engagements ADD COLUMN policy TEXT NOT NULL DEFAULT 'confirm_write';
      ALTER TABLE engagements ADD COLUMN target TEXT;
      ALTER TABLE engagements ADD COLUMN note TEXT;
      ALTER TABLE engagements ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE engagements ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

      UPDATE engagements
      SET owner = 'legacy',
          scope = COALESCE(NULLIF(scope, ''), authorization_ref),
          valid_from = COALESCE(valid_from, substr(not_before, 1, 10), substr(created_at, 1, 10)),
          valid_to = COALESCE(valid_to, substr(not_after, 1, 10), '9999-12-31'),
          version = scope_version;

      ALTER TABLE tasks ADD COLUMN objective TEXT NOT NULL DEFAULT '';
      ALTER TABLE tasks ADD COLUMN client_request_id TEXT;
      ALTER TABLE tasks ADD COLUMN source_message_id TEXT;
      ALTER TABLE tasks ADD COLUMN engagement_version INTEGER;
      ALTER TABLE tasks ADD COLUMN engagement_snapshot_json TEXT;
      ALTER TABLE tasks ADD COLUMN config_json TEXT;
      ALTER TABLE tasks ADD COLUMN ended_at TEXT;
      ALTER TABLE tasks ADD COLUMN end_reason TEXT;
      ALTER TABLE tasks ADD COLUMN execution_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE tasks ADD COLUMN budget_version INTEGER NOT NULL DEFAULT 1;

      UPDATE tasks
      SET objective = CASE WHEN objective = '' THEN description ELSE objective END;

      CREATE UNIQUE INDEX tasks_client_request_idx
        ON tasks (client_request_id)
        WHERE client_request_id IS NOT NULL;

      ALTER TABLE artifacts ADD COLUMN media_type TEXT NOT NULL DEFAULT 'application/octet-stream';
      ALTER TABLE artifacts ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE artifact_tasks (
        artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (artifact_id, task_id)
      );
      CREATE INDEX artifact_tasks_task_idx ON artifact_tasks (task_id);

      INSERT OR IGNORE INTO artifact_tasks (artifact_id, task_id, created_at)
      SELECT id, task_id, created_at FROM artifacts WHERE task_id IS NOT NULL;

      CREATE TABLE task_creation_requests (
        client_request_id TEXT PRIMARY KEY,
        request_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX task_creation_requests_expires_idx
        ON task_creation_requests (expires_at);

      ALTER TABLE chat_messages ADD COLUMN message_uid TEXT;
      ALTER TABLE chat_messages ADD COLUMN session_sequence INTEGER;
      ALTER TABLE chat_messages ADD COLUMN task_id TEXT;
      ALTER TABLE chat_messages ADD COLUMN state TEXT NOT NULL DEFAULT 'final';
      ALTER TABLE chat_messages ADD COLUMN last_index INTEGER;
      ALTER TABLE chat_messages ADD COLUMN reply_to TEXT;
      ALTER TABLE chat_messages ADD COLUMN citations_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE chat_messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE chat_messages ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE chat_messages ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

      UPDATE chat_messages
      SET message_uid = 'msg_' || id,
          session_sequence = id
      WHERE message_uid IS NULL;

      CREATE UNIQUE INDEX chat_messages_message_uid_idx
        ON chat_messages (message_uid)
      WHERE message_uid IS NOT NULL;
    `,
  },
  {
    version: 12,
    name: 'web_turns',
    sql: `
      CREATE TABLE chat_turns (
        turn_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        task_id TEXT,
        user_message_id TEXT NOT NULL,
        assistant_message_id TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        reason TEXT,
        retryable INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        retry_of TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX chat_turns_session_idx ON chat_turns (session_id, created_at);
      CREATE INDEX chat_turns_session_message_idx ON chat_turns (session_id, user_message_id);
      CREATE INDEX chat_turns_session_status_idx ON chat_turns (session_id, status);
    `,
  },
  {
    version: 13,
    name: 'web_task_execution_and_approvals',
    sql: `
      CREATE TABLE task_runs (
        task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        reason TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE task_nodes (
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL,
        round INTEGER NOT NULL DEFAULT 1,
        role TEXT NOT NULL,
        label TEXT NOT NULL,
        model_id TEXT NOT NULL,
        assignment TEXT NOT NULL,
        status TEXT NOT NULL,
        wait_reason TEXT,
        approval_id TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (task_id, node_id)
      );

      CREATE TABLE task_node_records (
        event_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL,
        round INTEGER NOT NULL DEFAULT 1,
        sequence INTEGER NOT NULL,
        occurred_at TEXT NOT NULL,
        sender TEXT NOT NULL,
        receiver TEXT NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        links_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE UNIQUE INDEX task_node_records_task_seq_idx
        ON task_node_records (task_id, sequence);
      CREATE INDEX task_node_records_node_idx
        ON task_node_records (task_id, node_id, sequence);

      ALTER TABLE approvals ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE approvals ADD COLUMN node_id TEXT;
      ALTER TABLE approvals ADD COLUMN engagement_id TEXT;
      ALTER TABLE approvals ADD COLUMN engagement_version INTEGER;
      ALTER TABLE approvals ADD COLUMN title TEXT;
      ALTER TABLE approvals ADD COLUMN initiator TEXT;
      ALTER TABLE approvals ADD COLUMN scope TEXT;
      ALTER TABLE approvals ADD COLUMN preview TEXT;
      ALTER TABLE approvals ADD COLUMN decision_source TEXT;
    `,
  },
  {
    version: 14,
    name: 'result_history_projections',
    sql: `
      ALTER TABLE intents ADD COLUMN node_id TEXT;
      ALTER TABLE intents ADD COLUMN "round" INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE facts ADD COLUMN node_id TEXT;
      ALTER TABLE facts ADD COLUMN "round" INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE activity ADD COLUMN event_id TEXT;
      ALTER TABLE evidence ADD COLUMN node_id TEXT;
      ALTER TABLE finding_verifications ADD COLUMN finding_version INTEGER;

      CREATE INDEX intents_task_status_idx ON intents (task_id, status);
      CREATE INDEX intents_task_round_idx ON intents (task_id, "round");
      CREATE INDEX intents_task_node_idx ON intents (task_id, node_id);
      CREATE INDEX facts_task_confidence_idx ON facts (task_id, confidence);
      CREATE INDEX facts_task_round_idx ON facts (task_id, "round");
      CREATE INDEX facts_task_node_idx ON facts (task_id, node_id);
      CREATE INDEX evidence_task_node_idx ON evidence (task_id, node_id);
      CREATE INDEX activity_task_time_idx ON activity (task_id, occurred_at);
      CREATE INDEX activity_task_kind_time_idx ON activity (task_id, kind, occurred_at);
      CREATE INDEX findings_task_status_severity_idx ON findings (task_id, status, severity);

      UPDATE intents
      SET node_id = COALESCE(
            (SELECT json_extract(e.payload_json, '$.nodeId') FROM events e
             WHERE e.type = 'intent.updated'
               AND json_extract(e.payload_json, '$.intentId') = intents.id
             ORDER BY e.seq DESC LIMIT 1),
            'node-planner'
          ),
          "round" = COALESCE(
            (SELECT json_extract(e.payload_json, '$.round') FROM events e
             WHERE e.type = 'intent.updated'
               AND json_extract(e.payload_json, '$.intentId') = intents.id
             ORDER BY e.seq DESC LIMIT 1),
            (SELECT CASE WHEN planner_round > 1 THEN planner_round ELSE 1 END
             FROM task_runtime WHERE task_id = intents.task_id),
            1
          )
      WHERE node_id IS NULL;

      UPDATE facts
      SET node_id = COALESCE(
            (SELECT json_extract(e.payload_json, '$.nodeId') FROM events e
             WHERE e.type = 'fact.created'
               AND json_extract(e.payload_json, '$.factId') = facts.id
             ORDER BY e.seq DESC LIMIT 1),
            'node-planner'
          ),
          "round" = COALESCE(
            (SELECT json_extract(e.payload_json, '$.round') FROM events e
             WHERE e.type = 'fact.created'
               AND json_extract(e.payload_json, '$.factId') = facts.id
             ORDER BY e.seq DESC LIMIT 1),
            (SELECT CASE WHEN planner_round > 1 THEN planner_round ELSE 1 END
             FROM task_runtime WHERE task_id = facts.task_id),
            1
          )
      WHERE node_id IS NULL;

      UPDATE evidence
      SET node_id = COALESCE(
            (SELECT i.node_id FROM intents i
             WHERE i.id = json_extract(evidence.metadata_json, '$.intentId')),
            'node-planner'
          )
      WHERE node_id IS NULL;

      UPDATE activity
      SET event_id = (
            SELECT e.event_id FROM events e
             WHERE e.type = 'activity.created'
               AND e.task_id = activity.task_id
               AND e.occurred_at = activity.occurred_at
               AND json_extract(e.payload_json, '$.summary') =
                   CASE WHEN trim(activity.message) = '' THEN '活动记录'
                        ELSE substr(activity.message, 1, 500) END
             ORDER BY e.seq ASC LIMIT 1
          )
      WHERE event_id IS NULL;

      UPDATE finding_verifications
      SET finding_version = COALESCE(
            (SELECT revision FROM findings WHERE id = finding_verifications.finding_id),
            1
          )
      WHERE finding_version IS NULL;
    `,
  },
  {
    version: 15,
    name: 'result_reports_and_versions',
    sql: `
      CREATE TABLE reports (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE report_versions (
        report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        generated_at TEXT NOT NULL,
        as_of TEXT NOT NULL,
        source_digest TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        markdown TEXT NOT NULL,
        PRIMARY KEY (report_id, version)
      );

      CREATE TABLE report_jobs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        version INTEGER,
        previous_version INTEGER,
        retryable INTEGER NOT NULL DEFAULT 1,
        reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX report_jobs_task_idx ON report_jobs (task_id, created_at);
    `,
  },
  {
    version: 16,
    name: 'evidence_bookmarks',
    sql: `
      ALTER TABLE evidence ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE evidence ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
      CREATE INDEX evidence_starred_idx ON evidence (starred);
    `,
  },
  {
    version: 17,
    name: 'notification_read_state',
    sql: `
      CREATE TABLE notification_reads (
        notification_id TEXT PRIMARY KEY,
        read_at TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 2
      );
    `,
  },
  {
    version: 18,
    name: 'engagement_change_history',
    sql: `
      CREATE TABLE engagement_changes (
        engagement_id TEXT NOT NULL REFERENCES engagements(id) ON DELETE RESTRICT,
        version INTEGER NOT NULL,
        action TEXT NOT NULL,
        actor TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        PRIMARY KEY (engagement_id, version)
      );
    `,
  },
  {
    version: 19,
    name: 'knowledge_base',
    sql: `
      CREATE TABLE knowledge_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_norm TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX knowledge_categories_name_idx ON knowledge_categories (name_norm);
      CREATE TABLE knowledge_documents (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL DEFAULT 1,
        current_revision INTEGER NOT NULL DEFAULT 1,
        archived INTEGER NOT NULL DEFAULT 0,
        starred INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE knowledge_revisions (
        document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        title TEXT NOT NULL,
        category_id TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        body TEXT,
        sources_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        restored_from INTEGER,
        PRIMARY KEY (document_id, revision)
      );
      CREATE INDEX knowledge_revisions_doc_idx ON knowledge_revisions (document_id, revision DESC);
    `,
  },
  {
    version: 20,
    name: 'session_auto_continue',
    sql: `
      ALTER TABLE chat_sessions ADD COLUMN auto_continue INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE chat_sessions ADD COLUMN auto_continue_pending INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE chat_sessions ADD COLUMN auto_continue_generation INTEGER NOT NULL DEFAULT 0;
    `,
  },
];

/**
 * Persistence service. A single DatabaseSync connection is owned by the host
 * process; every mutation is explicit and synchronous. Domain services use
 * repository objects over this connection and wrap multi-write operations in
 * `transaction()`. The database is never exposed to Agent Worker processes.
 */
export class StoreService extends Service {
  private readonly db: DatabaseSync;
  private readonly config: StorePluginConfig;
  private closed = false;
  private transactionDepth = 0;
  private afterCommitCallbacks: Array<() => void> = [];

  constructor(private readonly host: Context, config: StorePluginConfig) {
    super(host, 'screwStore');
    this.config = config;

    if (config.path !== ':memory:') {
      mkdirSync(dirname(config.path), { recursive: true });
    }
    this.db = new DatabaseSync(config.path);
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
    if (config.path !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL');
    }
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      )
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations')
      .all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((row) => row.version));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(migration.sql);
        this.db
          .prepare(
            'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
          )
          .run(migration.version, migration.name, new Date().toISOString());
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  get database(): DatabaseSync {
    if (this.closed) throw new Error('screwStore is closed');
    return this.db;
  }

  /**
   * Run a synchronous unit of work atomically. Nested calls join the outer
   * transaction: an error from any inner call propagates to the outer rollback.
   */
  transaction<T>(fn: (database: DatabaseSync) => T): T {
    if (this.closed) throw new Error('screwStore is closed');
    if (this.transactionDepth > 0) return fn(this.db);

    this.db.exec('BEGIN IMMEDIATE');
    this.transactionDepth += 1;
    try {
      const result = fn(this.db);
      this.db.exec('COMMIT');
      const callbacks = this.afterCommitCallbacks;
      this.afterCommitCallbacks = [];
      for (const callback of callbacks) {
        try {
          callback();
        } catch {
          // Delivery/wakeup callbacks must never turn a committed write into a failure.
        }
      }
      return result;
    } catch (error) {
      this.afterCommitCallbacks = [];
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Preserve the original failure.
      }
      throw error;
    } finally {
      this.transactionDepth -= 1;
    }
  }

  /**
   * Register a process-local notification to run only after the outer
   * transaction commits. If called outside a transaction it runs immediately.
   * Delivery is best-effort; durable state/events must already be in SQLite.
   */
  afterCommit(callback: () => void): void {
    if (this.closed) throw new Error('screwStore is closed');
    if (this.transactionDepth > 0) {
      this.afterCommitCallbacks.push(callback);
      return;
    }
    callback();
  }

  appendActivity(input: AppendActivityInput): ActivityRecord {
    if (this.closed) throw new Error('screwStore is closed');
    return this.transaction(() => {
      const occurredAt = input.occurredAt ?? new Date().toISOString();
      const data = input.data ?? null;
      const dataJson = data === null ? null : JSON.stringify(data);
      const result = this.db
        .prepare(
          `INSERT INTO activity (occurred_at, kind, actor, task_id, message, data_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          occurredAt,
          input.kind,
          input.actor,
          input.taskId ?? null,
          input.message,
          dataJson,
        );
      const record: ActivityRecord = {
        id: Number(result.lastInsertRowid),
        occurredAt,
        kind: input.kind,
        actor: input.actor,
        taskId: input.taskId ?? null,
        message: input.message,
        data,
      };
      this.emitActivityCreated(record);
      return record;
    });
  }

  /**
   * Web MUST event: activity.created. Only task-scoped activity that belongs to
   * a chat session has the required taskId/sessionId envelope fields.
   */
  private emitActivityCreated(record: ActivityRecord): void {
    if (record.taskId === null || record.taskId === '') return;
    const events = this.host.get('screwEvents') as
      | {
          appendWithFactory(input: {
            type: string;
            sessionId?: string | null;
            taskId?: string | null;
            occurredAt?: string;
            payload: (eventId: string) => JsonValue;
          }): { eventId: string };
        }
      | undefined;
    if (events === undefined) return;
    const session = this.db
      .prepare('SELECT session_id FROM chat_session_tasks WHERE task_id = ? LIMIT 1')
      .get(record.taskId) as { session_id: string } | undefined;
    if (session === undefined) return;
    const summary = record.message.trim() === '' ? '活动记录' : record.message.slice(0, 500);
    const event = events.appendWithFactory({
      type: 'activity.created',
      sessionId: session.session_id,
      taskId: record.taskId,
      occurredAt: record.occurredAt,
      payload: (eventId) => ({
        taskId: record.taskId,
        eventId,
        kind: webActivityKind(record.kind),
        actor: record.actor.trim() === '' ? 'system' : record.actor,
        summary,
        occurredAt: record.occurredAt,
        links: [],
      }),
    });
    this.db.prepare('UPDATE activity SET event_id = ? WHERE id = ?').run(event.eventId, record.id);
  }

  listActivity(limit = 50): ActivityRecord[] {
    if (this.closed) throw new Error('screwStore is closed');
    const bounded = Math.max(1, Math.min(500, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, occurred_at, kind, actor, task_id, message, data_json
         FROM activity ORDER BY id DESC LIMIT ?`,
      )
      .all(bounded) as Array<{
      id: number;
      occurred_at: string;
      kind: string;
      actor: string;
      task_id: string | null;
      message: string;
      data_json: string | null;
    }>;
    return rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurred_at,
      kind: row.kind,
      actor: row.actor,
      taskId: row.task_id,
      message: row.message,
      data: row.data_json === null ? null : (JSON.parse(row.data_json) as JsonValue),
    }));
  }

  countActivity(): number {
    if (this.closed) throw new Error('screwStore is closed');
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM activity').get() as {
      count: number;
    };
    return row.count;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.afterCommitCallbacks = [];
    this.db.close();
  }
}

export const StorePlugin: Plugin.Object<StorePluginConfig> = {
  name: 'screw-store',
  Config: StorePluginConfigSchema as unknown as Plugin.Object<StorePluginConfig>['Config'],
  apply(ctx: Context, config: StorePluginConfig): void {
    const store = new StoreService(ctx, config);
    ctx.effect(() => () => {
      store.close();
    });
  },
};
