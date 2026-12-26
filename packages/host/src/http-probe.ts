import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type {
  ToolExecutionRequest,
  ToolExecutionResult,
  ToolExecutor,
} from '@screwllum/core';
import type {} from './contracts.js';

export interface HttpProbeExecutorPluginConfig {
  timeoutMs: number;
  maxBodyBytes: number;
}

export const HttpProbeExecutorPluginConfigSchema = Schema.object({
  timeoutMs: Schema.number().default(12_000),
  maxBodyBytes: Schema.number().default(65_536),
});

interface ProbePayload {
  ok?: boolean;
  error?: string;
  data?: unknown;
}

const childPath = fileURLToPath(new URL('./http-probe-child.js', import.meta.url));
const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const probeFlags = [
  ...(process.allowedNodeEnvironmentFlags.has('--permission') &&
  process.allowedNodeEnvironmentFlags.has('--allow-net') &&
  process.allowedNodeEnvironmentFlags.has('--allow-fs-read')
    ? ['--permission', '--allow-net', `--allow-fs-read=${packageRoot}`]
    : []),
  '--no-warnings',
  '--max-old-space-size=128',
];

/**
 * Built-in bounded read-only HTTP probe.
 *
 * This is a capability-narrowed tool, not an OS container sandbox: the host
 * policy decides whether the URL may be read; this executor runs the request in
 * a small Node child with no useful environment, no shell, no writable files
 * and Node's permission model when available. It performs one GET, never
 * follows redirects, bounds response size/time and removes set-cookie headers.
 */
export class HttpProbeExecutor extends Service implements ToolExecutor {
  constructor(
    ctx: Context,
    private readonly config: HttpProbeExecutorPluginConfig,
  ) {
    super(ctx, 'screwExecutor');
  }

  async execute(
    request: ToolExecutionRequest,
    options: { signal?: AbortSignal } = {},
  ): Promise<ToolExecutionResult> {
    if (request.capability !== 'http_probe') {
      return { ok: false, error: `Built-in executor does not implement "${request.capability}"` };
    }
    const rawUrl = request.params.url;
    if (typeof rawUrl !== 'string' || rawUrl.length > 2_048) {
      return { ok: false, error: 'http_probe requires a bounded url string' };
    }
    let target: URL;
    try {
      target = new URL(rawUrl);
    } catch {
      return { ok: false, error: 'Invalid URL' };
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// URLs are supported' };
    }
    if (target.username !== '' || target.password !== '') {
      return { ok: false, error: 'Credentials in URLs are not allowed' };
    }
    if (options.signal?.aborted === true) {
      return { ok: false, error: 'Tool execution aborted' };
    }

    return new Promise<ToolExecutionResult>((resolve) => {
      let settled = false;
      let timedOut = false;
      let aborted = false;
      let stdout = '';
      let stderr = '';
      const child = spawn(process.execPath, [...probeFlags, childPath], {
        cwd: tmpdir(),
        env: { NODE_ENV: 'production' },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout = (stdout + chunk).slice(-4_000_000);
        if (stdout.length >= 4_000_000) child.kill('SIGKILL');
      });
      child.stderr.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-4_000);
      });

      const settle = (result: ToolExecutionResult): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        resolve(result);
      };
      const onAbort = (): void => {
        aborted = true;
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, Math.max(1_000, Math.min(this.config.timeoutMs, 30_000)) + 1_500);
      options.signal?.addEventListener('abort', onAbort, { once: true });

      child.on('error', (error) => {
        settle({ ok: false, error: `http_probe process error: ${error.message}` });
      });
      child.on('close', (code, signal) => {
        if (aborted) {
          settle({ ok: false, error: 'Tool execution aborted' });
          return;
        }
        if (timedOut) {
          settle({ ok: false, error: 'http_probe timed out' });
          return;
        }
        const line = stdout.trim().split('\n').filter(Boolean).pop();
        if (line === undefined) {
          const detail = stderr.trim().slice(-400);
          settle({
            ok: false,
            error: `http_probe returned no output (exit ${code ?? signal ?? 'unknown'})${detail === '' ? '' : `: ${detail}`}`,
          });
          return;
        }
        let payload: ProbePayload;
        try {
          payload = JSON.parse(line) as ProbePayload;
        } catch {
          settle({ ok: false, error: 'http_probe returned non-JSON output' });
          return;
        }
        if (payload.ok === true) {
          settle({ ok: true, data: (payload.data ?? null) as ToolExecutionResult['data'] });
        } else {
          settle({
            ok: false,
            error: typeof payload.error === 'string' ? payload.error : 'http_probe failed',
          });
        }
      });

      child.stdin.end(
        JSON.stringify({
          url: target.href,
          timeoutMs: Math.max(1_000, Math.min(this.config.timeoutMs, 30_000)),
          maxBodyBytes: Math.max(1_024, Math.min(this.config.maxBodyBytes, 262_144)),
        }),
      );
    });
  }
}

export const HttpProbeExecutorPlugin: Plugin.Object<HttpProbeExecutorPluginConfig> = {
  name: 'screw-executor-http-probe',
  Config:
    HttpProbeExecutorPluginConfigSchema as unknown as Plugin.Object<HttpProbeExecutorPluginConfig>['Config'],
  apply(ctx: Context, config: HttpProbeExecutorPluginConfig): void {
    new HttpProbeExecutor(ctx, config);
  },
};
