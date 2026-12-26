import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calendarDateInShanghai,
  compileBusinessEngagement,
  validateBusinessDates,
  type BusinessEngagementInput,
} from '../src/index.js';

const base: BusinessEngagementInput = {
  name: '资料复核',
  owner: '文档组',
  scope: '已归档文档集合',
  exclusions: ['未发布资料'],
  validFrom: '2026-12-01',
  validTo: '2026-12-31',
  policy: 'read_only',
};

test('authorization compiler is conservative and does not turn free text into deny rules', () => {
  const readOnly = compileBusinessEngagement(base);
  assert.deepEqual(readOnly.allowedRisks, ['passive']);
  assert.deepEqual(readOnly.autoApproveRisks, ['passive']);
  assert.deepEqual(readOnly.deny, []);
  assert.deepEqual(readOnly.allowedCapabilities, ['business_scope_unresolved']);
  assert.equal(readOnly.notBefore, '2026-11-30T16:00:00.000Z');
  assert.equal(readOnly.notAfter, '2026-12-31T15:59:59.999Z');

  const write = compileBusinessEngagement({
    ...base,
    policy: 'confirm_write',
    target: 'https://docs.example.test:8443/archive',
  });
  assert.deepEqual(write.allowedRisks, ['passive', 'active']);
  assert.deepEqual(write.autoApproveRisks, []);
  assert.deepEqual(write.allow, [{ kind: 'host', value: 'docs.example.test' }]);
  assert.deepEqual(write.ports, [8443]);
  assert.deepEqual(write.allowedCapabilities, []);
  assert.deepEqual(write.deny, []);

  assert.deepEqual(
    compileBusinessEngagement({ ...base, target: '10.20.30.40' }).allow,
    [{ kind: 'ip', value: '10.20.30.40' }],
  );
  assert.deepEqual(
    compileBusinessEngagement({ ...base, target: '10.20.0.0/16' }).allow,
    [{ kind: 'cidr', value: '10.20.0.0/16' }],
  );
});

test('authorization dates use Asia/Shanghai inclusive calendar days', () => {
  assert.equal(calendarDateInShanghai(new Date('2026-12-26T15:59:59.000Z')), '2026-12-26');
  assert.equal(calendarDateInShanghai(new Date('2026-12-26T16:00:00.000Z')), '2026-12-27');
  assert.doesNotThrow(() => validateBusinessDates(base));
  assert.throws(
    () => validateBusinessDates({ ...base, validFrom: '2026-12-31', validTo: '2026-12-01' }),
    /业务授权日期无效/,
  );
  assert.throws(
    () => validateBusinessDates({ ...base, validFrom: '2026-02-30' }),
    /业务授权日期无效/,
  );
});
