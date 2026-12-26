import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { StorePlugin } from '../src/index.js';

test('screwStore runs migrations and persists activity across a reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-store-'));
  const dbPath = join(dir, 'nested', 'activity.db');
  try {
    const first = new Context();
    await first.plugin(StorePlugin, { path: dbPath });
    const inserted = first.screwStore.appendActivity({
      kind: 'test',
      actor: 'unit',
      taskId: 'task-1',
      message: 'persist me',
      data: { count: 1 },
    });
    assert.equal(inserted.id, 1);
    assert.equal(first.screwStore.countActivity(), 1);
    await first.fiber.dispose();

    const second = new Context();
    await second.plugin(StorePlugin, { path: dbPath });
    const rows = second.screwStore.listActivity(10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.message, 'persist me');
    assert.equal(rows[0]?.taskId, 'task-1');
    assert.deepEqual(rows[0]?.data, { count: 1 });
    const store = second.screwStore;
    await second.fiber.dispose();
    assert.throws(() => store.listActivity(), /closed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
