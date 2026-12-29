import { randomUUID } from 'node:crypto';
import {
  closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { WebApplicationError } from './web-errors.js';

function configError(busy = false): WebApplicationError {
  return new WebApplicationError(
    503,
    busy ? 'MODEL_CONFIG_BUSY' : 'MODEL_CONFIG_IO',
    busy ? '模型配置文件被占用或无法替换' : '无法读取或写入模型配置，请检查目录权限和文件格式',
    { retryable: true },
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// The settings transaction is synchronous. Cap the wait for a Windows sharing
// violation at 70 ms per operation, and do not retry permanent I/O failures.
function withSharingRetry<T>(platform: NodeJS.Platform, operation: () => T): T {
  if (platform !== 'win32') return operation();
  const delays = [10, 20, 40];
  for (let attempt = 0; ; attempt++) {
    try {
      return operation();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(code ?? '')) throw error;
      if (attempt >= delays.length) throw configError(true);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delays[attempt]);
    }
  }
}

// PowerShell may have written a UTF-8 BOM. Only a missing file is a fresh config.
// Never discard existing keys when a file cannot be read or parsed.
export function readModelConfig(path: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = withSharingRetry(process.platform, () => readFileSync(path, 'utf8'));
  } catch (error) {
    if (error instanceof WebApplicationError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { providers: {} };
    throw configError();
  }
  try {
    const doc = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (isObject(doc) && (doc.providers === undefined || isObject(doc.providers))) return doc;
  } catch {
    // JSON parser errors can contain fragments of a credential.
  }
  throw configError();
}

// Never remove the destination to work around a lock.
export function writeModelConfig(
  path: string,
  doc: Record<string, unknown>,
  platform = process.platform,
  rename = renameSync,
): void {
  const temporary = `${path}.${randomUUID()}.tmp`;
  let created = false;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const fd = openSync(temporary, 'wx', 0o600);
    created = true;
    try {
      writeFileSync(fd, JSON.stringify(doc, null, 2));
    } finally {
      closeSync(fd);
    }
    withSharingRetry(platform, () => rename(temporary, path));
    created = false;
  } catch (error) {
    if (error instanceof WebApplicationError) throw error;
    throw configError();
  } finally {
    if (created) {
      try { withSharingRetry(platform, () => unlinkSync(temporary)); } catch { /* preserve the original failure */ }
    }
  }
}
