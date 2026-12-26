import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { DomainValidationError } from '@screwllum/core';
import {
  BudgetPlugin,
  EngagementPlugin,
  StorePlugin,
} from '../src/index.js';

async function makeTask(budget: Record<string, number>): Promise<{
  ctx: Context;
  taskId: string;
}> {
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: ':memory:' });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  const engagement = ctx.screwEngagement.createEngagement({
    name: 'Budget lab',
    authorizationRef: 'AUTH-BUDGET',
    allow: [{ kind: 'host', value: 'example.test' }],
    allowedRisks: ['passive'],
    budget,
  });
  const details = ctx.screwEngagement.createTask({
    engagementId: engagement.id,
    title: 'Budget task',
    goals: [{ text: 'Budget goal' }],
  });
  return { ctx, taskId: details.task.id };
}

test('budget reserve/settle/release is atomic and cannot overspend', async () => {
  const { ctx, taskId } = await makeTask({ tokens: 100, turns: 2 });
  const scope = { kind: 'task' as const, id: taskId };
  try {
    const first = ctx.screwBudget.reserve(scope, { tokens: 60, turns: 1 });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const second = ctx.screwBudget.reserve(scope, { tokens: 30, turns: 1 });
    assert.equal(second.ok, true);
    if (!second.ok) return;

    const tooLarge = ctx.screwBudget.reserve(scope, { tokens: 50 });
    assert.equal(tooLarge.ok, false);
    if (!tooLarge.ok) {
      assert.deepEqual(tooLarge.shortages, [{ unit: 'tokens', requested: 50, available: 10 }]);
    }

    const balancesBefore = ctx.screwBudget.getBalances(scope);
    const tokensBefore = balancesBefore.find((balance) => balance.unit === 'tokens');
    assert.deepEqual(tokensBefore, {
      unit: 'tokens',
      limit: 100,
      used: 0,
      reserved: 90,
      available: 10,
    });

    assert.throws(
      () => ctx.screwBudget.settle(first.reservation.id, { tokens: 61, turns: 1 }),
      DomainValidationError,
    );
    const tokensAfterFailedSettle = ctx.screwBudget
      .getBalances(scope)
      .find((balance) => balance.unit === 'tokens');
    assert.equal(tokensAfterFailedSettle?.reserved, 90);

    const settled = ctx.screwBudget.settle(first.reservation.id, { tokens: 55, turns: 1 });
    assert.equal(settled.status, 'settled');
    assert.equal(ctx.screwBudget.settle(first.reservation.id, { tokens: 1 }).status, 'settled');
    assert.throws(() => ctx.screwBudget.release(first.reservation.id), DomainValidationError);

    const released = ctx.screwBudget.release(second.reservation.id);
    assert.equal(released.status, 'released');
    assert.equal(ctx.screwBudget.release(second.reservation.id).status, 'released');

    const tokensAfter = ctx.screwBudget
      .getBalances(scope)
      .find((balance) => balance.unit === 'tokens');
    assert.deepEqual(tokensAfter, {
      unit: 'tokens',
      limit: 100,
      used: 55,
      reserved: 0,
      available: 45,
    });
    const turnsAfter = ctx.screwBudget
      .getBalances(scope)
      .find((balance) => balance.unit === 'turns');
    assert.equal(turnsAfter?.available, 1);

    assert.equal(ctx.screwBudget.reserve(scope, { tokens: 45 }).ok, true);
    assert.equal(ctx.screwBudget.reserve(scope, { tokens: 1 }).ok, false);
    assert.throws(
      () => ctx.screwBudget.reserve(scope, { unknownUnit: 1 } as never),
      DomainValidationError,
    );

    const kinds = ctx.screwStore.listActivity(100).map((entry) => entry.kind);
    assert.ok(kinds.includes('budget.reserved'));
    assert.ok(kinds.includes('budget.settled'));
    assert.ok(kinds.includes('budget.released'));
  } finally {
    await ctx.fiber.dispose();
  }
});

test('repeated budget reservations stop after the limit is fully reserved', async () => {
  const { ctx, taskId } = await makeTask({ toolCalls: 30 });
  try {
    const scope = { kind: 'task' as const, id: taskId };
    const results = Array.from({ length: 5 }, () =>
      ctx.screwBudget.reserve(scope, { toolCalls: 10 }),
    );
    assert.equal(results.filter((result) => result.ok).length, 3);
    assert.equal(results.filter((result) => !result.ok).length, 2);
    const balance = ctx.screwBudget
      .getBalances(scope)
      .find((item) => item.unit === 'toolCalls');
    assert.equal(balance?.limit, 30);
    assert.equal(balance?.reserved, 30);
    assert.equal(balance?.available, 0);

    const missingScope = ctx.screwBudget.reserve(
      { kind: 'task', id: 'task_missing' },
      { toolCalls: 1 },
    );
    assert.equal(missingScope.ok, false);
    assert.throws(
      () => ctx.screwBudget.reserve(scope, { toolCalls: 0 }),
      DomainValidationError,
    );
    assert.throws(
      () => ctx.screwBudget.reserve(scope, { unknownUnit: 1 } as never),
      DomainValidationError,
    );
  } finally {
    await ctx.fiber.dispose();
  }
});
