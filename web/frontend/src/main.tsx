import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import SharedReportPage from './components/SharedReportPage'
import './index.css'
import './features/report/reader.css'
import { localPreviewId } from './lib/reader'

// 需求 26：/s/<token> 免登录只读分享页（优先于主应用；数据走 /api/share/<token>）
const shareMatch = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]{10,128})$/)

const root = ReactDOM.createRoot(document.getElementById('root')!)
function mount(previewRun?: string) {
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        {shareMatch ? <SharedReportPage token={shareMatch[1]} /> : <App previewRun={previewRun} />}
      </ErrorBoundary>
    </React.StrictMode>,
  )
}

const preview = !shareMatch && location.pathname === '/' && localPreviewId(location)
if (preview) {
  // 未确认是本地演示服务时只走普通入口，绝不向服务端发送链接中的编号。
  fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(4500) })
    .then(response => response.ok ? response.json() : null)
    .then(health => mount(health?.demo_mode === true ? preview : undefined), () => mount())
} else mount()
