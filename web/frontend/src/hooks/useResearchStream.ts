import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { csrfHeaders, httpError, toStructuredError } from '../lib/api'
import { applyInteractionEvent, interactionFromSnapshot, isInteractionEvent } from '../lib/hitl'
import { applyEvent, computeProgress, emptySummary, snapshotStop, stopOutcome, type ProgressSummary, type StopOutcome } from '../lib/progress'
import { applyReportEvent } from '../lib/reportPreview'
import { ACTIVE_RUN_KEY, clearSignedOutStorage, IDLE_RUN_STATE } from '../lib/sessionReset'
import {
  AGUI_EVENT_TYPES,
  isAguiEvent,
  type AguiEvent,
  type FollowupAnswer,
  type FollowupEntry,
  type InteractionCard,
  type InteractionView,
  type ResearchResult,
  type RunFinishedEvent,
  type StructuredError,
} from '../types/agui'

export type StreamStatus =
  | 'idle'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'done'
  /** 保持用户取消、时限停止、预算停止三态独立。 */
  | StopOutcome
  | 'error'
export type ConnectionStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'interrupted' | 'closed'

type RunSnapshot = Parameters<typeof snapshotStop>[0] & {
  interaction?: InteractionView | null
  elapsed_seconds?: number
  event_count?: number
}

/** 本标签页最近一次 run 的会话存储键由 `lib/sessionReset` 统一登记（审计 #328）。

语义是「最近一次」而不是「活跃中」：**终局后保留** ⇒ 刷新页面仍可回看最终报告或错误卡；
进程重启后快照 404 时清空；手动发起新研究会覆盖；登出/切换账号时由 `resetRunState()` 一并清除。 */
function readStoredRun(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_RUN_KEY)
  } catch {
    return null
  }
}

function storeRun(runId: string): void {
  try {
    sessionStorage.setItem(ACTIVE_RUN_KEY, runId)
  } catch {
    /* 隐私模式禁用 storage 时静默降级：只影响「刷新后恢复」，不影响本次运行 */
  }
}

function clearStoredRun(): void {
  try {
    sessionStorage.removeItem(ACTIVE_RUN_KEY)
  } catch {
    /* 同上 */
  }
}

export function useResearchStream(previewRun?: string) {
  const [runId, setRunId] = useState<string | null>(null)
  const [events, setEvents] = useState<AguiEvent[]>([])
  const [status, setStatus] = useState<StreamStatus>('idle')
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('idle')
  const [error, setError] = useState<StructuredError | null>(null)
  const [result, setResult] = useState<ResearchResult | null>(null)
  /** 需求 35 R4：正文流式预览（最近一次 REPORT_RESET 之后的增量拼接；终局整段替换）。 */
  const [reportPreview, setReportPreview] = useState('')
  // 需求 36：当前待答交互卡片（非等待态为 null；刷新后经快照 interaction 字段恢复）
  const [interaction, setInteraction] = useState<InteractionCard | null>(null)
  const [interactionBusy, setInteractionBusy] = useState(false)
  const [interactionError, setInteractionError] = useState<StructuredError | null>(null)
  // 需求 36 H3：追问（不落库，仅本页展示；新 run 清空）
  const [followups, setFollowups] = useState<FollowupEntry[]>([])
  const [followupBusy, setFollowupBusy] = useState(false)
  const [followupError, setFollowupError] = useState<StructuredError | null>(null)
  // R5（审计 U50）：进度增量累加（每事件 O(1)），不再每次全量重扫事件流
  const [summary, setSummary] = useState<ProgressSummary>(emptySummary)
  const sourceRef = useRef<EventSource | null>(null)
  const summaryRef = useRef<ProgressSummary>(emptySummary())
  const terminalRef = useRef(false)
  const interactionRef = useRef<InteractionCard | null>(null)
  const [approvalExpired, setApprovalExpired] = useState(false)
  // 每一代运行独占网络请求。登出、卸载、切换时中止旧请求；跨 await 写状态前再检查信号。
  const viewRef = useRef<AbortController | null>(null)
  // 帧号严格递增；只需记住最后一个成功消费的 id，无需保存每个 delta 的 id。
  const cursorRef = useRef(-1)

  const closeSource = useCallback(() => {
    sourceRef.current?.close()
    sourceRef.current = null
  }, [])

  const disposeView = useCallback(() => {
    viewRef.current?.abort()
    viewRef.current = null
    closeSource()
  }, [closeSource])
  useEffect(() => disposeView, [disposeView])

  const beginView = useCallback(() => {
    disposeView()
    const controller = new AbortController()
    viewRef.current = controller
    setInteractionBusy(false)
    setFollowupBusy(false)
    return controller.signal
  }, [disposeView])

  const updateCard = useCallback((card: InteractionCard | null) => {
    interactionRef.current = card
    setInteraction(card)
    setInteractionError(null)
  }, [])

  const finish = useCallback((outcome: 'done' | 'error' | StopOutcome, failure: StructuredError | null = null) => {
    terminalRef.current = true
    closeSource()
    updateCard(null)
    setReportPreview('')
    setStatus(outcome)
    setConnectionStatus('closed')
    setError(failure)
    summaryRef.current = { ...summaryRef.current, outcome: outcome === 'done' ? 'finished' : outcome }
    setSummary(summaryRef.current)
  }, [closeSource, updateCard])

  const attachStream = useCallback((nextRunId: string, continuation = false) => {
    closeSource()
    setConnectionStatus('connecting')
    if (!continuation) {
      cursorRef.current = -1
      summaryRef.current = emptySummary()
      setSummary(summaryRef.current)
      setReportPreview('')
      setApprovalExpired(false)
    }
    const after = cursorRef.current >= 0 ? `?last_event_id=${cursorRef.current}` : ''
    const url = `/api/research/${encodeURIComponent(nextRunId)}`
    const source = new EventSource(`${url}/stream${after}`)
    sourceRef.current = source
    const current = () => sourceRef.current === source && !terminalRef.current

    const handleEvent = (rawEvent: Event) => {
      if (!current()) return
      const message = rawEvent as MessageEvent<string>
      const id = message.lastEventId ? Number(message.lastEventId) : null
      if (id !== null && id <= cursorRef.current) return

      try {
        const parsed: unknown = JSON.parse(message.data)
        if (!isAguiEvent(parsed)) throw new Error('未知事件类型')
        if (id !== null && Number.isSafeInteger(id)) cursorRef.current = id

        // 需求 35 R4：正文增量/重置只进预览缓冲，不进 events（时间线/计数保持活动语义）
        if (parsed.type === 'REPORT_DELTA' || parsed.type === 'REPORT_RESET') {
          setReportPreview((previous) => applyReportEvent(previous, parsed))
          return
        }

        // 需求 36：交互卡片/回答/过期/追问不进时间线 —— 卡片本身就是 UI；
        // 卡片状态经回放逐事件重建（断线重连/刷新恢复同一路径）。
        if (isInteractionEvent(parsed)) {
          const card = applyInteractionEvent(interactionRef.current, parsed)
          if (card !== interactionRef.current) updateCard(card)
          return
        }

        setEvents((previous) => [...previous, parsed])
        if (parsed.type === 'RUN_FINISHED') {
          const finished = parsed as RunFinishedEvent
          setResult(finished.result ?? null)
          finish(stopOutcome(finished) ?? 'done')
        } else if (parsed.type === 'RUN_ERROR') {
          finish('error', toStructuredError(parsed, 'run_error', '研究运行失败，可调整参数后重试'))
        } else {
          summaryRef.current = applyEvent(summaryRef.current, parsed)
          setSummary(summaryRef.current)
        }
      } catch (eventError) {
        finish('error', toStructuredError(eventError, 'event_parse_failed', '事件解析失败，请刷新页面后重试'))
      }
    }

    for (const eventType of AGUI_EVENT_TYPES) {
      source.addEventListener(eventType, handleEvent)
    }
    let opened = false
    let generation = 0
    source.onopen = () => {
      if (!current()) return
      opened = true
      generation++
      setConnectionStatus('live')
    }
    source.onerror = async () => {
      if (!current()) return
      // 等待态 EOF 是服务端主动关流。仅修改徽标不足以阻止浏览器每几秒重开连接。
      const waiting = interactionRef.current
      const closed = source.readyState === EventSource.CLOSED
      if (waiting) source.close()
      setConnectionStatus(waiting ? 'closed' : closed ? 'interrupted' : 'reconnecting')
      // 未握手的网络故障交由浏览器重试；永久关闭（如 429）只提供手动重连。
      if (!opened && !closed) return
      opened = false
      const attempt = ++generation
      const active = () => current() && generation === attempt
      try {
        const response = await fetch(url, { signal: viewRef.current?.signal })
        if (!active()) return
        if (response.status === 404) {
          if (nextRunId !== previewRun) clearStoredRun()
          finish('error', toStructuredError('任务已不可用', 'run_id_not_found', '请检查任务历史或开启新研究'))
          return
        }
        if (!response.ok) return
        const snapshot = (await response.json()) as RunSnapshot
        if (!active()) return
        const stopped = snapshotStop(snapshot)
        if (stopped) {
          setApprovalExpired(snapshot.stop_reason === 'approval_expired')
          finish(stopped, stopped === 'error'
            ? toStructuredError('研究已中断', 'run_error', '请查看任务历史或重新提交')
            : null)
        } else if (waiting && !snapshot.interaction) {
          // 另一标签页已回答/已过期：不让旧卡继续提交，也不假造回答或报告。
          updateCard(null)
          setConnectionStatus('interrupted')
        } else if (snapshot.status === 'finished' && snapshot.event_count === 0) {
          // 事件明细的保留期可能短于报告；空流不再无限重连。
          finish('error', toStructuredError('事件记录已过期', 'replay_unavailable', '请在任务历史中查看已有报告'))
        }
      } catch {
        // 网络仍不可用：保留浏览器重连或手动入口，不丢弃恢复点。
      }
    }
  }, [closeSource, finish, updateCard, previewRun])

  const start = useCallback(async (
    topic: string,
    instructions: string,
    profile: string,
  ) => {
    const signal = beginView()
    // R3（审计 U11）：启动失败不得摧毁上一份报告 —— 先记录当前视图，
    // 只有 POST 成功才清空并挂新流；失败时保留原状态与 sessionStorage 恢复点。
    const hadPrevious = runId !== null
    const previousStatus = status
    const previousConnection = connectionStatus
    setError(null)
    setStatus('starting')
    setConnectionStatus('connecting')

    try {
      const response = await fetch('/api/research', {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
        body: JSON.stringify({
          topic: topic.trim(),
          instructions: instructions.trim(),
          profile,
        }),
      })
      if (!response.ok) throw await httpError(response, 'start_failed', '启动研究失败')
      const { run_id: nextRunId } = (await response.json()) as { run_id: string }

      if (signal.aborted) return false
      if (typeof nextRunId !== 'string' || !nextRunId.trim()) throw new Error('未收到有效任务编号')
      terminalRef.current = false
      updateCard(null)
      setFollowups([])
      setFollowupError(null)
      setEvents([])
      setResult(null)
      setRunId(nextRunId)
      setStatus('running')
      storeRun(nextRunId)
      attachStream(nextRunId)
      return true
    } catch (startError) {
      if (signal.aborted) return false
      setConnectionStatus(hadPrevious || previousConnection === 'interrupted' ? previousConnection : 'closed')
      setStatus(hadPrevious ? previousStatus : 'error')
      setError(toStructuredError(startError, 'start_failed', '启动研究失败'))
      return false
    }
  }, [attachStream, beginView, connectionStatus, runId, status, updateCard])

  /** 刷新先检查快照，仅当前请求的 404 可以删除恢复点；临时错误保留重连入口。 */
  const resume = useCallback(async (): Promise<{ runId: string; elapsedSeconds: number; topic?: string } | null> => {
    const stored = previewRun ?? readStoredRun()
    if (!stored) return null
    const signal = beginView()
    setConnectionStatus('connecting')
    try {
      const response = await fetch(`/api/research/${encodeURIComponent(stored)}`, { signal })
      if (signal.aborted) return null
      if (response.status === 404) {
        if (previewRun) {
          finish('error', toStructuredError('本地演示已失效', 'replay_unavailable', '请返回工作台'))
          return null
        }
        clearStoredRun()
        setConnectionStatus('idle')
        return null
      }
      if (!response.ok) {
        setConnectionStatus('interrupted')
        return null
      }
      const snapshot = (await response.json()) as RunSnapshot & { topic?: string }
      if (signal.aborted) return null
      if (previewRun && (snapshot.status !== 'finished' || snapshot.has_report !== true || snapshot.stop_reason !== 'completed')) {
        finish('error', toStructuredError('只能预览已完成的演示报告', 'replay_unavailable', '请返回工作台'))
        return null
      }
      terminalRef.current = false
      setEvents([])
      setResult(null)
      setError(null)
      updateCard(interactionFromSnapshot(snapshot.interaction))
      setRunId(stored)
      setStatus('running')
      attachStream(stored)
      return { runId: stored, elapsedSeconds: Number(snapshot.elapsed_seconds) || 0, topic: snapshot.topic }
    } catch {
      if (!signal.aborted) setConnectionStatus('interrupted')
      return null
    }
  }, [attachStream, beginView, finish, previewRun, updateCard])

  const reconnect = useCallback(() => {
    if (runId && !terminalRef.current) attachStream(runId, true)
  }, [attachStream, runId])

  const cancel = useCallback(async () => {
    const signal = viewRef.current?.signal
    if (!runId || !signal || terminalRef.current || status !== 'running') return
    setError(null)
    setStatus('stopping')
    try {
      const response = await fetch(`/api/research/${encodeURIComponent(runId)}/cancel`, {
        signal,
        method: 'POST',
        headers: csrfHeaders(),
      })
      if (!response.ok) throw await httpError(response, 'cancel_failed', '取消请求失败')
      if (signal.aborted || terminalRef.current) return
      // 仅 POST 成功并不等于已经停止；等待态之前已关流，需要再拉一次尾部/快照。
      if (interactionRef.current || sourceRef.current?.readyState === EventSource.CLOSED) {
        updateCard(null)
        attachStream(runId, true)
      }
    } catch (cancelError) {
      if (signal.aborted || terminalRef.current) return
      setStatus('running')
      setError(toStructuredError(cancelError, 'cancel_failed', '取消请求失败，研究仍在继续'))
    }
  }, [attachStream, runId, status, updateCard])

  /** 需求 36：提交当前交互卡片的回答（clarification: reply；plan_approval: approve|revise）。

  成功后从最后一个成功消费的帧号继续，保留原摘要和预览，
  worker 认领后以 `Command(resume=)` 续跑，后续事件经新流送达。 */
  const answerInteraction = useCallback(async (action: string, text: string) => {
    const card = interactionRef.current
    const signal = viewRef.current?.signal
    if (!runId || !card || !signal || interactionBusy || status !== 'running') return
    const current = () => !signal.aborted && !terminalRef.current &&
      interactionRef.current?.interaction_id === card.interaction_id
    setInteractionBusy(true)
    setInteractionError(null)
    try {
      const response = await fetch(`/api/research/${encodeURIComponent(runId)}/interaction`, {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
        body: JSON.stringify({ interaction_id: card.interaction_id, action, text }),
      })
      if (!response.ok) throw await httpError(response, 'interaction_failed', '提交回答失败')
      if (!current()) return
      updateCard(null)
      attachStream(runId, true)
    } catch (submitError) {
      if (!current()) return
      const failure = toStructuredError(submitError, 'interaction_failed', '提交失败，请重试')
      if (failure.code === 'interaction_not_pending' || failure.code === 'interaction_conflict') {
        updateCard(null)
        attachStream(runId, true)
      } else setInteractionError(failure)
    } finally {
      if (!signal.aborted) setInteractionBusy(false)
    }
  }, [attachStream, interactionBusy, runId, status, updateCard])

  /** 需求 36 H3：报告后追问（不重搜；证据池 grounding 由服务端校验）。 */
  const askFollowup = useCallback(async (question: string) => {
    const signal = viewRef.current?.signal
    if (!runId || !signal || !question.trim() || followupBusy || status === 'starting') return
    setFollowupBusy(true)
    setFollowupError(null)
    try {
      const response = await fetch(`/api/research/${encodeURIComponent(runId)}/follow-up`, {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...csrfHeaders() },
        body: JSON.stringify({ question: question.trim() }),
      })
      if (!response.ok) throw await httpError(response, 'followup_failed', '追问失败')
      const payload = (await response.json()) as FollowupAnswer
      if (signal.aborted) return
      setFollowups((previous) => [
        ...previous,
        {
          question: question.trim(),
          answer: payload.answer,
          citations: payload.citations ?? [],
          unverified_ids: payload.unverified_ids ?? [],
          grounded: Boolean(payload.grounded),
        },
      ])
    } catch (followupFailure) {
      if (!signal.aborted) setFollowupError(toStructuredError(followupFailure, 'followup_failed', '追问失败，请重试'))
    } finally {
      if (!signal.aborted) setFollowupBusy(false)
    }
  }, [followupBusy, runId, status])

  /** 审计 #328：登出/切换账号时把运行域恢复为空闲态 —— 含在途 SSE 与三个会话存储键。
   *
   * ⚠️ 必须覆盖**全部**运行域状态：只清 `result` 不清流，下一帧 `REPORT_DELTA`/`RUN_FINISHED`
   * 仍会把上一账号的报告写回屏幕；只清状态不清 sessionStorage，刷新后 `dr.draft` 会把
   * 上一账号的主题/附加要求填回表单。 */
  const resetRunState = useCallback(() => {
    disposeView()
    terminalRef.current = false
    interactionRef.current = null
    cursorRef.current = -1
    setApprovalExpired(false)
    summaryRef.current = emptySummary()
    setRunId(IDLE_RUN_STATE.runId)
    setEvents([])
    setStatus(IDLE_RUN_STATE.status)
    setConnectionStatus(IDLE_RUN_STATE.connectionStatus)
    setError(IDLE_RUN_STATE.error)
    setResult(IDLE_RUN_STATE.result)
    setReportPreview(IDLE_RUN_STATE.reportPreview)
    setInteraction(null)
    setInteractionBusy(false)
    setInteractionError(null)
    setFollowups([])
    setFollowupBusy(false)
    setFollowupError(null)
    setSummary(summaryRef.current)
    let storage: Storage | null = null
    try {
      storage = sessionStorage
    } catch {
      /* 隐私模式禁用 storage：状态已经清空，只是键清不掉 */
      storage = null
    }
    clearSignedOutStorage(storage)
  }, [disposeView])

  const progress = useMemo(() => computeProgress(summary), [summary])

  return {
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
  }
}
