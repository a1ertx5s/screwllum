import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cliEntry = fileURLToPath(new URL('../src/index.js', import.meta.url));

function runCli(args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync(process.execPath, [cliEntry, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('screwllum --help lists the M3 command surface', () => {
  const output = runCli(['--help']);
  assert.match(output, /screwllum doctor/);
  assert.match(output, /screwllum engagement create/);
  assert.match(output, /screwllum policy check/);
  assert.match(output, /screwllum task run/);
  assert.match(output, /--workers <n>/);
  assert.match(output, /screwllum approvals show\|approve\|deny/);
  assert.match(output, /screwllum finding list/);
  assert.match(output, /screwllum report <taskId>/);
  assert.match(output, /M3/);
});

test('screwllum doctor --json boots the Cordis composition with the real Pi plugin', () => {
  const output = runCli(['doctor', '--json']);
  const report = JSON.parse(output) as {
    ok: boolean;
    services: Record<string, boolean>;
    runtime: { runtime: string; available: boolean; version?: string };
  };
  assert.equal(report.ok, true);
  assert.equal(report.services.screwStore, true);
  assert.equal(report.services.screwPi, true);
  assert.equal(report.services.screwEngine, true);
  assert.equal(report.services.screwBudget, true);
  assert.equal(report.services.screwEngagement, true);
  assert.equal(report.services.screwPolicy, true);
  assert.equal(report.services.screwEvidence, true);
  assert.equal(report.services.screwFindings, true);
  assert.equal(report.services.screwApprovals, true);
  assert.equal(report.services.screwTools, true);
  assert.equal(report.runtime.runtime, 'pi');
  assert.equal(report.runtime.available, true);
  assert.equal(report.runtime.version, '1.11.0');
});

test('screwllum tui non-TTY shell reads the shared host overview', () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-'));
  try {
    const output = runCli(['tui'], { SCREWLLUM_HOME: home });
    assert.match(output, /Screwllum .* TUI shell \(M3\)/);
    assert.match(
      output,
      /Services: store=ok  budget=ok  engagement=ok  policy=ok  evidence=ok  findings=ok  approvals=ok  tools=ok  pi=ok  engine=ok/,
    );
    assert.match(output, /Pi runtime: pi 1\.11\.0 \(available\)/);
    assert.equal(existsSync(join(home, 'screwllum.db')), true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('M1 CLI creates persisted engagement/task, checks policy/budget, and enforces transitions', () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-m1-'));
  const work = mkdtempSync(join(tmpdir(), 'screwllum-cli-files-'));
  const env = { SCREWLLUM_HOME: home };
  const engagementFile = join(work, 'engagement.yaml');
  const taskFile = join(work, 'task.yaml');
  writeFileSync(
    engagementFile,
    [
      'name: CLI lab',
      'authorizationRef: AUTH-CLI-1',
      'allow:',
      '  - kind: domain',
      '    value: example.test',
      'deny:',
      '  - kind: host',
      '    value: admin.example.test',
      'ports: [443]',
      'allowedRisks: [passive, active]',
      'autoApproveRisks: [passive]',
      'allowedCapabilities: [http_probe]',
      'notBefore: "2026-01-01T00:00:00Z"',
      'notAfter: "2027-01-01T00:00:00Z"',
      'budget:',
      '  tokens: 1000',
      '  toolCalls: 20',
    ].join('\n'),
  );
  writeFileSync(
    taskFile,
    [
      'title: CLI verification',
      'description: End-to-end M1 check',
      'goals:',
      '  - text: Inventory the service',
      '  - text: Verify one finding',
    ].join('\n'),
  );
  try {
    const engagement = JSON.parse(
      runCli(['engagement', 'create', '--file', engagementFile, '--json'], env),
    ) as { id: string; status: string; scopeVersion: number };
    assert.equal(engagement.status, 'active');
    assert.equal(engagement.scopeVersion, 1);
    assert.deepEqual(
      JSON.parse(runCli(['approvals', 'list', '--json'], env)),
      [],
      'a fresh CLI host should expose the approvals command and empty DB',
    );

    const taskDetails = JSON.parse(
      runCli(
        [
          'task',
          'create',
          '--engagement',
          engagement.id,
          '--file',
          taskFile,
          '--json',
        ],
        env,
      ),
    ) as { task: { id: string; status: string }; goals: Array<{ text: string }> };
    assert.equal(taskDetails.task.status, 'draft');
    assert.deepEqual(
      taskDetails.goals.map((goal) => goal.text),
      ['Inventory the service', 'Verify one finding'],
    );
    const taskId = taskDetails.task.id;

    const allowed = JSON.parse(
      runCli(
        [
          'policy',
          'check',
          '--engagement',
          engagement.id,
          '--capability',
          'http_probe',
          '--risk',
          'passive',
          '--target',
          'app.example.test',
          '--port',
          '443',
          '--json',
        ],
        env,
      ),
    ) as { outcome: string };
    assert.equal(allowed.outcome, 'allow');

    const excluded = JSON.parse(
      runCli(
        [
          'policy',
          'check',
          '--engagement',
          engagement.id,
          '--capability',
          'http_probe',
          '--risk',
          'passive',
          '--target',
          'admin.example.test',
          '--port',
          '443',
          '--json',
        ],
        env,
      ),
    ) as { outcome: string; reasons: Array<{ code: string }> };
    assert.equal(excluded.outcome, 'deny');
    assert.ok(excluded.reasons.some((reason) => reason.code === 'TARGET_EXCLUDED'));

    const approval = JSON.parse(
      runCli(
        [
          'policy',
          'check',
          '--engagement',
          engagement.id,
          '--capability',
          'http_probe',
          '--risk',
          'active',
          '--target',
          'app.example.test',
          '--port',
          '443',
          '--json',
        ],
        env,
      ),
    ) as { outcome: string };
    assert.equal(approval.outcome, 'needs_approval');

    const budget = JSON.parse(
      runCli(['budget', 'show', taskId, '--json'], env),
    ) as Array<{ unit: string; limit: number; available: number }>;
    assert.deepEqual(
      budget.map((item) => [item.unit, item.limit, item.available]).sort(),
      [
        ['toolCalls', 20, 20],
        ['tokens', 1000, 1000],
      ].sort(),
    );

    const started = JSON.parse(runCli(['task', 'start', taskId, '--json'], env)) as {
      status: string;
    };
    assert.equal(started.status, 'active');
    assert.equal(
      (JSON.parse(runCli(['task', 'pause', taskId, '--json'], env)) as { status: string }).status,
      'paused',
    );
    const toppedUp = JSON.parse(
      runCli(
        ['budget', 'top-up', taskId, '--turns', '5', '--tool-calls', '2', '--json'],
        env,
      ),
    ) as {
      taskId: string;
      added: Record<string, number>;
      balances: Array<{ unit: string; limit: number; used: number; available: number }>;
    };
    assert.equal(toppedUp.taskId, taskId);
    assert.deepEqual(toppedUp.added, { turns: 5, toolCalls: 2 });
    const toppedBalances = new Map(
      toppedUp.balances.map((balance) => [balance.unit, balance]),
    );
    assert.equal(toppedBalances.get('turns')?.limit, 5);
    assert.equal(toppedBalances.get('turns')?.available, 5);
    assert.equal(toppedBalances.get('toolCalls')?.limit, 22);
    assert.equal(toppedBalances.get('toolCalls')?.used, 0);
    assert.equal(
      (JSON.parse(runCli(['task', 'resume', taskId, '--json'], env)) as { status: string }).status,
      'active',
    );
    assert.equal(
      (
        JSON.parse(
          runCli(['task', 'close', taskId, '--result', 'completed', '--json'], env),
        ) as { status: string }
      ).status,
      'completed',
    );

    const shown = JSON.parse(runCli(['task', 'show', taskId, '--json'], env)) as {
      task: { status: string };
      goals: unknown[];
    };
    assert.equal(shown.task.status, 'completed');
    assert.equal(shown.goals.length, 2);

    const invalid = spawnSync(process.execPath, [cliEntry, 'task', 'pause', taskId], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /Invalid Task transition/);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});
