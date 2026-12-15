import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import Modal from '../../components/Modal'
import { Dock, DockItem, ProgressiveBlur } from '../../components/MotionPrimitives'
import { Signature, Icon } from '../../components/Scenery'
import { currentSection } from '../../lib/reader'

export type ReaderPanel = 'contents' | 'more' | 'export' | 'evidence' | 'process' | null

/** 目录取自实际排出的正文（不再解析一遍 Markdown），包括稍后加载的长文分段。 */
function useSections() {
  const [sections, setSections] = useState<HTMLElement[]>([])
  const [current, setCurrent] = useState(0)
  const track = useRef<HTMLDivElement>(null)
  const scrub = useRef<HTMLInputElement>(null)
  const rail = useRef<HTMLElement>(null)
  // 尺寸变化后，用户可能在 ResizeObserver 派发前就按下 End 或拖动。
  // 只在主动定位时读一次实时尺寸，普通滚动仍用缓存的章节位置。
  const reportRef = useRef<HTMLElement | null>(null)
  const destination = useRef<HTMLElement | null>(null)
  const refresh = useRef<() => void>()
  useLayoutEffect(() => {
    const report = document.getElementById('stage-report')!
    reportRef.current = report
    const progress = track.current?.querySelector('[role="progressbar"]')
    let headings: HTMLElement[] = []
    let tops: number[] = []
    let end = 0
    let frame = 0
    let marked: HTMLElement | undefined
    const update = () => {
      frame = 0
      const position = Math.max(0, window.scrollY)
      const ratio = end > 0 ? Math.min(1, position / end) : 0
      const percent = String(Math.round(ratio * 100))
      if (track.current) {
        track.current.style.setProperty('--read', String(ratio))
        track.current.dataset.progress = `${percent}%`
        progress?.setAttribute('aria-valuenow', percent)
      }
      rail.current?.style.setProperty('--advance', `${Math.min(position, 400)}px`)
      if (scrub.current) {
        scrub.current.disabled = end <= 0
        scrub.current.value = percent
        scrub.current.setAttribute('aria-valuetext', `${percent}%`)
      }
      // 短尾章节不能贴顶，保留读者点中的那一章；离开卷尾再按位置接管。
      let index = currentSection(tops, position + 112)
      if (position >= end - 1 && headings.length && end > 0) {
        index = destination.current ? headings.indexOf(destination.current) : headings.length - 1
      } else if (destination.current && position < end - 1 && tops[headings.indexOf(destination.current)] < end) {
        destination.current = null
      }
      if (marked === headings[index]) return
      marked?.removeAttribute('data-current')
      marked = headings[index]
      marked?.setAttribute('data-current', 'true')
      setCurrent(index)
    }
    const request = () => { if (!frame) frame = requestAnimationFrame(update) }
    refresh.current = request
    const measure = () => {
      tops = headings.map(node => node.getBoundingClientRect().top + window.scrollY)
      end = Math.max(0, report.getBoundingClientRect().bottom + window.scrollY - window.innerHeight)
      request()
    }
    const collect = () => {
      headings = Array.from(report.querySelectorAll<HTMLElement>('.report-prose > :is(h2, h3)'))
      headings.forEach(node => { node.tabIndex = -1 })
      if (destination.current && !headings.includes(destination.current)) destination.current = null
      setSections(headings)
      measure()
    }
    collect()
    const mutations = new MutationObserver(collect)
    mutations.observe(report, { childList: true, subtree: true })
    const sizes = new ResizeObserver(measure)
    sizes.observe(report)
    sizes.observe(document.body)
    window.addEventListener('scroll', request, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('scroll', request)
      window.removeEventListener('resize', measure)
      cancelAnimationFrame(frame)
      sizes.disconnect()
      mutations.disconnect()
    }
  }, [])
  const jump = (node: HTMLElement) => {
    destination.current = node
    node.focus({ preventScroll: true })
    node.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    // 相邻的尾章可能共用同一滚动位置，此时不会产生 scroll 事件。
    refresh.current?.()
  }
  const seek = (percent: number) => {
    destination.current = null
    const report = reportRef.current
    if (!report) return
    const end = Math.max(0, report.getBoundingClientRect().bottom + window.scrollY - window.innerHeight)
    window.scrollTo({ top: end * percent / 100, behavior: 'instant' })
    refresh.current?.()
  }
  return { current, sections, track, jump, scrub, rail, seek }
}

type BarProps = {
  panel: ReaderPanel
  setPanel: (panel: ReaderPanel) => void
  reading: boolean
  daylight: boolean
  onDaylight: () => void
  onFocus: () => void
  onEvidence: () => void
  actions: ReactNode
  motionControl: ReactNode
}

export function ReaderBar({ panel, setPanel, reading, daylight, onDaylight, onFocus, onEvidence, actions, motionControl }: BarProps) {
  const { current, sections, track, jump, scrub, rail, seek } = useSections()
  const bar = useRef<HTMLDivElement>(null)
  const toggle = (name: ReaderPanel) => setPanel(panel === name ? null : name)
  const close = () => setPanel(null)
  useEffect(() => {
    const root = bar.current!.closest('header')!
    const popup = panel === 'contents' || panel === 'more' || panel === 'export'
    const outside = (event: Event) => {
      if (popup && !root.contains(event.target as Node) && !document.querySelector('[aria-modal="true"]')) setPanel(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[aria-modal="true"], .drawer-close')) return
      if (popup && event.key === 'Tab' && !event.shiftKey && document.activeElement?.getAttribute('aria-controls') === `reader-${panel}`) {
        const target = root.querySelector<HTMLElement>(`#reader-${panel} button:not(:disabled)`)
        if (target) { event.preventDefault(); target.focus() }
        return
      }
      if (event.key !== 'Escape') return
      if (popup) {
        setPanel(null)
        root.querySelector<HTMLElement>(`[aria-controls="reader-${panel}"]`)?.focus({ preventScroll: true })
      } else if (reading) onFocus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [panel, setPanel, reading, onFocus])

  // Long outlines should follow the active section without scrolling the document.
  useLayoutEffect(() => {
    const nav = panel === 'contents' ? document.getElementById('reader-contents') : rail.current
    const entry = nav?.querySelector<HTMLElement>('[aria-current]')
    if (!nav || !entry || !nav.clientHeight) return
    if (entry.offsetTop < nav.scrollTop || entry.offsetTop + entry.offsetHeight > nav.scrollTop + nav.clientHeight) {
      nav.scrollTop = entry.offsetTop - nav.clientHeight / 2
    }
  }, [current, panel, sections, rail, reading])

  const outline = sections.map((heading, index) => (
    <button type="button" key={index} aria-current={current === index ? 'location' : undefined}
      data-sub={heading.tagName === 'H3'} onClick={() => { close(); jump(heading) }}>
      <i aria-hidden="true">{String(index + 1).padStart(2, '0')}</i><span>{heading.textContent}</span>
    </button>
  ))
  const theme = daylight ? '切换深色' : '切换浅色'
  const chapter = sections[current]?.textContent
  return <div className="reader-bar" ref={bar}>
    <ProgressiveBlur direction="top" className="reader-falloff top" />
    <button type="button" className="reader-home" title="回到卷首" aria-label="回到卷首" onClick={() => {
      close()
      window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }}>
      <Signature />
    </button>
    <div ref={track} className="reader-channel">
      <div role="progressbar" aria-label="阅读进度" aria-valuemin={0} aria-valuemax={100} className="reader-path"><i /></div>
      <input ref={scrub} className="reader-seek" type="range" defaultValue="0" min="0" max="100"
        aria-label="拖动光点定位正文" aria-controls="stage-report"
        onPointerDown={close} onInput={event => seek(event.currentTarget.valueAsNumber)} />
    </div>
    <div className="reader-settings">
      {!reading && motionControl}
      <button type="button" className="reader-theme" aria-label={theme} title={theme} onClick={() => { close(); onDaylight() }}>
        <Icon name={daylight ? 'night' : 'day'} size={19} />
      </button>
    </div>
    <nav ref={rail} className="reader-rail" aria-label="章节速览" hidden={Boolean(panel) || reading || !sections.length}>{outline}</nav>
    <ProgressiveBlur className="reader-falloff bottom" blurIntensity={1.75} />
    <Dock className="reader-dock" distance={121} magnification={65} spring={{ mass: .18, stiffness: 204, damping: 10 }}>
      {sections.length > 0 && <DockItem className="reader-index" aria-controls="reader-contents" aria-expanded={panel === 'contents'}
        label="章节目录" aria-label={`章节目录：${chapter ?? ''}`} onClick={() => toggle('contents')}
        caption={<span key={current} className="dock-chapter">{chapter}</span>}><Icon name="index" /></DockItem>}
      <DockItem label={reading ? '退出专注' : '专注阅读'} aria-pressed={reading}
        onClick={() => { close(); onFocus() }}><Icon name={reading ? 'shrink' : 'focus'} /></DockItem>
      <DockItem label="引用证据" aria-haspopup="dialog" onClick={onEvidence}><Icon name="evidence" /></DockItem>
      {!reading && <>
        <DockItem label="复制与导出" aria-controls="reader-export" aria-expanded={panel === 'export'}
          onClick={() => toggle('export')}><Icon name="export" /></DockItem>
        <DockItem label="更多操作" aria-controls="reader-more" aria-expanded={panel === 'more'}
          onClick={() => toggle('more')}><Icon name="more" /></DockItem>
      </>}
    </Dock>
    {panel === 'contents' && <nav className="reader-pop reader-toc" id="reader-contents" aria-label="章节目录">{outline}</nav>}
    {panel === 'export' && <div className="reader-pop reader-export" id="reader-export">{actions}</div>}
  </div>
}

export function ReaderSheet({ title, onClose, back, demo, children }: {
  title: string; onClose: () => void; back?: boolean; demo: boolean; children: ReactNode
}) {
  return <Modal labelledBy="reader-sheet-title" testId="reader-sheet" overlayClassName="reader-veil z-40"
    panelClassName="reader-sheet" onClose={onClose}>
    <div className="sheet-heading">
      <h2 id="reader-sheet-title">{title}</h2>
      {demo && <span className="reader-demo">演示</span>}
      <button className="quiet-action" type="button" onClick={onClose} aria-label={back ? '返回原句' : '关闭'}>
        <Icon name={back ? 'back' : 'close'} size={18} />{back && '返回原句'}
      </button>
    </div>
    <div className="sheet-pages" tabIndex={0}>{children}</div>
  </Modal>
}
