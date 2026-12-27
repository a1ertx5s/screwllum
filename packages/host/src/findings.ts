import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  DomainValidationError,
  FINDING_SEVERITIES,
  FINDING_STATUSES,
  FINDING_VERDICTS,
  type FindingRecord,
  type FindingSeverity,
  type FindingStatus,
  type FindingVerdict,
  type FindingVerificationRecord,
} from '@screwllum/core';
import { newId } from './ids.js';
import {
  EvidenceRepository,
  FactRepository,
  FindingRepository,
  TaskRepository,
} from './repositories.js';
import type {} from './contracts.js';

export interface CreateFindingInput {
  taskId: string;
  title: string;
  summary: string;
  severity: FindingSeverity;
  vulnClass?: string | null;
  goalId?: string | null;
  evidenceRefs: string[];
  factRefs?: string[];
  createdBy?: string;
}

export interface VerifyFindingInput {
  verdict: FindingVerdict;
  note: string;
  evidenceRefs?: string[];
  verifiedBy?: string;
}

export interface FindingDetails {
  finding: FindingRecord;
  verifications: FindingVerificationRecord[];
}

function requiredText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new DomainValidationError(`${field} must be a non-empty string`);
  }
  const text = value.trim();
  if (text.length > maxLength) {
    throw new DomainValidationError(`${field} must be at most ${maxLength} characters`);
  }
  return text;
}

function uniqueTextList(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new DomainValidationError(`${field} must be an array`);
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      throw new DomainValidationError(`${field} must contain non-empty strings`);
    }
    if (!result.includes(item)) result.push(item);
  }
  return result;
}

function isFindingSeverity(value: unknown): value is FindingSeverity {
  return typeof value === 'string' && (FINDING_SEVERITIES as readonly string[]).includes(value);
}

/**
 * Finding workflow: evidence-bound candidates → explicit operator/verifier
 * decision → report. Only the host writes here; Workers can propose candidates
 * through a host tool and must supply existing Evidence ids.
 */
export class FindingService extends Service {
  private readonly findings: FindingRepository;
  private readonly evidence: EvidenceRepository;
  private readonly facts: FactRepository;
  private readonly tasks: TaskRepository;

  constructor(private readonly host: Context) {
    super(host, 'screwFindings');
    const db = host.screwStore.database;
    this.findings = new FindingRepository(db);
    this.evidence = new EvidenceRepository(db);
    this.facts = new FactRepository(db);
    this.tasks = new TaskRepository(db);
  }

  createFinding(input: CreateFindingInput): FindingRecord {
    const taskId = requiredText(input.taskId, 'taskId', 200);
    const title = requiredText(input.title, 'title', 300);
    const summary = requiredText(input.summary, 'summary', 4_000);
    if (!isFindingSeverity(input.severity)) {
      throw new DomainValidationError(`Unknown finding severity "${String(input.severity)}"`);
    }
    const evidenceRefs = uniqueTextList(input.evidenceRefs, 'evidenceRefs');
    if (evidenceRefs.length === 0) {
      throw new DomainValidationError('A finding requires at least one Evidence reference');
    }
    const factRefs = uniqueTextList(input.factRefs ?? [], 'factRefs');
    let vulnClass: string | null = null;
    if (input.vulnClass !== undefined && input.vulnClass !== null) {
      vulnClass = requiredText(input.vulnClass, 'vulnClass', 100);
    }
    let goalId: string | null = null;
    if (input.goalId !== undefined && input.goalId !== null) {
      goalId = requiredText(input.goalId, 'goalId', 200);
    }

    return this.host.screwStore.transaction(() => {
      if (this.tasks.getTask(taskId) === undefined) {
        throw new DomainValidationError(`Task not found: ${taskId}`);
      }
      for (const evidenceId of evidenceRefs) {
        const evidence = this.evidence.get(evidenceId);
        if (evidence === undefined || evidence.taskId !== taskId) {
          throw new DomainValidationError(
            `Evidence ${evidenceId} is not available for task ${taskId}`,
          );
        }
      }
      const knownFacts = new Set(this.facts.list(taskId).map((fact) => fact.id));
      for (const factId of factRefs) {
        if (!knownFacts.has(factId)) {
          throw new DomainValidationError(`Fact ${factId} is not available for task ${taskId}`);
        }
      }
      if (goalId !== null && !this.tasks.listGoals(taskId).some((goal) => goal.id === goalId)) {
        throw new DomainValidationError(`Goal ${goalId} does not belong to task ${taskId}`);
      }
      const now = new Date().toISOString();
      const finding: FindingRecord = {
        id: newId('finding'),
        taskId,
        title,
        summary,
        severity: input.severity,
        vulnClass,
        goalId,
        status: 'candidate',
        evidenceRefs,
        factRefs,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      };
      this.findings.insert(finding);
      this.host.screwStore.appendActivity({
        kind: 'finding.created',
        actor: input.createdBy ?? 'operator',
        taskId,
        message: `Finding candidate ${finding.id}: ${finding.title}`,
        data: {
          findingId: finding.id,
          severity: finding.severity,
          evidenceCount: evidenceRefs.length,
        },
      });
      return finding;
    });
  }

  verifyFinding(findingId: string, input: VerifyFindingInput): FindingRecord {
    const id = requiredText(findingId, 'findingId', 200);
    if (!(FINDING_VERDICTS as readonly string[]).includes(input.verdict)) {
      throw new DomainValidationError(`Unknown finding verdict "${String(input.verdict)}"`);
    }
    const note = requiredText(input.note, 'note', 4_000);
    const verifyEvidence = uniqueTextList(input.evidenceRefs ?? [], 'evidenceRefs');
    const verifiedBy = requiredText(input.verifiedBy ?? 'operator', 'verifiedBy', 200);
    return this.host.screwStore.transaction(() => {
      const existing = this.findings.get(id);
      if (existing === undefined) throw new DomainValidationError(`Finding not found: ${id}`);
      if (existing.status !== 'candidate') {
        throw new DomainValidationError(`Finding ${id} is already ${existing.status}`);
      }
      const evidenceRefs = [...new Set([...existing.evidenceRefs, ...verifyEvidence])];
      for (const evidenceId of evidenceRefs) {
        const evidence = this.evidence.get(evidenceId);
        if (evidence === undefined || evidence.taskId !== existing.taskId) {
          throw new DomainValidationError(
            `Evidence ${evidenceId} is not available for task ${existing.taskId}`,
          );
        }
      }
      const now = new Date().toISOString();
      const updated = this.findings.updateStatus(id, input.verdict, evidenceRefs, now);
      if (updated === undefined) throw new DomainValidationError(`Finding ${id} changed`);
      const verificationId = newId('fver');
      this.findings.insertVerification({
        id: verificationId,
        findingId: id,
        taskId: existing.taskId,
        verdict: input.verdict,
        note,
        evidenceRefs,
        verifiedBy,
        createdAt: now,
      });
      this.host.screwStore.database
        .prepare('UPDATE finding_verifications SET finding_version = ? WHERE id = ?')
        .run(updated.revision, verificationId);
      this.host.screwStore.appendActivity({
        kind: input.verdict === 'verified' ? 'finding.verified' : 'finding.rejected',
        actor: verifiedBy,
        taskId: existing.taskId,
        message: `Finding ${id} ${input.verdict}: ${existing.title}`,
        data: {
          findingId: id,
          verdict: input.verdict,
          note,
          evidenceCount: evidenceRefs.length,
        },
      });
      if (input.verdict === 'verified' && existing.goalId !== null) {
        const goal = this.tasks.updateGoalStatus(existing.goalId, existing.taskId, 'achieved', now);
        if (goal !== undefined) {
          this.host.screwStore.appendActivity({
            kind: 'goal.achieved',
            actor: verifiedBy,
            taskId: existing.taskId,
            message: `Goal ${goal.id} achieved via finding ${id}.`,
            data: { goalId: goal.id, findingId: id },
          });
        }
      }
      return updated;
    });
  }

  getFinding(id: string): FindingRecord | undefined {
    return this.findings.get(id);
  }

  getFindingDetails(id: string): FindingDetails | undefined {
    const finding = this.findings.get(id);
    if (finding === undefined) return undefined;
    return { finding, verifications: this.findings.listVerifications(id) };
  }

  listFindings(taskId?: string, status?: FindingStatus): FindingRecord[] {
    if (status !== undefined && !(FINDING_STATUSES as readonly string[]).includes(status)) {
      throw new DomainValidationError(`Unknown finding status "${String(status)}"`);
    }
    return this.findings.list(taskId, status);
  }

  listVerifications(findingId?: string): FindingVerificationRecord[] {
    return this.findings.listVerifications(findingId);
  }
}

export const FindingPlugin: Plugin.Object<undefined> = {
  name: 'screw-findings',
  inject: ['screwStore'],
  apply(ctx: Context): void {
    new FindingService(ctx);
  },
};
