import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { parseChatArgs } from '../src/chat.js';

const cliEntry = fileURLToPath(new URL('../src/index.js', import.meta.url));

function runCli(
  args: string[],
  env: NodeJS.ProcessEnv = {},
  input?: string,
): ReturnType<typeof spawnSync> & { stdout: string; stderr: string } {
  return spawnSync(process.execPath, [cliEntry, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    ...(input === undefined ? {} : { input }),
  }) as ReturnType<typeof spawnSync> & { stdout: string; stderr: string };
}

test('chat argument parser covers continue, resume, json and budget overrides', () => {
  assert.deepEqual(parseChatArgs([]), { continue: false, json: false });
  const parsed = parseChatArgs([
    '--continue',
    '--json',
    '--max-total-turns',
    '30',
    '--max-total-tool-calls',
    '180',
    '--max-topups',
    '1',
  ]);
  assert.equal(parsed.continue, true);
  assert.equal(parsed.json, true);
  assert.deepEqual(parsed.budgetEnvelope, {
    maxTotalTurns: 30,
    maxTotalToolCalls: 180,
    maxTopups: 1,
  });
  assert.equal(parseChatArgs(['--continue', '--max-topups', '0']).budgetEnvelope?.maxTopups, 0);
  assert.equal(parseChatArgs(['--resume', 'session_123', '--json']).resume, 'session_123');
  assert.throws(() => parseChatArgs(['--continue', '--resume', 'session_123']), /cannot be combined/);
  assert.throws(() => parseChatArgs(['--resume']), /requires a session id/);
  assert.throws(() => parseChatArgs(['--resume', '--json']), /requires a session id/);
  assert.throws(() => parseChatArgs(['--max-topups', '-1']), /non-negative integer/);
  assert.throws(() => parseChatArgs(['--max-total-turns', '0']), /positive integer/);
  assert.throws(() => parseChatArgs(['--max-total-tool-calls', 'abc']), /non-negative integer/);
  assert.throws(() => parseChatArgs(['--unknown']), /unknown chat option/);
});

test('help lists screwllum chat without exposing a public operator command', () => {
  const help = execFileSync(process.execPath, [cliEntry, '--help'], { encoding: 'utf8' });
  assert.match(help, /screwllum chat \[--continue\]/);
  assert.match(help, /--max-total-turns N/);
  const chatHelp = execFileSync(process.execPath, [cliEntry, 'chat', '--help'], {
    encoding: 'utf8',
  });
  assert.match(chatHelp, /Screwllum chat/);
  assert.match(chatHelp, /You never need to type internal IDs/);
  assert.match(chatHelp, /--continue/);
  assert.doesNotMatch(help, /screwllum operator\b/);
});

test('screwllum chat auto-creates a session with no task and exits cleanly on /exit', () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-chat-'));
  try {
    const result = runCli(['chat'], { SCREWLLUM_HOME: home }, '/exit\n');
    assert.equal(result.status, 0, result.stderr);
    const match = result.stdout.match(/^(session_[a-f0-9]+) · Operator Pi ready$/m);
    assert.ok(match !== null, result.stdout);
    assert.equal(existsSync(join(home, 'screwllum.db')), true);
    const db = new DatabaseSync(join(home, 'screwllum.db'));
    try {
      const row = db
        .prepare('SELECT id, status, task_id, engagement_id FROM chat_sessions')
        .get() as { id: string; status: string; task_id: string | null; engagement_id: string | null } | undefined;
      assert.equal(row?.id, match[1]);
      assert.equal(row?.status, 'open');
      assert.equal(row?.task_id, null);
      assert.equal(row?.engagement_id, null);
      const count = db.prepare('SELECT COUNT(*) AS count FROM chat_messages').get() as {
        count: number;
      };
      assert.equal(count.count, 0);
    } finally {
      db.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('chat --json emits NDJSON session.created and --continue reuses the latest open session', () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-chat-json-'));
  try {
    const first = runCli(['chat', '--json'], { SCREWLLUM_HOME: home }, '/exit\n');
    assert.equal(first.status, 0, first.stderr);
    const lines = first.stdout.trim().split('\n');
    assert.equal(lines.length, 1);
    const created = JSON.parse(lines[0] ?? '{}') as {
      type: string;
      sessionId: string;
      status: string;
      taskId: string | null;
      resumed: boolean;
    };
    assert.equal(created.type, 'session.created');
    assert.match(created.sessionId, /^session_/);
    assert.equal(created.status, 'open');
    assert.equal(created.taskId, null);
    assert.equal(created.resumed, false);

    const continued = runCli(
      ['chat', '--continue', '--json'],
      { SCREWLLUM_HOME: home },
      '/exit\n',
    );
    assert.equal(continued.status, 0, continued.stderr);
    const resumed = JSON.parse(continued.stdout.trim().split('\n')[0] ?? '{}') as {
      type: string;
      sessionId: string;
      resumed: boolean;
    };
    assert.equal(resumed.type, 'session.created');
    assert.equal(resumed.sessionId, created.sessionId);
    assert.equal(resumed.resumed, true);

    const db = new DatabaseSync(join(home, 'screwllum.db'));
    try {
      const count = db.prepare('SELECT COUNT(*) AS count FROM chat_sessions').get() as {
        count: number;
      };
      assert.equal(count.count, 1);
    } finally {
      db.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('chat reports unknown resume sessions and invalid budget flags as command errors', () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-chat-errors-'));
  try {
    const missing = runCli(['chat', '--resume', 'session_missing'], { SCREWLLUM_HOME: home });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /Chat session not found/);
    const invalid = runCli(['chat', '--max-total-turns', '0'], { SCREWLLUM_HOME: home });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /positive integer/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
