import { lazy, Suspense, useState } from 'react'

import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { BookOpen, ArrowUpRight } from 'lucide-react'
import { downloadFile } from '../api/results'
import { web, unwrap, type S } from '../api/client'
import { useDocuments } from '../api/workspace'
import { Modal, QueryState } from './ui/common'
import { DownloadButton, Timestamp } from './Catalog'

const Markdown = lazy(() => import('react-markdown'))
export function MarkdownText({ body }: { body: string }) {
  return (
    <div className="wiki-body">
      <Suspense fallback={<small>正在排版…</small>}>
        <Markdown
          skipHtml
          components={{
            img: ({ alt }) => <span>〔图片 · {alt || '未加载'}〕</span>,
            a: ({ children }) => <span>{children}</span>,
          }}
        >
          {body}
        </Markdown>
      </Suspense>
    </div>
  )
}
export function RevisionBody({ value: r }: { value: S['Revision'] }) {
  return (
    <div className="stack">
      <div className="apart wrap">
        <div>
          <h2>{r.title}</h2>
          <small>
            v{r.revision} · <Timestamp value={r.createdAt} />
            {r.restoredFrom ? ' · 恢复自 v' + r.restoredFrom : ''}
          </small>
        </div>
        <DownloadButton
          label="导出 Markdown"
          name={r.documentId + '-v' + r.revision + '.md'}
          get={() =>
            downloadFile(
              web.GET('/knowledge/documents/{documentId}/revisions/{revision}/file', {
                params: { path: { documentId: r.documentId, revision: r.revision } },
                parseAs: 'blob',
              }),
            )
          }
        />
      </div>
      {!!r.tags.length && (
        <div className="row wrap">
          {r.tags.map((t) => (
            <span className="badge blue" key={t}>
              {t}
            </span>
          ))}
        </div>
      )}
      <MarkdownText body={r.body} />
      {!!r.sources.length && (
        <div className="row wrap">
          <strong>原始来源</strong>
          {r.sources.map((s) => (
            <Link
              className="link accent"
              to={(s.type === 'finding' ? '/issues/' : '/library/') + s.id}
              key={s.id}
            >
              {s.id}
              <ArrowUpRight />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
export function RevisionDialog({ value, close }: { value: S['CiteInput']; close: () => void }) {
  const { documentId, revision } = value
  const info = useQuery({
    queryKey: ['revision', documentId, revision],
    queryFn: () =>
      unwrap(
        web.GET('/knowledge/documents/{documentId}/revisions/{revision}', {
          params: { path: { documentId, revision } },
        }),
      ),
  })
  return (
    <Modal title={'引用原文 · v' + revision} close={close} wide>
      {info.data ? <RevisionBody value={info.data} /> : <QueryState query={info} />}
    </Modal>
  )
}
export function KnowledgePicker({
  close,
  pick,
}: {
  close: () => void
  pick: (r: S['Revision']) => void
}) {
  const [query, search] = useState('')
  const docs = useDocuments({ query: query.trim() || undefined })
  return (
    <Modal title="引用知识文档" close={close}>
      <input
        className="field"
        placeholder="搜索文档或标签"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {docs.data ? (
        docs.data.items.map((d) => (
          <button key={d.documentId} className="list-row" onClick={() => pick(d.current)}>
            <span className="row">
              <BookOpen />
              {d.current.title}
            </span>
            <small>v{d.current.revision}</small>
          </button>
        ))
      ) : (
        <QueryState query={docs} />
      )}
      {docs.data?.total === 0 && <div className="state">没有匹配的在用文档</div>}
    </Modal>
  )
}
