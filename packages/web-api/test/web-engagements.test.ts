import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createHarness, createSession, createTask } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract } from '../src/index.js';

const validator = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.complete.yaml')).validator;
function assertValid(name: string, value: unknown): void {
  const result = validator.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 8))}`);
}

test('ENG-01/03/04/05/06 manage business engagements and immutable history', async (t) => {
  const h = await createHarness({});
  try {
    const { ctx, api } = h;
    const sessionId = await createSession(h, 'engagement-session');
    const { taskId, engagementId } = await createTask(h, sessionId, 'engagement-task');

    const list = await api('/api/engagements');
    assert.equal(list.status, 200);
    assertValid('EngagementPage', list.body);
    assert.equal(list.body.total, 1);
    assert.equal(list.body.items[0].engagementId, engagementId);
    assert.equal(list.body.items[0].status, 'expiring');
    assert.equal(list.body.items[0].usable, true);

    const detail = await api(`/api/engagements/${engagementId}`);
    assert.equal(detail.status, 200);
    assertValid('Engagement', detail.body);
    assert.equal(detail.body.engagementId, engagementId);

    const history0 = await api(`/api/engagements/${engagementId}/history`);
    assert.equal(history0.status, 200);
    assertValid('EngagementChangePage', history0.body);
    assert.equal(history0.body.total, 1);
    assert.equal(history0.body.items[0].action, 'created');
    assert.equal(history0.body.items[0].snapshot.version, 1);

    const input = {
      name: detail.body.name,
      owner: detail.body.owner,
      scope: '允许复核归档资料',
      exclusions: detail.body.exclusions,
      validFrom: detail.body.validFrom,
      validTo: detail.body.validTo,
      policy: detail.body.policy,
      ...(detail.body.target === undefined ? {} : { target: detail.body.target }),
      ...(detail.body.note === undefined ? {} : { note: detail.body.note }),
    };
    const v1 = detail.body.version;
    const wrong = await api(`/api/engagements/${engagementId}`, {
      method: 'PUT', headers: { 'if-match': `"${v1 + 5}"`, 'idempotency-key': 'eng-wrong' }, json: input,
    });
    assert.equal(wrong.status, 412);
    assert.equal(wrong.body.currentVersion, v1);
    const edit = await api(`/api/engagements/${engagementId}`, {
      method: 'PUT', headers: { 'if-match': `"${v1}"`, 'idempotency-key': 'eng-edit-1' }, json: input,
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assertValid('Engagement', edit.body);
    assert.equal(edit.body.scope, '允许复核归档资料');
    assert.equal(edit.body.version, v1 + 1);
    const replay = await api(`/api/engagements/${engagementId}`, {
      method: 'PUT', headers: { 'if-match': `"${v1}"`, 'idempotency-key': 'eng-edit-1' }, json: input,
    });
    assert.deepEqual(replay.body, edit.body);

    // Old task snapshots stay frozen on the previous engagement version.
    const task = await api(`/api/tasks/${taskId}`);
    assert.equal(task.body.engagement.version, 1);
    assert.equal(task.body.engagement.scope, detail.body.scope);

    const disabled = await api(`/api/engagements/${engagementId}/enabled`, {
      method: 'PUT', headers: { 'if-match': `"${v1 + 1}"`, 'idempotency-key': 'eng-disable-1' }, json: { enabled: false },
    });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
    assertValid('Engagement', disabled.body);
    assert.equal(disabled.body.status, 'disabled');
    assert.equal(disabled.body.usable, false);
    assert.equal(disabled.body.version, v1 + 2);
    const disabledList = await api('/api/engagements?status=disabled');
    assert.equal(disabledList.body.total, 1);
    const enabled = await api(`/api/engagements/${engagementId}/enabled`, {
      method: 'PUT', headers: { 'if-match': `"${v1 + 2}"`, 'idempotency-key': 'eng-enable-1' }, json: { enabled: true },
    });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.body.usable, true);
    assert.equal(enabled.body.version, v1 + 3);

    const history = await api(`/api/engagements/${engagementId}/history?limit=2`);
    assert.equal(history.status, 200);
    assertValid('EngagementChangePage', history.body);
    assert.equal(history.body.total, 4);
    assert.equal(history.body.items.length, 2);
    assert.equal(history.body.items[0].action, 'enabled');
    assert.equal(history.body.items[1].action, 'disabled');
    assert.ok(history.body.nextCursor);
    assert.equal(history.body.items[0].snapshot.version, v1 + 3);
    const second = await api(`/api/engagements/${engagementId}/history?limit=2&cursor=${encodeURIComponent(history.body.nextCursor)}`);
    assert.equal(second.body.items[0].action, 'edited');
    assert.equal(second.body.items[1].action, 'created');
    assert.equal(second.body.items[1].snapshot.scope, detail.body.scope);

    assert.equal((await api('/api/engagements/does_not_exist')).status, 404);
    assert.equal((await api('/api/engagements?from=2026-12-31&to=2026-12-01')).status, 400);
    assert.equal((await api('/api/engagements?status=nope')).status, 400);
  } finally {
    await h.close();
  }
});
