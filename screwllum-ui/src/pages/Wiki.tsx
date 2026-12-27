import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useState, useRef, useEffect } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, Link } from 'react-router-dom'
import {
  ArrowLeft,
  Archive,
  BookOpen,
  FolderOpen,
  History,
  Plus,
  Star,
  FileText,
  ChevronRight,
  Pencil,
  Upload,
  Search,
  RotateCcw,
  MessageSquareText,
} from 'lucide-react'
import { choices } from '../api/paging'
import {
  web,
  mockMode,
  cache,
  unwrap,
  mutationHeaders,
  versionHeaders,
  useTasks,
  type S,
} from '../api/client'
import { useDocuments, useRooms, readLocal, writeLocal } from '../api/workspace'
import { addCitation } from '../api/drafts'
import { Modal, QueryState } from '../components/ui/common'
import { RevisionBody, MarkdownText } from '../components/Knowledge'
import {
  Header,
  Empty,
  TaskLink,
  TasksFilter,
  Timestamp,
  useCatalog,
  type Catalog,
} from '../components/Catalog'
import { verdicts } from '../components/ArchiveDetails'

type Doc = S['Document']
type Input = S['DocumentInput']
type Revision = S['Revision']
function useCategories() {
  return useQuery({ queryKey: ['categories'], queryFn: () => unwrap(web.GET('/knowledge/categories')) })
}
function StarDocument({ doc }: { doc: Doc }) {
  const star = useMutation({
    mutationFn: () =>
      unwrap(
        web.PUT('/knowledge/documents/{documentId}/bookmark', {
          params: { path: { documentId: doc.documentId }, header: versionHeaders(doc.version) },
          body: { starred: !doc.starred },
        }),
      ),
    onSettled: () => cache.invalidateQueries(),
  })
  return (
    <div className="bookmark">
      <button
        aria-label={(doc.starred ? '取消收藏 ' : '收藏 ') + doc.current.title}
        className="icon"
        aria-pressed={doc.starred}
        disabled={star.isPending}
        onClick={() => star.mutate()}
      >
        <Star fill={doc.starred ? 'currentColor' : 'none'} />
      </button>
      {star.error && <small role="alert">{star.error.message}</small>}
    </div>
  )
}
function NewCategory({ close, done }: { close: () => void; done: (id: string) => void }) {
  const [name, set] = useState('')
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        web.POST('/knowledge/categories', {
          params: { header: mutationHeaders() },
          body: { name: name.trim() },
        }),
      ),
    onSuccess: async (c) => {
      await cache.invalidateQueries({ queryKey: ['categories'] })
      done(c.categoryId)
    },
  })
  return (
    <Modal title="新建分类" close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          create.mutate()
        }}
      >
        <label>
          分类名称
          <input
            className="field"
            maxLength={40}
            required
            value={name}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {create.error && <p role="alert">{create.error.message}</p>}
        <button className="btn primary" disabled={!name.trim() || create.isPending}>
          创建分类
        </button>
      </form>
    </Modal>
  )
}
export function Wiki() {
  const m = useCatalog('wiki')
  const categories = useCategories()
  const [adding, add] = useState(false)
  const archived = m.value('tab') === 'archived'
  const query = {
    query: m.base.query,
    taskId: m.value('taskId') || undefined,
    tag: m.value('tag').trim() || undefined,
    categoryId: m.value('categoryId') || undefined,
    starred: m.value('tab') === 'star' || undefined,
    archived,
    findingId: m.value('findingId') || undefined,
    evidenceId: m.value('evidenceId') || undefined,
  }
  const docs = useDocuments(query)
  const sorted = [...(docs.data?.items ?? [])]
  if (m.value('order') === 'title')
    sorted.sort((a, b) => a.current.title.localeCompare(b.current.title, 'zh-CN'))
  const { items, footer } = m.slice(sorted, 9)
  if (m.selected && !['new', 'import'].includes(m.selected))
    return <ReadDocument key={m.selected} id={m.selected} search={m.params.toString()} />
  return (
    <div className="phase-final stack catalog">
      <Header
        title="知识库"
        subtitle={
          mockMode
            ? '集中管理评估规范、复核经验和项目文档，可在任务对话中引用。'
            : '管理文档与历史修订，追溯关联的证据和发现。'
        }
      >
        <div className="row wrap wiki-actions">
          <button className="btn" onClick={() => add(true)}>
            <FolderOpen />
            新建分类
          </button>
          <button className="btn" onClick={() => m.open('import')}>
            <Upload />
            导入文档
          </button>
          <button className="btn primary" onClick={() => m.open('new')}>
            <Plus />
            新建文档
          </button>
        </div>
      </Header>
      <div className="wiki-shelves">
        {categories.data ? (
          categories.data.map((c, i) => (
            <button
              className="card row"
              key={c.categoryId}
              aria-pressed={query.categoryId === c.categoryId}
              onClick={() =>
                m.change('categoryId', query.categoryId === c.categoryId ? '' : c.categoryId)
              }
            >
              <span className={'tile ' + ['blue', 'purple', 'green', 'orange'][i % 4]}>
                <FolderOpen />
              </span>
              <span>
                <strong>{c.name}</strong>
                <small>{c.count} 篇文档</small>
              </span>
              <ChevronRight className="ml-auto" />
            </button>
          ))
        ) : (
          <QueryState query={categories} />
        )}
      </div>
      <div className="card catalog-box wiki-home">
        <SwitchGroup label="文档范围">
          {[
            ['', '全部文档', BookOpen],
            ['star', '我的收藏', Star],
            ['archived', '已归档', Archive],
          ].map(([key, label, Icon]) => (
            <button
              className="row"
              key={String(key)}
              aria-pressed={m.value('tab') === key}
              onClick={() => m.change('tab', String(key))}
            >
              <Icon />
              {String(label)}
            </button>
          ))}
        </SwitchGroup>
        <div className="catalog-tools stack">
          <div className="row wrap">
            <div className="finder">
              <Search />
              <input
                value={m.value('query')}
                maxLength={120}
                placeholder="搜索标题、正文、标签或来源"
                onChange={(e) => m.change('query', e.target.value)}
              />
            </div>
            <select
              aria-label="文档排序"
              value={m.value('order')}
              onChange={(e) => m.change('order', e.target.value)}
            >
              <option value="">最近更新</option>
              <option value="title">标题排序</option>
            </select>
            <TasksFilter model={m} />
            <input
              className="field wiki-tag"
              placeholder="精确标签"
              maxLength={70}
              value={m.value('tag')}
              onChange={(e) => m.change('tag', e.target.value)}
            />
            {!!m.params.size && (
              <button className="link accent" onClick={m.reset}>
                重置
              </button>
            )}
          </div>
        </div>
        <div className="wiki-docs">
          {!docs.data ? (
            <QueryState query={docs} />
          ) : !items.length ? (
            <Empty model={m} />
          ) : (
            items.map((d) => (
              <article className="stack" key={d.documentId}>
                <div className="apart">
                  <button
                    className="link accent"
                    onClick={() => m.change('categoryId', d.current.categoryId)}
                  >
                    <FileText />
                    {categories.data?.find((c) => c.categoryId === d.current.categoryId)?.name}
                  </button>
                  <StarDocument doc={d} />
                </div>
                <button className="wiki-doc" onClick={() => m.open(d.documentId)}>
                  <strong>{d.current.title}</strong>
                  <span className="wiki-summary">
                    {d.current.body.split(/\n/).find((line) => line.trim() && !line.startsWith('#')) ??
                      d.current.body}
                  </span>
                </button>
                <div className="row wrap">
                  {d.current.tags.map((t) => (
                    <button
                      className="badge gray"
                      key={t}
                      aria-pressed={query.tag === t}
                      onClick={() => m.change('tag', query.tag === t ? '' : t)}
                    >
                      # {t}
                    </button>
                  ))}
                </div>
                <small>
                  v{d.current.revision} · <Timestamp value={d.updatedAt} />
                  {d.referencedBy.length > 0 &&
                    ' · ' + d.referencedBy.length + (mockMode ? ' 个任务引用' : ' 个关联任务')}
                </small>
              </article>
            ))
          )}
        </div>
        {footer}
      </div>
      {adding && (
        <NewCategory
          close={() => add(false)}
          done={(id) => {
            add(false)
            m.change('categoryId', id)
          }}
        />
      )}
      {m.selected && <CreateDocument model={m} />}
    </div>
  )
}

function CreateDocument({ model: m }: { model: Catalog }) {
  const findingId = m.selected === 'import' ? '' : m.value('findingId'),
    evidenceId = m.selected === 'import' ? '' : m.value('evidenceId')
  const seed = useQuery({
    queryKey: ['source-draft', findingId, evidenceId],
    enabled: !!(findingId || evidenceId),
    staleTime: 0,
    queryFn: async (): Promise<Input> => {
      if (findingId) {
        const f = await unwrap(web.GET('/findings/{findingId}', { params: { path: { findingId } } }))
        return {
          title: f.title + ' · 复核记录',
          categoryId: 'review',
          tags: ['复核', verdicts[f.status]],
          body: [
            '## 发现说明',
            f.summary,
            '## 人工复核',
            ...f.history.map((v) => v.actor + ' · ' + verdicts[v.status] + '\n\n' + v.note),
            '## 建议措施',
            f.advice,
            '## 证据索引',
            f.evidenceIds.join('、'),
          ].join('\n\n'),
          sources: [
            { type: 'finding', id: f.findingId, taskId: f.taskId },
            ...f.evidenceIds.map((id) => ({ type: 'evidence' as const, id, taskId: f.taskId })),
          ],
        }
      }
      const e = await unwrap(web.GET('/evidence/{evidenceId}', { params: { path: { evidenceId } } }))
      return {
        title: e.title + ' · 归档摘要',
        categoryId: 'review',
        body: e.summary + '\n\n来源　' + e.source + ' · ' + e.evidenceId,
        tags: ['证据'],
        sources: [{ type: 'evidence', id: evidenceId, taskId: e.taskId }],
      }
    },
  })
  if ((findingId || evidenceId) && !seed.data)
    return (
      <Modal title="整理为知识" close={m.close}>
        <QueryState query={seed} />
      </Modal>
    )
  const initial = seed.data ?? {
    title: '',
    categoryId: m.value('categoryId') || 'general',
    tags: [],
    body: '',
    sources: [],
  }
  return (
    <Editor
      importing={m.selected === 'import'}
      initial={initial}
      close={m.close}
      done={(id) => m.open(id)}
    />
  )
}

function Editor({
  importing,
  initial,
  doc,
  close,
  done,
}: {
  importing?: boolean
  initial: Input
  doc?: Doc
  close: () => void
  done: (id: string) => void
}) {
  const key =
    (mockMode ? 'knowledge-draft.' : 'live-knowledge-draft.') +
    (doc?.documentId ?? initial.sources[0]?.id ?? (importing ? 'import' : 'new'))
  const categories = useCategories()
  const file = useRef<HTMLInputElement>(null)
  const [preview, view] = useState(false)
  const [adding, add] = useState(false)
  const [draft, set] = useState(() =>
    readLocal(key, {
      title: initial.title,
      categoryId: initial.categoryId,
      tags: initial.tags.join('，'),
      body: initial.body,
      base: doc?.version,
    }),
  )
  const categoryId =
    categories.data?.find((c) => c.categoryId === draft.categoryId)?.categoryId ??
    categories.data?.[0]?.categoryId ??
    ''
  const stale = !!doc && draft.base !== doc.version
  function change(next: Partial<typeof draft>) {
    const updated = { ...draft, ...next }
    set(updated)
    writeLocal(key, updated)
  }
  const imported = useMutation({
    mutationFn: (f: File) => {
      const body = new FormData()
      body.append('file', f)
      return unwrap(
        web.POST('/knowledge/import', {
          params: { header: mutationHeaders() },
          body: { file: f.name },
          bodySerializer: () => body,
        }),
      )
    },
    onSuccess: (data) => {
      change({ title: data.title, body: data.body })
      view(true)
    },
  })
  const save = useMutation({
    mutationFn: () => {
      const body: Input = {
        title: draft.title.trim(),
        categoryId,
        tags: [
          ...new Set(
            draft.tags
              .split(/[,，]/)
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ],
        body: draft.body,
        sources: initial.sources,
      }
      return doc
        ? unwrap(
            web.PUT('/knowledge/documents/{documentId}', {
              params: { path: { documentId: doc.documentId }, header: versionHeaders(doc.version) },
              body,
            }),
          )
        : unwrap(web.POST('/knowledge/documents', { params: { header: mutationHeaders() }, body }))
    },
    onSuccess: async (d) => {
      writeLocal(key, null)
      await cache.invalidateQueries()
      done(d.documentId)
    },
    onError: () => cache.invalidateQueries(),
  })
  return (
    <Modal
      title={
        importing ? '导入文档' : doc ? '编辑文档' : initial.sources.length ? '整理为知识' : '新建文档'
      }
      wide
      close={() => {
        if (!save.isPending) close()
      }}
    >
      <form
        className="stack wiki-editor"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <div className="apart wrap">
          <small>支持 .md、.markdown 和 .txt，导入后可预览。关闭后保留草稿。</small>
          <input
            type="file"
            accept=".md,.markdown,.txt"
            aria-label="选择 Markdown 文件"
            hidden
            ref={file}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) imported.mutate(f)
              e.target.value = ''
            }}
          />
          <button
            className="btn"
            type="button"
            disabled={imported.isPending}
            onClick={() => file.current?.click()}
          >
            <Upload />
            选择文件
          </button>
        </div>
        <label>
          文档标题
          <input
            className="field"
            required
            maxLength={120}
            value={draft.title}
            onChange={(e) => change({ title: e.target.value })}
          />
        </label>
        <div className="fields-two">
          <div className="row">
            <label className="grow">
              文档分类
              <select
                required
                value={categoryId}
                onChange={(e) => change({ categoryId: e.target.value })}
              >
                {!categoryId && <option value="">请先新建分类</option>}
                {categories.data?.map((c) => (
                  <option key={c.categoryId} value={c.categoryId}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="icon" aria-label="新建分类" onClick={() => add(true)}>
              <Plus />
            </button>
          </div>
          <label>
            标签
            <input
              className="field"
              maxLength={70}
              value={draft.tags}
              placeholder="用逗号分隔"
              onChange={(e) => change({ tags: e.target.value })}
            />
          </label>
        </div>
        <SwitchGroup>
          {['编辑正文', '预览'].map((name, i) => (
            <button type="button" key={name} aria-pressed={preview === !!i} onClick={() => view(!!i)}>
              {name}
            </button>
          ))}
        </SwitchGroup>
        {preview ? (
          <MarkdownText body={draft.body} />
        ) : (
          <textarea
            aria-label="Markdown 正文"
            rows={11}
            required
            maxLength={40000}
            value={draft.body}
            onChange={(e) => change({ body: e.target.value })}
            placeholder="使用 Markdown 编写知识文档…"
          />
        )}
        <small>
          {draft.body.length} / 40000　{initial.sources.map((s) => s.id).join(' · ')}
        </small>
        {stale && (
          <div className="notice">
            文档已变化，草稿已保留。
            <details>
              <summary>查看最新正文</summary>
              <MarkdownText body={initial.body} />
            </details>
            <button type="button" className="link accent" onClick={() => change({ base: doc.version })}>
              已核对，基于最新版本继续
            </button>
          </div>
        )}
        {imported.data?.warnings.map((w) => (
          <p key={w}>{w}</p>
        ))}
        {(save.error || imported.error) && (
          <p role="alert">{save.error?.message ?? imported.error?.message}</p>
        )}
        <div className="apart">
          <button
            type="button"
            className="btn"
            disabled={save.isPending}
            onClick={() => {
              writeLocal(key, null)
              close()
            }}
          >
            放弃草稿
          </button>
          <button
            className="btn primary"
            disabled={
              !categoryId ||
              !draft.title.trim() ||
              !draft.body.trim() ||
              save.isPending ||
              imported.isPending ||
              stale
            }
          >
            {doc ? '保存新修订' : '保存文档'}
          </button>
        </div>
      </form>
      {adding && (
        <NewCategory
          close={() => add(false)}
          done={(id) => {
            add(false)
            change({ categoryId: id })
          }}
        />
      )}
    </Modal>
  )
}
function ReaderArticle({ revision }: { revision: Revision }) {
  const body = useRef<HTMLElement>(null)
  const [headings, set] = useState<HTMLElement[]>([])
  const categories = useCategories()
  useEffect(() => {
    const el = body.current!
    // Use the rendered headings so fenced code, markup and repeated names stay in sync.
    const index = () => {
      const next = Array.from(el.querySelectorAll<HTMLElement>('.wiki-body :is(h1,h2,h3,h4,h5,h6)'))
      set((previous) =>
        previous.length === next.length && previous.every((h, i) => h === next[i]) ? previous : next,
      )
    }
    index()
    const observer = new MutationObserver(index)
    observer.observe(el.querySelector('.wiki-body')!, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return (
    <div className="wiki-reading">
      <article ref={body} className="card pad stack">
        <span className="row accent">
          <BookOpen />
          {categories.data?.find((c) => c.categoryId === revision.categoryId)?.name}
        </span>
        <RevisionBody value={revision} />
      </article>
      <aside className="card pad stack">
        <h3>文档目录</h3>
        {headings.map((h, i) => (
          <button
            key={i}
            className="link"
            onClick={() => {
              h.tabIndex = -1
              h.focus({ preventScroll: true })
              h.scrollIntoView({ block: 'start' })
            }}
          >
            {h.textContent}
          </button>
        ))}
        {!headings.length && <small>本文暂无小节</small>}
      </aside>
    </div>
  )
}
function ReadDocument({ id, search }: { id: string; search: string }) {
  const back = (
    <Link className="btn" replace to={{ pathname: '/wiki', search }}>
      <ArrowLeft />
      返回知识库
    </Link>
  )
  const path = { documentId: id }
  const detail = useQuery({
    queryKey: ['knowledge', 'detail', id],
    queryFn: () => unwrap(web.GET('/knowledge/documents/{documentId}', { params: { path } })),
  })
  const history = useQuery({
    queryKey: ['knowledge', 'history', id],
    queryFn: ({ signal }) =>
      choices((cursor) =>
        unwrap(
          web.GET('/knowledge/documents/{documentId}/revisions', {
            params: { path, query: { limit: 100, cursor } },
            signal,
          }),
        ),
      ),
  })
  const [revision, select] = useState<number>()
  const historical = useQuery({
    queryKey: ['revision', id, revision],
    enabled: !mockMode && !!revision && revision !== detail.data?.current.revision,
    queryFn: ({ signal }) =>
      unwrap(
        web.GET('/knowledge/documents/{documentId}/revisions/{revision}', {
          params: { path: { ...path, revision: revision! } },
          signal,
        }),
      ),
  })
  const [mode, show] = useState<'edit' | 'cite' | 'archive' | 'restore'>()
  const d = detail.data
  const change = useMutation({
    mutationFn: async () => {
      if (!d) throw Error('文档不可用')
      const header = versionHeaders(d.version)
      return mode === 'restore'
        ? unwrap(
            web.POST('/knowledge/documents/{documentId}/revisions/{revision}/restore', {
              params: { path: { ...path, revision: revision! }, header },
            }),
          )
        : unwrap(
            web.PUT('/knowledge/documents/{documentId}/archive', {
              params: { path, header },
              body: { archived: !d.archived },
            }),
          )
    },
    onSuccess: async () => {
      await cache.invalidateQueries()
      show(undefined)
      select(undefined)
    },
    onError: () => cache.invalidateQueries(),
  })
  if (!d)
    return (
      <div className="stack">
        {back}
        <QueryState query={detail} />
      </div>
    )
  if (mode === 'edit')
    return (
      <Editor
        initial={d.current}
        doc={d}
        close={() => show(undefined)}
        done={() => {
          show(undefined)
          select(undefined)
        }}
      />
    )
  const r = historical.data ?? history.data?.items.find((x) => x.revision === revision) ?? d.current
  const current = r.revision === d.current.revision
  const archiveLabel = d.archived ? '恢复文档' : '归档文档'
  return (
    <div className="phase-final stack">
      <div className="stack wiki-reader">
        <div className="apart wrap">
          <div className="row wrap">
            {back}
            <History />
            <select
              aria-label="修订历史"
              value={r.revision}
              onChange={(e) => select(Number(e.target.value))}
            >
              {(history.data?.items ?? [d.current]).map((x) => (
                <option key={x.revision} value={x.revision}>
                  v{x.revision}
                  {x.revision === d.current.revision ? ' · 当前版本' : ' · 历史版本'}
                </option>
              ))}
            </select>
            <StarDocument doc={d} />
          </div>
          <div className="row wrap">
            <button className="btn" onClick={() => show('archive')}>
              <Archive />
              {archiveLabel}
            </button>
            {!d.archived &&
              (current ? (
                <>
                  <button className="btn" onClick={() => show('edit')}>
                    <Pencil />
                    编辑文档
                  </button>
                  {mockMode && (
                    <button className="btn primary" onClick={() => show('cite')}>
                      <MessageSquareText />
                      引用到任务
                    </button>
                  )}
                </>
              ) : (
                <button className="btn primary" onClick={() => show('restore')}>
                  <RotateCcw />
                  恢复此版本
                </button>
              ))}
          </div>
        </div>
        {history.error && <QueryState query={history} />}
        {historical.error && <QueryState query={historical} />}
        {d.archived && <p className="notice">文档已归档，恢复后可继续编辑。</p>}
        <ReaderArticle key={r.revision} revision={r} />
        {d.referencedBy.length > 0 && (
          <div className="row wrap">
            <strong>{mockMode ? '引用过此文档的任务' : '来源任务'}</strong>
            {d.referencedBy.map((t) => (
              <TaskLink key={t} id={t} />
            ))}
          </div>
        )}
      </div>
      {mode === 'cite' && <ReferenceTask rev={d.current} close={() => show(undefined)} />}
      {(mode === 'archive' || mode === 'restore') && (
        <Modal
          title={mode === 'restore' ? '恢复历史修订' : archiveLabel}
          close={() => {
            if (!change.isPending) show(undefined)
          }}
        >
          <div className="stack">
            <p>
              {mode === 'restore'
                ? '将 v' + r.revision + ' 保存为新修订，保留所有历史版本及原有引用。'
                : d.archived
                  ? '恢复后，此文档将重新出现在知识库中。'
                  : mockMode
                    ? '归档后将无法新建引用，已发送的消息仍可查看原文。'
                    : '可从已归档列表恢复文档，历史修订会保留。'}
            </p>
            {change.error && <p role="alert">{change.error.message}</p>}
            <div className="apart">
              <button className="btn" disabled={change.isPending} onClick={() => show(undefined)}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={change.isPending}
                onClick={() => change.mutate()}
              >
                {mode === 'archive' && !d.archived ? '确认归档' : '确认恢复'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
function ReferenceTask({ rev, close }: { rev: Revision; close: () => void }) {
  const tasks = useTasks(),
    rooms = useRooms()
  const [id, set] = useState('')
  const navigate = useNavigate()
  const available =
    tasks.data?.items.filter((t) => rooms.data?.items.some((s) => s.sessionId === t.sessionId)) ?? []
  const task = available.find((t) => t.taskId === id)
  return (
    <Modal title="引用到任务" close={close}>
      <div className="stack">
        <p>
          {rev.title} · v{rev.revision}
        </p>
        <small>选择未归档会话下的任务。引用将加入对话草稿，需手动发送。</small>
        {!tasks.data ? (
          <QueryState query={tasks} />
        ) : !rooms.data ? (
          <QueryState query={rooms} />
        ) : (
          <select aria-label="引用目标任务" value={id} onChange={(e) => set(e.target.value)}>
            <option value="">{available.length ? '选择目标任务' : '暂无可用任务'}</option>
            {available.map((t) => (
              <option value={t.taskId} key={t.taskId}>
                {t.name} · {t.taskId}
              </option>
            ))}
          </select>
        )}
        <button
          className="btn primary"
          disabled={!task}
          onClick={() => {
            if (task) {
              addCitation(task.sessionId + ':' + task.taskId, rev)
              navigate('/tasks/' + task.taskId + '?chat=1')
            }
          }}
        >
          加入对话草稿
        </button>
      </div>
    </Modal>
  )
}
