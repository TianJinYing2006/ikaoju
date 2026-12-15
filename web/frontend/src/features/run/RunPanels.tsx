/** 右栏运行看板（R4a/R5）：状态 / 错误 / 超时 / 摘要 / 指标 / 活动与降级。 */
import { useEffect, useRef, useState } from 'react'
import { ProgressBar } from '../../components/ProgressBar'
import { Icon } from '../../components/Scenery'
import { SectionHeading, SummaryItem, TimelineItem } from '../../components/ui'
import { formatCost, formatDuration, formatNumber } from '../../lib/format'
import { qualityTonePresentation } from '../../lib/presentation'
import type { Progress } from '../../lib/progress'
import type { QualityVerdict } from '../../lib/quality'
import type { LaunchParams } from '../../types/api'
import type {
  AguiEvent,
  DegradationEvent,
  RunFinishedEvent,
  StructuredError,
} from '../../types/agui'

/** R5（审计 U50）：运行时长时钟下沉 —— 每 250ms 只重渲染用到它的组件；
 *  页面隐藏（切标签/最小化）时暂停计时。 */
function useElapsedClock(startedAt: number | null, running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  const stoppedAtRef = useRef<number | null>(null)

  useEffect(() => {
    if (!running) {
      if (stoppedAtRef.current === null) stoppedAtRef.current = Date.now()
      return
    }
    stoppedAtRef.current = null
    let id: number | null = null
    const start = () => {
      if (id !== null) return
      setNow(Date.now())
      id = window.setInterval(() => setNow(Date.now()), 250)
    }
    const stop = () => {
      if (id !== null) {
        window.clearInterval(id)
        id = null
      }
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else start()
    }
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [running])

  return startedAt ? Math.max(0, (stoppedAtRef.current ?? now) - startedAt) : 0
}

type RunStripProps = {
  statusInfo: { label: string; className: string }
  runId: string | null
  currentActivity: string
  progress: Progress
  cancelling: boolean
  waiting: boolean
  running: boolean
  startedAt: number | null
  timeoutSeconds: number | null
  stepsCount: number
  tokenUsed: number
  costLabel: string
  findingsCount: number
  sourceCount: number
  finished: RunFinishedEvent | undefined
  /** 质量与任务是否完成分别呈现。 */
  quality: QualityVerdict
  onInspect?: () => void
}

/** 方向 B：运行状态压缩为一条横带（状态 + 实时进度 + 指标 + 终局摘要），
 *  让报告成为首屏主角；时间线/降级等过程细节下沉到报告之后。 */
export function RunStrip({
  statusInfo, runId, currentActivity, progress, cancelling, waiting, running, startedAt,
  timeoutSeconds, stepsCount, tokenUsed, costLabel, findingsCount, sourceCount,
  finished, quality, onInspect,
}: RunStripProps) {
  const liveElapsedMs = useElapsedClock(startedAt, running)
  const remainingMs = timeoutSeconds === null ? null : Math.max(0, timeoutSeconds * 1000 - liveElapsedMs)
  // 质量徽标只在已有质量结论时出现：运行中显示「尚未校验」是噪音。
  const showQuality = quality.kind !== 'pending'

  if (onInspect && finished) {
    const { counts, kind } = quality
    return (
      <section id="stage-run" className="reader-status">
        <button type="button" aria-haspopup="dialog" title="查看研究过程与校验明细" onClick={onInspect} data-testid="inspect-run">
          <span data-testid="status-badge" className={statusInfo.className}>{statusInfo.label}</span>
          {showQuality && <span data-testid="quality-badge" data-quality-kind={kind} className={qualityTonePresentation(quality.tone)}>
            <Icon name={quality.tone === 'ok' ? 'seal' : 'alert'} size={15} />
            {quality.label}{kind === 'passed' && ` ${counts.verified}/${counts.total}`}
            {kind === 'refuted' && ` ${counts.refuted}`}{kind === 'incomplete' && ` ${counts.unknown}`}
          </span>}
          {(finished.degradation_count ?? 0) > 0 && <span className="text-stamp-amber" title="降级事件">
            <Icon name="alert" size={14} />{finished.degradation_count}<span className="sr-only">项降级</span>
          </span>}
          <Icon name="down" size={14} />
        </button>
        {progress.outcome !== 'finished' && <ProgressBar progress={progress} cancelling={false} hasReport />}
      </section>
    )
  }

  return (
    <section id="stage-run" className={`run-progress ${running && !waiting ? 'is-moving' : ''}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span
          className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusInfo.className}`}
          data-testid="status-badge"
        >
          {statusInfo.label}
        </span>
        {/* 验收点②：任务状态与质量结论**并排但不合并** —— 前者是「跑没跑完」，
            后者是「查得怎么样」。两者可以同时是「完成 / 校验未完成」。 */}
        {showQuality && (
          <span
            className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${qualityTonePresentation(quality.tone)}`}
            data-testid="quality-badge"
            data-quality-kind={quality.kind}
          >
            {quality.label}
          </span>
        )}
        <p className="min-w-0 flex-1 text-sm text-ink-muted [overflow-wrap:anywhere]">{running && currentActivity}</p>
        {finished ? <span className="text-xs text-ink-muted">节点 {stepsCount} · {formatNumber(tokenUsed)} Token</span>
          : runId && <span className="run-code">RUN {runId}</span>}
        {running && <span className="font-mono text-xs tabular-nums text-ink">{formatDuration(liveElapsedMs)}</span>}
        {running && !waiting && remainingMs !== null && (
          <span className="font-mono text-xs tabular-nums text-ink-muted">距时限约 {formatDuration(remainingMs)}</span>
        )}
      </div>

      <div className="mt-4">
        <ProgressBar progress={progress} cancelling={cancelling} waiting={waiting}
                     hasReport={finished?.has_report ?? Boolean(finished?.result?.report?.trim())} />
      </div>

      {!finished && <div className="run-numbers">
        <span>节点 {stepsCount}</span>
        <span>{formatNumber(tokenUsed)} Token</span>
        <span>{formatNumber(findingsCount)} 条发现 · {formatNumber(sourceCount)} 个来源</span>
        {finished === undefined && !running && <span>{costLabel}</span>}
      </div>}

    </section>
  )
}

type ErrorCardProps = {
  error: StructuredError
  lastRequest: LaunchParams | null
  running: boolean
  onRetry: () => void
}

export function ErrorCard({ error, lastRequest, running, onRetry }: ErrorCardProps) {
  return (
    <section
      role="alert"
      className="rounded-lg border border-stamp-red/30 bg-stamp-red/10 px-5 py-4 text-sm text-ink animate-rise"
      data-testid="error-card"
    >
      <div className="flex gap-3">
        <span aria-hidden="true">!</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-ink">需要注意</p>
            {/* P1-5 结构化错误：把 code / 归因组件 / 节点摆到台面上，
                用户不用从 message 文本里猜「这是谁的锅」 */}
            <span className="rounded-md bg-rule/40 px-2 py-0.5 font-mono text-[10px] text-stamp-red" data-testid="error-code">
              {error.code}
            </span>
            {error.component && (
              <span className="rounded-md bg-rule/40 px-2 py-0.5 text-[10px] text-stamp-red">
                {error.component}
              </span>
            )}
            {error.node && (
              <span className="rounded-md bg-rule/40 px-2 py-0.5 font-mono text-[10px] text-stamp-red">
                节点 {error.node}
              </span>
            )}
          </div>
          <p className="mt-1 text-pretty text-ink">{error.message}</p>
          {error.detail && (
            <details className="mt-2" data-testid="error-detail">
              <summary className="cursor-pointer text-xs text-stamp-red hover:text-ink">
                错误详情
              </summary>
              <p className="mt-1 break-all font-mono text-[11px] leading-5 text-stamp-red">
                {error.detail}
              </p>
            </details>
          )}
          {error.hint && (
            <p className="mt-2 text-xs leading-5 text-ink" data-testid="error-hint">
              {error.hint}
            </p>
          )}
          {/* 判据是 `retryable !== false` 而不是 `=== true`：老后端可能不下发该字段，
              未下发时保持原行为（显示按钮），只有**显式**为 false 才隐藏。
              反例即动机：配额熔断（`quota_exceeded`）重试必然再失败，
              给它一个「用同样参数重试」的按钮是在骗用户点第二次。 */}
          {lastRequest && error.retryable !== false && (
            <button
              className="secondary-button mt-3 !px-3 !py-2"
              type="button"
              onClick={onRetry}
              disabled={running}
              data-testid="retry-button"
            >
              {running ? '运行中，暂不能重试' : '用同样参数重试'}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

export function TimeoutCard({ timeoutSeconds, approvalExpired }: { timeoutSeconds: number | null; approvalExpired?: boolean }) {
  if (approvalExpired) {
    return (
      <section className="rounded-lg border border-stamp-amber/30 bg-stamp-amber/10 px-5 py-4 text-sm text-ink"
               data-testid="timeout-card" role="status">
        计划审批已过期，任务已停止。系统未自动批准计划，可修改主题后重新研究。
      </section>
    )
  }
  return (
    <section
      className="rounded-lg border border-stamp-amber/30 bg-stamp-amber/10 px-5 py-4 text-sm text-stamp-amber animate-rise"
      data-testid="timeout-card"
      role="status"
    >
      <p className="font-semibold">研究已在时限处停止</p>
      <p className="mt-1 text-xs leading-5 text-stamp-amber">
        {timeoutSeconds === null
          ? '单次运行有墙钟时限，到点后在节点边界停止。'
          : `本次时限 ${formatDuration(timeoutSeconds * 1000)}（后端 DR_RUN_TIMEOUT_SECONDS）。`}
        停止发生在节点边界，最坏多等一个节点；已完成的节点与统计全部保留。
        超时既不算「完成」也不算「取消」，更不是故障 —— 不计入运行失败率。
      </p>
    </section>
  )
}

type RunSummaryProps = {
  runId: string | null
  finished: RunFinishedEvent
  elapsedMs: number
  stepsCount: number
  outputUnderReview: boolean
  quality: QualityVerdict
}

export function RunSummary({ runId, finished, elapsedMs, stepsCount, outputUnderReview, quality }: RunSummaryProps) {
  return (
    <div className="mt-4 border-t border-rule pt-3" data-testid="run-summary">
      {/* 验收点②：终局摘要必须先回答「质量如何」，再谈数字 ——
          否则「总耗时 / 完成节点 / 报告字数」会被读成「这个结论可信」。
          任务是否跑完由上方状态徽标回答，这里只谈质量，不重复。 */}
      <div className="mb-3" data-testid="quality-summary" data-quality-kind={quality.kind}>
        <p className="text-sm font-semibold text-ink">{quality.headline}</p>
        <p className="mt-1 text-pretty text-xs leading-5 text-ink-muted">{quality.detail}</p>
      </div>
      <details className="run-detail">
        <summary>运行明细</summary>
        <div className="run-code mb-2">{runId && `RUN ${runId} · `}节点 {stepsCount} · {formatNumber(finished.token_used ?? 0)} Token</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-5">
          <SummaryItem label="总耗时" value={formatDuration((finished.elapsed_seconds ?? elapsedMs / 1000) * 1000)} />
          <SummaryItem label="检索跳数" value={String(finished.result?.depth ?? 0)} />
          <SummaryItem label="降级条目" value={String(finished.degradation_count ?? 0)} />
          <SummaryItem label="报告字数" value={outputUnderReview ? '待复核' : finished.result?.report ? formatNumber(finished.result.report.length) : '—'} />
          <SummaryItem label="成本估算" value={finished.cost_estimate_cny == null ? '—' : `≈ ¥${formatCost(finished.cost_estimate_cny)}`} />
        </div>
      </details>
    </div>
  )
}

type TracePanelsProps = {
  timeline: Array<{ event: AguiEvent; index: number }>
  degradations: DegradationEvent[]
  eventsCount: number
  running: boolean
}

export function TracePanels({ timeline, degradations, eventsCount, running }: TracePanelsProps) {
  if (!timeline.length && !degradations.length) return null
  return (
    <section className="trace-list">
      <SectionHeading title="研究活动" detail={running ? `${eventsCount} 条 · 更新中` : `${eventsCount} 条`} />
      <div className="event-flow" tabIndex={0} role="region" aria-label="研究活动事件流">
        {timeline.map(({ event, index }) => <TimelineItem key={index} event={event} />)}
      </div>
      {degradations.length > 0 && <div className="exceptions">
        <SectionHeading title="降级与恢复" detail={`${degradations.length} 项`} />
          <div className="mt-5 space-y-3">
            {degradations.map((event, index) => (
              <div key={`${event.component}-${index}`} className="rounded-lg border border-stamp-amber/30 bg-stamp-amber/10 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-stamp-amber">{event.component}</span>
                  <span className="rounded-md bg-rule/40 px-2 py-1 text-[10px] text-stamp-amber">{event.reason}</span>
                </div>
                <p className="mt-2 text-xs leading-5 text-ink-muted">{event.detail || '未提供详情'}</p>
                <p className="mt-2 text-[11px] text-stamp-amber">回退：{event.fallback_action || '已由后端处理'}</p>
              </div>
            ))}
          </div>
      </div>}
    </section>
  )
}
