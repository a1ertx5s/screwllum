import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHarness } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract } from '../src/index.js';

const modelSetup = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.model-setup.yaml')).validator;
function assertValid(name: string, value: unknown): void {
  const result = modelSetup.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 8))}`);
}

test('0.9 model setup contract adds model discovery and credential API', () => {
  assert.equal(modelSetup.operations().length, 93);
  assert.equal(modelSetup.validateSchema('ProviderCredentialInput', { apiKey: 'sk-test' }).valid, true);
  assert.equal(modelSetup.validateSchema('ModelDiscoveryRequest', { protocol: 'openai_compatible', endpoint: 'http://127.0.0.1:1/v1' }).valid, true);
});

test('discovery fetches /models with the supplied key, and credential API writes models.json without leaking the key', async () => {
  let hits = 0;
  let seenAuth: string | undefined;
  const server = createServer((req, res) => {
    hits += 1;
    seenAuth = req.headers.authorization;
    if (req.url?.endsWith('/models') !== true) {
      res.writeHead(404).end();
      return;
    }
    if (req.headers.authorization !== 'Bearer sk-test-secret') {
      res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      data: [{ id: 'alpha-model', name: 'Alpha Model' }, { id: 'beta-model' }, { id: 'alpha-model' }],
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no address');
  const endpoint = `http://127.0.0.1:${address.port}/v1`;
  const h = await createHarness({});
  try {
    const { api, ctx } = h;
    const discovered = await api('/api/settings/providers/models', {
      method: 'POST', json: { protocol: 'openai_compatible', endpoint, apiKey: 'sk-test-secret' },
    });
    assert.equal(discovered.status, 200, JSON.stringify(discovered.body));
    assertValid('ModelDiscoveryResult', discovered.body);
    assert.deepEqual(discovered.body.models.map((m: any) => m.modelId), ['alpha-model', 'beta-model']);
    assert.equal(discovered.body.models[0].name, 'Alpha Model');
    assert.equal(discovered.body.models[1].name, 'beta-model');
    assert.equal(JSON.stringify(discovered.body).includes('sk-test-secret'), false);
    assert.equal(seenAuth, 'Bearer sk-test-secret');
    assert.ok(hits >= 1);

    const badKey = await api('/api/settings/providers/models', {
      method: 'POST', json: { protocol: 'openai_compatible', endpoint, apiKey: 'wrong-key' },
    });
    assert.equal(badKey.status, 502);
    assert.equal(badKey.body.code, 'UPSTREAM_ERROR');
    assert.equal(JSON.stringify(badKey.body).includes('wrong-key'), false);

    const settings = await api('/api/settings');
    const version = settings.body.version;
    const noHeader = await api(`/api/settings/providers/local-gateway/credential`, {
      method: 'PUT', headers: { 'idempotency-key': 'cred-no-header' }, json: { apiKey: 'sk-test-secret' },
    });
    assert.equal(noHeader.status, 400);
    const wrongVersion = await api(`/api/settings/providers/local-gateway/credential`, {
      method: 'PUT', headers: { 'if-match': '"99"', 'idempotency-key': 'cred-wrong-version' }, json: { apiKey: 'sk-test-secret' },
    });
    assert.equal(wrongVersion.status, 412);
    assert.equal(wrongVersion.body.currentVersion, version);
    const saved = await api(`/api/settings/providers/local-gateway/credential`, {
      method: 'PUT', headers: { 'if-match': `"${version}"`, 'idempotency-key': 'cred-1' }, json: { apiKey: 'sk-test-secret' },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assertValid('Settings', saved.body);
    assert.equal(saved.body.providers[0].credentialRef, 'pi:local-gateway');
    assert.equal(JSON.stringify(saved.body).includes('sk-test-secret'), false);
    const raw = JSON.parse(readFileSync(h.workspace.path('models.json'), 'utf8'));
    assert.equal(raw.providers['local-gateway'].apiKey, 'sk-test-secret');
    assert.equal(raw.providers['local-gateway'].models[0].id, 'auto/deepseek-v4.1-flash');

    const reused = await api('/api/settings/providers/models', {
      method: 'POST', json: { protocol: 'openai_compatible', endpoint, providerId: 'local-gateway' },
    });
    assert.equal(reused.status, 200, JSON.stringify(reused.body));
    assert.equal(reused.body.models.length, 2);
    assert.equal(ctx.screwSettings.autoApproveEnabled(), false);
    assert.equal((await api('/api/settings/providers/nope/credential', {
      method: 'PUT', headers: { 'if-match': `"${saved.body.version}"`, 'idempotency-key': 'cred-nope' }, json: { apiKey: 'x' },
    })).status, 404);
  } finally {
    await h.close();
    server.close();
  }
});
