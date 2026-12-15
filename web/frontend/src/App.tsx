import { type FormEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ReaderBar, ReaderSheet, type ReaderPanel } from './features/report/Reader'
import { Folio, MotionSwitch } from './features/report/Folio'
import { demoHeading } from './lib/reader'
import AccountPanel from './components/AccountPanel'
import BeianLink from './components/BeianLink'
import ShareModal from './components/ShareModal'
import { LaunchForm, RagStatusCard } from './features/launch/LaunchPanels'
import { Icon } from './components/Scenery'
import { TextEffect } from './components/MotionPrimitives'
import { openingWords } from './components/ReportView'
import { FollowupPanel, InteractionPanel } from './features/hitl/HitlPanels'
import {
  EvidenceMargin,
  ExportActions,
  ReflectionList,
  ReportCard,
  ReportPreviewCard,
  SourcesList,
  ValidatorStats,
} from './features/report/ReportPanels'
import { ErrorCard, RunStrip, RunSummary, TimeoutCard, TracePanels } from './features/run/RunPanels'
import { WorkflowRail } from './features/workflow/WorkflowRail'
import {
  type StreamStatus,
  useResearchStream,
} from './hooks/useResearchStream'
import { initErrorTracking } from './lib/errorTracking'
import { formatCost } from './lib/format'
import {
  connectionPresentation,
  isDegradation,
  isKnowledgeBaseSource,
  isStepFinished,
  lastEventOfType,
  latestActivity,
  statusPresentation,
} from './lib/presentation'
import { qualityVerdict } from './lib/quality'
import { downloadPdfReport, downloadSyncReport } from './lib/reportExport'
import { DRAFT_KEY, LAST_REQUEST_KEY } from './lib/sessionReset'
import { passkeyAvailableForHost } from './lib/webauthn'
import { workflowStages } from './lib/workflow'
import type { LaunchParams } from './types/api'
import type {
  RunFinishedEvent,
  RunOptions,
  RunStartedEvent,
  StateDeltaEvent,
} from './types/agui'

/** 会话级 storage 键（草稿 / 上次请求）由 `lib/sessionReset` 统一登记（审计 #328）：
 * 登出时必须与运行域一起清除，避免刷新后把上一账号的草稿/参数填回表单。 */

function readStoredDraft(): { topic: string; instructions: string } | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { topic?: unknown; instructions?: unknown }
    return {
      topic: typeof parsed?.topic === 'string' ? parsed.topic : '',
      instructions: typeof parsed?.instructions === 'string' ? parsed.instructions : '',
    }
  } catch {
    return null
  }
}

/** R1（审计 U3）：运行状态 → 读屏播报文案（idle 不播报）。 */
const STATUS_ANNOUNCEMENTS: Partial<Record<StreamStatus, string>> = {
  starting: '正在启动研究…',
  running: '研究进行中',
  stopping: '正在停止研究…',
  done: '研究完成',
  cancelled: '研究已取消',
  timeout: '研究已超时停止',
  budget_exceeded: '本次研究已达预算上限，已停止',
  error: '研究出错，请查看错误信息',
}

function readStoredLaunchParams(): LaunchParams | null {
  try {
    const raw = sessionStorage.getItem(LAST_REQUEST_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LaunchParams>
    return typeof parsed?.topic === 'string' ? (parsed as LaunchParams) : null
  } catch {
    return null
  }
}

function storeLaunchParams(params: LaunchParams): void {
  try {
    sessionStorage.setItem(LAST_REQUEST_KEY, JSON.stringify(params))
  } catch {
    /* 隐私模式禁用 storage 时静默降级：只影响刷新后的「同参数重试」 */
  }
}

/** 取 sessionStorage；隐私模式/隔离环境不可用时返回 null（登出流程不得中断）。 */
function sessionStorageOrNull(): Storage | null {
  try {
    return sessionStorage
  } catch {
    return null
  }
}

/** R3（审计 U43）+ #328：草稿落盘；**空草稿 = 删除键**（而不是写回空 JSON）。
 *
 * 为什么：登出时 `resetRunState()` 已清空 `dr.draft`，随后由 `setTopic('')` 触发的防抖
 * 若照旧写回，会把刚清掉的键重新写出来——换账号后仍带着上一账号的「空草稿」痕迹。 */
function persistDraft(draft: { topic: string; instructions: string }): void {
  const storage = sessionStorageOrNull()
  if (!storage) return
  try {
    if (!draft.topic && !draft.instructions) storage.removeItem(DRAFT_KEY)
    else storage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    /* 只影响「刷新后保留草稿」，不影响本次输入 */
  }
}

export default function App({ previewRun }: { previewRun?: string }) {
  const [storedDraft] = useState(() => previewRun ? null : readStoredDraft())
  const [topic, setTopic] = useState(storedDraft?.topic ?? '')
  const [instructions, setInstructions] = useState(storedDraft?.instructions ?? '')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  // P0 profile 固化：前端只选档位（quick / standard），底层参数由服务端固定。
  const [profile, setProfile] = useState('quick')
  const [options, setOptions] = useState<RunOptions | null>(null)
  const [shareRunId, setShareRunId] = useState<string | null>(null)
  const [activeCitation, setActiveCitation] = useState<{ number: number } | null>(null)
  // P6-A：是否开启鉴权（登录门开关；未开启时保持匿名可用）
  const [authRequired, setAuthRequired] = useState(false)
  // P1-7 重试：记住**上一次实际发起**的参数（不是当前表单值）——
  // 用户可能在运行期间改了滑块，重试必须重跑原来那次，否则「重试」名不副实。
  const [lastRequest, setLastRequest] = useState<LaunchParams | null>(null)
  const [exportState, setExportState] = useState<'idle' | 'exported' | 'failed'>('idle')
  // 需求 38 F2：PDF 异步作业状态（创建→轮询→下载；expired = 结果过期需重新申请）
  const [pdfState, setPdfState] = useState<'idle' | 'working' | 'exported' | 'failed' | 'expired'>('idle')
  // 需求 38 F3：DOCX 同步导出状态（API 进程内生成，无作业态）
  const [docxState, setDocxState] = useState<'idle' | 'exported' | 'failed'>('idle')
  // R1（审计 U3）：读屏播报 —— 状态迁移 / 复制 / 导出结果写进隐藏 live region
  const [announcement, setAnnouncement] = useState('')
  // 实时运行时长：从「发起研究」那一刻起用定时器走秒。
  // 原来是累加各节点 duration_ms ⇒ 只有节点完成才会跳变，等待 LLM 时看起来卡住。
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null)
  const stoppedAtRef = useRef<number | null>(null)
  // 方向 B（R6b-2）：报告完成后自动折叠启动表单，把首屏让给报告
  const [launchOpen, setLaunchOpen] = useState(true)
  const {
    runId,
    events,
    status,
    connectionStatus,
    error,
    result,
    reportPreview,
    progress,
    interaction,
    interactionBusy,
    interactionError,
    answerInteraction,
    followups,
    followupBusy,
    followupError,
    askFollowup,
    resetRunState,
    start,
    resume,
    reconnect,
    approvalExpired,
    cancel,
  } = useResearchStream(previewRun)
  // 外部演示只读回放，不触碰本标签原有恢复点；显式提交新研究并获接受后才进入正常会话。
  const [previewing, setPreviewing] = useState(Boolean(previewRun))
  const previewTopic = useRef('')

  // 拉可用选项：搜索源可用性与运行档位列表；拉不到不阻断（沿用本地默认）。
  useEffect(() => {
    let cancelled = false
    fetch('/api/options')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: RunOptions | null) => {
        if (cancelled || !data) return
        setOptions(data)
        setAuthRequired(Boolean(data.auth_required))
        // 后端默认档位优先；老后端没下发 profiles 时保持 quick。
        if (data.default_profile) setProfile(data.default_profile)
        // 需求 25：错误追踪（DSN 空则动态模块不加载）
        void initErrorTracking({
          dsn: data.sentry_dsn,
          environment: data.sentry_environment,
          release: data.release,
        })
      })
      .catch(() => { /* 保持本地默认，不阻断主流程 */ })
    return () => { cancelled = true }
  }, [])

  const profileOptions = options?.profiles ?? []
  const [reading, setReading] = useState(false)
  const [daylight, setDaylight] = useState(true)
  const [motionPaused, setMotionPaused] = useState(false)
  const motionControl = <MotionSwitch paused={motionPaused} onToggle={() => setMotionPaused(value => !value)} />
  const [uploadSlot, setUploadSlot] = useState<HTMLDivElement | null>(null)
  // Drafting a new question must not discard the last report until the server accepts the new run.
  const [draftingNew, setDraftingNew] = useState(false)
  const idle = draftingNew || (status === 'idle' && !error && !result && connectionStatus !== 'interrupted')
  const [panel, setPanel] = useState<ReaderPanel>(null)
  const pagePosition = useRef(0)
  const toggleReading = useCallback(() => setReading(value => !value), [])
  useEffect(() => { setReading(false); setPanel(null) }, [runId])

  // #9 刷新恢复：会话里若有活跃 run，先问后端画像再**从 0 回放**已发生事件。
  // 回放不产生新的研究/LLM 调用；后端进程重启后快照 404 ⇒ 自动回 idle。
  const restoreRun = useCallback(async () => {
    const restored = await resume()
    if (!restored) return
    setRunStartedAt(Date.now() - restored.elapsedSeconds * 1000)
    if (previewRun) {
      setTopic(restored.topic ?? '')
      previewTopic.current = restored.topic ?? ''
    } else {
      const storedParams = readStoredLaunchParams()
      if (storedParams) setLastRequest(storedParams)
    }
  }, [resume, previewRun])
  useEffect(() => { void restoreRun() }, [restoreRun])

  const running = status === 'starting' || status === 'running' || status === 'stopping'

  // R5（审计 U50）：250ms 时钟已下沉到 RunStrip（局部渲染，页面隐藏时暂停）；
  // 这里只负责在停止时冻结一次结束时刻，供「总耗时」在终局缺少后端耗时字段时兜底。
  useEffect(() => {
    if (!runStartedAt) return
    if (!running && stoppedAtRef.current === null) stoppedAtRef.current = Date.now()
  }, [runStartedAt, running])

  const steps = useMemo(() => events.filter(isStepFinished), [events])
  const degradations = useMemo(() => events.filter(isDegradation), [events])
  const lastStep = steps[steps.length - 1]
  const lastDelta = useMemo(() => lastEventOfType(events, 'STATE_DELTA') as StateDeltaEvent | undefined, [events])
  const finished = useMemo(() => lastEventOfType(events, 'RUN_FINISHED') as RunFinishedEvent | undefined, [events])
  // P0-4：报告命中预检 ⇒ 事件流正文已脱敏，展示「待复核」而不是空报告
  const outputUnderReview = Boolean(finished?.output_under_review)
  const hasReport = Boolean(result && (finished?.has_report ?? Boolean(result.report.trim())))

  const reader = !idle && !running && hasReport && !outputUnderReview && Boolean(result?.report.trim())
  const demo = Boolean(reader && result && demoHeading(result.report))
  // 空终局结果仍保留表单；终稿在首帧前收拢，避免标题向上闪跳。
  useLayoutEffect(() => {
    if (hasReport) setLaunchOpen(false)
  }, [hasReport])
  // 验收点②：**任务维度与质量维度正交** —— 「研究完成」不等于「引用通过」。
  // 需求 28 的实测形态（重型题 112 条引用全部未校验）同样会走到 done，
  // 只看任务状态会把「没查过」读成「查过且没问题」。
  const quality = useMemo(() => qualityVerdict(result, finished), [result, finished])
  // 验收点①：整条链路的阶段推进（与上面的运行状态、质量结论同源，但关注点不同）
  const workflow = useMemo(
    () => workflowStages({
      status: idle ? 'idle' : status,
      hasResult: !idle && hasReport,
      qualityKind: idle ? 'pending' : quality.kind,
      // 「报告命中预检 ⇒ 导出/分享按钮禁用」是导出阶段的真实完成条件；
      // 不传它这一段会与报告阶段永远同步，等于装饰。
      outputUnderReview,
    }),
    [idle, status, hasReport, quality, outputUnderReview],
  )
  // 完整活动：原先 .slice(-18) 会把早期事件挤掉，导致「之前的活动丢失」。
  // 容器本身已可滚动，这里不再截断。
  const timeline = useMemo(
    // 带上原始下标：reverse 后新事件会使所有位置后移，若用倒序下标当 key 会让
    // 每个条目都「变成另一个元素」而重载。绑定原始事件下标后 key 稳定。
    () => events
      .map((event, index) => ({ event, index }))
      .filter((entry) => entry.event.type !== 'STEP_STARTED')
      .reverse(),
    [events],
  )

  // 实时运行时长（终局兜底用；R5 起不再驱动全局重渲染 —— 时钟在 RunStrip 内部）
  const elapsedMs = runStartedAt ? Math.max(0, (stoppedAtRef.current ?? Date.now()) - runStartedAt) : 0
  // 成本估算由后端按 config.llm.pricing 计算（前端没有定价表，不能自己拍单价）
  const costLabel = finished?.cost_estimate_cny === undefined
    ? running ? '运行结束后给出估算' : '本次未提供估算'
    : `≈ ¥${formatCost(finished.cost_estimate_cny)}（按 output 单价的上界）`
  const tokenUsed = finished?.token_used ?? lastStep?.token_used ?? 0
  // P1-2：时限由后端下发（RUN_STARTED / /api/options），前端不自己拍默认值 ——
  // 否则改了 DR_RUN_TIMEOUT_SECONDS 前端还显示旧值，等于又造一个假数字。
  const timeoutSeconds = useMemo(() => {
    const started = events.find((event) => event.type === 'RUN_STARTED') as RunStartedEvent | undefined
    return started?.timeout_seconds ?? options?.run_timeout_seconds ?? null
  }, [events, options])
  const sourceCount = result?.visited_sources.length ?? lastDelta?.visited_sources_count ?? 0
  const findingsCount = lastDelta?.findings_count ?? 0
  const ragSources = useMemo(
    () => Array.from(new Set((result?.visited_sources ?? []).filter(isKnowledgeBaseSource))),
    [result],
  )
  const currentActivity = useMemo(() => latestActivity(events), [events])
  const statusInfo = statusPresentation(status)
  const connectionInfo = connectionPresentation(connectionStatus)

  useEffect(() => {
    const message = STATUS_ANNOUNCEMENTS[status]
    if (message) setAnnouncement(message)
  }, [status])

  useEffect(() => {
    if (copyState === 'copied') setAnnouncement('报告正文已复制到剪贴板')
  }, [copyState])

  useEffect(() => {
    if (exportState === 'exported') setAnnouncement('报告已开始下载')
    else if (exportState === 'failed') setAnnouncement('导出失败，请重试')
  }, [exportState])

  useEffect(() => {
    if (pdfState === 'working') setAnnouncement('PDF 生成中，完成后会自动开始下载')
    else if (pdfState === 'exported') setAnnouncement('PDF 已开始下载')
    else if (pdfState === 'failed') setAnnouncement('PDF 导出失败，请重试')
    else if (pdfState === 'expired') setAnnouncement('PDF 结果已过期，请重新导出')
  }, [pdfState])

  useEffect(() => {
    if (docxState === 'exported') setAnnouncement('DOCX 已开始下载')
    else if (docxState === 'failed') setAnnouncement('DOCX 导出失败，请重试')
  }, [docxState])

  // R3（审计 U43）：草稿防抖落 sessionStorage + 离页强制 flush（刷新/关标签不丢）
  const draftRef = useRef({ topic, instructions })
  useEffect(() => {
    if (previewing) return
    draftRef.current = { topic, instructions }
    const handle = window.setTimeout(() => persistDraft(draftRef.current), 500)
    return () => window.clearTimeout(handle)
  }, [topic, instructions, previewing])

  useEffect(() => {
    if (previewing) return
    const flush = () => persistDraft(draftRef.current)
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
    }
  }, [previewing])

  /** 审计 #328：登出/注销/本机会话被撤销后，清空 App 级会话状态。
   *
   * 运行域（runId/events/result/reportPreview/在途 SSE/三个 sessionStorage 键）由
   * `resetRunState()` 统一收口；这里负责 App 自己持有的表单、计时与导出态。
   * 只在**登出成功之后**调用（登出失败仍保持原状态，见 AccountPanel.logout）。 */
  const handleSignedOut = useCallback(() => {
    resetRunState()
    setTopic('')
    setInstructions('')
    draftRef.current = { topic: '', instructions: '' }
    setLastRequest(null)
    setRunStartedAt(null)
    stoppedAtRef.current = null
    setShareRunId(null)
    setActiveCitation(null)
    setExportState('idle')
    setPdfState('idle')
    setDocxState('idle')
    setCopyState('idle')
    setLaunchOpen(true)
    setDraftingNew(false)
    setReading(false)
    setPreviewing(false)
    setAnnouncement('已退出登录')
  }, [resetRunState])

  const launch = (params: LaunchParams) => {
    setDraftingNew(false)
    setReading(false)
    setPanel(null)
    window.scrollTo(0, 0)
    const startedAt = Date.now()
    setLastRequest(params)
    void start(params.topic, params.instructions, params.profile).then((accepted) => {
      // 只有实际启动后才替换旧报告的计时、操作状态和刷新恢复参数。
      if (!accepted) return
      setRunStartedAt(startedAt)
      stoppedAtRef.current = null
      setCopyState('idle')
      setExportState('idle')
      setPdfState('idle')
      setDocxState('idle')
      setActiveCitation(null)
      storeLaunchParams(params)
      if (previewing) {
        setPreviewing(false)
        history.replaceState(null, '', location.pathname + location.search)
      }
    })
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!topic.trim() || running) return
    launch({
      topic,
      instructions,
      profile,
    })
  }

  // P1-7 重试：**重新发起一次同样参数的研究**，不是断点续跑 ——
  // D-19 定的是前台模型、不做持久化，进程里没有可续跑的中间态。
  const handleRetry = () => {
    if (!lastRequest || running) return
    launch(lastRequest)
  }

  // 需求 18（#74）：终局后一键开启新话题 —— 清空主题/附加要求、展开表单并聚焦；
  // 档位（profile）保留；运行中不可用（折叠条上的按钮同步 disabled）。
  const handleNewTopic = () => {
    if (running) return
    pagePosition.current = window.scrollY
    setPanel(null)
    setTopic('')
    setInstructions('')
    setExportState('idle')
    setPdfState('idle')
    setDocxState('idle')
    setActiveCitation(null)
    setLaunchOpen(true)
    setReading(false)
    setDraftingNew(true)
    window.scrollTo(0, 0)
    setAnnouncement('已清空输入，可开始新研究')
    window.setTimeout(() => document.getElementById('topic')?.focus(), 0)
  }

  const reportActions = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    reportActions.current = controller
    return () => controller.abort()
  }, [runId])

  const copyReport = async () => {
    const signal = reportActions.current?.signal
    if (!signal || !hasReport || outputUnderReview || !result?.report) return
    try {
      await navigator.clipboard.writeText(result.report)
      if (signal.aborted) return
      setCopyState('copied')
      window.setTimeout(() => { if (!signal.aborted) setCopyState('idle') }, 1600)
    } catch {
      if (!signal.aborted) setCopyState('failed')
    }
  }

  const focusCitation = useCallback((citationNumber: number) => {
    setPanel('evidence')
    setActiveCitation({ number: citationNumber })
    setAnnouncement(`已定位第 ${citationNumber} 条引用证据`)
  }, [])

  // P1-6：改走后端导出 —— 前端 Blob 那份只有正文，脱离页面后无从自证来源；
  // 后端版本带 run_id / run_status / 降级条数等审计元数据与引用清单。
  // 需求 38 F3：md/docx 共用同一同步下载路径（`format` 区分；docx 在 API 进程内生成）。
  const downloadReport = async (format: 'md' | 'docx') => {
    if (!runId || !hasReport || outputUnderReview) return
    const setState = format === 'md' ? setExportState : setDocxState
    const signal = reportActions.current?.signal
    const message = await downloadSyncReport(runId, format, signal)
    if (signal?.aborted) return
    if (message) {
      setState('failed')
      return
    }
    setState('exported')
    window.setTimeout(() => { if (!signal?.aborted) setState('idle') }, 1600)
  }

  const exportReport = () => downloadReport('md')
  const exportDocx = () => downloadReport('docx')

  // 需求 38 F2：PDF 走后端**异步作业**（专用 export 服务渲染；API 不阻塞）——
  // 创建（幂等复用）→ 轮询状态 → 授权下载；结果过期（410/TTL）提示重新导出。
  const exportPdf = async () => {
    if (!runId || !hasReport || outputUnderReview || pdfState === 'working') return
    setPdfState('working')
    const signal = reportActions.current?.signal
    const state = await downloadPdfReport(runId, undefined, undefined, signal)
    if (signal?.aborted) return
    setPdfState(state)
    if (state === 'exported') window.setTimeout(() => { if (!signal?.aborted) setPdfState('idle') }, 2000)
  }

  if (previewing && !result && !draftingNew && connectionStatus !== 'interrupted') {
    return <main className="desk in-session p-6 text-center text-sm">
      {error ? <><p role="alert">{error.message}</p><a className="underline" href="/">返回工作台</a></> : <p role="status">正在展开演示报告…</p>}
    </main>
  }

  const openEvidence = () => {
    setActiveCitation(null)
    setPanel('evidence')
  }
  const toggleLaunch = () => {
    if (reader) {
      if (!launchOpen) pagePosition.current = window.scrollY
      setPanel(null)
      requestAnimationFrame(() => {
        window.scrollTo(0, launchOpen ? pagePosition.current : 0)
        document.querySelector<HTMLElement>(launchOpen ? '[aria-controls="reader-more"]' : '#topic')?.focus({ preventScroll: true })
      })
    }
    setLaunchOpen(open => !open)
  }
  const runStrip = <RunStrip
    statusInfo={statusInfo} runId={runId}
    currentActivity={interaction ? (interaction.kind === 'clarification' ? '请补充研究范围' : '请确认研究计划') : currentActivity}
    progress={progress} cancelling={status === 'stopping'} waiting={Boolean(interaction)} running={running}
    startedAt={runStartedAt} timeoutSeconds={timeoutSeconds} stepsCount={steps.length} tokenUsed={tokenUsed}
    costLabel={costLabel} findingsCount={findingsCount} sourceCount={sourceCount} finished={finished} quality={quality}
    onInspect={reader ? () => setPanel('process') : undefined}
  />
  const actions = result && <ExportActions
    result={result} runId={runId} outputUnderReview={outputUnderReview} hasReport={hasReport}
    copyState={copyState} exportState={exportState} pdfState={pdfState} docxState={docxState}
    onCopy={() => void copyReport()} onExport={() => void exportReport()}
    onExportPdf={() => void exportPdf()} onExportDocx={() => void exportDocx()}
    shareEnabled={Boolean(options?.share_enabled)}
    onShare={() => { if (runId && hasReport && !outputUnderReview) setShareRunId(runId) }}
  />
  const evidence = result && <aside id="stage-verify" className="evidence-scroll" tabIndex={0} role="region" aria-label="证据边栏">
    <EvidenceMargin citations={result.citations} quality={quality} activeCitation={activeCitation} />
    <RagStatusCard ragSources={ragSources} />
    <SourcesList sources={result.visited_sources} />
  </aside>
  const process = <>
    {result && <>
      {finished && <RunSummary finished={finished} runId={runId} elapsedMs={elapsedMs} stepsCount={steps.length}
                               outputUnderReview={outputUnderReview} quality={quality} />}
      <ReflectionList log={result.reflection_log} />
      <ValidatorStats stats={result.validator_stats} depth={result.depth} />
    </>}
    <TracePanels timeline={timeline} degradations={degradations} eventsCount={events.length} running={running} />
  </>

  return (
    <div className={`desk ${idle ? 'at-rest' : 'in-session'} ${reader ? 'scroll-reader' : ''} ${reading && reader ? 'reading' : ''}`}
         data-daylight={daylight ? 'true' : undefined}>
      {(idle || (running && !reader)) && <Folio still={motionPaused || Boolean(interaction)} daylight={daylight} />}
      {/* R4a（审计 U20）：跳过导航直达主内容（键盘/读屏） */}
      <a href="#main"
         className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-stamp-blue focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-white">
        跳到主内容
      </a>
      {/* R1（审计 U3）：状态 / 复制 / 导出的读屏播报通道（视觉隐藏） */}
      <div className="sr-only" role="status" aria-live="polite" data-testid="live-region">
        {announcement}
      </div>
      <header className="masthead">
        {reader ? <ReaderBar panel={panel} setPanel={setPanel} reading={reading} onFocus={toggleReading}
                              daylight={daylight} onDaylight={() => setDaylight(value => !value)} motionControl={motionControl}
                              onEvidence={openEvidence} actions={actions} /> : <WorkflowRail state={workflow} />}
        {!idle && <span className={connectionStatus === 'interrupted' ? 'text-xs text-stamp-amber' : 'sr-only'}>{connectionInfo.label}</span>}
        <div id={reader ? 'reader-more' : undefined} className={reader ? 'desk-nav reader-pop reader-options' : 'desk-nav'} hidden={reader && panel !== 'more'}>
          {reader && <>
            <WorkflowRail state={workflow} onNavigate={key => {
              if (key === 'compose') return handleNewTopic()
              if (key === 'report') { setPanel(null); window.scrollTo(0, 0); return }
              if (key === 'export') {
                setPanel('export')
                document.querySelector<HTMLElement>('[aria-controls="reader-export"]')?.focus()
                return
              }
              document.querySelector<HTMLElement>('[aria-controls="reader-more"]')?.focus()
              if (key === 'verify') openEvidence()
              else setPanel('process')
            }} />
            <button type="button" className="quiet-action" data-testid={launchOpen ? 'reader-collapse' : 'launch-expand'}
              aria-expanded={launchOpen} onClick={toggleLaunch}>
              <Icon name="sliders" size={17} />{launchOpen ? '收起参数' : '修改参数'}
            </button>
          </>}
          {!reader && (idle || running) && motionControl}
          <AccountPanel authRequired={authRequired} activeRunId={runId ?? null} running={running} uploadSlot={uploadSlot}
                        openReaderMenu={reader ? () => setPanel('more') : undefined}
                        onSignedOut={handleSignedOut}
                        shareEnabled={Boolean(options?.share_enabled)}
                        passkeyEnabled={passkeyAvailableForHost(
                          Boolean(options?.webauthn?.available), options?.webauthn?.rp_id ?? '')} />
        </div>
      </header>

      <main id="main" className={idle ? 'welcome' : result ? 'paper-spread' : 'researching'}>
        {idle && <h1 aria-label="今天，想研究什么？"><TextEffect speedSegment={.8}>今天，想研究什么？</TextEffect></h1>}
        {(!reader || launchOpen) && <div id="stage-compose-panel">
          <LaunchForm
            topic={topic || (running || !launchOpen ? lastRequest?.topic ?? '' : '')}
            instructions={instructions}
            profile={profile}
            profileOptions={profileOptions}
            running={running}
            status={idle ? 'idle' : status}
            onTopicChange={setTopic}
            onInstructionsChange={setInstructions}
            onProfileChange={setProfile}
            onSubmit={handleSubmit}
            onCancel={() => void cancel()}
            collapsed={!launchOpen}
            onToggle={toggleLaunch}
            onNewTopic={handleNewTopic}
            uploadSlot={setUploadSlot}
          />
        </div>}
        {draftingNew && hasReport && <button type="button" className="quiet-action previous-paper" onClick={() => {
          setDraftingNew(false)
          setTopic(previewing ? previewTopic.current : lastRequest?.topic ?? '')
          setInstructions(previewing ? '' : lastRequest?.instructions ?? '')
          setLaunchOpen(false)
          requestAnimationFrame(() => window.scrollTo(0, pagePosition.current))
        }}><Icon name="back" size={16} />返回上份报告</button>}
        {!idle && !reader && runStrip}

        {!idle && error && (
          <ErrorCard error={error} lastRequest={lastRequest} running={running} onRetry={handleRetry} />
        )}

        {connectionStatus === 'interrupted' && (
          <section className="surface-card flex flex-wrap items-center justify-between gap-3 p-4" role="status">
            <div className="min-w-0 flex-1 basis-52 text-sm text-ink">
              <p className="font-semibold">暂时无法获取研究进度</p>
              <p className="mt-1 text-xs leading-5 text-ink-muted">
                请检查网络或关闭其他研究页面。重新连接只会恢复原任务，不会重复提交。
              </p>
            </div>
            <button type="button" className="secondary-button" onClick={() => runId ? reconnect() : void restoreRun()}>
              重新连接
            </button>
          </section>
        )}

        {!idle && status === 'timeout' && <TimeoutCard timeoutSeconds={timeoutSeconds} approvalExpired={approvalExpired} />}

        {/* 需求 36：等待人类输入的交互卡片（澄清 / 计划审批；SSE 关闭后仍可提交） */}
        {interaction && (
          <InteractionPanel
            key={interaction.interaction_id}
            card={interaction}
            busy={interactionBusy || status === 'stopping'}
            error={interactionError}
            onRefresh={connectionStatus === 'closed' ? reconnect : undefined}
            onAnswer={(action, text) => void answerInteraction(action, text)}
          />
        )}

        {!idle && <div className={result ? 'reading-layout' : 'live-layout'}>
          <div className="min-w-0">
            {/* 需求 35 R4：报告完成前渐进渲染正文（终局由下方 ReportCard 整段替换） */}
            {!result && reportPreview && (
              <ReportPreviewCard preview={reportPreview} stopping={status === 'stopping'} />
            )}

            {result && (
              <>
                <ReportCard result={result} hasReport={hasReport} outputUnderReview={outputUnderReview}
                  actions={actions} onCitationClick={reader ? focusCitation : undefined}
                  heading={reader ? <>
                    <div className="reader-imprint" data-testid="report-heading">
                      {demo && <span className="reader-demo" title="演示研究报告，不代表真实研究结论">演示</span>}
                      {runStrip}
                      <Folio still={motionPaused || reading || Boolean(panel)} daylight={daylight} />
                    </div>
                    {!/^\s*#\s+\S/.test(result.report) && <h1 className="reader-title" data-long={(lastRequest?.topic.length ?? 0) > 18 || undefined}>{openingWords(lastRequest?.topic || '研究报告')}</h1>}
                  </> : undefined}
                />
                {/* 需求 36 H3：报告后追问（仅开关开启、报告可用且未被审核拦截时展示） */}
                {options?.followup_enabled && hasReport && !outputUnderReview && (
                  <FollowupPanel
                    busy={followupBusy}
                    error={followupError}
                    entries={followups}
                    onAsk={(question) => void askFollowup(question)}
                  />
                )}
              </>
            )}
            {shareRunId && (
              <ShareModal runId={shareRunId} onClose={() => setShareRunId(null)} />
            )}

            {!reader && process}
            {reader && (panel === 'process' || panel === 'evidence') && (
              <ReaderSheet title={panel === 'process' ? '研究过程' : '引用证据'} demo={demo}
                back={panel === 'evidence' && Boolean(activeCitation)} onClose={() => setPanel(null)}>
                {panel === 'process' ? process : evidence}
              </ReaderSheet>
            )}
          </div>
          {!reader && evidence}
        </div>}
      </main>
      <footer className="colophon">
        <BeianLink />
      </footer>
    </div>
  )
}
