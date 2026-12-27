// Line-oriented stdout filter: keep runtime secrets out of container logs.
import { createInterface } from 'node:readline';

const secrets = [process.env.BENCHMARK_TOKEN, process.env.MODEL_API_KEY]
  .filter((value) => typeof value === 'string' && value.length > 0)
  .sort((left, right) => right.length - left.length);

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  let redacted = line;
  for (const secret of secrets) redacted = redacted.split(secret).join('[REDACTED]');
  process.stdout.write(`${redacted}\n`);
}
