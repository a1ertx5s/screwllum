import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import { createScrewllumRuntime } from '@screwllum/composition';
import { WebApiPlugin } from '@screwllum/web-api';

export interface WebServerOptions {
  home?: string;
  host?: string;
  port?: number;
  staticDir?: string;
  model?: string;
  /**
   * Permit a wildcard listen address for a container. The host-side port
   * publish is still responsible for keeping the unauthenticated service
   * private.
   */
  allowNonLoopback?: boolean;
}

export interface RunningWebServer {
  ctx: Context;
  url: string;
  close(): Promise<void>;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

function bindHost(value: string, allowNonLoopback: boolean): string {
  if (LOOPBACK_HOSTS.has(value)) return value;
  if (allowNonLoopback && (value === '0.0.0.0' || value === '::')) return value;
  if (allowNonLoopback) {
    throw new Error(
      `The Web MVP has no authentication; --allow-non-loopback only permits wildcard container binds (0.0.0.0 or ::), got: ${value}`,
    );
  }
  throw new Error(
    `The Web MVP has no authentication and only supports loopback hosts. For a container, pass --host 0.0.0.0 with --allow-non-loopback; got: ${value}`,
  );
}

function defaultStaticDir(): string | undefined {
  const candidate = resolve(process.cwd(), 'screwllum-ui', 'dist');
  return existsSync(candidate) ? candidate : undefined;
}

/** Start the real Web profile for tests and the CLI entry point. */
export async function startWebServer(options: WebServerOptions = {}): Promise<RunningWebServer> {
  const home = resolve(options.home ?? process.env.SCREWLLUM_HOME ?? join(homedir(), '.screwllum'));
  const host = bindHost(
    options.host ?? process.env.SCREWLLUM_WEB_HOST ?? '127.0.0.1',
    options.allowNonLoopback === true,
  );
  const port = options.port ?? 3840;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`Invalid port: ${port}`);
  const staticDir = options.staticDir ?? process.env.SCREWLLUM_STATIC_DIR ?? defaultStaticDir();
  const model = options.model ?? process.env.SCREWLLUM_MODEL;
  const ctx = await createScrewllumRuntime({
    profile: 'web',
    storePath: join(home, 'screwllum.db'),
    agentDir: join(home, 'pi'),
    ...(model === undefined ? {} : { model }),
  });
  try {
    await ctx.plugin(WebApiPlugin, {
      host,
      port,
      ...(staticDir === undefined ? {} : { staticDir }),
      heartbeatMs: 15_000,
      logger: false,
    });
  } catch (error) {
    await ctx.fiber.dispose();
    throw error;
  }
  return {
    ctx,
    url: ctx.screwWebApi.url,
    close: async () => ctx.fiber.dispose(),
  };
}

interface ParsedArgs extends WebServerOptions {}

function parseArgs(argv: string[]): ParsedArgs {
  const options: ParsedArgs = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = (): string => {
      const next = argv[index + 1];
      if (next === undefined) throw new Error(`Missing value for ${arg ?? ''}`);
      index += 1;
      return next;
    };
    if (arg === '--home') options.home = value();
    else if (arg === '--host') options.host = value();
    else if (arg === '--port') options.port = Number(value());
    else if (arg === '--static-dir') options.staticDir = value();
    else if (arg === '--model') options.model = value();
    else if (arg === '--allow-non-loopback') options.allowNonLoopback = true;
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(
        'Usage: node dist/src/index.js [--home dir] [--host loopback] [--port n] [--static-dir dir] [--model provider/model] [--allow-non-loopback]\n',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg ?? ''}`);
    }
  }
  return options;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const server = await startWebServer(options);
  process.stdout.write(
    `Screwllum Web API listening on ${server.url} (contract 0.3.0-mvp.1 + 0.4.0-results.1 + 0.5.0-ops.1 + 0.6.0-complete.1 + 0.7.0-approval.1 + 0.8.0-onboarding.1 + 0.9.0-model-setup.1 + 0.10.0-auto-continue.1 draft)\n`,
  );
  const hostname = new URL(server.url).hostname.replace(/^\[|\]$/g, '');
  if (!LOOPBACK_HOSTS.has(hostname)) {
    process.stderr.write(
      'Warning: the Web API has no authentication and is listening on a non-loopback address. Keep its published port restricted to loopback.\n',
    );
  }
  await new Promise<void>((resolvePromise) => {
    let stopping = false;
    const stop = (): void => {
      if (stopping) return;
      stopping = true;
      void server.close().finally(() => resolvePromise());
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

const entry = process.argv[1];
if (entry !== undefined && pathToFileURL(resolve(entry)).href === import.meta.url) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
