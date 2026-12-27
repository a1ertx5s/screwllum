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

test('SET-02..11 write settings; KB-01..13 categories/documents/revisions lifecycle', async (t) => {
  const h = await createHarness({});
  try {
    const { ctx, api } = h;
    const sessionId = await createSession(h, 'kb-session');
    const { taskId } = await createTask(h, sessionId, 'kb-task');

    await t.test('SET settings: validate, impact, writes, versions, reset and export', async () => {
      const before = await api('/api/settings');
      assert.equal(before.status, 200);
      const provider = structuredClone(before.body.providers[0]);
      const validated = await api('/api/settings/providers/validate', { method: 'POST', json: { ...provider, providerId: 'other' } });
      assert.equal(validated.status, 200);
      assert.equal(validated.body.valid, false);
      const impact = await api('/api/settings/impact', { method: 'POST', json: { action: 'allocate', allocation: before.body.allocation } });
      assert.equal(impact.status, 200);
      assertValid('SettingsImpact', impact.body);
      assert.equal(impact.body.version, before.body.version);

      const saved = await api('/api/settings/defaults', {
        method: 'PUT', headers: { 'if-match': `"${before.body.version}"`, 'idempotency-key': 'set-defaults' },
        json: { workers: 4, turns: 20, calls: 80 },
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assertValid('Settings', saved.body);
      assert.deepEqual(saved.body.defaults, { workers: 4, turns: 20, calls: 80 });
      assert.equal(saved.body.version, before.body.version + 1);
      const dv = saved.body.defaultsVersion;

      const pref = await api('/api/settings/preferences', {
        method: 'PUT', headers: { 'if-match': `"${saved.body.version}"`, 'idempotency-key': 'set-prefs' },
        json: { ...saved.body.preferences, badge: false },
      });
      assert.equal(pref.status, 200);
      assert.equal(pref.body.preferences.badge, false);
      assert.equal(pref.body.defaultsVersion, dv);
      const allocation = await api('/api/settings/allocation', {
        method: 'PUT', headers: { 'if-match': `"${pref.body.version}"`, 'idempotency-key': 'set-alloc' },
        json: pref.body.allocation,
      });
      assert.equal(allocation.status, 200);
      assertValid('Settings', allocation.body);

      const created = await api('/api/settings/providers', {
        method: 'POST', headers: { 'if-match': `"${allocation.body.version}"`, 'idempotency-key': 'set-provider' },
        json: { ...provider, providerId: 'prov-extra', name: '第二服务商' },
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.ok(created.body.providers.some((p: any) => p.providerId === 'prov-extra'));
      const updatedProvider = created.body.providers.find((p: any) => p.providerId === 'prov-extra');
      const savedProvider = await api('/api/settings/providers/prov-extra', {
        method: 'PUT', headers: { 'if-match': `"${created.body.version}"`, 'idempotency-key': 'set-provider-save' },
        json: { provider: { ...updatedProvider, name: '改名的服务商' } },
      });
      assert.equal(savedProvider.status, 200, JSON.stringify(savedProvider.body));
      const removed = await api('/api/settings/providers/prov-extra/remove', {
        method: 'POST', headers: { 'if-match': `"${savedProvider.body.version}"`, 'idempotency-key': 'set-provider-remove' },
        json: {},
      });
      assert.equal(removed.status, 200, JSON.stringify(removed.body));
      assert.equal(removed.body.providers.some((p: any) => p.providerId === 'prov-extra'), false);

      const exported = await api('/api/settings/export');
      assert.equal(exported.status, 200);
      assert.match(exported.response.headers.get('content-disposition') ?? '', /attachment/);
      assert.deepEqual(exported.body, removed.body);
      const reset = await api('/api/settings/reset', {
        method: 'POST', headers: { 'if-match': `"${removed.body.version}"`, 'idempotency-key': 'set-reset' },
      });
      assert.equal(reset.status, 200);
      assert.deepEqual(reset.body.defaults, before.body.defaults);
      assert.ok(reset.body.version > removed.body.version);
      assert.equal((await api('/api/settings/defaults', {
        method: 'PUT', headers: { 'if-match': `"${removed.body.version}"`, 'idempotency-key': 'set-stale' },
        json: before.body.defaults,
      })).status, 412);
    });

    await t.test('KB categories and document lifecycle, revision history, restore, archive/bookmark, file and import', async () => {
      const cat = await api('/api/knowledge/categories', {
        method: 'POST', headers: { 'idempotency-key': 'cat-1' }, json: { name: '归档规范' },
      });
      assert.equal(cat.status, 201, JSON.stringify(cat.body));
      assertValid('Category', cat.body);
      const categories = await api('/api/knowledge/categories');
      assert.equal(categories.status, 200);
      assert.ok(categories.body.some((item: any) => item.categoryId === cat.body.categoryId));
      const doc1 = {
        title: '归档规范',
        categoryId: cat.body.categoryId,
        tags: ['规范', '归档'],
        body: '第一版正文',
        sources: [],
      };
      const created = await api('/api/knowledge/documents', {
        method: 'POST', headers: { 'idempotency-key': 'doc-1' }, json: doc1,
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assertValid('Document', created.body);
      const documentId = created.body.documentId;
      assert.equal(created.body.version, 1);
      assert.equal(created.body.current.revision, 1);

      const detail = await api(`/api/knowledge/documents/${documentId}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.current.body, '第一版正文');
      const listed = await api('/api/knowledge/documents?query=' + encodeURIComponent('归档规范'));
      assert.equal(listed.status, 200);
      assertValid('DocumentPage', listed.body);
      assert.ok(listed.body.items.some((d: any) => d.documentId === documentId));
      const byTag = await api('/api/knowledge/documents?tag=' + encodeURIComponent('规范'));
      assert.equal(byTag.body.total, 1);

      const edited = await api(`/api/knowledge/documents/${documentId}`, {
        method: 'PUT', headers: { 'if-match': '"1"', 'idempotency-key': 'doc-edit' },
        json: { ...doc1, body: '第二版正文' },
      });
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(edited.body.current.revision, 2);
      assert.equal(edited.body.version, 2);
      const revs = await api(`/api/knowledge/documents/${documentId}/revisions`);
      assert.equal(revs.status, 200);
      assertValid('RevisionPage', revs.body);
      assert.equal(revs.body.total, 2);
      assert.equal(revs.body.items[0].revision, 2);
      const rev1 = await api(`/api/knowledge/documents/${documentId}/revisions/1`);
      assert.equal(rev1.status, 200);
      assertValid('Revision', rev1.body);
      assert.equal(rev1.body.body, '第一版正文');
      const restored = await api(`/api/knowledge/documents/${documentId}/revisions/1/restore`, {
        method: 'POST', headers: { 'if-match': '"2"', 'idempotency-key': 'doc-restore' },
      });
      assert.equal(restored.status, 200);
      assert.equal(restored.body.current.revision, 3);
      assert.equal(restored.body.current.body, '第一版正文');
      assert.equal(restored.body.current.restoredFrom, 1);

      const starred = await api(`/api/knowledge/documents/${documentId}/bookmark`, {
        method: 'PUT', headers: { 'if-match': '"3"', 'idempotency-key': 'doc-star' }, json: { starred: true },
      });
      assert.equal(starred.status, 200);
      assert.equal(starred.body.starred, true);
      const archived = await api(`/api/knowledge/documents/${documentId}/archive`, {
        method: 'PUT', headers: { 'if-match': '"4"', 'idempotency-key': 'doc-archive' }, json: { archived: true },
      });
      assert.equal(archived.status, 200);
      assert.equal(archived.body.archived, true);
      const file = await api(`/api/knowledge/documents/${documentId}/revisions/1/file`);
      assert.equal(file.status, 200);
      assert.match(file.response.headers.get('content-type') ?? '', /text\/markdown/);
      assert.match(file.body, /第一版正文/);
      const archivedList = await api('/api/knowledge/documents?archived=true');
      assert.equal(archivedList.body.total, 1);

      const fd = new FormData();
      fd.set('file', new Blob(['# 导入文档\n\n导入正文'], { type: 'text/markdown' }), 'import.md');
      const imported = await api('/api/knowledge/import', {
        method: 'POST', headers: { 'idempotency-key': 'kb-import' }, body: fd,
      });
      assert.equal(imported.status, 200, JSON.stringify(imported.body));
      assertValid('ImportedDraft', imported.body);
      assert.equal(imported.body.title, '导入文档');
    });
  } finally {
    await h.close();
  }
});
