import { http } from 'msw'
import type { S } from '../api/client'
import {
  base,
  db,
  now,
  json,
  page,
  fail,
  conflict,
  matches,
  writeOnce,
  paramsOf,
  includesSearch,
} from './store'
import { download, records } from './archive'

const root = base + '/knowledge',
  docs = root + '/documents'
const find = (id: unknown) => db.documents.find((d) => d.documentId === id)
const invalid = (message: string) => fail(422, message, 'VALIDATION_FAILED')
function valid(input: S['DocumentInput']) {
  return (
    input.title?.trim() &&
    input.title.length <= 120 &&
    input.body?.trim() &&
    input.body.length <= 40000 &&
    Array.isArray(input.tags) &&
    input.tags.join(',').length <= 70 &&
    input.tags.every((t) => t.trim()) &&
    new Set(input.tags).size === input.tags.length &&
    db.categories.some((c) => c.categoryId === input.categoryId) &&
    Array.isArray(input.sources)
  )
}
async function sourcesExist(sources: S['DocumentSource'][]) {
  const items = await records()
  return sources.every((s) =>
    s.type === 'finding'
      ? db.findings.some((f) => f.findingId === s.id && f.taskId === s.taskId)
      : s.type === 'evidence' &&
        items.some((e) => e.item.evidenceId === s.id && e.item.taskId === s.taskId),
  )
}
function revise(doc: S['Document'], input: S['DocumentInput'], restoredFrom: number | null = null) {
  const stamp = now()
  doc.current = {
    ...input,
    documentId: doc.documentId,
    revision: doc.current.revision + 1,
    createdAt: stamp,
    restoredFrom,
  }
  doc.updatedAt = stamp
  doc.version++
  db.revisions[doc.documentId].unshift(doc.current)
}
const versionOf = (id: unknown, v: unknown) =>
  find(id) && db.revisions[String(id)]?.find((r) => r.revision === Number(v))
export function citation(input: S['CiteInput']): S['Citation'] | undefined {
  const doc = find(input.documentId)
  const rev = versionOf(input.documentId, input.revision)
  if (!doc || !rev) return
  return {
    documentId: doc.documentId,
    revision: rev.revision,
    title: rev.title,
    latestRevision: doc.current.revision,
    archived: doc.archived,
    available: !doc.archived,
    reason: doc.archived ? '文档已归档' : null,
  }
}
export const knowledgeHandlers = [
  http.get(root + '/categories', () =>
    json(
      db.categories.map((c) => ({
        ...c,
        count: db.documents.filter((d) => !d.archived && d.current.categoryId === c.categoryId).length,
      })),
    ),
  ),
  http.post(root + '/categories', async ({ request }) => {
    const body = (await request.json()) as S['CategoryInput']
    return writeOnce(request, body, (commit) => {
      const name = body.name?.trim()
      if (!name || name.length > 40) return invalid('请输入 1 至 40 字的分类名。')
      if (db.categories.some((c) => c.name === name)) return fail(409, '已有同名分类。', 'STATE_CHANGED')
      const category = { name, categoryId: crypto.randomUUID(), count: 0 }
      db.categories.push(category)
      return commit(category, 201)
    })
  }),
  http.get(docs, ({ request }) => {
    const q = paramsOf(request)
    const list = db.documents.filter((d) => {
      const r = d.current
      return (
        d.archived === (q.get('archived') === 'true') &&
        (!q.has('categoryId') || r.categoryId === q.get('categoryId')) &&
        (!q.has('starred') || q.get('starred') === String(d.starred)) &&
        (!q.has('tag') || r.tags.includes(q.get('tag')!)) &&
        (!q.has('taskId') || d.referencedBy.includes(q.get('taskId')!)) &&
        ['finding', 'evidence'].every(
          (type) =>
            !q.get(type + 'Id') || r.sources.some((s) => s.type === type && s.id === q.get(type + 'Id')),
        ) &&
        includesSearch(q, d.documentId, r.title, r.body, ...r.tags, ...r.sources.map((s) => s.id))
      )
    })
    return json(page(list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))))
  }),
  http.post(root + '/import', async ({ request }) => {
    const file = (await request.formData()).get('file')
    if (
      !file ||
      typeof file === 'string' ||
      !file.size ||
      file.size > 1048576 ||
      !/\.(md|markdown|txt)$/i.test(file.name)
    )
      return invalid('请选择 1 MiB 以内的非空 Markdown 或 TXT 文件。')
    let body: string
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      return invalid('文档需要使用 UTF-8 编码。')
    }
    if (!body.trim() || body.length > 40000) return invalid('正文需要 1 到 40000 个字符。')
    const title = body.match(/^#\s+(.+)$/m)?.[1] ?? file.name.replace(/\.[^.]+$/, '')
    return json({
      title: title.slice(0, 120),
      body,
      warnings: title.length > 120 ? ['标题已截取前 120 字。'] : [],
    } satisfies S['ImportedDraft'])
  }),
  http.post(docs, async ({ request }) => {
    const input = (await request.json()) as S['DocumentInput']
    if (!valid(input) || !(await sourcesExist(input.sources)))
      return invalid('请核对标题、分类、标签、来源和正文。')
    return writeOnce(request, input, (commit) => {
      const documentId = crypto.randomUUID(),
        updatedAt = now()
      const current = { ...input, documentId, createdAt: updatedAt, revision: 1, restoredFrom: null }
      const doc: S['Document'] = {
        documentId,
        version: 1,
        current,
        updatedAt,
        starred: false,
        archived: false,
        referencedBy: [],
      }
      db.revisions[documentId] = [current]
      db.documents.unshift(doc)
      return commit(doc, 201)
    })
  }),
  http.get(docs + '/:id', ({ params }) => {
    const d = find(params.id)
    return d ? json(d) : fail()
  }),
  http.put(docs + '/:id', async ({ params, request }) => {
    const input = (await request.json()) as S['DocumentInput']
    if (!valid(input) || !(await sourcesExist(input.sources)))
      return invalid('请核对标题、分类、标签、来源和正文。')
    return writeOnce(request, input, (commit) => {
      const d = find(params.id)
      if (!d) return fail()
      if (!matches(d.version, request)) return conflict(d.version)
      if (d.archived) return fail(409, '请先恢复归档文档。', 'STATE_CHANGED')
      revise(d, input)
      return commit(d)
    })
  }),
  http.get(docs + '/:id/revisions', ({ params }) =>
    find(params.id) ? json(page(db.revisions[String(params.id)])) : fail(),
  ),
  http.get(docs + '/:id/revisions/:revision', ({ params }) => {
    const r = versionOf(params.id, params.revision)
    return r ? json(r) : fail()
  }),
  http.get(docs + '/:id/revisions/:revision/file', ({ params }) => {
    const r = versionOf(params.id, params.revision)
    if (!r) return fail()
    return download(
      r.documentId + '-v' + r.revision + '.md',
      r.body.startsWith('# ' + r.title + '\n') ? r.body : '# ' + r.title + '\n\n' + r.body,
      'text/markdown; charset=utf-8',
    )
  }),
  http.post(docs + '/:id/revisions/:revision/restore', ({ params, request }) =>
    writeOnce(request, null, (commit) => {
      const d = find(params.id),
        r = versionOf(params.id, params.revision)
      if (!d || !r) return fail()
      if (!matches(d.version, request)) return conflict(d.version)
      if (d.archived || d.current.revision === r.revision)
        return fail(409, '请选择在用文档的历史修订。', 'STATE_CHANGED')
      revise(d, r, r.revision)
      return commit(d)
    }),
  ),
  http.put(docs + '/:id/:action', async ({ params, request }) => {
    const body = (await request.json()) as S['ArchiveFlag'] & S['Bookmark']
    return writeOnce(request, body, (commit) => {
      const d = find(params.id)
      if (!d) return fail()
      if (!matches(d.version, request)) return conflict(d.version)
      const key =
        params.action === 'bookmark' ? 'starred' : params.action === 'archive' ? 'archived' : undefined
      if (!key || typeof body[key] !== 'boolean') return invalid('请核对文档状态。')
      d[key] = body[key]
      d.version++
      return commit(d)
    })
  }),
]
