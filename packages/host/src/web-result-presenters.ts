import type { DatabaseSync } from 'node:sqlite';

export type WebActivityKind =
  | 'task'
  | 'node'
  | 'approval'
  | 'intent'
  | 'evidence'
  | 'finding'
  | 'report'
  | 'note';

export function webActivityKind(kind: string): WebActivityKind {
  if (kind.startsWith('intent.')) return 'intent';
  if (kind.startsWith('approval.')) return 'approval';
  if (kind.startsWith('evidence.')) return 'evidence';
  if (kind.startsWith('finding.')) return 'finding';
  if (kind.startsWith('report.')) return 'report';
  if (kind.startsWith('task.') || kind === 'goal.achieved') return 'task';
  if (
    kind.startsWith('worker.') ||
    kind.startsWith('run.') ||
    kind.startsWith('agent.') ||
    kind.startsWith('tool.') ||
    kind.startsWith('wrapup.') ||
    kind.startsWith('engine.')
  ) {
    return 'node';
  }
  return 'note';
}

export interface IntentView {
  intentId: string;
  taskId: string;
  nodeId: string;
  round: number;
  title: string;
  summary: string;
  links: unknown[];
  version: number;
  updatedAt: string;
  status: string;
  reason: null;
  dependsOn: string[];
}

export interface FactView {
  factId: string;
  taskId: string;
  nodeId: string;
  round: number;
  title: string;
  summary: string;
  links: unknown[];
  version: number;
  updatedAt: string;
  source: string;
  confidence: string;
  evidenceIds: string[];
}

interface IntentViewRow {
  id: string;
  task_id: string;
  summary: string;
  status: string;
  revision: number | null;
  updated_at: string;
  node_id: string | null;
  round: number | null;
  task_title: string;
}

interface FactViewRow {
  id: string;
  task_id: string;
  source: string;
  confidence: string;
  summary: string;
  evidence_refs_json: string | null;
  created_at: string;
  node_id: string | null;
  round: number | null;
  task_title: string;
}

function fallbackRound(db: DatabaseSync, taskId: string): number {
  const row = db
    .prepare('SELECT planner_round FROM task_runtime WHERE task_id = ?')
    .get(taskId) as { planner_round: number } | undefined;
  return Math.max(1, row?.planner_round ?? 1);
}

export function presentIntent(db: DatabaseSync, intentId: string): IntentView | undefined {
  const row = db
    .prepare(
      `SELECT i.id AS id, i.task_id AS task_id, i.summary AS summary, i.status AS status,
              i.revision AS revision, i.updated_at AS updated_at, i.node_id AS node_id,
              i."round" AS round, t.title AS task_title
       FROM intents i JOIN tasks t ON t.id = i.task_id WHERE i.id = ?`,
    )
    .get(intentId) as IntentViewRow | undefined;
  if (row === undefined) return undefined;
  return {
    intentId: row.id,
    taskId: row.task_id,
    nodeId: row.node_id ?? 'node-planner',
    round: row.round ?? fallbackRound(db, row.task_id),
    title: row.task_title.slice(0, 60),
    summary: row.summary.slice(0, 500),
    links: [],
    version: Math.max(1, (row.revision ?? 0) + 1),
    updatedAt: row.updated_at,
    status: row.status,
    reason: null,
    dependsOn: [],
  };
}

export function presentFact(db: DatabaseSync, factId: string): FactView | undefined {
  const row = db
    .prepare(
      `SELECT f.id AS id, f.task_id AS task_id, f.source AS source, f.confidence AS confidence,
              f.summary AS summary, f.evidence_refs_json AS evidence_refs_json,
              f.created_at AS created_at, f.node_id AS node_id, f."round" AS round,
              t.title AS task_title
       FROM facts f JOIN tasks t ON t.id = f.task_id WHERE f.id = ?`,
    )
    .get(factId) as FactViewRow | undefined;
  if (row === undefined) return undefined;
  let evidenceIds: string[] = [];
  try {
    const parsed = JSON.parse(row.evidence_refs_json ?? '[]') as unknown;
    if (Array.isArray(parsed)) {
      evidenceIds = parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    evidenceIds = [];
  }
  return {
    factId: row.id,
    taskId: row.task_id,
    nodeId: row.node_id ?? 'node-planner',
    round: row.round ?? fallbackRound(db, row.task_id),
    title: row.task_title.slice(0, 60),
    summary: row.summary.slice(0, 500),
    links: [],
    version: 1,
    updatedAt: row.created_at,
    source: row.source,
    confidence: row.confidence,
    evidenceIds,
  };
}

interface ActivityViewRow {
  id: number;
  occurred_at: string;
  kind: string;
  actor: string;
  task_id: string | null;
  message: string;
  event_id: string | null;
}

/** Project an activity row to the Web `Activity` DTO. */
export function presentActivity(row: ActivityViewRow): {
  taskId: string;
  eventId: string;
  kind: WebActivityKind;
  actor: string;
  summary: string;
  occurredAt: string;
  links: unknown[];
} {
  return {
    taskId: row.task_id ?? '',
    eventId: row.event_id ?? `act_${row.id}`,
    kind: webActivityKind(row.kind),
    actor: row.actor.trim() === '' ? 'system' : row.actor,
    summary: row.message.trim() === '' ? '活动记录' : row.message.slice(0, 500),
    occurredAt: row.occurred_at,
    links: [],
  };
}
