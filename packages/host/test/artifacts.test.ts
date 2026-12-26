import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  ArtifactPlugin,
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  StorePlugin,
} from '../src/index.js';

const envelope = { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 };

test('artifacts are hashed, deduplicated per session, and attach to tasks for Worker staging', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-artifacts-'));
  const sourceDir = mkdtempSync(join(tmpdir(), 'screwllum-artifact-source-'));
  const sourcePath = join(sourceDir, 'flat_fsm.ppm');
  const content = Buffer.from('P6\n2 2\n255\n\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09\x0a\x0b');
  writeFileSync(sourcePath, content);
  const artifactDir = join(dir, 'artifacts');
  const ctx = new Context();
  try {
    await ctx.plugin(StorePlugin, { path: join(dir, 'db.sqlite') });
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(ChatSessionsPlugin);
    await ctx.plugin(ArtifactPlugin, { dir: artifactDir });

    const session = ctx.screwChatSessions.createSession({ budgetEnvelope: envelope });
    const artifact = ctx.screwArtifacts.attach(session.id, sourcePath);
    assert.match(artifact.id, /^artifact_/);
    assert.equal(artifact.sessionId, session.id);
    assert.equal(artifact.taskId, null);
    assert.equal(artifact.filename, 'flat_fsm.ppm');
    assert.equal(artifact.size, content.length);
    assert.equal(artifact.sha256, createHash('sha256').update(content).digest('hex'));
    assert.equal(artifact.storagePath, join(artifactDir, artifact.sha256));
    assert.deepEqual(readFileSync(artifact.storagePath), content);
    assert.equal(existsSync(artifact.storagePath), true);

    const duplicate = ctx.screwArtifacts.attach(session.id, sourcePath);
    assert.equal(duplicate.id, artifact.id);
    assert.equal(ctx.screwArtifacts.listSessionArtifacts(session.id).length, 1);

    const other = ctx.screwChatSessions.createSession({ budgetEnvelope: envelope });
    const otherArtifact = ctx.screwArtifacts.attach(other.id, sourcePath);
    assert.notEqual(otherArtifact.id, artifact.id);
    assert.equal(otherArtifact.storagePath, artifact.storagePath);
    assert.throws(
      () => ctx.screwArtifacts.attach(other.id, join(sourceDir, 'missing.bin')),
      /Cannot read attachment/,
    );

    const engagement = ctx.screwEngagement.createEngagement({
      name: 'Reverse artifact engagement',
      authorizationRef: 'self-declared://test',
      allow: [{ kind: 'host', value: 'local-artifact' }],
      allowedRisks: ['passive', 'active'],
      budget: { turns: 15, toolCalls: 70 },
    });
    const task = ctx.screwEngagement.createTask({
      engagementId: engagement.id,
      kind: 'reverse',
      title: 'Reverse flat_fsm.ppm',
      goals: [{ text: 'Decode the state machine' }],
    }).task;
    assert.equal(task.kind, 'reverse');
    ctx.screwChatSessions.bindEngagement(session.id, engagement.id);
    ctx.screwChatSessions.bindTask(session.id, engagement.id, task.id);
    assert.deepEqual(ctx.screwArtifacts.getTaskInputFiles(task.id), []);
    assert.throws(
      () => ctx.screwArtifacts.attachToTask(other.id, artifact.id, task.id),
      /does not belong/,
    );
    const attached = ctx.screwArtifacts.attachToTask(session.id, artifact.id, task.id);
    assert.equal(attached.taskId, task.id);
    assert.deepEqual(ctx.screwArtifacts.getTaskInputFiles(task.id), [
      { name: 'flat_fsm.ppm', path: artifact.storagePath },
    ]);
    assert.equal(ctx.screwArtifacts.listTaskArtifacts(task.id).length, 1);
    assert.equal(ctx.screwArtifacts.getArtifact(artifact.id)?.taskId, task.id);
    const reimported = ctx.screwArtifacts.attach(session.id, sourcePath);
    assert.notEqual(reimported.id, artifact.id);
    assert.equal(reimported.taskId, null);
    assert.equal(reimported.storagePath, artifact.storagePath);
    assert.equal(ctx.screwArtifacts.listSessionArtifacts(session.id).length, 2);
  } finally {
    await ctx.fiber.dispose();
    rmSync(dir, { recursive: true, force: true });
    rmSync(sourceDir, { recursive: true, force: true });
  }
});
