import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_RPC_PROTOCOL_VERSION,
  parseParentToWorker,
  parseWorkerToParent,
} from '../src/rpc.js';

test('RPC parsers accept protocol v1 ready/tool/result messages', () => {
  const ready = parseWorkerToParent(
    JSON.stringify({
      type: 'ready',
      protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
      runtime: 'pi',
      version: '1.11.0',
      pid: 42,
    }),
  );
  assert.equal(ready?.type, 'ready');
  assert.equal(
    parseWorkerToParent(
      JSON.stringify({
        type: 'tool.call',
        protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
        requestId: 'req-1',
        callId: 'call-1',
        name: 'echo',
        arguments: { text: 'hi' },
      }),
    )?.type,
    'tool.call',
  );
});

test('RPC parsers reject wrong version and malformed tool arguments', () => {
  assert.equal(
    parseWorkerToParent(
      JSON.stringify({ type: 'ready', protocolVersion: 999, runtime: 'pi', version: 'x', pid: 1 }),
    ),
    undefined,
  );
  assert.equal(
    parseWorkerToParent(
      JSON.stringify({
        type: 'tool.call',
        protocolVersion: AGENT_RPC_PROTOCOL_VERSION,
        requestId: 'req-1',
        callId: 'call-1',
        name: 'echo',
        arguments: 'not-an-object',
      }),
    ),
    undefined,
  );
  assert.equal(parseParentToWorker('not json'), undefined);
});
