import { BlockList, isIP } from 'node:net';
import {
  RISK_LEVELS,
  normalizeActionTarget,
  type ActionTarget,
  type EngagementRecord,
  type RiskLevel,
  type ScopeRule,
} from './domain.js';

export type PolicyOutcome = 'allow' | 'deny' | 'needs_approval' | 'wait';

export type PolicyReasonCode =
  | 'ENGAGEMENT_NOT_FOUND'
  | 'ENGAGEMENT_NOT_ACTIVE'
  | 'BEFORE_WINDOW'
  | 'AFTER_WINDOW'
  | 'NO_TARGETS'
  | 'INVALID_TARGET'
  | 'INVALID_ACTION'
  | 'CAPABILITY_NOT_ALLOWED'
  | 'RISK_NOT_ALLOWED'
  | 'TARGET_OUT_OF_SCOPE'
  | 'TARGET_EXCLUDED'
  | 'PORT_NOT_ALLOWED'
  | 'REQUIRES_APPROVAL';

export interface PolicyReason {
  code: PolicyReasonCode;
  message: string;
  target?: string;
}

export interface PolicyActionInput {
  engagementId: string;
  capability: string;
  risk: RiskLevel;
  targets: ActionTarget[];
}

export interface PolicyDecision {
  outcome: PolicyOutcome;
  reasons: PolicyReason[];
  engagementId: string;
  scopeVersion: number;
}

const DENY_CODES = new Set<PolicyReasonCode>([
  'ENGAGEMENT_NOT_FOUND',
  'ENGAGEMENT_NOT_ACTIVE',
  'AFTER_WINDOW',
  'NO_TARGETS',
  'INVALID_TARGET',
  'INVALID_ACTION',
  'CAPABILITY_NOT_ALLOWED',
  'RISK_NOT_ALLOWED',
  'TARGET_OUT_OF_SCOPE',
  'TARGET_EXCLUDED',
  'PORT_NOT_ALLOWED',
]);

function targetMatchesRule(target: ActionTarget, rule: ScopeRule): boolean {
  switch (rule.kind) {
    case 'host':
      return target.kind === 'host' && target.value === rule.value;
    case 'domain':
      return (
        target.kind === 'host' &&
        (target.value === rule.value || target.value.endsWith(`.${rule.value}`))
      );
    case 'ip': {
      if (target.kind !== 'ip') return false;
      const family = isIP(rule.value);
      if (family === 0) return false;
      const block = new BlockList();
      block.addSubnet(rule.value, family === 4 ? 32 : 128, family === 4 ? 'ipv4' : 'ipv6');
      return block.check(target.value, family === 4 ? 'ipv4' : 'ipv6');
    }
    case 'cidr': {
      if (target.kind !== 'ip') return false;
      const slash = rule.value.lastIndexOf('/');
      const address = rule.value.slice(0, slash);
      const prefix = Number(rule.value.slice(slash + 1));
      const family = isIP(address);
      if (family === 0) return false;
      const block = new BlockList();
      block.addSubnet(address, prefix, family === 4 ? 'ipv4' : 'ipv6');
      return block.check(target.value, family === 4 ? 'ipv4' : 'ipv6');
    }
  }
}

function targetLabel(target: ActionTarget): string {
  return target.port === undefined ? target.value : `${target.value}:${target.port}`;
}

/**
 * Pure scope-and-risk policy. It intentionally makes no DNS or network call:
 * hostname targets are matched only against domain/host rules. Resolving a
 * hostname to an IP and checking that resolved IP again belongs to the execution
 * gateway at dial time, not to this text-level decision.
 */
export function evaluatePolicy(
  engagement: EngagementRecord,
  action: PolicyActionInput,
  now: Date = new Date(),
): PolicyDecision {
  const reasons: PolicyReason[] = [];
  const nowMs = now.getTime();

  if (engagement.status !== 'active') {
    reasons.push({
      code: 'ENGAGEMENT_NOT_ACTIVE',
      message: `Engagement ${engagement.id} is ${engagement.status}`,
    });
  }
  if (engagement.notBefore !== null && nowMs < Date.parse(engagement.notBefore)) {
    reasons.push({
      code: 'BEFORE_WINDOW',
      message: `Engagement is not valid before ${engagement.notBefore}`,
    });
  }
  if (engagement.notAfter !== null && nowMs > Date.parse(engagement.notAfter)) {
    reasons.push({
      code: 'AFTER_WINDOW',
      message: `Engagement expired at ${engagement.notAfter}`,
    });
  }

  const capability = typeof action.capability === 'string' ? action.capability.trim() : '';
  if (capability === '') {
    reasons.push({ code: 'INVALID_ACTION', message: 'capability must not be empty' });
  } else if (
    engagement.allowedCapabilities.length > 0 &&
    !engagement.allowedCapabilities.includes(capability)
  ) {
    reasons.push({
      code: 'CAPABILITY_NOT_ALLOWED',
      message: `Capability "${capability}" is not allowed by this engagement`,
    });
  }

  const risk = action.risk;
  if (typeof risk !== 'string' || !(RISK_LEVELS as readonly string[]).includes(risk)) {
    reasons.push({ code: 'INVALID_ACTION', message: `Unknown risk level "${String(risk)}"` });
  } else if (!engagement.allowedRisks.includes(risk)) {
    reasons.push({
      code: 'RISK_NOT_ALLOWED',
      message: `Risk level "${risk}" is not allowed by this engagement`,
    });
  } else if (!engagement.autoApproveRisks.includes(risk)) {
    reasons.push({
      code: 'REQUIRES_APPROVAL',
      message: `Risk level "${risk}" requires operator approval`,
    });
  }

  if (!Array.isArray(action.targets) || action.targets.length === 0) {
    reasons.push({ code: 'NO_TARGETS', message: 'Action must declare at least one target' });
  } else {
    for (const rawTarget of action.targets) {
      let target: ActionTarget;
      try {
        target = normalizeActionTarget(rawTarget);
      } catch (error) {
        reasons.push({
          code: 'INVALID_TARGET',
          message: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      const label = targetLabel(target);
      if (engagement.deny.some((rule) => targetMatchesRule(target, rule))) {
        reasons.push({
          code: 'TARGET_EXCLUDED',
          target: label,
          message: `Target ${label} is excluded by scope`,
        });
        continue;
      }
      if (!engagement.allow.some((rule) => targetMatchesRule(target, rule))) {
        reasons.push({
          code: 'TARGET_OUT_OF_SCOPE',
          target: label,
          message: `Target ${label} is not in the allowed scope`,
        });
        continue;
      }
      if (
        engagement.ports !== null &&
        target.port !== undefined &&
        !engagement.ports.includes(target.port)
      ) {
        reasons.push({
          code: 'PORT_NOT_ALLOWED',
          target: label,
          message: `Port ${target.port} is not in the engagement's allowed port list`,
        });
      }
    }
  }

  let outcome: PolicyOutcome = 'allow';
  if (reasons.some((reason) => DENY_CODES.has(reason.code))) outcome = 'deny';
  else if (reasons.some((reason) => reason.code === 'BEFORE_WINDOW')) outcome = 'wait';
  else if (reasons.some((reason) => reason.code === 'REQUIRES_APPROVAL')) outcome = 'needs_approval';

  return {
    outcome,
    reasons,
    engagementId: engagement.id,
    scopeVersion: engagement.scopeVersion,
  };
}
