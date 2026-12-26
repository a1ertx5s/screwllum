import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Context } from '@deepseek-ai/cordis';
import type { ToolExecutor } from '@screwllum/core';
import { HttpProbeExecutorPlugin } from '../src/index.js';

test('built-in http_probe executor performs one bounded GET and never follows redirects', async () => {
  const seen: string[] = [];
  const largeBody = 'x'.repeat(80_000);
  const server = createServer((req, res) => {
    seen.push(req.url ?? '');
    if (req.url === '/redirect') {
      res.writeHead(302, { location: '/followed' });
      res.end('redirecting');
      return;
    }
    if (req.url === '/large') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(largeBody);
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/plain',
      'x-lab': 'yes',
      'set-cookie': 'session=secret',
    });
    res.end(`probe-ok:${req.url}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const ctx = new Context();
  try {
    await ctx.plugin(HttpProbeExecutorPlugin, { timeoutMs: 5_000, maxBodyBytes: 65_536 });
    const executor = ctx.get('screwExecutor') as ToolExecutor;
    const result = await executor.execute({
      taskId: 'task-probe',
      intentId: 'intent-probe',
      capability: 'http_probe',
      actionDigest: 'digest',
      params: { url: `http://127.0.0.1:${port}/hello?x=1` },
    });
    assert.equal(result.ok, true, result.error);
    const data = result.data as {
      status: number;
      body: string;
      headers: Record<string, string>;
      truncated: boolean;
    };
    assert.equal(data.status, 200);
    assert.equal(data.body, 'probe-ok:/hello?x=1');
    assert.equal(data.headers['x-lab'], 'yes');
    assert.equal(data.headers['set-cookie'], undefined);
    assert.equal(data.truncated, false);
    assert.deepEqual(seen, ['/hello?x=1']);

    const redirect = await executor.execute({
      taskId: 'task-probe',
      intentId: 'intent-probe',
      capability: 'http_probe',
      actionDigest: 'digest-redirect',
      params: { url: `http://127.0.0.1:${port}/redirect` },
    });
    assert.equal(redirect.ok, true, redirect.error);
    assert.equal((redirect.data as { status: number }).status, 302);
    assert.deepEqual(seen, ['/hello?x=1', '/redirect']);

    const large = await executor.execute({
      taskId: 'task-probe',
      intentId: 'intent-probe',
      capability: 'http_probe',
      actionDigest: 'digest-large',
      params: { url: `http://127.0.0.1:${port}/large` },
    });
    assert.equal(large.ok, true, large.error);
    const largeData = large.data as { body: string; truncated: boolean };
    assert.equal(Buffer.byteLength(largeData.body), 65_536);
    assert.equal(largeData.truncated, true);
  } finally {
    await ctx.fiber.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
