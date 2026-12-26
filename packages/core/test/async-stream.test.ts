import test from 'node:test';
import assert from 'node:assert/strict';
import { createPushStream } from '../src/async-stream.js';

test('push stream buffers values pushed before a consumer attaches', async () => {
  const stream = createPushStream<number>();
  stream.push(1);
  stream.push(2);
  stream.close();
  stream.push(3);

  const values: number[] = [];
  for await (const value of stream) values.push(value);
  assert.deepEqual(values, [1, 2]);
  assert.equal(stream.closed, true);
});

test('push stream delivers live values and terminates on close', async () => {
  const stream = createPushStream<string>();
  const consumer = (async () => {
    const values: string[] = [];
    for await (const value of stream) values.push(value);
    return values;
  })();
  setTimeout(() => {
    stream.push('a');
    stream.push('b');
    stream.close();
  }, 5);
  assert.deepEqual(await consumer, ['a', 'b']);
});
