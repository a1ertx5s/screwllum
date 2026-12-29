import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type {} from '@screwllum/host';
import { startWebServer } from '../src/index.js';

test('Web setup routes each role to its remote model without a launch override, including after restart', async (t) => {
  const home = mkdtempSync(join(tmpdir(), '模型 分配-'));
  const received: string[] = [];
  // Exercise the real Pi child and streaming transport with a text-only loopback provider.
  const mock = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const { model } = JSON.parse(body);
    received.push(model);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (delta: object, finish_reason: string | null) => {
      const event = {
        id: 'chatcmpl-local', object: 'chat.completion.chunk', created: 1, model,
        choices: [{ index: 0, delta, finish_reason }],
      };
      res.write('data: ' + JSON.stringify(event) + '\n\n');
    };
    send({ role: 'assistant', content: 'Hello' }, null);
    send({}, 'stop');
    res.end('data: [DONE]\n\n');
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const previous = process.env.SCREWLLUM_MODEL;
  const previousAllowlist = process.env.SCREWLLUM_WORKER_ENV_ALLOWLIST;
  delete process.env.SCREWLLUM_MODEL;
  delete process.env.SCREWLLUM_WORKER_ENV_ALLOWLIST;
  let server: Awaited<ReturnType<typeof startWebServer>> | undefined;
  t.after(async () => {
    if (previous !== undefined) process.env.SCREWLLUM_MODEL = previous;
    if (previousAllowlist !== undefined) process.env.SCREWLLUM_WORKER_ENV_ALLOWLIST = previousAllowlist;
    await server?.close();
    mock.close();
    mock.closeAllConnections();
    rmSync(home, { recursive: true, force: true });
  });
  server = await startWebServer({ home, port: 0 });
  const { settingsVersion } = await (await fetch(server.url + '/api/setup/status')).json() as { settingsVersion: number };
  const params = { temperature: 0.3, maxTokens: 4096 };
  const response = await fetch(server.url + '/api/setup/complete', {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'idempotency-key': 'setup-roles', 'if-match': '"' + settingsVersion + '"',
    },
    body: JSON.stringify({
      provider: {
        providerId: 'local', name: '本地测试', protocol: 'openai_compatible', enabled: true,
        endpoint: 'http://127.0.0.1:' + (mock.address() as AddressInfo).port + '/v1', credentialRef: null,
        models: ['chat', 'plan', 'work'].map((id) => ({
          modelId: id, name: id, remoteName: 'group/' + id, enabled: true,
        })),
      },
      allocation: {
        mode: 'separate',
        assignment: { shared: 'local/chat', pi: 'local/chat', planner: 'local/plan', worker: 'local/work' },
        options: { shared: params, pi: params, planner: params, worker: params },
      },
      defaults: { workers: 3, turns: 15, calls: 70 },
      apiKey: 'local-test-only',
    }),
  });
  assert.equal(response.status, 200, await response.text());

  // Observe the real spawn calls, including the named ESM import used by the Pi plugin.
  const launches = t.mock.method(childProcess, 'spawn');
  syncBuiltinESMExports();
  t.after(() => {
    launches.mock.restore();
    syncBuiltinESMExports();
  });

  const planner = await server.ctx.screwEngine.runRole({ role: 'planner', prompt: 'Say hello.', tools: [] });
  assert.equal(planner.status, 'completed', planner.error);
  const session = server.ctx.screwOperator.createSession();
  let completed = false;
  for await (const event of server.ctx.screwOperator.send(session.id, 'Say hello.')) {
    if (event.type === 'turn.finished') {
      assert.equal(event.status, 'completed', event.error);
      completed = true;
    }
  }
  assert.ok(completed);
  await server.close();
  server = undefined;
  server = await startWebServer({ home, port: 0 });
  const worker = await server.ctx.screwEngine.runRole({ role: 'worker', prompt: 'Say hello.', tools: [] });
  assert.equal(worker.status, 'completed', worker.error);
  assert.deepEqual(received, ['group/plan', 'group/chat', 'group/work']);
  const workers = launches.mock.calls.filter(({ arguments: [exe, args] }) =>
    exe === process.execPath && Array.isArray(args) && args[0]?.endsWith('worker.js'));
  assert.equal(workers.length, 3);
  for (const { arguments: [, , options] } of workers) {
    assert.equal(options?.windowsHide, true, 'Pi subprocesses must not open Windows console windows');
    assert.deepEqual(options?.stdio, ['pipe', 'pipe', 'pipe']);
    if (process.platform === 'win32' && process.env.SYSTEMROOT && process.env.ProgramFiles) {
      assert.equal(options?.env?.PSModulePath, [
        join(process.env.SYSTEMROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules'),
        join(process.env.ProgramFiles, 'WindowsPowerShell', 'Modules'),
      ].join(';'));
    }
  }

  await server.close();
  server = undefined;
  server = await startWebServer({ home, port: 0, model: 'local/group/plan' });
  assert.equal(server.ctx.screwWebM4.roleModel('worker'), 'local/group/plan');
  assert.equal(server.ctx.screwSettings.runtimeModel('pi'), 'local/group/plan');
});
