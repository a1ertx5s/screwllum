import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHarness } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract } from '../src/index.js';

const onboarding = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.onboarding.yaml')).validator;
function assertValid(name: string, value: unknown): void {
  const result = onboarding.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 8))}`);
}

test('0.8 onboarding contract adds SET-14/15 and is internally valid', () => {
  assert.equal(onboarding.operations().length, 91);
  assert.equal(onboarding.validateSchema('SetupStatus', { needsSetup: true, settingsVersion: 1, defaultsVersion: 1, providerCount: 0, availableModelCount: 0, defaults: { workers: 3, turns: 15, calls: 70 }, steps: [{ key: 'provider', title: '配置模型服务商', done: false }] }).valid, true);
});

test('fresh install setup: status -> atomic complete -> needsSetup false, replay safe', async () => {
  const h = await createHarness({ freshSetup: true });
  try {
    const { api, ctx } = h;
    const modelsPath = h.workspace.path('pi', 'models.json');
    // A brand-new workspace has no pi directory at all. Setup must create it.
    assert.equal(existsSync(dirname(modelsPath)), false);
    const before = await api('/api/setup/status');
    assert.equal(before.status, 200, before.body);
    assertValid('SetupStatus', before.body);
    assert.equal(before.body.needsSetup, true);
    assert.equal(before.body.providerCount, 0);
    assert.deepEqual(before.body.steps.map((s: any) => s.done), [false, false]);
    assert.equal(ctx.screwSettings.setupStatus().needsSetup, true);

    const modelKey = 'onboard-provider/onboard-model';
    const body = {
      provider: {
        providerId: 'onboard-provider', name: '初始化网关', protocol: 'openai_compatible',
        endpoint: 'http://127.0.0.1:3425/v1', credentialRef: null, enabled: true,
        models: [{ modelId: 'onboard-model', name: 'Onboard Model', remoteName: 'onboard-model', enabled: true }],
      },
      allocation: {
        mode: 'shared',
        assignment: { shared: modelKey, pi: modelKey, planner: modelKey, worker: modelKey },
        options: {
          shared: { temperature: 0.3, maxTokens: 4096 },
          pi: { temperature: 0.3, maxTokens: 4096 },
          planner: { temperature: 0.3, maxTokens: 4096 },
          worker: { temperature: 0.3, maxTokens: 4096 },
        },
      },
      defaults: { workers: 3, turns: 15, calls: 70 },
      apiKey: 'onboard-secret',
    };

    const noKey = await api('/api/setup/complete', { method: 'POST', headers: { 'if-match': `"${before.body.settingsVersion}"` }, json: body });
    assert.equal(noKey.status, 400);
    const wrongVersion = await api('/api/setup/complete', { method: 'POST', headers: { 'idempotency-key': 'setup-wrong', 'if-match': '"99"' }, json: body });
    assert.equal(wrongVersion.status, 412);
    assert.equal(wrongVersion.body.currentVersion, before.body.settingsVersion);
    const wrongModel = await api('/api/setup/complete', {
      method: 'POST', headers: { 'idempotency-key': 'setup-bad-model', 'if-match': `"${before.body.settingsVersion}"` },
      json: { ...body, allocation: { ...body.allocation, assignment: { ...body.allocation.assignment, worker: 'onboard-provider/nope' } } },
    });
    assert.equal(wrongModel.status, 422);

    // A failed file write must not consume the idempotency key or advance the SQLite snapshot.
    mkdirSync(dirname(modelsPath), { recursive: true });
    const broken = '{"apiKey":"preserve-existing-value",';
    writeFileSync(modelsPath, broken);
    const failed = await api('/api/setup/complete', {
      method: 'POST', headers: { 'idempotency-key': 'setup-1', 'if-match': `"${before.body.settingsVersion}"` }, json: body,
    });
    assert.equal(failed.status, 503);
    assert.equal(failed.body.code, 'MODEL_CONFIG_IO');
    assert(!JSON.stringify(failed.body).includes('preserve-existing-value'));
    assert(!JSON.stringify(failed.body).includes(body.apiKey));
    assert.equal(readFileSync(modelsPath, 'utf8'), broken);
    assert.deepEqual((await api('/api/setup/status')).body, before.body);
    unlinkSync(modelsPath);
    rmdirSync(dirname(modelsPath));

    const done = await api('/api/setup/complete', {
      method: 'POST', headers: { 'idempotency-key': 'setup-1', 'if-match': `"${before.body.settingsVersion}"` }, json: body,
    });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.providers.length, 1);
    assert.equal(done.body.providers[0].credentialRef, 'pi:onboard-provider');
    assert.equal(done.body.allocation.assignment.worker, modelKey);
    assert.ok(done.body.version > before.body.settingsVersion);
    const written = JSON.parse(readFileSync(modelsPath, 'utf8'));
    assert.equal(written.providers['onboard-provider'].apiKey, 'onboard-secret');
    assert.equal(written.providers['onboard-provider'].models[0].id, 'onboard-model');
    const after = await api('/api/setup/status');
    assert.equal(after.body.needsSetup, false);
    assert.equal(after.body.availableModelCount, 1);
    assert.deepEqual(after.body.steps.map((s: any) => s.done), [true, true]);
    assertValid('SetupStatus', after.body);

    const replay = await api('/api/setup/complete', {
      method: 'POST', headers: { 'idempotency-key': 'setup-1', 'if-match': `"${before.body.settingsVersion}"` }, json: body,
    });
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, done.body);
    const already = await api('/api/setup/complete', {
      method: 'POST', headers: { 'idempotency-key': 'setup-2', 'if-match': `"${done.body.version}"` }, json: body,
    });
    assert.equal(already.status, 409);
    assert.equal(already.body.code, 'STATE_CHANGED');
  } finally {
    await h.close();
  }
});
