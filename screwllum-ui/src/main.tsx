import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { cache, mockMode } from './api/client'
import { readSetup, setupIssue } from './api/setup'
import { startEvents } from './api/events'
import { App } from './App'
import './styles/base.css'
import './styles/dashboard.css'
import './styles/workspace.css'

const root = createRoot(document.getElementById('root')!)
async function boot() {
  if (mockMode) {
    const { startMocks } = await import('./mocks/browser')
    await startMocks()
  }
  await checkStartup()
}

// Keep the router, workspace requests and the SSE handshake behind the same check.
async function checkStartup() {
  root.render(
    <main className="state" role="status">
      正在检查工作空间配置…
    </main>,
  )
  try {
    const status = await readSetup()
    if (status.needsSetup) {
      const { SetupPage } = await import('./pages/SetupPage')
      history.replaceState(null, '', '#/setup')
      document.title = '初始化工作空间 · Screwllum'
      root.render(
        <StrictMode>
          <SetupPage initial={status} onReady={enterWorkspace} />
        </StrictMode>,
      )
      return
    }
  } catch (error) {
    root.render(
      <main className="state" role="alert">
        <h2>暂时无法读取初始化状态</h2>
        <p>{setupIssue(error)}</p>
        <button className="btn primary" onClick={checkStartup}>
          重新检查
        </button>
      </main>,
    )
    return
  }
  await enterWorkspace()
}

async function enterWorkspace(completed = false) {
  if (completed || location.hash === '#/setup') history.replaceState(null, '', '#/dash')
  await startEvents()
  root.render(
    <StrictMode>
      <QueryClientProvider client={cache}>
        <HashRouter>
          <App />
        </HashRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
}
boot().catch((error: unknown) => {
  console.error(error)
  root.render(
    <main className="state" role="alert">
      <h2>工作空间启动失败</h2>
      <p>请通过 localhost 或 HTTPS 访问，并检查浏览器是否允许 Service Worker。</p>
      <button className="btn" onClick={() => location.reload()}>
        重试
      </button>
    </main>,
  )
})
import './styles/phase4.css'
import './styles/catalog.css'
import './styles/phase4c.css'
import './styles/motion.css'
import './styles/task-center.css'
import './styles/stream.css'
import './styles/live.css'
