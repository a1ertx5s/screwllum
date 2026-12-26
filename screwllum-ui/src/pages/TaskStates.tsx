import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ClipboardList, Clock, Lock, RefreshCw, TriangleAlert, WifiOff } from 'lucide-react'
import { useTasks } from '../api/client'
import { Status, QueryState } from '../components/ui/common'
import { SwitchGroup } from '../components/ui/SwitchGroup'

const scenes = {
  empty: [
    '首次使用',
    ClipboardList,
    '从第一项任务开始',
    '尚未创建任务。先登记授权，再核对目标、模型和预算。',
    '',
  ],
  loading: ['加载中', Clock, '正在加载任务', '正在同步任务进度和审批状态…', ''],
  error: [
    '加载失败',
    TriangleAlert,
    '暂时无法加载任务',
    '未能取得最新的任务列表。之前的筛选和草稿均已保留。',
    '重试',
  ],
  denied: [
    '无权限',
    Lock,
    '没有查看任务的权限',
    '请联系工作空间负责人。权限恢复后可重新检查。',
    '模拟恢复权限',
  ],
  offline: [
    '离线',
    WifiOff,
    '当前离线，仅显示上次同步的记录',
    '本页暂时只读，恢复后将重新核对任务进度。',
    '模拟恢复连接',
  ],
} as const
function Snapshot() {
  const tasks = useTasks()
  const [snapshot, save] = useState(
    () => tasks.data && { items: tasks.data.items, time: tasks.dataUpdatedAt },
  )
  useEffect(() => {
    if (!snapshot && tasks.data) save({ items: tasks.data.items, time: tasks.dataUpdatedAt })
  }, [tasks.data, tasks.dataUpdatedAt, snapshot])
  if (!snapshot) return <QueryState query={tasks} />
  return (
    <>
      <small>最后同步于 {new Date(snapshot.time).toLocaleString('zh-CN')}</small>
      {snapshot.items.slice(0, 3).map((t) => (
        <div className="apart offline-row" key={t.taskId}>
          <strong>
            {t.name}
            <small>
              {t.taskId} · {t.progress}%
            </small>
          </strong>
          <Status task={t} />
        </div>
      ))}
    </>
  )
}
export function TaskStates() {
  const navigate = useNavigate()
  const { state } = useLocation()
  const back = state?.taskList ?? '/tasks'
  const scene = useParams().scene as keyof typeof scenes
  useEffect(() => {
    if (scene !== 'loading') return
    const timer = setTimeout(() => navigate(back, { replace: true }), 1800)
    return () => clearTimeout(timer)
  }, [scene, back, navigate])
  if (!Object.hasOwn(scenes, scene)) return <Navigate to={back} replace />
  const [, Icon, title, description, action] = scenes[scene]
  return (
    <div className="stack">
      <div className="apart wrap catalog-heading">
        <div>
          <h1>任务中心</h1>
          <small>仅预览任务列表的不同状态。切换场景不会清除当前标签页的数据。</small>
        </div>
        <Link className="btn" replace to={back}>
          <ArrowLeft />
          返回任务列表
        </Link>
      </div>
      <section className="card pad">
        <SwitchGroup className="task-states" label="任务列表示例">
          {Object.entries(scenes).map(([key, [label]]) => (
            <button
              key={key}
              aria-pressed={scene === key}
              onClick={() => navigate('/tasks/states/' + key, { replace: true, state })}
            >
              {label}
            </button>
          ))}
        </SwitchGroup>
        <div key={scene} role="status" className="scene-message stack pane-enter">
          <span className={'tile ' + (['error', 'offline'].includes(scene) ? 'orange' : 'blue')}>
            <Icon />
          </span>
          <h2>{title}</h2>
          <p className="muted">{description}</p>
          {scene === 'empty' && (
            <div className="row">
              <Link className="btn" to="/access">
                查看授权
              </Link>
              <Link className="btn primary" to="/tasks/new" state={state}>
                新建任务
              </Link>
            </div>
          )}
          {action && (
            <button
              className="btn primary"
              onClick={() => navigate('/tasks/states/loading', { replace: true, state })}
            >
              <RefreshCw />
              {action}
            </button>
          )}
        </div>
        {scene === 'offline' && <Snapshot />}
        {scene === 'loading' &&
          [1, 2, 3].map((n) => <div key={n} className="task-skeleton" aria-hidden="true" />)}
      </section>
    </div>
  )
}
