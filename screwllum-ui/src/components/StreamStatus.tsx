import { useState } from 'react'
import { Radio, WifiOff, RefreshCw } from 'lucide-react'
import { mockMode } from '../api/client'
import { useStream, pauseEvents, reconnect } from '../api/events'
import { Modal } from './ui/common'

const labels = {
  online: '实时在线',
  connecting: '正在连接',
  reconnecting: '正在重连',
  resetting: '正在同步',
  offline: '网络离线',
  paused: '接收已暂停',
}
const stamp = (value: number | null) =>
  value ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) : '尚未同步'

export function StreamStatus() {
  const status = useStream((s) => s.status)
  const [open, show] = useState(false)
  const Icon = ['reconnecting', 'offline', 'paused'].includes(status) ? WifiOff : Radio
  return (
    <>
      <button
        className={'row stream-status ' + status}
        aria-label="实时连接"
        title={labels[status]}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <Icon />
        <span>{labels[status]}</span>
      </button>
      {open && (
        <Modal title="实时连接" close={() => show(false)}>
          <ConnectionInfo />
        </Modal>
      )}
    </>
  )
}

function ConnectionInfo() {
  const { status, lastSync, received, retryIn, lastRecovery } = useStream()
  const live = status === 'online'
  return (
    <div className="stack">
      <div className="apart">
        <strong>工作空间事件流</strong>
        <span role="status" className={'badge ' + (live ? 'green' : 'orange')}>
          <i className="dot" />
          {labels[status]}
        </span>
      </div>
      <div className="stream-info">
        <span>
          连接方式<b>SSE{mockMode ? ' · 本地演示' : ''}</b>
        </span>
        <span>
          上次同步<b>{stamp(lastSync)}</b>
        </span>
        <span>
          本次收到<b>{received} 条事件</b>
        </span>
      </div>
      {lastRecovery && (
        <div className="apart wrap recovery-summary">
          <span>最近一次恢复</span>
          <strong>{lastRecovery === 'snapshot' ? '已重新读取快照' : '已从断点接续'}</strong>
        </div>
      )}
      <p>
        {status === 'paused'
          ? '仅暂停当前标签页的实时推送，模拟任务和报告仍会继续。恢复后自动补收事件。'
          : status === 'offline'
            ? '网络恢复后自动重连。当前显示上次同步的数据，未发送的草稿会保留。'
            : '会话、任务和工作台共用一条连接。断线后自动补收事件，记录过期时重新读取快照。'}
      </p>
      {status === 'reconnecting' && (
        <div className="apart wrap">
          <small>自动重试间隔 {retryIn} 秒</small>
          <button className="btn soft" onClick={reconnect}>
            <RefreshCw />
            立即重连
          </button>
        </div>
      )}
      {mockMode && status === 'paused' ? (
        <button className="btn primary" onClick={reconnect}>
          <RefreshCw />
          恢复接收
        </button>
      ) : (
        mockMode && (
          <div className="row wrap">
            <button className="btn soft" disabled={!live} onClick={pauseEvents}>
              暂停接收
            </button>
            <button
              className="btn"
              disabled={!live}
              onClick={async () => (await import('../mocks/events')).closeStreams()}
            >
              模拟断线
            </button>
            <button
              className="btn"
              disabled={!live}
              onClick={async () => (await import('../mocks/events')).closeStreams(true)}
            >
              模拟游标失效
            </button>
          </div>
        )
      )}
    </div>
  )
}

export function StreamWarning() {
  const status = useStream((s) => s.status)
  const time = useStream((s) => (s.status === 'online' ? null : s.lastSync))
  if (status === 'online') return null
  return (
    <div className="apart stream-warning" role="status">
      <span>
        {labels[status]} · {time ? '上次同步 ' + stamp(time) : '正在获取消息'}
      </span>
      {(status === 'reconnecting' || status === 'paused') && (
        <button className="link" onClick={reconnect}>
          {status === 'paused' ? '恢复接收' : '立即重连'}
        </button>
      )}
    </div>
  )
}
