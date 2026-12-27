import { isIP } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import type { EngagementInput } from '@screwllum/core';
import { webValidationFailed } from './web-errors.js';

export interface BusinessEngagementInput {
  name: string;
  owner: string;
  scope: string;
  exclusions: string[];
  validFrom: string;
  validTo: string;
  policy: 'read_only' | 'confirm_write';
  target?: string;
  note?: string;
}

export interface BusinessEngagementRow {
  id: string;
  name: string;
  owner: string;
  scope: string;
  exclusions_json: string;
  valid_from: string;
  valid_to: string;
  policy: 'read_only' | 'confirm_write';
  target: string | null;
  note: string | null;
  enabled: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface EngagementSnapshotView {
  engagementId: string;
  name: string;
  version: number;
  validFrom: string;
  validTo: string;
  scope: string;
  exclusions: string[];
  policy: 'read_only' | 'confirm_write';
}

export interface EngagementView extends EngagementSnapshotView {
  owner: string;
  target?: string;
  note?: string;
  status: 'scheduled' | 'active' | 'expiring' | 'expired' | 'disabled';
  usable: boolean;
  reason: string | null;
  taskIds: string[];
  updatedAt: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function calendarDateInShanghai(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function shanghaiStartIso(date: string): string {
  return new Date(`${date}T00:00:00.000+08:00`).toISOString();
}

function shanghaiEndIso(date: string): string {
  return new Date(`${date}T23:59:59.999+08:00`).toISOString();
}

function parseTarget(
  target: string | undefined,
): { allow: Array<{ kind: 'host' | 'ip' | 'cidr'; value: string }>; ports: number[] | null } {
  const text = target?.trim();
  if (text === undefined || text === '') return { allow: [], ports: null };
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      if (url.username !== '' || url.password !== '') return { allow: [], ports: null };
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) !== 0) {
        return {
          allow: [{ kind: 'ip', value: host }],
          ports: url.port === '' ? null : [Number(url.port)],
        };
      }
      if (/^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/.test(host)) {
        return {
          allow: [{ kind: 'host', value: host.toLowerCase() }],
          ports: url.port === '' ? null : [Number(url.port)],
        };
      }
    } catch {
      // fall through to unresolved business scope
    }
    return { allow: [], ports: null };
  }
  if (/^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(text)) {
    const [ip, prefix] = text.split('/');
    const prefixNumber = Number(prefix);
    const octets = (ip ?? '').split('.').map(Number);
    if (octets.length === 4 && octets.every((n) => n >= 0 && n <= 255) && prefixNumber >= 0 && prefixNumber <= 32) {
      return { allow: [{ kind: 'cidr', value: text }], ports: null };
    }
  }
  if (isIP(text) !== 0) return { allow: [{ kind: 'ip', value: text }], ports: null };
  if (/^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/.test(text)) {
    return { allow: [{ kind: 'host', value: text.toLowerCase() }], ports: null };
  }
  return { allow: [], ports: null };
}

/**
 * Translate a business authorization into a conservative technical scope.
 * Free-text scope/exclusions are never turned into executable deny rules;
 * when no concrete target can be parsed, tools are blocked with a sentinel
 * capability instead of claiming a broader scope.
 */
export function compileBusinessEngagement(input: BusinessEngagementInput): EngagementInput {
  const parsed = parseTarget(input.target);
  const unresolved = parsed.allow.length === 0;
  return {
    name: input.name,
    authorizationRef: `web-business:${input.owner}`.slice(0, 200),
    allow: unresolved
      ? [{ kind: 'host', value: 'business-scope-unparsed.invalid' }]
      : parsed.allow,
    deny: [],
    ports: parsed.ports,
    allowedRisks: input.policy === 'read_only' ? ['passive'] : ['passive', 'active'],
    // Passive read-only actions (http_probe, read/grep/find/ls) never need a
    // manual click. confirm_write additionally allows active tools
    // (bash/write/edit), but those still require an operator approval.
    autoApproveRisks: ['passive'],
    allowedCapabilities: unresolved ? ['business_scope_unresolved'] : [],
    notBefore: shanghaiStartIso(input.validFrom),
    notAfter: shanghaiEndIso(input.validTo),
    budget: { turns: 15, toolCalls: 70 },
  };
}

export function validateBusinessDates(input: BusinessEngagementInput): void {
  const fields = [];
  if (!isValidCalendarDate(input.validFrom)) {
    fields.push({ field: 'validFrom', reason: '必须是 YYYY-MM-DD 自然日' });
  }
  if (!isValidCalendarDate(input.validTo)) {
    fields.push({ field: 'validTo', reason: '必须是 YYYY-MM-DD 自然日' });
  }
  if (
    fields.length === 0 &&
    input.validTo < input.validFrom
  ) {
    fields.push({ field: 'validTo', reason: '截止日不得早于起始日' });
  }
  if (fields.length > 0) throw webValidationFailed(fields, '业务授权日期无效');
}

export function snapshotEngagement(row: BusinessEngagementRow): EngagementSnapshotView {
  return {
    engagementId: row.id,
    name: row.name,
    version: row.version,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    scope: row.scope,
    exclusions: JSON.parse(row.exclusions_json) as string[],
    policy: row.policy,
  };
}

export function presentBusinessEngagement(
  db: DatabaseSync,
  row: BusinessEngagementRow,
  now: Date = new Date(),
): EngagementView {
  const today = calendarDateInShanghai(now);
  let status: EngagementView['status'];
  let usable: boolean;
  let reason: string | null = null;
  if (row.enabled === 0) {
    status = 'disabled';
    usable = false;
    reason = '授权已停用';
  } else if (today < row.valid_from) {
    status = 'scheduled';
    usable = false;
    reason = '尚未到生效日期';
  } else if (today > row.valid_to) {
    status = 'expired';
    usable = false;
    reason = '授权已过期';
  } else {
    const remainingDays = Math.floor(
      (Date.parse(`${row.valid_to}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / DAY_MS,
    );
    status = remainingDays <= 7 ? 'expiring' : 'active';
    usable = true;
  }
  const tasks = db
    .prepare('SELECT id FROM tasks WHERE engagement_id = ? ORDER BY rowid ASC')
    .all(row.id) as Array<{ id: string }>;
  return {
    ...snapshotEngagement(row),
    owner: row.owner,
    ...(row.target === null ? {} : { target: row.target }),
    ...(row.note === null ? {} : { note: row.note }),
    status,
    usable,
    reason,
    taskIds: tasks.map((task) => task.id),
    updatedAt: row.updated_at,
  };
}
