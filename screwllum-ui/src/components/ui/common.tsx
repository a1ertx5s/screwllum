import { useEffect, useState, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Maximize, Minimize, X, RefreshCw } from 'lucide-react'
import type { Task } from '../../api/client'

export const statusText = {
  active: '运行中',
  completed: '已完成',
  draft: '未开始',
  paused: '已暂停',
  closing: '收尾中',
  cancelled: '提前结束',
  failed: '失败',
}
export function Status({ task }: { task: Task }) {
  return (
    <span
      className={
        'badge ' + (task.status === 'active' ? 'green' : task.status === 'paused' ? 'orange' : 'gray')
      }
    >
      <i className="dot" />
      {statusText[task.status]}
    </span>
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
  drawer = false,
  subtitle,
  tools,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
  drawer?: boolean
  subtitle?: string
  tools?: ReactNode
}) {
  const [max, setMax] = useState(false)
  const [opener] = useState(() => document.activeElement)
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          className={
            'modal ' +
            (drawer ? 'creation-drawer ' : '') +
            (wide ? 'wide ' : '') +
            (max ? 'maximize' : '')
          }
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (opener instanceof HTMLElement && opener.isConnected) {
              event.preventDefault()
              opener.focus({ preventScroll: true })
            }
          }}
        >
          <div className="apart modal-head">
            <Dialog.Title>
              {title}
              {subtitle && <span className="modal-subtitle">{subtitle}</span>}
            </Dialog.Title>
            <div className="row">
              {tools}
              {wide && (
                <button
                  aria-label={max ? '还原窗口' : '放大窗口'}
                  className="icon"
                  onClick={() => setMax(!max)}
                >
                  {max ? <Minimize /> : <Maximize />}
                </button>
              )}
              <Dialog.Close className="icon" aria-label="关闭">
                <X />
              </Dialog.Close>
            </div>
          </div>
          <div className="modal-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function QueryState({ query }: { query: { error: Error | null; refetch: () => unknown } }) {
  return (
    <div className="state" role="status">
      {query.error ? (
        <>
          <p>{query.error.message}</p>
          <button className="btn" onClick={() => query.refetch()}>
            <RefreshCw />
            重新加载
          </button>
        </>
      ) : (
        <p>正在加载…</p>
      )}
    </div>
  )
}
export function useNarrow(query = '(max-width: 1080px)') {
  const [narrow, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const changed = () => set(media.matches)
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [query])
  return narrow
}
const localTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const localDay = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
})
export const monthDay = (value: string) =>
  value.endsWith('Z') ? localDay.format(new Date(value)).replace('/', '-') : value.slice(5, 10)
export const clock = (value: string) =>
  value.endsWith('Z') ? localTime.format(new Date(value)) : value.slice(11, 19)
export function Pi({ size = 32 }: { size?: number }) {
  return <img src="/pi.svg" width={size} height={size} alt="" className="pi" />
}
