import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useHistory } from '../api/history'
import { useQuery, useMutation } from '@tanstack/react-query'
import { useDrafts, draftValue, addCitation, importLiveDraft, type Draft } from '../api/drafts'
import { AutoContinue } from './AutoContinue'
import { MessageMarkdown } from './MessageMarkdown'
import { KnowledgePicker, RevisionDialog } from './Knowledge'
import { useDocuments, useSettings } from '../api/workspace'
import { Generating, recoverBusy, RetryReply, useTurnCommands } from './TurnControls'
import { StreamWarning } from './StreamStatus'
import { useStream } from '../api/events'
import { readTurn, rememberTurn, refreshChat, turnKey } from '../api/turnEvents'
import {
  Repeat2,
  BookOpen,
  ArrowDown,
  Square,
  ArrowUp,
  ArrowUpRight,
  AtSign,
  ChevronRight,
  ClipboardList,
  Clock,
  Layers,
  PanelRightClose,
  Paperclip,
  Plus,
  Quote,
  Sparkles,
  X,
} from 'lucide-react'
import {
  web,
  mockMode,
  ApiError,
  cache,
  mutationHeaders,
  unwrap,
  type Task,
  type S,
} from '../api/client'
import { useAttachments } from '../api/workspace'
import { AttachmentChoices, PreviewFile } from './Attachments'
import { clock, Pi, Modal, QueryState } from './ui/common'

type Props = {
  sessionId: string
  task?: Task
  embedded?: boolean
  close?: () => void
  openNode?: (id: string) => void
  model?: string
  room?: S['SessionDetail']
  readOnly?: boolean
  changeTarget?: (id: string) => void
}
export function Chat({
  sessionId,
  task,
  embedded = false,
  close,
  openNode,
  model,
  room,
  readOnly = false,
  changeTarget,
}: Props) {
  const [params] = useSearchParams()
  const taskId = task?.taskId
  const scope = sessionId + ':' + (taskId ?? 'session')
  useLayoutEffect(() => {
    if (!mockMode) importLiveDraft(sessionId, taskId)
  }, [sessionId, taskId])
  const draft = draftValue(useDrafts((s) => s.drafts[scope]))
  const [picker, choose] = useState(false)
  const [original, openOriginal] = useState<S['CiteInput']>()
  const settings = useSettings().data
  const preferences = settings?.preferences
  const allocation = settings?.allocation
  const missingModel =
    !mockMode &&
    settings &&
    (!settings.providers.length ||
      allocation?.assignment[allocation.mode === 'shared' ? 'shared' : 'pi'] === 'unconfigured')
  const refs = draft.citations ?? []
  const active = useDocuments({}, !!refs.length)
  const outdated = refs.some(
    (ref) =>
      !active.data?.items.some(
        (d) => d.documentId === ref.documentId && d.current.revision === ref.revision,
      ),
  )
  const edit = useDrafts((s) => s.edit)
  const files = useAttachments(sessionId)
  const [pick, setPick] = useState(false)
  const [preview, show] = useState<S['Attachment']>()
  const [menu, setMenu] = useState(-1)
  const [filter, select] = useState<'all' | 'session' | 'task'>('all')
  const targets = [
    { id: '', label: '整个会话' },
    ...(room?.tasks ?? []).map((t) => ({ id: t.taskId, label: t.name })),
  ]
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const messages = useHistory(sessionId, embedded ? taskId : undefined, filter, taskId)
  const items = messages.items
  // Live replies have no replyTo. The trigger and response share the turn ID.
  const autoTurns = new Set(
    items.filter((m) => m.role === 'system' && m.text.startsWith('[自动续跑]')).map((m) => m.turnId),
  )
  const userTurns = new Set(items.filter((m) => m.role === 'user').map((m) => m.turnId))
  const visible = items.filter(
    (m) => embedded || filter === 'all' || m.taskId === (filter === 'session' ? null : taskId),
  )
  const earlier = useRef<number | null>(null)
  function loadEarlier() {
    if (!messages.hasNextPage || messages.isFetchingNextPage) return
    earlier.current = log.current?.scrollHeight ?? null
    void messages.fetchNextPage()
  }
  const command = useTurnCommands(sessionId)
  const online = useStream((s) => s.status === 'online')
  const live = room?.activeTurn
  const runningId = live?.turnId ?? ''
  const turn = useQuery({
    queryKey: turnKey(sessionId, runningId),
    enabled: !!runningId,
    queryFn: () => readTurn(sessionId, runningId),
    refetchInterval: mockMode ? false : 2000,
  })
  useEffect(() => {
    if (turn.data && turn.data.status !== 'queued' && turn.data.status !== 'streaming')
      void refreshChat(sessionId)
  }, [turn.data, sessionId])
  const here = live && live.taskId === (taskId ?? null) && (filter !== 'session' || !taskId)
  const attempts = new Map<string, number>()
  const liveTarget = room?.tasks.find((t) => t.taskId === live?.taskId)?.name ?? '整个会话'
  const blocked = !!live || command.isPending || !online
  const follow = useRef(true)
  const [showLatest, setLatest] = useState(false)
  function bottom() {
    follow.current = true
    setLatest(false)
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }
  const send = useMutation({
    mutationFn: ({
      value,
      id,
      header,
    }: {
      value: Draft
      id: string | undefined
      key: string
      header: ReturnType<typeof mutationHeaders>
    }) =>
      unwrap(
        web.POST('/sessions/{sessionId}/messages', {
          signal: mockMode ? undefined : AbortSignal.timeout(30000),
          params: { path: { sessionId }, header },
          body: {
            attachmentIds: value.attachmentIds,
            replyTo: value.replyTo,
            text: value.text.trim(),
            taskId: id ?? null,
            citations: !mockMode
              ? []
              : (value.citations?.map(({ documentId, revision }) => ({ documentId, revision })) ?? []),
          },
        }),
      ),
    onError: (err) => recoverBusy(sessionId, err),
    onSuccess: async (turn, { value, key }) => {
      rememberTurn(turn)
      if (
        draftValue(useDrafts.getState().drafts[key]) === value ||
        (typeof useDrafts.getState().drafts[key] === 'string' &&
          useDrafts.getState().drafts[key] === value.text)
      )
        edit(key, { text: '', attachmentIds: [], citations: [], replyTo: undefined })
      await refreshChat(sessionId)
      if (value.citations?.length) await cache.invalidateQueries({ queryKey: ['knowledge'] })
      await cache.invalidateQueries({ queryKey: ['rooms'] })
      input.current?.focus()
    },
  })
  const error = send.error ?? command.error
  const uncertain = !mockMode && !!error && (!(error instanceof ApiError) || error.status >= 500)
  useLayoutEffect(() => {
    earlier.current = null
    bottom()
  }, [scope, filter])
  useLayoutEffect(() => {
    if (earlier.current !== null && !messages.isFetchingNextPage && log.current) {
      log.current.scrollTop += log.current.scrollHeight - earlier.current
      earlier.current = null
    } else if (follow.current) bottom()
  }, [messages.data, live?.turnId, messages.isFetchingNextPage])
  useEffect(() => {
    const id = params.get('message')
    if (!id || !messages.data) return
    const element = document.getElementById('message-' + id)
    element?.scrollIntoView({ block: 'center' })
    element?.classList.add('highlight')
    return () => element?.classList.remove('highlight')
  }, [params, !!messages.data])
  function submit() {
    if (readOnly || uncertain || outdated || !draft.text.trim() || send.isPending || blocked) return
    command.reset()
    bottom()
    if ((filter === 'session' && taskId) || (filter === 'task' && !taskId)) select('all')
    send.mutate({ value: draft, key: scope, id: taskId, header: mutationHeaders() })
  }
  function target(id: string) {
    setMenu(-1)
    if (!id && filter === 'task') select('all')
    changeTarget?.(id)
    input.current?.focus()
  }
  function quote(m: S['Message']) {
    edit(sessionId + ':' + (m.taskId ?? 'session'), { replyTo: m.messageId })
    target(m.taskId ?? '')
  }
  function retryReply(m: S['Message']) {
    send.reset()
    bottom()
    command.mutate({ action: 'retry', turnId: m.turnId, header: mutationHeaders() })
  }
  const find = (id: string) => files.data?.items.find((f) => f.attachmentId === id)
  const orig = items.find((m) => m.messageId === draft.replyTo)
  return (
    <section className="chat card">
      {embedded ? (
        <>
          <div className="apart chat-head">
            <div className="row">
              <Pi size={34} />
              <h2>Pi Engine</h2>
              <span className="badge blue">会话助手</span>
            </div>
            {close && (
              <button className="icon" aria-label="收起任务对话" onClick={close}>
                <PanelRightClose />
              </button>
            )}
          </div>
          <div className="apart chat-range">
            <Link className="link" to={'/sessions/' + sessionId}>
              全部会话消息 <ArrowUpRight />
            </Link>
            <span className="badge blue">
              <ClipboardList />
              当前任务
            </span>
          </div>
        </>
      ) : (
        <div className="row history-picker">
          <select
            aria-label="查看消息范围"
            value={filter}
            onChange={(e) => select(e.target.value as typeof filter)}
          >
            <option value="all">全部会话消息</option>
            <option value="session">仅会话级消息</option>
            {task && <option value="task">仅收件任务消息</option>}
          </select>
        </div>
      )}
      <StreamWarning />
      {missingModel && !readOnly && (
        <small className="notice">
          当前工作区尚未配置模型，发送后无法生成回复。{' '}
          <Link to="/settings/models" className="link">
            查看模型设置
          </Link>
        </small>
      )}
      <div
        key={filter === 'task' ? scope : filter}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 44
          setLatest(!follow.current)
          if (el.scrollTop < 4 && earlier.current === null) loadEarlier()
        }}
        className="messages pane-enter"
        ref={log}
        role="log"
        aria-label="Pi 消息"
      >
        {!messages.data && <QueryState query={messages} />}
        {messages.hasNextPage && (
          <button className="link accent" disabled={messages.isFetchingNextPage} onClick={loadEarlier}>
            查看更早消息
          </button>
        )}
        {visible.map((m) => {
          if (m.role === 'system' && autoTurns.has(m.turnId))
            return (
              <div
                key={m.messageId}
                id={'message-' + m.messageId}
                data-message={m.messageId}
                className="message continue-marker"
              >
                <Repeat2 aria-hidden="true" />
                {live?.userMessageId === m.messageId ? '自动续跑中' : '已触发自动续跑'}
                <time dateTime={m.createdAt}>{clock(m.createdAt).slice(0, 5)}</time>
              </div>
            )
          const isUser = m.role === 'user'
          const streaming = m.state === 'streaming'
          const automatic = autoTurns.has(m.turnId)
          const question = m.role === 'assistant' ? m.replyTo : null
          const attempt = question ? (attempts.get(question) ?? 0) + 1 : 0
          if (question) attempts.set(question, attempt)
          const parent = items.find((p) => p.messageId === m.replyTo)
          return (
            <article
              data-message={m.messageId}
              className={'message ' + m.role}
              key={m.messageId}
              id={'message-' + m.messageId}
            >
              <div className="row message-meta">
                {!isUser && (
                  <>
                    <Pi size={embedded ? 23 : 30} />
                    <strong>Pi Engine</strong>
                  </>
                )}
                <small>{clock(m.createdAt).slice(0, 5)}</small>
                {!embedded &&
                  (m.taskId ? (
                    <Link className="badge blue" to={'/tasks/' + m.taskId}>
                      {room?.tasks.find((t) => t.taskId === m.taskId)?.name ?? m.taskId}
                    </Link>
                  ) : (
                    <small>整个会话</small>
                  ))}
              </div>
              {isUser && m.replyTo && (
                <button
                  className="quote-preview"
                  onClick={() => {
                    select('all')
                    requestAnimationFrame(() =>
                      document
                        .getElementById('message-' + m.replyTo)
                        ?.scrollIntoView({ block: 'center' }),
                    )
                  }}
                >
                  {parent?.text.slice(0, 100) ?? '引用的历史消息'}
                </button>
              )}
              {(m.text || streaming) &&
                (m.role === 'assistant' ? (
                  <MessageMarkdown text={m.text || '正在整理回复…'} streaming={streaming} />
                ) : (
                  <p>{m.text}</p>
                ))}
              {streaming && <Generating message={m} canInterrupt={!readOnly && online} />}
              {m.citations.map((c) => (
                <button className="cite-ref" key={c.documentId} onClick={() => openOriginal(c)}>
                  <BookOpen />
                  <span>
                    {c.title} · v{c.revision}
                    {c.archived
                      ? ' · 已归档'
                      : !c.available
                        ? ' · 不可用'
                        : c.latestRevision !== c.revision
                          ? ' · 已更新至 v' + c.latestRevision
                          : ''}
                  </span>
                </button>
              ))}
              {m.attachmentIds.map((id) => (
                <button className="link" key={id} onClick={() => show(find(id))}>
                  <Paperclip />
                  {find(id)?.file.name ?? id}
                </button>
              ))}
              {m.links.map((l) =>
                l.type === 'approval' ? (
                  <Link className="call review-call" key={l.id} to={'/reviews/' + l.id}>
                    <Clock />
                    {l.label}
                    <ChevronRight />
                  </Link>
                ) : (
                  l.type === 'node' &&
                  (openNode ? (
                    <button className="call" key={l.id} onClick={() => openNode(l.id)}>
                      <Layers />
                      {l.label}
                      <ChevronRight />
                    </button>
                  ) : (
                    <Link
                      className="call"
                      key={l.id}
                      to={'/tasks/' + m.taskId + '?node=' + encodeURIComponent(l.id)}
                    >
                      <Layers />
                      {l.label}
                      <ChevronRight />
                    </Link>
                  ))
                ),
              )}
              {!readOnly && !streaming && (
                <div className="row message-tools">
                  {(question || (!mockMode && m.role === 'assistant')) && (
                    <RetryReply
                      message={m}
                      automatic={automatic}
                      attempt={mockMode ? attempt : automatic || userTurns.has(m.turnId) ? 1 : 0}
                      disabled={uncertain || blocked || send.isPending}
                      onRetry={() => retryReply(m)}
                    />
                  )}
                  {!!m.text && (
                    <button className="link" disabled={uncertain} onClick={() => quote(m)}>
                      <Quote />
                      引用
                    </button>
                  )}
                  {isUser && mockMode && (
                    <Link
                      className="link"
                      aria-label="从此消息创建"
                      to={
                        '/tasks/new?' + new URLSearchParams({ sessionId, sourceMessageId: m.messageId })
                      }
                    >
                      <Plus />
                      新建任务
                    </Link>
                  )}
                </div>
              )}
            </article>
          )
        })}
        {showLatest && (
          <button className="row jump-live" onClick={bottom}>
            <ArrowDown />
            最新消息
          </button>
        )}
        {messages.data && !visible.length && (
          <div className="state">
            <Pi size={50} />
            <strong>与 Pi 开始讨论</strong>
            <small>在会话中整理目标，或切换到关联任务。</small>
          </div>
        )}
      </div>
      {readOnly ? (
        <div className="readonly">已归档 · 仅可查看消息与附件，恢复会话后可继续发送。</div>
      ) : (
        <div className="composer">
          {live && !here && (
            <div className="apart turn-busy" role="status">
              <span>Pi 正在回复「{liveTarget}」，草稿已保留。</span>
              {embedded ? (
                <Link
                  className="link"
                  to={'/sessions/' + sessionId + (live.taskId ? '?task=' + live.taskId : '')}
                >
                  查看回复
                </Link>
              ) : (
                <button
                  className="link"
                  onClick={() => {
                    target(live.taskId ?? '')
                    select('all')
                    bottom()
                  }}
                >
                  查看回复
                </button>
              )}
            </div>
          )}
          {embedded && !live && !uncertain && (
            <div className="row suggestions">
              {['汇总进度', '待验证项', '补充要求'].map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    edit(scope, { text: s })
                    input.current?.focus()
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          <div className="input-box">
            {embedded ? (
              <span className="badge blue">
                <ClipboardList />
                <span className="truncate">{task?.name}</span>
              </span>
            ) : (
              <select
                className="target-select"
                data-target={taskId ? 'task' : 'session'}
                aria-label="发送范围"
                disabled={uncertain}
                value={taskId ?? ''}
                onChange={(e) => target(e.target.value)}
              >
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            )}
            {!!refs.length && (
              <div className="cite-drafts">
                {refs.map((c) => (
                  <div className="row" key={c.documentId}>
                    <button className="cite-ref" onClick={() => openOriginal(c)}>
                      <BookOpen />
                      {c.title} · v{c.revision}
                    </button>
                    <button
                      className="icon"
                      aria-label={'移除引用 ' + c.title}
                      onClick={() =>
                        edit(scope, { citations: refs.filter((r) => r.documentId !== c.documentId) })
                      }
                    >
                      <X />
                    </button>
                  </div>
                ))}
                {outdated && !active.isPending && (
                  <small role="alert">文档已更新或归档，请重新选择或移除引用。</small>
                )}
              </div>
            )}
            {draft.replyTo && (
              <div className="apart quote-preview">
                <span className="truncate">引用　{orig?.text ?? draft.replyTo}</span>
                <button
                  aria-label="取消引用"
                  disabled={uncertain}
                  onClick={() => edit(scope, { replyTo: undefined })}
                >
                  <X />
                </button>
              </div>
            )}
            {!!draft.attachmentIds.length && (
              <div className="row wrap">
                {draft.attachmentIds.map((id) => (
                  <button
                    className="link"
                    disabled={uncertain}
                    key={id}
                    onClick={() =>
                      edit(scope, { attachmentIds: draft.attachmentIds.filter((x) => x !== id) })
                    }
                  >
                    <Paperclip />
                    {find(id)?.file.name ?? id}
                    <X />
                  </button>
                ))}
              </div>
            )}
            {!embedded && !uncertain && menu >= 0 && (
              <div className="target-menu" role="listbox" aria-label="选择收件任务">
                {targets.map((t, i) => (
                  <button
                    key={t.id}
                    role="option"
                    aria-selected={menu === i}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => target(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            <textarea
              aria-label="发送给 Pi"
              readOnly={uncertain}
              ref={input}
              maxLength={1800}
              placeholder={
                embedded ? '给 Pi Engine 发消息...' : '给 Pi Engine 发消息，或输入 @ 选择任务…'
              }
              value={draft.text}
              onChange={(e) => {
                if (!embedded && e.target.value === '@') {
                  setMenu(0)
                  return
                }
                edit(scope, { text: e.target.value })
              }}
              onBlur={() => setMenu(-1)}
              onKeyDown={(e) => {
                if (uncertain || e.nativeEvent.isComposing || e.keyCode === 229) return
                if (menu >= 0) {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    target(targets[menu].id)
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    setMenu(-1)
                    return
                  }
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    setMenu((menu + (e.key === 'ArrowDown' ? 1 : -1) + targets.length) % targets.length)
                    return
                  }
                  setMenu(-1)
                }
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  (preferences?.shortcut !== 'ctrl' || e.ctrlKey || e.metaKey)
                ) {
                  e.preventDefault()
                  submit()
                }
              }}
            />
            <div className={embedded ? 'apart' : 'row composer-bar'}>
              <div className="row composer-tools">
                <button
                  className="icon"
                  disabled={!mockMode}
                  aria-label="引用知识"
                  title={mockMode ? '引用知识' : '当前消息接口暂不支持知识引用'}
                  onClick={() => choose(true)}
                >
                  <BookOpen />
                </button>
                <button
                  className="icon"
                  aria-label="引用附件"
                  disabled={uncertain}
                  onClick={() => setPick(true)}
                >
                  <Paperclip />
                </button>
                {!embedded && (
                  <button
                    className="icon"
                    aria-label="选择收件范围"
                    disabled={uncertain}
                    onClick={() => {
                      input.current?.focus()
                      setMenu(0)
                    }}
                  >
                    <AtSign />
                  </button>
                )}
                <small className="row">
                  <Sparkles />
                  <span className="truncate">{model ?? 'Pi Engine'}</span>
                </small>
              </div>
              {!embedded && <AutoContinue sessionId={sessionId} />}
              {here ? (
                <button
                  className="icon stop-turn"
                  aria-label="停止回复"
                  title="停止回复，保留已生成的文字"
                  disabled={uncertain || command.isPending}
                  onClick={() => {
                    send.reset()
                    command.mutate({ action: 'stop', turnId: live.turnId, header: mutationHeaders() })
                  }}
                >
                  <Square />
                </button>
              ) : (
                <button
                  className="icon primary"
                  disabled={uncertain || outdated || !draft.text.trim() || send.isPending || blocked}
                  onClick={submit}
                  aria-label="发送消息"
                >
                  <ArrowUp />
                </button>
              )}
            </div>
          </div>
          {error && (
            <div role="alert">
              {uncertain
                ? '尚未收到回执，请先核对消息。'
                : error instanceof ApiError && error.problem.code === 'TURN_BUSY'
                  ? '会话已有回复进行中，已保留输入。'
                  : error.message}
              {uncertain && (
                <div className="row">
                  <button
                    className="link"
                    onClick={() => {
                      if (send.error && send.variables) send.mutate(send.variables)
                      else if (command.variables) command.mutate(command.variables)
                    }}
                  >
                    按原请求重试
                  </button>
                  <button
                    className="link"
                    onClick={() => {
                      send.reset()
                      command.reset()
                    }}
                  >
                    已核对，返回编辑
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {picker && (
        <KnowledgePicker
          close={() => choose(false)}
          pick={(r) => {
            addCitation(scope, r)
            choose(false)
          }}
        />
      )}
      {original && <RevisionDialog value={original} close={() => openOriginal(undefined)} />}
      {pick && (
        <Modal title="引用会话附件" close={() => setPick(false)}>
          <div className="stack">
            <AttachmentChoices
              sessionId={sessionId}
              value={draft.attachmentIds}
              change={(ids) => edit(scope, { attachmentIds: ids })}
            />
            <button className="btn primary" onClick={() => setPick(false)}>
              完成
            </button>
          </div>
        </Modal>
      )}
      {preview && <PreviewFile item={preview} close={() => show(undefined)} />}
    </section>
  )
}
