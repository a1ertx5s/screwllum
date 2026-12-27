import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type { EvidenceRecord } from '@screwllum/core';
import { newId } from './ids.js';
import { EvidenceRepository } from './repositories.js';
import type {} from './contracts.js';

export interface EvidencePluginConfig {
  dir: string;
}

export const EvidencePluginConfigSchema = Schema.object({
  dir: Schema.string().required(),
});

export interface StoreEvidenceInput {
  taskId: string;
  content: string | Uint8Array;
  mediaType?: string;
  metadata?: Record<string, unknown>;
}

/** Content-addressed evidence blobs plus append-only metadata rows. */
export class EvidenceService extends Service {
  private readonly repo: EvidenceRepository;

  constructor(
    private readonly host: Context,
    private readonly config: EvidencePluginConfig,
  ) {
    super(host, 'screwEvidence');
    this.repo = new EvidenceRepository(host.screwStore.database);
  }

  store(input: StoreEvidenceInput): EvidenceRecord {
    const data =
      typeof input.content === 'string' ? Buffer.from(input.content, 'utf8') : Buffer.from(input.content);
    const sha256 = createHash('sha256').update(data).digest('hex');
    mkdirSync(this.config.dir, { recursive: true });
    const blobPath = join(this.config.dir, sha256);
    if (!existsSync(blobPath)) {
      const temporary = `${blobPath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(temporary, data);
      renameSync(temporary, blobPath);
    }
    const record: EvidenceRecord = {
      id: newId('ev'),
      taskId: input.taskId,
      sha256,
      mediaType: input.mediaType ?? 'application/octet-stream',
      size: data.byteLength,
      metadata: input.metadata ?? {},
      createdAt: new Date().toISOString(),
    };
    this.repo.insert(record);
    const intentId = input.metadata?.intentId;
    if (typeof intentId === 'string') {
      const placement = this.host.screwStore.database
        .prepare('SELECT node_id FROM intents WHERE id = ?')
        .get(intentId) as { node_id: string | null } | undefined;
      if (placement?.node_id !== null && placement?.node_id !== undefined) {
        this.host.screwStore.database
          .prepare('UPDATE evidence SET node_id = ? WHERE id = ?')
          .run(placement.node_id, record.id);
      }
    }
    return record;
  }

  getEvidence(id: string): EvidenceRecord | undefined {
    return this.repo.get(id);
  }

  listEvidence(taskId: string): EvidenceRecord[] {
    return this.repo.listByTask(taskId);
  }

  readEvidence(id: string): Buffer {
    const record = this.repo.get(id);
    if (record === undefined) throw new Error(`Evidence not found: ${id}`);
    return readFileSync(join(this.config.dir, record.sha256));
  }
}

export const EvidencePlugin: Plugin.Object<EvidencePluginConfig> = {
  name: 'screw-evidence',
  Config: EvidencePluginConfigSchema as unknown as Plugin.Object<EvidencePluginConfig>['Config'],
  inject: ['screwStore'],
  apply(ctx: Context, config: EvidencePluginConfig): void {
    new EvidenceService(ctx, config);
  },
};
