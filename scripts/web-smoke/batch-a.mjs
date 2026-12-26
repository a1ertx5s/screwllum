#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContract } from '../../packages/web-api/dist/src/index.js';
import { parseSseFrames } from '../../packages/testkit/dist/src/index.js';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '../..');
const serverEntry = join(repoRoot, 'apps/server/dist/src/index.js');

function usage() {
  console.log(`Usage: node scripts/web-smoke/batch-a.mjs [--base-url URL] [--home DIR] [--keep]

Without --base-url, starts the compiled server on 127.0.0.1 with a fresh temporary home.
Run "pnpm run build" first. --keep preserves the temporary home for inspection.`);
}

const args = process.argv.slice(2);
let baseUrl;
let home;
let keep = false;
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--base-url') baseUrl = args[++index];
  else if (arg === '--home') home = args[++index];
  else if (arg === '--keep') keep = true;
  else if (arg === '--help' || arg === '-h') {
    usage();
    process.exit(0);
  } else {
    throw new Error(`Unknown argument: ${arg}`);
  }
}
if (baseUrl !== undefined) baseUrl = baseUrl.replace(/\/$/, '');
const ownsServer = baseUrl === undefined;
let tempHome;
let child;
let childExit;

function waitForExit(proc, timeoutMs) {
  return Promise.race([
    childExit ?? new Promise((resolveExit) => proc.once('exit', (code, signal) => resolveExit({ code, signal }))),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), timeoutMs)),
  ]);
}

async function startOwnedServer() {
  if (!existsSync(serverEntry)) {
    throw new Error(`Missing ${serverEntry}. Run "pnpm run build" first.`);
  }
  tempHome = home === undefined ? mkdtempSync(join(tmpdir(), 'screwllum-batch-a-')) : resolve(home);
  const proc = spawn(
    process.execPath,
    [serverEntry, '--home', tempHome, '--port', '0'],
    { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'], env: process.env },
  );
  child = proc;
  childExit = new Promise((resolveExit) => {
    proc.once('exit', (code, signal) => resolveExit({ code, signal }));
  });
  let stdout = '';
  let stderr = '';
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const url = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Server did not announce its URL in 20s.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 20_000);
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      stdout += chunk;
      const match = stdout.match(/listening on (http:\/\/[^\s]+)/);
      if (match !== null) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    });
    proc.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`Server exited before becoming ready (code=${code}, signal=${signal}).\n${stderr}`));
    });
  });
  return url;
}

async function stopOwnedServer() {
  if (child === undefined || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const exited = await waitForExit(child, 5_000);
  if (exited === 'timeout') {
    child.kill('SIGKILL');
    await waitForExit(child, 2_000);
  }
}

function expectHeader(response, name) {
  const value = response.headers.get(name);
  assert.ok(value !== null && value.length > 0, `missing ${name}`);
  return value;
}

function assertSuccessHeaders(response) {
  const requestId = expectHeader(response, 'x-request-id');
  assert.match(requestId, /^req_[0-9a-f]{16}$/);
  const cursor = expectHeader(response, 'x-event-cursor');
  assert.match(cursor, /^evt-[0-9a-f]{12}-\d+$/, `invalid response cursor: ${cursor}`);
  const syncedAt = expectHeader(response, 'x-synced-at');
  assert.match(syncedAt, /Z$/);
  assert.ok(Number.isFinite(Date.parse(syncedAt)));
  return { requestId, cursor, syncedAt };
}

async function getJson(base, path) {
  const response = await fetch(base + path);
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${path} did not return JSON (${response.status}): ${text.slice(0, 300)}`);
  }
  assert.equal(response.status, 200, `${path} status ${response.status}: ${text.slice(0, 500)}`);
  return { response, body };
}

async function main() {
  const { document, validator } = loadContract(join(repoRoot, 'docs/plans/frontend/api/openapi.yaml'));
  assert.equal(document.info.version, '0.3.0-mvp.1');
  console.log(`PASS contract ${document.info.version} loaded`);

  const actualBase = ownsServer ? await startOwnedServer() : baseUrl;
  console.log(`PASS target ${actualBase}`);
  {
    const dashboard = await getJson(actualBase, '/api/dashboard');
    assert.equal(validator.validateSchema('Dashboard', dashboard.body).valid, true);
    assertSuccessHeaders(dashboard.response);
    assert.ok(Array.isArray(dashboard.body.recentTasks));
    assert.ok(Array.isArray(dashboard.body.recentSessions));
    console.log('PASS DSH-01 GET /api/dashboard');

    const settings = await getJson(actualBase, '/api/settings');
    assert.equal(validator.validateSchema('Settings', settings.body).valid, true);
    assertSuccessHeaders(settings.response);
    assert.deepEqual(settings.body.defaults, { workers: 3, turns: 15, calls: 70 });
    assert.equal(JSON.stringify(settings.body).includes('apiKey'), false);
    console.log('PASS SET-01 GET /api/settings');

    const notifications = await getJson(actualBase, '/api/notifications');
    assert.equal(validator.validateSchema('NotificationPage', notifications.body).valid, true);
    assertSuccessHeaders(notifications.response);
    console.log('PASS NTF-01 GET /api/notifications');

    const sessions = await getJson(actualBase, '/api/sessions?limit=20');
    assert.equal(validator.validateSchema('SessionPage', sessions.body).valid, true);
    assertSuccessHeaders(sessions.response);
    console.log('PASS SES-01 GET /api/sessions');

    const bad = await fetch(actualBase + '/api/notifications?limit=0');
    assert.equal(bad.status, 400);
    const problem = await bad.json();
    assert.equal(validator.validateSchema('Problem', problem).valid, true);
    assert.equal(problem.code, 'BAD_REQUEST');
    assert.equal(problem.requestId, expectHeader(bad, 'x-request-id'));
    console.log('PASS Problem validation (bad limit -> 400)');

    const sseAbort = new AbortController();
    const sse = await fetch(actualBase + '/api/events', {
      headers: { Accept: 'text/event-stream' },
      signal: sseAbort.signal,
    });
    assert.equal(sse.status, 200);
    assert.match(expectHeader(sse, 'content-type'), /^text\/event-stream/);
    assert.match(expectHeader(sse, 'x-request-id'), /^req_/);
    await sse.body?.cancel();
    sseAbort.abort();
    console.log('PASS SSE-01 handshake');

    const resetResponse = await fetch(actualBase + '/api/events?after=smoke-invalid-cursor');
    assert.equal(resetResponse.status, 200);
    assert.match(expectHeader(resetResponse, 'content-type'), /^text\/event-stream/);
    const frames = parseSseFrames(await resetResponse.text());
    assert.equal(frames.length, 1);
    assert.equal(frames[0]?.event, 'stream.reset');
    const reset = JSON.parse(String(frames[0]?.data));
    assert.equal(validator.validateSchema('EventEnvelope', reset).valid, true);
    assert.deepEqual(reset.payload, { reason: 'unknown' });
    assert.equal(frames[0]?.id, reset.eventId);
    console.log('PASS SSE-01 unknown cursor -> stream.reset and close');

    console.log(`BATCH A SMOKE PASS (${actualBase})`);
  }
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  exitCode = 1;
  console.error(`BATCH A SMOKE FAIL: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
} finally {
  try {
    await stopOwnedServer();
  } catch (error) {
    exitCode = 1;
    console.error(`Server cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (ownsServer && tempHome !== undefined && home === undefined && !keep && existsSync(tempHome)) {
    rmSync(tempHome, { recursive: true, force: true });
  } else if (ownsServer && tempHome !== undefined && !keep && home !== undefined) {
    console.log(`Temporary home kept because it was explicitly supplied: ${tempHome}`);
  }
}
process.exit(exitCode);
