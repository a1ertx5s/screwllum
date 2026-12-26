import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  assert.deepEqual(parseChatArgs([]), { continue: false, json: false, files: [] });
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
  assert.deepEqual(parseChatArgs(['--file', 'a.bin', '--file', 'b.bin']).files, ['a.bin', 'b.bin']);
  assert.deepEqual(parseChatArgs(['--supervised']).policy, {
    approvalMode: 'human',
    loopMode: 'single',
  });
  assert.deepEqual(
    parseChatArgs(['--self-approve', '--autonomous', '--max-loop-iterations', '4']).policy,
    { approvalMode: 'self-approve', loopMode: 'autonomous', maxLoopIterations: 4 },
  );
  assert.throws(() => parseChatArgs(['--continue', '--resume', 'session_123']), /cannot be combined/);
  assert.throws(() => parseChatArgs(['--resume']), /requires a session id/);
  assert.throws(() => parseChatArgs(['--file']), /requires a path/);
  assert.throws(() => parseChatArgs(['--resume', '--json']), /requires a session id/);
  assert.throws(() => parseChatArgs(['--max-topups', '-1']), /non-negative integer/);
  assert.throws(() => parseChatArgs(['--max-total-turns', '0']), /positive integer/);
  assert.throws(() => parseChatArgs(['--max-total-tool-calls', 'abc']), /non-negative integer/);
  assert.throws(() => parseChatArgs(['--supervised', '--self-approve']), /conflicts/);
  assert.throws(() => parseChatArgs(['--supervised', '--autonomous']), /conflicts/);
  assert.throws(() => parseChatArgs(['--max-loop-iterations', '0']), /between 1 and 100/);
  assert.throws(() => parseChatArgs(['--max-loop-iterations', '101']), /between 1 and 100/);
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
  assert.match(chatHelp, /--self-approve/);
  assert.match(chatHelp, /--supervised/);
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
        .prepare(
          `SELECT id, status, task_id, engagement_id, approval_mode, loop_mode,
                  max_loop_iterations FROM chat_sessions`,
        )
        .get() as
        | {
            id: string;
            status: string;
            task_id: string | null;
            engagement_id: string | null;
            approval_mode: string;
            loop_mode: string;
            max_loop_iterations: number;
          }
        | undefined;
      assert.equal(row?.id, match[1]);
      assert.equal(row?.status, 'open');
      assert.equal(row?.task_id, null);
      assert.equal(row?.engagement_id, null);
      assert.equal(row?.approval_mode, 'self-approve');
      assert.equal(row?.loop_mode, 'autonomous');
      assert.equal(row?.max_loop_iterations, 8);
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
      approvalMode: string;
      loopMode: string;
      maxLoopIterations: number;
    };
    assert.equal(created.type, 'session.created');
    assert.match(created.sessionId, /^session_/);
    assert.equal(created.status, 'open');
    assert.equal(created.taskId, null);
    assert.equal(created.resumed, false);
    assert.equal(created.approvalMode, 'self-approve');
    assert.equal(created.loopMode, 'autonomous');
    assert.equal(created.maxLoopIterations, 8);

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

test('chat policy flags configure supervised sessions and can be overridden on resume', () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-chat-policy-'));
  try {
    const supervised = runCli(
      ['chat', '--supervised', '--json'],
      { SCREWLLUM_HOME: home },
      '/exit\n',
    );
    assert.equal(supervised.status, 0, supervised.stderr);
    const created = JSON.parse(supervised.stdout.trim().split('\n')[0] ?? '{}') as {
      type: string;
      sessionId: string;
      approvalMode: string;
      loopMode: string;
      maxLoopIterations: number;
    };
    assert.equal(created.type, 'session.created');
    assert.equal(created.approvalMode, 'human');
    assert.equal(created.loopMode, 'single');
    assert.equal(created.maxLoopIterations, 8);

    const overridden = runCli(
      [
        'chat',
        '--continue',
        '--self-approve',
        '--autonomous',
        '--max-loop-iterations',
        '3',
        '--json',
      ],
      { SCREWLLUM_HOME: home },
      '/exit\n',
    );
    assert.equal(overridden.status, 0, overridden.stderr);
    const resumed = JSON.parse(overridden.stdout.trim().split('\n')[0] ?? '{}') as {
      type: string;
      sessionId: string;
      resumed: boolean;
      approvalMode: string;
      loopMode: string;
      maxLoopIterations: number;
    };
    assert.equal(resumed.type, 'session.created');
    assert.equal(resumed.sessionId, created.sessionId);
    assert.equal(resumed.resumed, true);
    assert.equal(resumed.approvalMode, 'self-approve');
    assert.equal(resumed.loopMode, 'autonomous');
    assert.equal(resumed.maxLoopIterations, 3);

    const db = new DatabaseSync(join(home, 'screwllum.db'));
    try {
      const row = db
        .prepare(
          'SELECT approval_mode, loop_mode, max_loop_iterations FROM chat_sessions WHERE id = ?',
        )
        .get(created.sessionId) as {
        approval_mode: string;
        loop_mode: string;
        max_loop_iterations: number;
      };
      assert.equal(row.approval_mode, 'self-approve');
      assert.equal(row.loop_mode, 'autonomous');
      assert.equal(row.max_loop_iterations, 3);
    } finally {
      db.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('chat --file and /attach store session artifacts and /tasks lists tasks', () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-chat-files-'));
  const work = mkdtempSync(join(tmpdir(), 'screwllum-cli-chat-files-work-'));
  try {
    const first = join(work, 'flat_fsm.ppm');
    const second = join(work, 'second.bin');
    writeFileSync(first, 'P6\n1 1\n255\nabc');
    writeFileSync(second, 'another artifact');
    const started = runCli(
      ['chat', '--json', '--file', first],
      { SCREWLLUM_HOME: home },
      '/exit\n',
    );
    assert.equal(started.status, 0, started.stderr);
    const created = JSON.parse(started.stdout.trim().split('\n')[0] ?? '{}') as {
      sessionId: string;
    };
    const db = new DatabaseSync(join(home, 'screwllum.db'));
    try {
      const rows = db
        .prepare('SELECT id, session_id, filename, size FROM artifacts ORDER BY rowid')
        .all() as Array<{ id: string; session_id: string; filename: string; size: number }>;
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.session_id, created.sessionId);
      assert.equal(rows[0]?.filename, 'flat_fsm.ppm');
      assert.equal(rows[0]?.size, 14);
    } finally {
      db.close();
    }
    const continued = runCli(
      ['chat', '--continue', '--json'],
      { SCREWLLUM_HOME: home },
      `/attach ${second}\n/tasks\n/exit\n`,
    );
    assert.equal(continued.status, 0, continued.stderr);
    const events = continued.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; filename?: string; tasks?: unknown[] });
    assert.ok(events.some((event) => event.type === 'artifact.attached' && event.filename === 'second.bin'));
    assert.ok(events.some((event) => event.type === 'task.list' && Array.isArray(event.tasks) && event.tasks.length === 0));
    const check = new DatabaseSync(join(home, 'screwllum.db'));
    try {
      const count = check.prepare('SELECT COUNT(*) AS count FROM artifacts').get() as {
        count: number;
      };
      assert.equal(count.count, 2);
    } finally {
      check.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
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
