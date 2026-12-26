import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  DomainValidationError,
  InvalidTransitionError,
  type EngagementInput,
} from '@screwllum/core';
import {
  BudgetPlugin,
  EngagementPlugin,
  PolicyPlugin,
  StorePlugin,
} from '../src/index.js';

const ENGAGEMENT_INPUT: EngagementInput = {
  name: 'Lab engagement',
  authorizationRef: 'AUTH-LAB-1',
  allow: [
    { kind: 'domain', value: 'example.test' },
    { kind: 'cidr', value: '192.0.2.0/24' },
  ],
  deny: [{ kind: 'host', value: 'admin.example.test' }],
  ports: [80, 443],
  allowedRisks: ['passive', 'active'],
  autoApproveRisks: ['passive'],
  allowedCapabilities: ['http_probe', 'record_fact'],
  budget: { tokens: 1_000, turns: 10, toolCalls: 20 },
  notBefore: '2026-01-01T00:00:00Z',
  notAfter: '2027-01-01T00:00:00Z',
};

async function makeHost(storePath: string): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: storePath });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(PolicyPlugin);
  return ctx;
}

test('engagement/task/intent state persists with an audit trail across reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-domain-'));
  const dbPath = join(dir, 'screwllum.db');
  let taskId = '';
  let intentId = '';
  let engagementId = '';
  try {
    const first = await makeHost(dbPath);
    const engagement = first.screwEngagement.createEngagement(ENGAGEMENT_INPUT);
    engagementId = engagement.id;
    assert.equal(engagement.status, 'active');
    assert.equal(engagement.scopeVersion, 1);
    assert.equal(engagement.name, 'Lab engagement');

    const details = first.screwEngagement.createTask({
      engagementId,
      title: 'Lab verification',
      description: 'M1 persistence smoke',
      goals: [
        { text: 'Inventory the web surface' },
        { text: 'Verify one finding with evidence', vulnClass: 'web' },
      ],
    });
    taskId = details.task.id;
    assert.equal(details.task.status, 'draft');
    assert.deepEqual(
      details.goals.map((goal) => goal.text),
      ['Inventory the web surface', 'Verify one finding with evidence'],
    );
    assert.equal(details.goals[1]?.vulnClass, 'web');

    const initialBalances = first.screwBudget.getBalances({ kind: 'task', id: taskId });
    assert.deepEqual(
      initialBalances.map((balance) => [balance.unit, balance.limit, balance.available]).sort(),
      [
        ['toolCalls', 20, 20],
        ['tokens', 1_000, 1_000],
        ['turns', 10, 10],
      ].sort(),
    );

    const active = first.screwEngagement.transitionTask(taskId, 'start');
    assert.equal(active.status, 'active');
    assert.equal(active.revision, 1);
    assert.throws(
      () => first.screwEngagement.transitionTask(taskId, 'start'),
      InvalidTransitionError,
    );

    const intent = first.screwEngagement.createIntent({
      taskId,
      summary: 'Probe the TLS endpoint',
      priority: 5,
      dedupeKey: 'tls-probe',
      initialState: 'pending',
    });
    intentId = intent.id;
    assert.equal(intent.status, 'pending');
    assert.throws(
      () => first.screwEngagement.transitionIntent(intentId, 'claim'),
      InvalidTransitionError,
    );
    assert.equal(first.screwEngagement.transitionIntent(intentId, 'markReady').status, 'ready');
    assert.equal(first.screwEngagement.transitionIntent(intentId, 'claim').status, 'running');
    const done = first.screwEngagement.transitionIntent(intentId, 'complete');
    assert.equal(done.status, 'done');
    assert.equal(done.revision, 3);
    assert.throws(
      () => first.screwEngagement.transitionIntent(intentId, 'complete'),
      InvalidTransitionError,
    );

    const closed = first.screwEngagement.closeTask(taskId, 'completed');
    assert.equal(closed.status, 'completed');
    assert.throws(
      () => first.screwEngagement.closeTask(taskId, 'failed'),
      InvalidTransitionError,
    );
    await first.fiber.dispose();

    const second = await makeHost(dbPath);
    try {
      const reopened = second.screwEngagement.getTaskDetails(taskId);
      assert.ok(reopened !== undefined);
      assert.equal(reopened.task.status, 'completed');
      assert.equal(reopened.goals.length, 2);
      assert.equal(reopened.intents.length, 1);
      assert.equal(reopened.intents[0]?.status, 'done');
      assert.equal(second.screwEngagement.getEngagement(engagementId)?.name, 'Lab engagement');
      const activity = second.screwStore.listActivity(100);
      assert.ok(activity.some((entry) => entry.kind === 'engagement.created'));
      assert.ok(activity.some((entry) => entry.kind === 'task.created'));
      assert.ok(activity.some((entry) => entry.kind === 'task.status-changed'));
      assert.ok(activity.some((entry) => entry.kind === 'intent.status-changed'));
    } finally {
      await second.fiber.dispose();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scope updates increment scopeVersion, invalidate old policy decisions and audit operations', async () => {
  const ctx = await makeHost(':memory:');
  try {
    const engagement = ctx.screwEngagement.createEngagement(ENGAGEMENT_INPUT);
    const allowed = ctx.screwPolicy.checkAction({
      engagementId: engagement.id,
      capability: 'http_probe',
      risk: 'passive',
      targets: [{ kind: 'host', value: 'app.example.test', port: 443 }],
    });
    assert.equal(allowed.outcome, 'allow');
    assert.equal(allowed.scopeVersion, 1);

    const updated = ctx.screwEngagement.updateEngagementScope(engagement.id, {
      allow: [{ kind: 'host', value: 'new.example.test' }],
    });
    assert.equal(updated.scopeVersion, 2);
    assert.deepEqual(updated.allow, [{ kind: 'host', value: 'new.example.test' }]);

    const oldTarget = ctx.screwPolicy.checkAction({
      engagementId: engagement.id,
      capability: 'http_probe',
      risk: 'passive',
      targets: [{ kind: 'host', value: 'app.example.test', port: 443 }],
    });
    assert.equal(oldTarget.outcome, 'deny');
    assert.equal(oldTarget.scopeVersion, 2);
    const newTarget = ctx.screwPolicy.checkAction({
      engagementId: engagement.id,
      capability: 'http_probe',
      risk: 'passive',
      targets: [{ kind: 'host', value: 'new.example.test', port: 443 }],
    });
    assert.equal(newTarget.outcome, 'allow');

    assert.throws(
      () => ctx.screwEngagement.updateEngagementScope(engagement.id, { allow: [] }),
      DomainValidationError,
    );
    assert.equal(ctx.screwEngagement.getEngagement(engagement.id)?.scopeVersion, 2);

    const asset = ctx.screwEngagement.registerAsset({
      engagementId: engagement.id,
      kind: 'host',
      value: 'EXAMPLE.test.',
      props: { source: 'manual' },
    });
    const duplicate = ctx.screwEngagement.registerAsset({
      engagementId: engagement.id,
      kind: 'host',
      value: 'example.test',
    });
    assert.equal(duplicate.id, asset.id);
    assert.equal(ctx.screwEngagement.listAssets(engagement.id).length, 1);
    assert.equal(asset.canonicalValue, 'example.test');

    const missing = ctx.screwPolicy.checkAction({
      engagementId: 'eng_missing',
      capability: 'http_probe',
      risk: 'passive',
      targets: [{ kind: 'host', value: 'example.test' }],
    });
    assert.equal(missing.outcome, 'deny');
    assert.equal(missing.reasons[0]?.code, 'ENGAGEMENT_NOT_FOUND');

    assert.ok(
      ctx.screwStore
        .listActivity(100)
        .some((entry) => entry.kind === 'engagement.scope-updated'),
    );
    assert.ok(
      ctx.screwStore.listActivity(100).some((entry) => entry.kind === 'asset.registered'),
    );
  } finally {
    await ctx.fiber.dispose();
  }
});
