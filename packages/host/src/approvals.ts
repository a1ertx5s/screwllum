import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import {
  DomainValidationError,
  type ApprovalRecord,
  type ApprovalStatus,
  type JsonObject,
} from '@screwllum/core';
import { newId } from './ids.js';
import { ChatSessionRepository } from './chat-repository.js';
import { ApprovalRepository } from './repositories.js';
import { enrichApprovalForWeb, presentApproval } from './web-approval-view.js';
import type { WebApprovalView } from './web-approval-view.js';
import type {} from './contracts.js';

export interface ApprovalPluginConfig {
  ttlMs: number;
  pollIntervalMs: number;
}

export const ApprovalPluginConfigSchema = Schema.object({
  ttlMs: Schema.number().default(300_000),
  pollIntervalMs: Schema.number().default(100),
});

export interface RequestApprovalInput {
  taskId: string;
  intentId: string | null;
  capability: string;
  actionDigest: string;
  risk: string;
  summary: string;
  details: JsonObject;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ApprovalService extends Service {
  private readonly repo: ApprovalRepository;
  private readonly chatSessions: ChatSessionRepository;

  constructor(
    private readonly host: Context,
    private readonly config: ApprovalPluginConfig,
  ) {
    super(host, 'screwApprovals');
    this.repo = new ApprovalRepository(host.screwStore.database);
    this.chatSessions = new ChatSessionRepository(host.screwStore.database);
  }

  request(input: RequestApprovalInput): ApprovalRecord {
    const requestedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + this.config.ttlMs).toISOString();
    const record: ApprovalRecord = {
      id: newId('apr'),
      taskId: input.taskId,
      intentId: input.intentId,
      capability: input.capability,
      actionDigest: input.actionDigest,
      risk: input.risk,
      summary: input.summary,
      details: input.details,
      status: 'pending',
      requestedAt,
      expiresAt,
      decidedAt: null,
      decidedBy: null,
      decisionReason: null,
    };
    this.repo.insert(record);
    this.host.screwStore.appendActivity({
      kind: 'approval.requested',
      actor: 'system',
      taskId: input.taskId,
      message: `Approval ${record.id} requested for ${input.capability}.`,
      data: { approvalId: record.id, actionDigest: input.actionDigest },
    });
    enrichApprovalForWeb(this.host.screwStore.database, record.id);
    this.emitApproval(record.id, 'approval.requested');
    const settings = this.host.get('screwSettings') as
      | { autoApproveEnabled?: () => boolean }
      | undefined;
    const sessionAuto = this.chatSessions.getByTaskId(input.taskId)?.approvalMode === 'self-approve';
    const globalAuto = settings?.autoApproveEnabled?.() === true;
    if (sessionAuto || globalAuto) {
      return this.decide(
        record.id,
        'approved',
        globalAuto ? 'settings-auto-approve' : 'self-approve-mode',
        globalAuto
          ? 'auto-approved by the global approval setting'
          : 'auto-approved by autonomous session policy',
      );
    }
    return record;
  }

  private emitApproval(
    id: string,
    type: 'approval.requested' | 'approval.decided',
  ): void {
    const events = this.host.get('screwEvents') as
      | { append(event: { type: string; sessionId?: string | null; taskId?: string | null; nodeId?: string | null; payload: import('@screwllum/core').JsonValue }): unknown }
      | undefined;
    if (events === undefined) return;
    const view = presentApproval(this.host.screwStore.database, id) as WebApprovalView | undefined;
    if (view === undefined) return;
    events.append({
      type,
      sessionId: view.sessionId,
      taskId: view.taskId,
      nodeId: view.nodeId,
      payload: view as never,
    });
  }

  get(id: string): ApprovalRecord | undefined {
    return this.repo.get(id);
  }

  list(taskId?: string, status?: ApprovalStatus): ApprovalRecord[] {
    return this.repo.list(taskId, status);
  }

  approve(id: string, by: string, reason?: string): ApprovalRecord {
    return this.decide(id, 'approved', by, reason);
  }

  deny(id: string, by: string, reason?: string): ApprovalRecord {
    return this.decide(id, 'denied', by, reason);
  }

  private decide(
    id: string,
    status: 'approved' | 'denied',
    by: string,
    reason?: string,
  ): ApprovalRecord {
    return this.host.screwStore.transaction(() => {
      const current = this.repo.get(id);
      if (current === undefined) throw new DomainValidationError(`Approval not found: ${id}`);
      if (current.status !== 'pending') {
        throw new DomainValidationError(`Approval ${id} is already ${current.status}`);
      }
      const now = new Date().toISOString();
      if (Date.parse(current.expiresAt) <= Date.now()) {
        this.repo.decide(id, 'expired', now, 'system', 'approval expired');
        throw new DomainValidationError(`Approval ${id} has expired`);
      }
      const updated = this.repo.decide(id, status, now, by, reason ?? null);
      if (updated === undefined) throw new Error(`Approval ${id} changed concurrently`);
      this.host.screwStore.appendActivity({
        kind: 'approval.decided',
        actor: by,
        taskId: current.taskId,
        message: `Approval ${id} ${status}.`,
        data: { approvalId: id, status },
      });
      this.emitApproval(id, 'approval.decided');
      return updated;
    });
  }

  /**
   * Wait for an operator decision. Expiry is persisted as `expired`; an aborted
   * signal only stops this waiter and does not decide the approval.
   */
  async awaitDecision(
    id: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<ApprovalRecord> {
    for (;;) {
      if (options.signal?.aborted === true) throw new Error('Approval wait aborted');
      const current = this.repo.get(id);
      if (current === undefined) throw new DomainValidationError(`Approval not found: ${id}`);
      if (current.status !== 'pending') return current;
      if (Date.parse(current.expiresAt) <= Date.now()) {
        const expired = this.repo.decide(
          id,
          'expired',
          new Date().toISOString(),
          'system',
          'approval expired',
        );
        if (expired !== undefined) {
          this.host.screwStore.appendActivity({
            kind: 'approval.decided',
            actor: 'system',
            taskId: current.taskId,
            message: `Approval ${id} expired.`,
            data: { approvalId: id, status: 'expired' },
          });
          this.emitApproval(id, 'approval.decided');
          return expired;
        }
        continue;
      }
      await sleep(this.config.pollIntervalMs);
    }
  }

  expireDue(now: Date = new Date()): number {
    const rows = this.repo
      .list()
      .filter((item) => item.status === 'pending' && Date.parse(item.expiresAt) <= now.getTime());
    let changed = 0;
    for (const item of rows) {
      const expired = this.repo.decide(
        item.id,
        'expired',
        now.toISOString(),
        'system',
        'approval expired',
      );
      if (expired === undefined) continue;
      changed += 1;
      this.host.screwStore.appendActivity({
        kind: 'approval.decided',
        actor: 'system',
        taskId: item.taskId,
        message: `Approval ${item.id} expired.`,
        data: { approvalId: item.id, status: 'expired' },
      });
      this.emitApproval(item.id, 'approval.decided');
    }
    return changed;
  }
}

export const ApprovalPlugin: Plugin.Object<ApprovalPluginConfig> = {
  name: 'screw-approvals',
  Config: ApprovalPluginConfigSchema as unknown as Plugin.Object<ApprovalPluginConfig>['Config'],
  inject: ['screwStore'],
  apply(ctx: Context, config: ApprovalPluginConfig): void {
    const service = new ApprovalService(ctx, config);
    ctx.effect(() => {
      const timer = setInterval(() => {
        try {
          service.expireDue();
        } catch {
          // Next tick retries.
        }
      }, Math.max(1_000, Math.min(10_000, config.ttlMs)));
      timer.unref?.();
      return () => clearInterval(timer);
    });
  },
};
