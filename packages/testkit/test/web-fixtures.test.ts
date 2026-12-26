import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import {
  createTempWorkspace,
  parseSseFrames,
  readSseFrames,
  startHttpFixture,
  withTempWorkspace,
} from '../src/index.js';

test('temporary workspace and loopback HTTP fixtures are isolated and disposable', async () => {
  const first = createTempWorkspace();
  const second = createTempWorkspace();
  assert.notEqual(first.dir, second.dir);
  writeFileSync(first.path('probe.txt'), 'first');
  writeFileSync(second.path('probe.txt'), 'second');
  assert.equal(first.path('probe.txt').startsWith(first.dir), true);
  first.cleanup();
  assert.equal(existsSync(first.dir), false);
  assert.equal(existsSync(second.path('probe.txt')), true);
  second.cleanup();

  await withTempWorkspace(async (workspace) => {
    assert.equal(existsSync(workspace.dir), true);
  });

  const http = await startHttpFixture((request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ path: request.url }));
  });
  try {
    const response = await fetch(http.url + '/api/probe');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { path: '/api/probe' });
  } finally {
    await http.close();
  }
});

test('SSE fixtures preserve comments, multiline data, and frames split across chunks', async () => {
  const frames = parseSseFrames(
    ': keepalive\r\n\r\nid: evt-1\r\nevent: message.created\r\ndata: line one\r\ndata: line two\r\n\r\n',
  );
  assert.deepEqual(frames, [
    { comments: ['keepalive'] },
    {
      comments: [],
      id: 'evt-1',
      event: 'message.created',
      data: 'line one\nline two',
    },
  ]);

  async function* chunks(): AsyncGenerator<Uint8Array> {
    const encoder = new TextEncoder();
    yield encoder.encode('id: evt-2\r\nevent: assistant.delta\r\ndata: {"text":');
    yield encoder.encode('"hello"}\r\n\r\n: keepalive\r\n\r\nid: evt-3\r\ndata: tail');
  }
  const live: unknown[] = [];
  for await (const frame of readSseFrames(chunks())) live.push(frame);
  assert.deepEqual(live, [
    {
      comments: [],
      id: 'evt-2',
      event: 'assistant.delta',
      data: '{"text":"hello"}',
    },
    { comments: ['keepalive'] },
    { comments: [], id: 'evt-3', data: 'tail' },
  ]);
});
