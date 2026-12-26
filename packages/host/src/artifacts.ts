import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { DomainValidationError, type AgentInputFile } from '@screwllum/core';
import { newId } from './ids.js';
import type {} from './contracts.js';

export interface ArtifactRecord {
  id: string;
  sessionId: string;
  taskId: string | null;
  filename: string;
  size: number;
  sha256: string;
  storagePath: string;
  createdAt: string;
  mediaType: string;
  version: number;
}

export interface ArtifactPluginConfig {
  dir: string;
}

export const ArtifactPluginConfigSchema = Schema.object({
  dir: Schema.string().required(),
});

interface ArtifactRow {
  id: string;
  session_id: string;
  task_id: string | null;
  filename: string;
  size: number;
  sha256: string;
  storage_path: string;
  created_at: string;
  media_type: string | null;
  version: number | null;
}

function mapRow(row: ArtifactRow): ArtifactRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    taskId: row.task_id,
    filename: row.filename,
    size: row.size,
    sha256: row.sha256,
    storagePath: row.storage_path,
    createdAt: row.created_at,
    mediaType: row.media_type ?? 'application/octet-stream',
    version: Math.max(1, row.version ?? 1),
  };
}

/**
 * Local task inputs live outside the repository/SQLite as content-addressed
 * files. Only explicitly attached files are ever staged into Worker scratch.
 */
export class ArtifactService extends Service {
  constructor(private readonly host: Context, private readonly config: ArtifactPluginConfig) {
    super(host, 'screwArtifacts');
    mkdirSync(config.dir, { recursive: true });
  }

  attach(sessionId: string, sourcePath: string): ArtifactRecord {
    if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
      throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    }
    let stat;
    try {
      stat = statSync(sourcePath);
    } catch (error) {
      throw new DomainValidationError(
        `Cannot read attachment ${sourcePath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!stat.isFile()) throw new DomainValidationError(`Attachment is not a file: ${sourcePath}`);
    const bytes = readFileSync(sourcePath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const filename = basename(sourcePath);
    const db = this.host.screwStore.database;
    const existing = db
      .prepare(
        `SELECT * FROM artifacts
         WHERE session_id = ? AND sha256 = ? AND filename = ? AND task_id IS NULL
         ORDER BY rowid ASC LIMIT 1`,
      )
      .get(sessionId, sha256, filename) as ArtifactRow | undefined;
    if (existing !== undefined) return mapRow(existing);

    const storagePath = join(this.config.dir, sha256);
    if (!existsSync(storagePath)) writeFileSync(storagePath, bytes);
    const now = new Date().toISOString();
    const record: ArtifactRecord = {
      id: newId('artifact'),
      sessionId,
      taskId: null,
      filename,
      size: bytes.length,
      sha256,
      storagePath,
      createdAt: now,
      mediaType: 'application/octet-stream',
      version: 1,
    };
    db.prepare(
      `INSERT INTO artifacts
        (id, session_id, task_id, filename, size, sha256, storage_path, created_at,
         media_type, version)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'application/octet-stream', 1)`,
    ).run(
      record.id,
      record.sessionId,
      record.filename,
      record.size,
      record.sha256,
      record.storagePath,
      record.createdAt,
    );
    this.host.screwStore.appendActivity({
      kind: 'artifact.attached',
      actor: 'user',
      taskId: null,
      message: `Attached local artifact ${filename} (${bytes.length} bytes).`,
      data: { artifactId: record.id, sessionId, filename, sha256, size: bytes.length },
    });
    return record;
  }

  /**
   * Web upload path: bytes never pass through a local filesystem path supplied
   * by the caller. The stored file is still content-addressed by SHA-256.
   */
  upload(
    sessionId: string,
    filename: string,
    mediaType: string,
    bytes: Uint8Array,
  ): ArtifactRecord {
    if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
      throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    }
    const now = new Date().toISOString();
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const db = this.host.screwStore.database;
    const registryPath = join(this.config.dir, sha256);
    if (!existsSync(registryPath)) writeFileSync(registryPath, bytes);
    const record: ArtifactRecord = {
      id: newId('file'),
      sessionId,
      taskId: null,
      filename,
      size: bytes.length,
      sha256,
      storagePath: registryPath,
      createdAt: now,
      mediaType,
      version: 1,
    };
    db.prepare(
      `INSERT INTO artifacts
        (id, session_id, task_id, filename, size, sha256, storage_path, created_at,
         media_type, version)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(
      record.id,
      record.sessionId,
      record.filename,
      record.size,
      record.sha256,
      record.storagePath,
      record.createdAt,
      record.mediaType,
    );
    this.host.screwStore.appendActivity({
      kind: 'artifact.uploaded',
      actor: 'user',
      taskId: null,
      message: `Uploaded attachment ${filename} (${bytes.length} bytes).`,
      data: { attachmentId: record.id, sessionId, filename, sha256, size: bytes.length },
    });
    return record;
  }

  getArtifact(id: string): ArtifactRecord | undefined {
    const row = this.host.screwStore.database
      .prepare('SELECT * FROM artifacts WHERE id = ?')
      .get(id) as ArtifactRow | undefined;
    return row === undefined ? undefined : mapRow(row);
  }

  listSessionArtifacts(sessionId: string): ArtifactRecord[] {
    const rows = this.host.screwStore.database
      .prepare('SELECT * FROM artifacts WHERE session_id = ? ORDER BY rowid ASC')
      .all(sessionId) as unknown as ArtifactRow[];
    return rows.map(mapRow);
  }

  listTaskArtifacts(taskId: string): ArtifactRecord[] {
    const rows = this.host.screwStore.database
      .prepare(
        `SELECT a.* FROM artifacts a
         WHERE a.task_id = ?
            OR EXISTS (
              SELECT 1 FROM artifact_tasks at
              WHERE at.artifact_id = a.id AND at.task_id = ?
            )
         ORDER BY a.rowid ASC`,
      )
      .all(taskId, taskId) as unknown as ArtifactRow[];
    return rows.map(mapRow);
  }

  listTaskIdsForArtifact(artifactId: string): string[] {
    const rows = this.host.screwStore.database
      .prepare('SELECT task_id FROM artifact_tasks WHERE artifact_id = ? ORDER BY rowid ASC')
      .all(artifactId) as Array<{ task_id: string }>;
    return rows.map((row) => row.task_id);
  }

  attachToTask(sessionId: string, artifactId: string, taskId: string): ArtifactRecord {
    const artifact = this.getArtifact(artifactId);
    if (artifact === undefined) throw new DomainValidationError(`Artifact not found: ${artifactId}`);
    if (artifact.sessionId !== sessionId) {
      throw new DomainValidationError('Artifact does not belong to this chat session');
    }
    if (!this.host.screwChatSessions.sessionHasTask(sessionId, taskId)) {
      throw new DomainValidationError('Task does not belong to this chat session');
    }
    const db = this.host.screwStore.database;
    db.prepare(
      `INSERT OR IGNORE INTO artifact_tasks (artifact_id, task_id, created_at)
       VALUES (?, ?, ?)`,
    ).run(artifactId, taskId, new Date().toISOString());
    // Keep the legacy single-task column populated for older CLI code paths.
    db.prepare(
      'UPDATE artifacts SET task_id = COALESCE(task_id, ?) WHERE id = ? AND session_id = ?',
    ).run(taskId, artifactId, sessionId);
    return this.getArtifact(artifactId) as ArtifactRecord;
  }

  getTaskInputFiles(taskId: string): AgentInputFile[] {
    return this.listTaskArtifacts(taskId)
      .filter((artifact) => existsSync(artifact.storagePath))
      .map((artifact) => ({ name: artifact.filename, path: artifact.storagePath }));
  }
}

export const ArtifactPlugin: Plugin.Object<ArtifactPluginConfig> = {
  name: 'screw-artifacts',
  Config: ArtifactPluginConfigSchema as unknown as Plugin.Object<ArtifactPluginConfig>['Config'],
  inject: ['screwStore', 'screwChatSessions'],
  apply(ctx: Context, config: ArtifactPluginConfig): void {
    new ArtifactService(ctx, config);
  },
};
