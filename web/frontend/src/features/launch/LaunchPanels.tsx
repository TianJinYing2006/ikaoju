import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Icon } from '../../components/Scenery'
import type { StreamStatus } from '../../hooks/useResearchStream'
import { knowledgeBaseName } from '../../lib/presentation'
import type { ProfileOption } from '../../types/agui'

type LaunchFormProps = {
  topic: string
  instructions: string
  profile: string
  profileOptions: ProfileOption[]
  running: boolean
  status: StreamStatus
  onTopicChange: (value: string) => void
  onInstructionsChange: (value: string) => void
  onProfileChange: (value: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onCancel: () => void
  collapsed: boolean
  onToggle: () => void
  onNewTopic: () => void
  uploadSlot: (slot: HTMLDivElement | null) => void
}

function StopControls({ status, onCancel }: Pick<LaunchFormProps, 'status' | 'onCancel'>) {
  const [confirming, setConfirming] = useState(false)
  const stop = useRef<HTMLButtonElement>(null)
  const resume = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)
  useEffect(() => {
    if (confirming) resume.current?.focus()
    else if (restore.current) stop.current?.focus()
    restore.current = false
  }, [confirming])
  const dismiss = () => { restore.current = true; setConfirming(false) }
  if (confirming) return (
    <div className="stop-actions" role="group" aria-label="确认是否停止研究"
         onKeyDown={(event) => { if (event.key === 'Escape') dismiss() }}>
      <p>停止后无法继续本次研究。</p>
      <button className="danger-button" type="button" data-testid="stop-confirm"
              onClick={() => { setConfirming(false); onCancel() }}>确认停止</button>
      <button ref={resume} className="secondary-button" type="button" data-testid="stop-resume" onClick={dismiss}>继续研究</button>
    </div>
  )
  return (
    <button ref={stop} className="stop-button" type="button" data-testid="stop-button"
            onClick={() => setConfirming(true)} disabled={status === 'stopping'}>
      <i aria-hidden="true" />{status === 'stopping' ? '正在安全停止' : '停止研究'}
    </button>
  )
}

export function LaunchForm({
  topic, instructions, profile, profileOptions, running, status, onTopicChange,
  onInstructionsChange, onProfileChange, onSubmit, onCancel, collapsed, onToggle, onNewTopic, uploadSlot,
}: LaunchFormProps) {
  const [explicitDetails, setExplicitDetails] = useState<boolean | null>(null)
  const details = explicitDetails ?? Boolean(instructions || topic.trim())
  const detailRef = useRef<HTMLTextAreaElement>(null)
  const askRef = useRef<HTMLTextAreaElement>(null)
  const active = profileOptions.find(option => option.value === profile) ?? profileOptions[0]
  useEffect(() => { if (!topic && !instructions) setExplicitDetails(null) }, [topic, instructions])
  useEffect(() => {
    const input = askRef.current
    if (!input) return
    const resize = () => {
      input.style.height = 'auto'
      input.style.height = `${input.scrollHeight}px`
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [topic, collapsed, running])

  const controls = (status === 'running' || status === 'stopping') && <StopControls status={status} onCancel={onCancel} />
  const newTopic = !running && status !== 'idle' && (
    <button type="button" className="new-question" data-testid="launch-new-topic" onClick={onNewTopic}>
      <Icon name="plus" size={16} />新研究
    </button>
  )
  if (collapsed || running) return (
    <section id="stage-compose" className="subject-line">
      <h1>{topic.trim() || '研究记录'}</h1>
      <div className="subject-actions">
        <button type="button" aria-expanded={!collapsed} className="quiet-action"
                data-testid={collapsed ? 'launch-expand' : 'launch-collapse'} onClick={onToggle}>
          <Icon name="sliders" size={16} />{!collapsed ? '收起' : running ? '查看参数' : '修改参数'}
        </button>
        {newTopic}{controls}
      </div>
      {running && !collapsed && active && <p className="subject-notes">{active.label} · 最多 {active.max_total_hops} 跳{instructions && ` · ${instructions}`}</p>}
    </section>
  )

  function handleProfileKey(event: KeyboardEvent<HTMLDivElement>) {
    const count = profileOptions.length
    if (!count) return
    const current = profileOptions.findIndex(option => option.value === active.value)
    let next = current
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % count
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current + count - 1) % count
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    else return
    event.preventDefault()
    onProfileChange(profileOptions[next].value)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus()
  }

  return (
    <form id="stage-compose" className="composer" onSubmit={onSubmit}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (topic.trim()) event.currentTarget.requestSubmit()
            }
          }}>
      {status !== 'idle' && <div className="compose-utility">
        <button type="button" className="quiet-action" aria-expanded="true" data-testid="launch-collapse" onClick={onToggle}>收起</button>{newTopic}
      </div>}
      <label className="sr-only" htmlFor="topic">研究主题</label>
      <textarea ref={askRef} id="topic" rows={2} value={topic} onChange={event => onTopicChange(event.target.value)}
                placeholder="输入一个问题，或一段想法…" maxLength={1000} required />
      {details && <textarea id="instructions" ref={detailRef} rows={1} aria-label="附加要求（可选）"
        value={instructions} onChange={event => onInstructionsChange(event.target.value)}
        placeholder="补充时间、范围或写作要求（可选）" maxLength={2000} />}
      <div className="compose-actions">
        <div className="profile-switch" role="radiogroup" aria-label="运行档位" onKeyDown={handleProfileKey}>
          {profileOptions.map(option => (
            <button type="button" role="radio" key={option.value} aria-checked={option.value === active?.value}
                    title={`${option.label} · 最多 ${option.max_total_hops} 跳 · 时限 ${Math.round(option.timeout_seconds / 60)} 分钟`}
                    tabIndex={option.value === active?.value ? 0 : -1} onClick={() => onProfileChange(option.value)}>
              <Icon name={option.value === 'quick' ? 'fast' : 'research'} size={16} />{option.label}
            </button>
          ))}
        </div>
        <button type="button" className="icon-action" title="附加要求" aria-label="附加要求" aria-expanded={details}
                onClick={() => {
                  setExplicitDetails(!details)
                  if (!details) requestAnimationFrame(() => detailRef.current?.focus())
                }}><Icon name="sliders" /></button>
        <div ref={uploadSlot} />
        <button type="submit" className="send-question" disabled={!topic.trim()} title="开始研究 (Ctrl / ⌘ + Enter)" aria-label="开始研究">
          <Icon name="arrow" size={23} />
        </button>
      </div>
    </form>
  )
}

export function RagStatusCard({ ragSources }: { ragSources: string[] }) {
  if (!ragSources.length) return null
  return (
    <section className="source-docs">
      <h2>知识库 · {ragSources.length}</h2>
      <ul data-testid="rag-hit-list" tabIndex={0} role="region" aria-label="命中的知识库文件">
        {ragSources.map(source => <li key={source} title={source} data-testid="rag-hit-item">
          <Icon name="book" size={16} /><span className="truncate">{knowledgeBaseName(source)}</span>
        </li>)}
      </ul>
    </section>
  )
}
