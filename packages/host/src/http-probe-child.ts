import http from 'node:http';
import https from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';

interface ProbeInput {
  url: string;
  timeoutMs: number;
  maxBodyBytes: number;
}

interface ProbeResult {
  status: number | undefined;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
}

let finished = false;

function finish(payload: unknown): void {
  if (finished) return;
  finished = true;
  process.stdout.write(JSON.stringify(payload), () => process.exit(0));
}

function fail(message: string): void {
  finish({ ok: false, error: message });
}

function cleanHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === 'set-cookie' || lower === 'transfer-encoding' || lower === 'connection') {
      continue;
    }
    result[key] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return result;
}

async function main(): Promise<void> {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  let input: ProbeInput;
  try {
    input = JSON.parse(raw) as ProbeInput;
  } catch {
    fail('probe input is not JSON');
    return;
  }

  let target: URL;
  try {
    target = new URL(input.url);
  } catch {
    fail('Invalid URL');
    return;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    fail('Only http:// and https:// URLs are supported');
    return;
  }
  if (target.username !== '' || target.password !== '') {
    fail('Credentials in URLs are not allowed');
    return;
  }

  const timeoutMs = Math.min(Math.max(500, Number(input.timeoutMs) || 12_000), 30_000);
  const maxBodyBytes = Math.min(
    Math.max(1_024, Number(input.maxBodyBytes) || 65_536),
    262_144,
  );
  const timer = setTimeout(() => fail('http probe timed out'), timeoutMs);
  timer.unref?.();

  const request = (target.protocol === 'https:' ? https : http).request(
    target,
    {
      method: 'GET',
      agent: false,
      headers: {
        accept: '*/*',
        'user-agent': 'Screwllum-http-probe/0.0.0',
        connection: 'close',
      },
    },
    (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      response.on('data', (chunk: Buffer) => {
        if (finished) return;
        const remaining = maxBodyBytes - size;
        if (chunk.length > remaining) {
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining));
            size += remaining;
          }
          truncated = true;
          const data: ProbeResult = {
            status: response.statusCode,
            headers: cleanHeaders(response.headers),
            body: Buffer.concat(chunks).toString('utf8'),
            truncated,
          };
          finish({ ok: true, data });
          response.destroy();
          return;
        }
        chunks.push(chunk);
        size += chunk.length;
      });
      response.on('end', () => {
        const data: ProbeResult = {
          status: response.statusCode,
          headers: cleanHeaders(response.headers),
          body: Buffer.concat(chunks).toString('utf8'),
          truncated,
        };
        finish({ ok: true, data });
      });
      response.on('error', (error) => fail(error.message));
    },
  );
  request.on('error', (error) => fail(error.message));
  request.setTimeout(timeoutMs, () => {
    request.destroy();
    fail('http probe timed out');
  });
  request.end();
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});
