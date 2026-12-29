import assert from 'node:assert/strict';
import test from 'node:test';
import { createHarness, createSession, createTask } from './scripted-harness.js';

test('task snapshots route planning, a custom Worker and the final Planner independently of later Web defaults', async (t) => {
  const h = await createHarness({
    piScripts: [
      { role: 'planner', toolCalls: [
        { name: 'screw_add_intents', arguments: { intents: [{ summary: 'Review the sample text' }] } },
      ] },
      { role: 'worker', toolCalls: [], summary: 'Done' },
      { role: 'planner', toolCalls: [], summary: 'Finished' },
      { role: 'worker', toolCalls: [], summary: 'Explicit' },
    ],
  });
  t.after(() => h.close());
  const { ctx, fakePi } = h;
  const settings = ctx.screwSettings;
  const initial = settings.snapshot();
  const provider = {
    providerId: 'demo', name: 'Demo', protocol: 'openai_compatible',
    endpoint: 'http://127.0.0.1:3425/v1', credentialRef: null, enabled: true,
    models: ['first', 'second', 'third'].map((modelId) => ({
      modelId, name: modelId, remoteName: 'group/' + modelId, enabled: true,
    })),
  };
  const added = settings.createProvider(provider, initial.version, 'add-demo');
  const split = settings.saveAllocation({
    ...added.allocation, mode: 'separate',
    assignment: { shared: 'demo/first', pi: 'demo/first', planner: 'demo/second', worker: 'demo/first' },
  }, added.version, 'allocate');
  const session = await createSession(h, 'role-session');
  const { taskId, defaultsVersion } = await createTask(h, session, 'role-task');
  const detail = ctx.screwWebBatchB.getTaskDetail(taskId);
  assert.equal(ctx.screwWebM4.roleModel('worker', taskId), 'demo/group/first');
  ctx.screwWebM4.updateTaskConfig(taskId, {
    mode: 'custom', defaultsVersion, overrides: { models: { worker: 'third' }, budget: { turns: 3 } },
  }, `"${detail.task.version}"`, 'custom-worker');

  // The inactive per-role slots intentionally differ from the shared slot.
  settings.saveAllocation({ ...split.allocation, mode: 'shared' }, split.version, 'share');
  assert.equal(settings.resolvedDefaults().models.planner, 'first');
  assert.equal(ctx.screwWebM4.roleModel('planner'), 'demo/group/first');
  ctx.screwEngagement.transitionTask(taskId, 'start', 'test');
  const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 4 });
  assert.equal(result.reason, 'wrapup-complete');
  await ctx.screwEngine.runRole({ taskId, role: 'worker', model: 'override/id', prompt: 'Hello', tools: [] });
  assert.deepEqual(fakePi.requests.map(({ role, model }) => [role, model]), [
    ['planner', 'demo/group/second'],
    ['worker', 'demo/group/third'],
    ['planner', 'demo/group/second'],
    ['worker', 'override/id'],
  ]);
});

test('matching IDs never silently select the first provider or a disabled model', async (t) => {
  const h = await createHarness({});
  t.after(() => h.close());
  const settings = h.ctx.screwSettings;
  const initial = settings.snapshot();
  const provider = initial.providers[0]!;
  const id = provider.models[0]!.modelId;
  const second = { ...provider, providerId: 'second', name: 'Second' };
  const added = settings.createProvider(second, initial.version, 'add-second');
  const current = settings.saveAllocation({
    ...added.allocation, mode: 'separate', assignment: { ...added.allocation.assignment, worker: 'second/' + id },
  }, added.version, 'split');
  const task = settings.resolvedDefaults(current, { worker: id });
  assert.equal(settings.runtimeModel('worker', task), 'second/' + id);
  assert.equal(settings.runtimeModel('planner', task), 'local-gateway/' + id);
  const shared = settings.saveAllocation({ ...current.allocation, mode: 'shared' }, current.version, 'shared');
  assert.throws(() => settings.runtimeModel('worker', task), /多个服务商/);
  const disabled = settings.saveProvider('second', {
    provider: { ...second, enabled: false }, replacements: initial.allocation.assignment,
  }, shared.version, 'disable');
  assert.ok(disabled.providers.some((item) => item.providerId === 'second' && !item.enabled));
  assert.throws(() => settings.runtimeModel('worker', {
    ...task, modelSnapshots: task.modelSnapshots.filter((item) => item.providerId === 'second'),
  }), /不可用/);
});
