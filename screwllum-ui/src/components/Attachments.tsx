import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowUpRight, FileText, Paperclip, Upload } from 'lucide-react'
import { api, unwrap, type S, mutationHeaders, cache, versionHeaders, mockMode } from '../api/client'
import { useAttachments, toggleId } from '../api/workspace'
import { Modal, QueryState } from './ui/common'

export const sizeText = (bytes: number) =>
  bytes >= 1048576
    ? (bytes / 1048576).toFixed(1) + ' MiB'
    : bytes >= 1024
      ? Math.ceil(bytes / 1024) + ' KB'
      : bytes + ' B'

export function UploadFile({
  sessionId,
  after,
}: {
  sessionId: string
  after?: (item: S['Attachment']) => void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const save = useMutation({
    mutationFn: (file: File) => {
      if (!file.size || file.size > 20 * 1024 * 1024) throw Error('文件不能为空，单个文件最多 20 MiB。')
      const body = new FormData()
      body.append('file', file)
      return unwrap(
        api.POST('/sessions/{sessionId}/attachments', {
          params: { path: { sessionId }, header: mutationHeaders() },
          body: { file: file.name },
          bodySerializer: () => body,
        }),
      )
    },
    onSuccess: () => cache.invalidateQueries(),
  })
  return (
    <div className="upload">
      <input
        ref={picker}
        type="file"
        aria-label="选择本地文件"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) save.mutate(f, { onSuccess: after })
          e.target.value = ''
        }}
      />
      <button
        type="button"
        className="btn"
        disabled={save.isPending}
        onClick={() => picker.current?.click()}
      >
        <Upload />
        {save.isPending ? '处理中…' : '添加附件'}
      </button>
      {save.error && <p role="alert">{save.error.message}</p>}
    </div>
  )
}

export function PreviewFile({ item, close }: { item: S['Attachment']; close: () => void }) {
  const { sessionId, attachmentId, file } = item
  const preview = useQuery({
    queryKey: ['preview', sessionId, attachmentId],
    queryFn: () =>
      unwrap(
        api.GET('/sessions/{sessionId}/attachments/{attachmentId}/preview', {
          params: { path: { sessionId, attachmentId } },
        }),
      ),
  })
  return (
    <Modal title="附件预览" close={close}>
      <div className="stack">
        <div className="row">
          <span className="tile blue">
            <FileText />
          </span>
          <div>
            <strong>{file.name}</strong>
            <small>
              {sizeText(file.bytes)} · {file.mediaType}
            </small>
          </div>
        </div>
        {preview.data ? (
          <>
            <pre className="preview">{preview.data.text ?? preview.data.reason}</pre>
            {preview.data.truncated && <small>仅显示部分内容</small>}
          </>
        ) : (
          <QueryState query={preview} />
        )}
        <small>SHA-256　{file.sha256}</small>
        {item.taskIds.length > 0 && (
          <div className="row wrap">
            {item.taskIds.map((id) => (
              <Link className="link" key={id} to={'/tasks/' + id}>
                {id}
                <ArrowUpRight />
              </Link>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
function BindFile({
  item,
  room,
  close,
}: {
  item: S['Attachment']
  room: S['SessionDetail']
  close: () => void
}) {
  const [ids, setIds] = useState(item.taskIds)
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/sessions/{sessionId}/attachments/{attachmentId}/tasks', {
          params: {
            path: { sessionId: item.sessionId, attachmentId: item.attachmentId },
            header: versionHeaders(item.version),
          },
          body: { taskIds: ids },
        }),
      ),
    onSuccess: async () => {
      await cache.invalidateQueries()
      close()
    },
    onError: () => cache.invalidateQueries({ queryKey: ['attachments'] }),
  })
  return (
    <Modal title="管理引用" close={close}>
      <div className="stack">
        <strong>{item.file.name}</strong>
        <small>只可引用到「{room.session.title}」的关联任务。取消全部勾选会保留会话附件。</small>
        {room.tasks.map((t) => (
          <label className="check-line" key={t.taskId}>
            <input
              type="checkbox"
              checked={ids.includes(t.taskId)}
              onChange={() => setIds(toggleId(ids, t.taskId))}
            />
            <span>
              {t.name}
              <small>{t.taskId}</small>
            </span>
          </label>
        ))}
        {!room.tasks.length && <p className="muted">会话尚未关联任务。</p>}
        {save.error && <p role="alert">{save.error.message}</p>}
        <div className="apart">
          <button className="link" onClick={() => setIds([])}>
            清空引用
          </button>
          <button className="btn primary" disabled={save.isPending} onClick={() => save.mutate()}>
            保存引用
          </button>
        </div>
      </div>
    </Modal>
  )
}
export function Attachments({ room, taskId }: { room: S['SessionDetail']; taskId?: string }) {
  const query = useAttachments(room.session.sessionId)
  const [q, search] = useState('')
  const [only, setOnly] = useState(false)
  const [preview, show] = useState<S['Attachment']>()
  const [edit, manage] = useState<S['Attachment']>()
  const readOnly = room.session.state === 'archived'
  if (!query.data) return <QueryState query={query} />
  const items = query.data.items.filter(
    (f) =>
      f.file.name.toLowerCase().includes(q.trim().toLowerCase()) &&
      (!taskId || !only || f.taskIds.includes(taskId)),
  )
  return (
    <div className="stack file-panel">
      <div className="apart">
        <strong>会话附件 · {query.data.total}</strong>
        {!readOnly && <UploadFile sessionId={room.session.sessionId} />}
      </div>
      {!readOnly && (
        <small>
          {mockMode ? '仅在本地读取文件，当前标签页保存文件信息和文本预览。' : ''}单个文件最多 20 MiB。
        </small>
      )}
      <input
        className="field"
        placeholder="搜索附件名称"
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      {taskId && (
        <label className="row">
          <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
          仅显示当前任务引用
        </label>
      )}
      {!items.length && <p className="state">暂无匹配附件</p>}
      {items.map((f) => (
        <section className="context-card" key={f.attachmentId}>
          <button className="row file-name" onClick={() => show(f)}>
            <span className="tile blue">
              <FileText />
            </span>
            <span>
              {f.file.name}
              <small>
                {sizeText(f.file.bytes)} ·{' '}
                {f.taskIds.length ? '已引用至 ' + f.taskIds.length + ' 个任务' : '仅此会话'}
              </small>
            </span>
          </button>
          {f.taskIds.map((id) => (
            <Link className="link" key={id} to={'/tasks/' + id}>
              <Paperclip />
              {room.tasks.find((t) => t.taskId === id)?.name ?? id}
            </Link>
          ))}
          <div className="apart">
            <button className="link accent" onClick={() => show(f)}>
              预览
            </button>
            {!readOnly && (
              <button className="link accent" onClick={() => manage(f)}>
                管理引用
              </button>
            )}
          </div>
        </section>
      ))}
      {preview && <PreviewFile item={preview} close={() => show(undefined)} />}
      {edit && <BindFile room={room} item={edit} close={() => manage(undefined)} />}
    </div>
  )
}

export function AttachmentChoices({
  sessionId,
  value,
  change,
}: {
  sessionId: string
  value: string[]
  change: (ids: string[]) => void
}) {
  const query = useAttachments(sessionId)
  const [preview, show] = useState<S['Attachment']>()
  if (!query.data) return <QueryState query={query} />
  return (
    <div className="file-choices">
      <div className="apart">
        <strong>会话附件 · 已选 {value.length}</strong>
        <UploadFile
          key={sessionId}
          sessionId={sessionId}
          after={(f) => change([...value, f.attachmentId])}
        />
      </div>
      {mockMode && <small>本地演示仅保存文件信息和文本预览。新增附件会先存到会话中。</small>}
      {query.data.items.map((f) => (
        <div className="apart" key={f.attachmentId}>
          <label className="row">
            <input
              type="checkbox"
              checked={value.includes(f.attachmentId)}
              onChange={() => change(toggleId(value, f.attachmentId))}
            />
            {f.file.name}
          </label>
          <button type="button" className="link" onClick={() => show(f)}>
            {sizeText(f.file.bytes)} · 预览
          </button>
        </div>
      ))}
      {preview && <PreviewFile item={preview} close={() => show(undefined)} />}
    </div>
  )
}
