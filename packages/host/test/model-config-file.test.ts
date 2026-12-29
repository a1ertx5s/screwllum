import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readModelConfig, writeModelConfig } from '../src/model-config-file.js';
import { WebApplicationError } from '../src/web-errors.js';

function workspace(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), '模型 配置-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const dir = join(root, '用户 甲', 'pi');
  const file = join(dir, 'models.json');
  return { dir, file };
}

test('Chinese profile paths, UTF-8 BOM and transient Windows sharing errors', (t) => {
  const { file, dir } = workspace(t);
  assert.deepEqual(readModelConfig(file), { providers: {} });
  writeModelConfig(file, { providers: {} });
  writeFileSync(file, '\uFEFF{"providers":{},"extra":"保留"}');
  const old = readModelConfig(file);
  assert.equal(old.extra, '保留');
  const codes = ['EPERM', 'EBUSY', 'EACCES'];
  let attempts = 0;
  writeModelConfig(file, { ...old, next: 1 }, 'win32', (source, dest) => {
    attempts++;
    const code = codes.shift();
    if (code) throw Object.assign(new Error('locked'), { code });
    renameSync(source, dest);
  });
  assert.equal(attempts, 4);
  assert.equal(readModelConfig(file).next, 1);
  assert.deepEqual(readdirSync(dir), ['models.json']);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('failed model replacement preserves the old file and removes the temporary one', (t) => {
  const { file, dir } = workspace(t);
  writeModelConfig(file, { providers: {}, extra: 'original' });
  const before = readFileSync(file);
  for (const code of ['EBUSY', 'ENOSPC']) {
    let attempts = 0;
    assert.throws(() => writeModelConfig(file, { key: 'fixture-value' }, 'win32', () => {
      attempts++;
      throw Object.assign(new Error('fixture-value'), { code });
    }), (error) => {
      assert(error instanceof WebApplicationError);
      assert.equal(error.statusCode, 503);
      assert.equal(error.code, code === 'EBUSY' ? 'MODEL_CONFIG_BUSY' : 'MODEL_CONFIG_IO');
      assert(!error.message.includes('fixture-value'));
      return true;
    });
    assert.equal(attempts, code === 'EBUSY' ? 4 : 1);
    assert.deepEqual(readFileSync(file), before);
    assert.deepEqual(readdirSync(dir), ['models.json']);
  }
});
