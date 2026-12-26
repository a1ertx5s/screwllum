#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContract } from '../../packages/web-api/dist/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const serverEntry = join(repoRoot, 'apps/server/dist/src/index.js');
const args = process.argv.slice(2);
let baseUrl;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--base-url') baseUrl = args[++i];
  else if (args[i] === '--help' || args[i] === '-h') {
    console.log('Usage: node scripts/web-smoke/batch-b.mjs [--base-url URL]');
    process.exit(0);
  } else throw new Error(`Unknown argument: ${args[i]}`);
}

function shanghaiDay(offset) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = new Date(`${map.year}-${map.month}-${map.day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function main() {
  if (!existsSync(serverEntry)) throw new Error('Run "pnpm run build" first');
  const { validator } = loadContract(join(repoRoot, 'docs/plans/frontend/api/openapi.yaml'));
  const check = (name, body) => {
    const result = validator.validateSchema(name, body);
    if (!result.valid) {
      throw new Error(`${name} schema failed: ${JSON.stringify(result.errors.slice(0, 5))}`);
    }
  };
  const ownsServer = baseUrl === undefined;
  let home;
  let child;
  if (ownsServer) {
    home = mkdtempSync(join(tmpdir(), 'screwllum-batch-b-'));
    mkdirSync(join(home, 'pi'), { recursive: true });
    writeFileSync(join(home, 'pi', 'models.json'), JSON.stringify({
      providers: {
        'local-gateway': {
          baseUrl: 'http://127.0.0.1:3425/v1',
          api: 'openai-completions',
          apiKey: 'smoke-only-not-a-real-key',
          models: [{ id: 'auto/deepseek-v4.1-flash', name: 'DeepSeek Local' }],
        },
      },
    }));
    child = spawn(process.execPath, [
      serverEntry, '--home', home, '--port', '0',
      '--model', 'local-gateway/auto/deepseek-v4.1-flash',
    ], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let out = '';
    let err = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text) => { err += text; });
    baseUrl = await new Promise((resolveUrl, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server startup timeout\n${out}\n${err}`)), 20_000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (text) => {
        out += text;
        const match = out.match(/listening on (http:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolveUrl(match[1]);
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited early (${code})\n${err}`));
      });
    });
    console.log(`PASS target ${baseUrl}`);
  }
  const run = Date.now().toString(36);
  const jsonHeaders = (key) => ({
    'content-type': 'application/json',
    ...(key === undefined ? {} : { 'idempotency-key': `${run}-${key}` }),
  });
  const call = async (path, init, schema, expected = 200) => {
    const response = await fetch(baseUrl + path, init);
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { throw new Error(`${path}: non-JSON ${response.status} ${text.slice(0, 300)}`); }
    assert.equal(response.status, expected, `${path}: ${response.status} ${text.slice(0, 400)}`);
    if (schema) check(schema, body);
    return body;
  };

  try {
    const session = await call('/api/sessions', {
      method: 'POST', headers: jsonHeaders('session'), body: '{}',
    }, 'Session', 201);
    await call('/api/sessions', {
      method: 'POST', headers: jsonHeaders('session'), body: '{}',
    }, 'Session', 201);
    const sessionId = session.sessionId;
    console.log('PASS SES-02 create + idempotent replay');

    const engagement = await call('/api/engagements', {
      method: 'POST', headers: jsonHeaders('engagement'),
      body: JSON.stringify({
        name: 'Batch B 复核', owner: '文档组', scope: '已归档文档集合',
        exclusions: ['未发布资料'], validFrom: shanghaiDay(-10), validTo: shanghaiDay(10),
        policy: 'confirm_write', target: 'https://docs.example.test/archive',
      }),
    }, 'Engagement', 201);
    console.log('PASS ENG-02 create engagement');

    const form = new FormData();
    form.append('file', new Blob(['# Batch B 复核\n归档记录 OK'], { type: 'text/markdown' }), 'review.md');
    const attachment = await call(`/api/sessions/${sessionId}/attachments`, {
      method: 'POST', headers: { 'idempotency-key': `${run}-upload` }, body: form,
    }, 'Attachment', 201);
    const preview = await call(
      `/api/sessions/${sessionId}/attachments/${attachment.attachmentId}/preview`,
      {}, 'Preview',
    );
    assert.equal(preview.state, 'ready');
    await call(`/api/sessions/${sessionId}/attachments`, {}, 'AttachmentPage');
    console.log('PASS SES-11 upload, SES-10 list, SES-12 preview');

    const options = await call('/api/tasks/create-options', {}, 'CreateOptions');
    const detail = await call('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({
        clientRequestId: `${run}-task`, sessionId, attachmentIds: [attachment.attachmentId],
        name: '文档站基线复核', objective: '核对文档清单，整理已归档记录的差异。',
        kind: 'general', engagementId: engagement.engagementId,
        engagementVersion: engagement.version, defaultsVersion: options.defaults.defaultsVersion,
        overrides: { budget: { workers: 2, turns: 20, calls: 80 } },
      }),
    }, 'TaskDetail', 201);
    assert.deepEqual(detail.config.budget, { workers: 2, turns: 20, calls: 80 });
    await call('/api/tasks', {}, 'TaskPage');
    await call(`/api/tasks/${detail.task.taskId}`, {}, 'TaskDetail');
    const creation = await call(`/api/task-requests/${detail.clientRequestId}`, {}, 'CreationStatus');
    assert.equal(creation.status, 'created');
    await call(`/api/sessions/${sessionId}`, {}, 'SessionDetail');
    console.log('PASS TSK-02 options, TSK-03 create, TSK-01 list, TSK-05 detail, TSK-04 request, SES-03 detail');
    console.log(`BATCH B SMOKE PASS (${baseUrl})`);
  } finally {
    if (ownsServer && child !== undefined) {
      if (child.exitCode === null) child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolveExit) => child.once('exit', resolveExit)),
        new Promise((resolveTimeout) => setTimeout(resolveTimeout, 5000)),
      ]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    if (ownsServer && home !== undefined) rmSync(home, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`BATCH B SMOKE FAIL: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
