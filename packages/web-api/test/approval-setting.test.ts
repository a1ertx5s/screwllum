import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createHarness, createSession, createTask } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract, WEB_APPROVAL_CONTRACT_VERSION } from '../src/index.js';

const approvalValidator = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.approval.yaml')).validator;
function assertValid(name: string, value: unknown): void {
  const result = approvalValidator.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 8))}`);
}

function requestInput(taskId: string) {
  return {
    taskId,
    intentId: null,
    capability: 'builtin:bash',
    actionDigest: 'a'.repeat(64),
    risk: 'active',
    summary: '测试用待审批请求',
    details: {},
  };
}

test('0.7 approval setting has 89 operations and leaves 0.6 unchanged', () => {
  assert.equal(WEB_APPROVAL_CONTRACT_VERSION, '0.7.0-approval.1');
  const complete = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.complete.yaml'));
  const approval = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.approval.yaml'));
  assert.equal(complete.validator.operations().length, 87);
  assert.equal(approval.validator.operations().length, 89);
  const byId = new Map(approval.validator.operations().map((op) => [op.operationId, op]));
  assert.equal(byId.get('getApprovalSetting')?.method, 'GET');
  assert.equal(byId.get('getApprovalSetting')?.path, '/settings/approval-mode');
  assert.equal(byId.get('setApprovalSetting')?.method, 'PUT');
  assert.equal(byId.get('setApprovalSetting')?.path, '/settings/approval-mode');
  assertValid('ApprovalSetting', { autoApprove: true });
  assert.equal(approvalValidator.validateSchema('ApprovalSetting', { autoApprove: 'yes' }).valid, false);
});

test('setting auto-approval globally approves pending and future approvals, and disabling restores human waiting', async () => {
  const h = await createHarness({});
  try {
    const { ctx, api } = h;
    const sessionId = await createSession(h, 'auto-approval-session');
    const { taskId } = await createTask(h, sessionId, 'auto-approval-task');
    const session = ctx.screwChatSessions.getSession(sessionId);
    assert.equal(session?.approvalMode, 'human');

    const state0 = await api('/api/settings/approval-mode');
    assert.equal(state0.status, 200);
    assert.deepEqual(state0.body, { autoApprove: false });
    assertValid('ApprovalSetting', state0.body);
    assert.equal((await api('/api/settings/approval-mode?x=1')).status, 400);
    assert.equal((await api('/api/settings/approval-mode', { method: 'PUT', json: { autoApprove: 'yes' } })).status, 422);

    const pending = ctx.screwApprovals.request(requestInput(taskId));
    assert.equal(pending.status, 'pending');
    const enabled = await api('/api/settings/approval-mode', { method: 'PUT', json: { autoApprove: true } });
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    assert.deepEqual(enabled.body, { autoApprove: true });
    assertValid('ApprovalSetting', enabled.body);
    assert.equal(ctx.screwApprovals.get(pending.id)?.status, 'approved');

    const automated = ctx.screwApprovals.request(requestInput(taskId));
    assert.equal(automated.status, 'approved');
    assert.equal(automated.decidedBy, 'settings-auto-approve');

    const disabled = await api('/api/settings/approval-mode', { method: 'PUT', json: { autoApprove: false } });
    assert.equal(disabled.status, 200);
    assert.deepEqual(disabled.body, { autoApprove: false });
    const afterOff = ctx.screwApprovals.request(requestInput(taskId));
    assert.equal(afterOff.status, 'pending');
    assert.deepEqual((await api('/api/settings/approval-mode')).body, { autoApprove: false });
  } finally {
    await h.close();
  }
});
