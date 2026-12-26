import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DomainValidationError,
  InvalidTransitionError,
  applyIntentTransition,
  applyTaskTransition,
  evaluatePolicy,
  normalizeBudgetAmounts,
  normalizeEngagementInput,
  normalizeScopeRule,
  type EngagementInput,
  type EngagementRecord,
} from '../src/index.js';

function engagement(overrides: Partial<EngagementInput> = {}): EngagementRecord {
  const normalized = normalizeEngagementInput({
    name: 'Lab',
    authorizationRef: 'AUTH-1',
    allow: [
      { kind: 'domain', value: 'example.test' },
      { kind: 'cidr', value: '192.0.2.0/24' },
      { kind: 'cidr', value: '2001:db8::/32' },
    ],
    deny: [{ kind: 'host', value: 'admin.example.test' }],
    ports: [80, 443],
    allowedRisks: ['passive', 'active'],
    autoApproveRisks: ['passive'],
    allowedCapabilities: ['http_probe', 'dns_lookup'],
    budget: { tokens: 1000, turns: 2 },
    ...overrides,
  });
  return {
    id: 'eng_test',
    status: 'active',
    scopeVersion: 1,
    ...normalized,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

test('task state machine accepts only its declared transitions', () => {
  assert.equal(applyTaskTransition('draft', 'start'), 'active');
  assert.equal(applyTaskTransition('active', 'pause'), 'paused');
  assert.equal(applyTaskTransition('paused', 'resume'), 'active');
  assert.equal(applyTaskTransition('active', 'beginClosing'), 'closing');
  assert.equal(applyTaskTransition('closing', 'complete'), 'completed');
  assert.equal(applyTaskTransition('closing', 'fail'), 'failed');
  assert.equal(applyTaskTransition('active', 'cancel'), 'cancelled');
  assert.throws(
    () => applyTaskTransition('completed', 'pause'),
    (error: unknown) => error instanceof InvalidTransitionError,
  );
  assert.throws(() => applyTaskTransition('draft', 'pause'), InvalidTransitionError);
});

test('intent state machine is single-intent, terminal states are immutable', () => {
  assert.equal(applyIntentTransition('pending', 'markReady'), 'ready');
  assert.equal(applyIntentTransition('ready', 'claim'), 'running');
  assert.equal(applyIntentTransition('running', 'complete'), 'done');
  assert.equal(applyIntentTransition('running', 'block'), 'blocked');
  assert.equal(applyIntentTransition('running', 'exhaust'), 'exhausted');
  assert.equal(applyIntentTransition('running', 'fail'), 'failed');
  assert.equal(applyIntentTransition('pending', 'cancel'), 'cancelled');
  assert.throws(() => applyIntentTransition('pending', 'claim'), InvalidTransitionError);
  assert.throws(() => applyIntentTransition('done', 'complete'), InvalidTransitionError);
});

test('scope normalization canonicalizes hosts/IPs/CIDR, dedupes rules and validates budgets', () => {
  const normalized = normalizeEngagementInput({
    name: '  Lab  ',
    authorizationRef: ' AUTH-1 ',
    allow: [
      { kind: 'domain', value: 'Example.TEST.' },
      { kind: 'domain', value: 'example.test' },
      { kind: 'cidr', value: '192.0.2.1/24' },
      { kind: 'ip', value: '2001:DB8::1' },
    ],
    deny: [{ kind: 'host', value: 'ADMIN.example.test.' }],
    ports: [443, 80, 443],
    allowedRisks: ['active', 'passive'],
    autoApproveRisks: ['passive'],
    allowedCapabilities: ['http_probe', 'http_probe'],
    notBefore: '2026-01-01T00:00:00+08:00',
    budget: { tokens: 1000, turns: 2 },
  });
  assert.equal(normalized.name, 'Lab');
  assert.equal(normalized.authorizationRef, 'AUTH-1');
  assert.deepEqual(normalized.allow, [
    { kind: 'domain', value: 'example.test' },
    { kind: 'cidr', value: '192.0.2.1/24' },
    { kind: 'ip', value: '2001:db8::1' },
  ]);
  assert.deepEqual(normalized.deny, [{ kind: 'host', value: 'admin.example.test' }]);
  assert.deepEqual(normalized.ports, [80, 443]);
  assert.deepEqual(normalized.allowedCapabilities, ['http_probe']);
  assert.equal(normalized.notBefore, '2025-12-31T16:00:00.000Z');
  assert.deepEqual(normalized.budget, { tokens: 1000, turns: 2 });
  assert.deepEqual(
    normalizeEngagementInput({
      name: 'No auto approvals',
      authorizationRef: 'AUTH-2',
      allow: [{ kind: 'host', value: 'example.test' }],
      allowedRisks: ['passive'],
      autoApproveRisks: [],
    }).autoApproveRisks,
    [],
  );

  assert.equal(normalizeScopeRule({ kind: 'domain', value: 'Example.COM' }).value, 'example.com');
  assert.equal(normalizeScopeRule({ kind: 'ip', value: '192.0.2.1' }).value, '192.0.2.1');
  assert.throws(
    () => normalizeScopeRule({ kind: 'host', value: '192.0.2.1' }),
    DomainValidationError,
  );
  assert.throws(() => normalizeScopeRule({ kind: 'domain', value: 'bad_host!' }), DomainValidationError);
  assert.throws(() => normalizeScopeRule({ kind: 'cidr', value: '192.0.2.0/33' }), DomainValidationError);

  const base: EngagementInput = {
    name: 'Lab',
    authorizationRef: 'AUTH',
    allow: [{ kind: 'host', value: 'example.test' }],
    allowedRisks: ['passive'],
  };
  assert.throws(
    () => normalizeEngagementInput({ ...base, autoApproveRisks: ['intrusive'] }),
    DomainValidationError,
  );
  assert.throws(
    () => normalizeEngagementInput({ ...base, allow: [] }),
    DomainValidationError,
  );
  assert.throws(
    () => normalizeEngagementInput({ ...base, budget: { tokens: 0 } }),
    DomainValidationError,
  );
  assert.throws(() => normalizeBudgetAmounts({ tokens: 1.5 }), DomainValidationError);
  assert.deepEqual(normalizeBudgetAmounts({ turns: 0 }, { allowZero: true }), { turns: 0 });
});

test('policy allows only in-scope, allowed-risk, approved and in-window actions', () => {
  const eng = engagement();
  const now = new Date('2026-06-01T00:00:00Z');
  const base = {
    engagementId: eng.id,
    capability: 'http_probe',
    risk: 'passive' as const,
    targets: [{ kind: 'host' as const, value: 'app.example.test', port: 443 }],
  };
  assert.equal(evaluatePolicy(eng, base, now).outcome, 'allow');

  const activeRisk = evaluatePolicy(eng, { ...base, risk: 'active' }, now);
  assert.equal(activeRisk.outcome, 'needs_approval');
  assert.ok(activeRisk.reasons.some((reason) => reason.code === 'REQUIRES_APPROVAL'));

  const excluded = evaluatePolicy(
    eng,
    { ...base, targets: [{ kind: 'host', value: 'admin.example.test', port: 443 }] },
    now,
  );
  assert.equal(excluded.outcome, 'deny');
  assert.ok(excluded.reasons.some((reason) => reason.code === 'TARGET_EXCLUDED'));

  const out = evaluatePolicy(
    eng,
    { ...base, targets: [{ kind: 'host', value: 'notexample.test', port: 443 }] },
    now,
  );
  assert.equal(out.outcome, 'deny');
  assert.ok(out.reasons.some((reason) => reason.code === 'TARGET_OUT_OF_SCOPE'));

  const ipv4 = evaluatePolicy(
    eng,
    { ...base, targets: [{ kind: 'ip', value: '192.0.2.55', port: 443 }] },
    now,
  );
  assert.equal(ipv4.outcome, 'allow');

  const ipv6 = evaluatePolicy(
    eng,
    { ...base, targets: [{ kind: 'ip', value: '2001:db8::1', port: 443 }] },
    now,
  );
  assert.equal(ipv6.outcome, 'allow');

  const badPort = evaluatePolicy(
    eng,
    { ...base, targets: [{ kind: 'host', value: 'app.example.test', port: 8080 }] },
    now,
  );
  assert.equal(badPort.outcome, 'deny');
  assert.ok(badPort.reasons.some((reason) => reason.code === 'PORT_NOT_ALLOWED'));

  const badCapability = evaluatePolicy(eng, { ...base, capability: 'shell' }, now);
  assert.equal(badCapability.outcome, 'deny');
  assert.ok(badCapability.reasons.some((reason) => reason.code === 'CAPABILITY_NOT_ALLOWED'));

  const wait = evaluatePolicy(
    engagement({ notBefore: '2026-07-01T00:00:00Z' }),
    base,
    now,
  );
  assert.equal(wait.outcome, 'wait');

  const expired = evaluatePolicy(
    engagement({ notAfter: '2026-05-01T00:00:00Z' }),
    base,
    now,
  );
  assert.equal(expired.outcome, 'deny');

  const inactive = evaluatePolicy({ ...eng, status: 'closed' }, base, now);
  assert.equal(inactive.outcome, 'deny');
  assert.ok(inactive.reasons.some((reason) => reason.code === 'ENGAGEMENT_NOT_ACTIVE'));

  const noTargets = evaluatePolicy(eng, { ...base, targets: [] }, now);
  assert.equal(noTargets.outcome, 'deny');
  assert.ok(noTargets.reasons.some((reason) => reason.code === 'NO_TARGETS'));

  const invalidTarget = evaluatePolicy(
    eng,
    { ...base, targets: [{ kind: 'host', value: 'bad_host!' }] },
    now,
  );
  assert.equal(invalidTarget.outcome, 'deny');
  assert.ok(invalidTarget.reasons.some((reason) => reason.code === 'INVALID_TARGET'));
});
