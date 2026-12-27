import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWebServer } from '../src/index.js';

test('non-loopback Web binding requires the explicit container flag', async () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-server-bind-'));
  try {
    await assert.rejects(
      startWebServer({ home, host: '0.0.0.0', port: 0 }),
      /only supports loopback hosts/,
    );

    const server = await startWebServer({
      home,
      host: '0.0.0.0',
      port: 0,
      allowNonLoopback: true,
    });
    try {
      const probe = new URL('/api/setup/status', server.url);
      probe.hostname = '127.0.0.1';
      const response = await fetch(probe);
      assert.equal(response.status, 200);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
