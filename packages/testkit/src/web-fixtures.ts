import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TempWorkspace {
  readonly dir: string;
  path(...segments: string[]): string;
  cleanup(): void;
}

/** Create an isolated directory for one Web API test (SQLite, files, artifacts). */
export function createTempWorkspace(prefix = 'screwllum-web-test-'): TempWorkspace {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return {
    dir,
    path(...segments: string[]): string {
      return join(dir, ...segments);
    },
    cleanup(): void {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function withTempWorkspace<T>(
  fn: (workspace: TempWorkspace) => Promise<T> | T,
  prefix?: string,
): Promise<T> {
  const workspace = createTempWorkspace(prefix);
  try {
    return await fn(workspace);
  } finally {
    workspace.cleanup();
  }
}

export interface ParsedSseFrame {
  comments: string[];
  id?: string;
  event?: string;
  data?: string;
  retry?: number;
}

function parseSseBlock(block: string): ParsedSseFrame | undefined {
  const comments: string[] = [];
  const data: string[] = [];
  let id: string | undefined;
  let event: string | undefined;
  let retry: number | undefined;
  let hasField = false;
  for (const line of block.split('\n')) {
    if (line === '') continue;
    if (line.startsWith(':')) {
      comments.push(line.slice(1).trimStart());
      hasField = true;
      continue;
    }
    const separator = line.indexOf(':');
    const field = separator === -1 ? line : line.slice(0, separator);
    let value = separator === -1 ? '' : line.slice(separator + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'id') {
      id = value;
      hasField = true;
    } else if (field === 'event') {
      event = value;
      hasField = true;
    } else if (field === 'data') {
      data.push(value);
      hasField = true;
    } else if (field === 'retry') {
      if (/^\d+$/.test(value)) {
        retry = Number(value);
        hasField = true;
      }
    }
  }
  if (!hasField) return undefined;
  return {
    comments,
    ...(id === undefined ? {} : { id }),
    ...(event === undefined ? {} : { event }),
    ...(data.length === 0 ? {} : { data: data.join('\n') }),
    ...(retry === undefined ? {} : { retry }),
  };
}

/**
 * Parse one complete SSE stream body. For live streams use `readSseFrames`.
 * Both comments (including `: keepalive`) and named events are preserved.
 */
export function parseSseFrames(text: string): ParsedSseFrame[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const frames: ParsedSseFrame[] = [];
  for (const block of normalized.split(/\n\n/)) {
    const frame = parseSseBlock(block);
    if (frame !== undefined) frames.push(frame);
  }
  return frames;
}

/** Incrementally parse SSE chunks, including frames split across chunks. */
export async function* readSseFrames(
  body: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<ParsedSseFrame> {
  const decoder = new TextDecoder();
  let buffer = '';
  const drain = function* (flush = false): Generator<ParsedSseFrame> {
    for (;;) {
      const match = /\r?\n\r?\n/.exec(buffer);
      if (match === null) break;
      const block = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const frame = parseSseBlock(block.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
      if (frame !== undefined) yield frame;
    }
    if (flush) {
      const frame = parseSseBlock(buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
      buffer = '';
      if (frame !== undefined) yield frame;
    }
  };
  for await (const chunk of body) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    yield* drain();
  }
  buffer += decoder.decode();
  yield* drain(true);
}

export interface HttpFixture {
  readonly server: Server;
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

/** Minimal loopback HTTP server for transport tests; routing tests live in web-api. */
export async function startHttpFixture(handler: RequestListener): Promise<HttpFixture> {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  return {
    server,
    port: address.port,
    url: `http://127.0.0.1:${address.port}`,
    async close(): Promise<void> {
      if (!server.listening) return;
      server.closeIdleConnections();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error !== undefined) reject(error);
          else resolve();
        });
      });
    },
  };
}
