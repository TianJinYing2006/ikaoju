import { memo, useEffect, useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from '../../components/MotionPrimitives'
import { createBook } from './sheets'

export function MotionSwitch({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
  const reduced = useReducedMotion()
  const label = paused ? '播放翻页动效' : '暂停翻页动效'
  if (reduced) return null
  return <button type="button" className="icon-action motion-switch" aria-label={label} title={label} onClick={onToggle}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d={paused ? 'M10 8.2 16 12l-6 3.8z' : 'M10 9v6m4-6v6'} />
    </svg>
  </button>
}

type Settings = { still: boolean; daylight: boolean }

/** Keep a single local clock for the illustration. No network texture, no
 * video and no React updates during the drawing loop. */
function attach(node: HTMLDivElement) {
  const canvas = node.querySelector('canvas')!
  const unavailable = () => {
    node.dataset.unavailable = 'true'
    node.dataset.active = 'false'
    delete canvas.dataset.ready
  }
  delete node.dataset.unavailable
  let ctx: CanvasRenderingContext2D | null
  try { ctx = canvas.getContext('2d') } catch { return unavailable() }
  if (!ctx) return unavailable()
  const book = createBook(ctx)
  let disposed = false, visible = false, lost = false, active = false
  let still = true, daylight = true
  let frame = 0, previous = 0, due = 0, width = 640
  const render = (dt: number) => {
    if (lost || disposed) return
    try {
      book.draw(dt, width, daylight)
      if (!canvas.dataset.ready) canvas.dataset.ready = 'true'
    } catch { onLost() }
  }
  const resize = () => {
    width = Math.min(1440, Math.max(480, Math.ceil(canvas.clientWidth * Math.min(2.5, Math.max(1.65, devicePixelRatio)))))
    render(0)
  }
  const tick = (now: number) => {
    if (!active) return
    frame = requestAnimationFrame(tick)
    if (now < due - 1) return
    const interval = 1000 / 30
    due = (due && now - due < interval ? due : now) + interval
    render(previous ? Math.min((now - previous) / 1000, .08) : 0)
    previous = now
  }
  const disturb = (event: PointerEvent) => {
    if (!event.isPrimary || (event.target as Element)?.closest?.('a,button,input,textarea,select,label,[role="button"]')) return
    const rect = canvas.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height
    if (x < 0 || x > 1 || y < 0 || y > 1) return
    book.disturb(x * 640, y * 420, event.type === 'pointerdown')
  }
  const sync = () => {
    const play = !disposed && !lost && visible && !document.hidden && !still
      && !document.querySelector('.drawer-close,[aria-modal="true"]')
    node.dataset.active = String(play)
    if (play === active) return
    active = play
    if (play) {
      previous = due = 0
      frame = requestAnimationFrame(tick)
      window.addEventListener('pointermove', disturb, { passive: true })
      window.addEventListener('pointerdown', disturb, { passive: true })
    } else {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', disturb)
      window.removeEventListener('pointerdown', disturb)
    }
  }
  const onLost = () => { lost = true; unavailable(); sync() }
  const onRestored = () => { lost = false; delete node.dataset.unavailable; render(0); sync() }
  const viewport = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync() })
  viewport.observe(canvas)
  const sizes = new ResizeObserver(resize)
  sizes.observe(canvas)
  const overlays = new MutationObserver(sync)
  overlays.observe(document.body, { childList: true })
  const nav = node.closest('.desk')?.querySelector('.desk-nav')
  if (nav) overlays.observe(nav, { childList: true, subtree: true })
  canvas.addEventListener('contextlost', onLost)
  canvas.addEventListener('contextrestored', onRestored)
  document.addEventListener('visibilitychange', sync)
  resize()
  return {
    update(settings: Settings) {
      still = settings.still
      if (daylight !== settings.daylight) { daylight = settings.daylight; render(0) }
      sync()
    },
    dispose() {
      disposed = true
      sync()
      delete canvas.dataset.ready
      viewport.disconnect()
      overlays.disconnect()
      sizes.disconnect()
      canvas.removeEventListener('contextlost', onLost)
      canvas.removeEventListener('contextrestored', onRestored)
      document.removeEventListener('visibilitychange', sync)
    },
  }
}

export const Folio = memo(function Folio({ still, daylight }: Settings) {
  const root = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const settings = useRef({ still, daylight })
  const controller = useRef<ReturnType<typeof attach>>()
  useLayoutEffect(() => {
    settings.current = { still, daylight }
    controller.current?.update(settings.current)
  }, [still, daylight])
  useEffect(() => {
    if (reduced) return
    controller.current = attach(root.current!)
    controller.current?.update(settings.current)
    return () => { controller.current?.dispose(); controller.current = undefined }
  }, [reduced])
  return <div ref={root} className="folio" aria-hidden="true">
    <svg viewBox="0 0 640 420" className="folio-still" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" fill="var(--paper)">
      <path d="m28 304 116-152 225 40 223 12-110 166-222-5Z" fill="currentColor" />
      {Array.from({ length: 9 }, (_, i) => <g key={i} transform={`translate(0 ${-i * 4})`}>
        <path d="M260 350Q140 285 37 297L152 142Q254 143 375 196Z" />
        <path d="M260 350Q363 302 480 351L595 197Q479 147 375 196Z" />
      </g>)}
      <path d="M260 318Q209 183 88 193L203 39Q327 46 375 164Z" fill="var(--wash)" />
      <path d="M260 318Q271 212 418 226L533 72Q393 63 375 164Z" fill="var(--wash)" />
      <path d="M260 318Q273 230 226 178L341 24Q387 78 375 164Z" />
      {Array.from({ length: 9 }, (_, i) => <g key={`rule-${i}`} strokeWidth="1.3" opacity=".63" transform={`translate(${-i * 9} ${i * 12})`}>
        <path d="M212 66 Q268 78 303 126" />
        <path d="M483 124 Q446 134 404 176" />
        <path d="M495 206 Q502 192 551 195" />
      </g>)}
      <path d="M359 312v59l12-12 12 17v-63Z" fill="#ffc43a" stroke="none" />
    </svg>
    <canvas className="folio-pages" width="640" height="420" />
  </div>
})
