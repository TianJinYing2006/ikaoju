/// <reference lib="es2022.intl" />
/** Adapted from Motion Primitives © 2024 ibelick (MIT, public/motion-licenses.txt).
 * https://github.com/ibelick/motion-primitives/tree/120f64f6ca60348e251f929e9c81f11ccbe45eda/components/core
 * dock.tsx, progressive-blur.tsx, text-effect.tsx. Local styles replace cn/Tailwind.
 */
import { createContext, useContext, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { AnimatePresence, motion, useMotionValue, useSpring, useTransform, type MotionValue, type SpringOptions } from 'motion/react'

const reduceQuery = '(prefers-reduced-motion: reduce)'
function subscribe(notify: () => void) {
  const query = matchMedia(reduceQuery)
  query.addEventListener('change', notify)
  return () => query.removeEventListener('change', notify)
}
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, () => matchMedia(reduceQuery).matches)
}

// https://21st.dev/@ibelick/components/dock
// Keep the distance transform + spring. Animate the icon surface instead of moving
// the native button under the pointer. Tab/arrow navigation drives the same spring.
type DockSettings = { spring: SpringOptions; magnification: number; distance: number }
type DockContextType = DockSettings & { mouseX: MotionValue<number>; reduced: boolean }
const DockContext = createContext<DockContextType | undefined>(undefined)
function useDock() {
  const context = useContext(DockContext)
  if (!context) throw new Error('DockItem must be used within Dock')
  return context
}

export function Dock({ children, className, spring = { mass: .1, stiffness: 150, damping: 12 },
  magnification = 64, distance = 116,
}: Partial<DockSettings> & { children: ReactNode; className?: string }) {
  const mouseX = useMotionValue(Infinity)
  const reduced = useReducedMotion()
  return <div role="toolbar" aria-label="阅读工具" className={className}
    onPointerMove={({ clientX, pointerType }) => { if (pointerType !== 'touch' && !reduced) mouseX.set(clientX) }}
    onPointerLeave={event => {
      if (!event.currentTarget.querySelector('button:focus-visible')) mouseX.set(Infinity)
    }}
    onKeyDown={event => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      const i = items.indexOf(event.target as HTMLButtonElement)
      if (i < 0) return
      event.preventDefault()
      items[(items.length + i + (event.key === 'ArrowRight' ? 1 : -1)) % items.length].focus()
    }}>
    <DockContext.Provider value={{ mouseX, spring, distance, magnification, reduced }}>
      {children}
    </DockContext.Provider>
  </div>
}

type DockItemProps = ComponentProps<'button'> & { label: string; caption?: ReactNode }
export function DockItem({ children, label, caption, className = '', ...props }: DockItemProps) {
  const ref = useRef<HTMLButtonElement>(null)
  const { distance, magnification, mouseX, spring, reduced } = useDock()
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const mouseDistance = useTransform(mouseX, val => {
    const domRect = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 }
    return val - domRect.x - domRect.width / 2
  })
  const widthTransform = useTransform(mouseDistance, [-distance, 0, distance], [40, magnification, 40])
  const width = useSpring(widthTransform, spring)
  const lift = useTransform(width, [40, magnification], [0, -11])
  return <button {...props} type="button" ref={ref} className={`dock-item ${className}`}
    aria-label={props['aria-label'] ?? label}
    onPointerEnter={event => { if (event.pointerType !== 'touch') setHover(true) }}
    onPointerLeave={() => setHover(false)}
    onFocus={event => {
      if (!event.currentTarget.matches(':focus-visible')) return
      const bounds = event.currentTarget.getBoundingClientRect()
      setFocused(true)
      if (!reduced) mouseX.set(bounds.x + bounds.width / 2)
    }}
    onBlur={() => { setFocused(false); mouseX.set(Infinity) }}>
    <motion.span className="dock-surface" style={{ y: reduced ? 0 : lift }}>
      <DockIcon width={width}>{children}</DockIcon>{caption}
    </motion.span>
    <DockLabel isVisible={hover || focused}>{label}</DockLabel>
  </button>
}

function DockLabel({ children, isVisible }: { children: ReactNode; isVisible: boolean }) {
  const { reduced } = useDock()
  return <AnimatePresence>
    {isVisible && <motion.span className="dock-label" role="tooltip" aria-hidden="true"
      initial={{ opacity: 0, y: 0 }} animate={{ opacity: 1, y: -10 }} exit={{ opacity: 0, y: 0 }}
      transition={{ duration: reduced ? 0 : .16 }} style={{ x: '-50%' }}>
      {children}
    </motion.span>}
  </AnimatePresence>
}

function DockIcon({ children, width }: { children: ReactNode; width: MotionValue<number> }) {
  const { reduced } = useDock()
  const widthTransform = useTransform(width, val => val / 2)
  return <motion.span aria-hidden="true" className="dock-icon" style={{ width: reduced ? 20 : widthTransform }}>
    {children}
  </motion.span>
}

// https://21st.dev/@ibelick/components/progressive-blur
// Static layers; no Motion layout or hit testing on the mask stack.
const GRADIENT_ANGLES = { top: 0, right: 90, bottom: 180, left: 270 }
type BlurProps = { direction?: keyof typeof GRADIENT_ANGLES; blurLayers?: number; blurIntensity?: number; className?: string }
export function ProgressiveBlur({ direction = 'bottom', blurLayers = 4, className, blurIntensity = 1.2 }: BlurProps) {
  const layers = Math.max(blurLayers, 2)
  const segmentSize = 1 / (layers + 1)
  return <div aria-hidden="true" className={className}>
    {Array.from({ length: layers }).map((_, index) => {
      const angle = GRADIENT_ANGLES[direction]
      const gradientStops = [index * segmentSize, (index + 1) * segmentSize, (index + 2) * segmentSize, (index + 3) * segmentSize]
        .map((pos, posIndex) => `rgba(255, 255, 255, ${posIndex === 1 || posIndex === 2 ? 1 : 0}) ${pos * 100}%`)
      const gradient = `linear-gradient(${angle}deg, ${gradientStops.join(', ')})`
      return <div key={index} className="pointer-events-none absolute inset-0" style={{
        maskImage: gradient, WebkitMaskImage: gradient,
        backdropFilter: `blur(${index * blurIntensity}px)`, WebkitBackdropFilter: `blur(${index * blurIntensity}px)`,
      }} />
    })}
  </div>
}

// https://21st.dev/@ibelick/components/text-effect
// Keep the fade-in-blur preset, stagger and speed controls. One text node per
// grapheme; the h1 itself is the accessible label, not a second sr-only copy.
const defaultStaggerTimes = { char: .03, word: .05 }
const fadeInBlur = {
  hidden: { opacity: .38, y: 12, filter: 'blur(6px)' },
  visible: { opacity: 1, y: 0, filter: 'blur(0px)' },
}
type TextProps = { children: string; per?: keyof typeof defaultStaggerTimes; speedReveal?: number; speedSegment?: number }
export function TextEffect({ children, per = 'char', speedReveal = 1, speedSegment = 1 }: TextProps) {
  const reduced = useReducedMotion()
  if (reduced || !children || children.length > 32 || !Intl.Segmenter) return <>{children}</>
  const segments = per === 'word' ? children.split(/(\s+)/) : Array.from(new Intl.Segmenter().segment(children), s => s.segment)
  const stagger = Math.min(defaultStaggerTimes[per] / speedReveal, .3 / segments.length)
  const baseDuration = .3 / speedSegment
  return <motion.span className="type-reveal" initial="hidden" animate="visible"
    variants={{ visible: { transition: { staggerChildren: stagger } } }}>
    {segments.map((segment, index) => (
      <motion.span key={`${per}-${index}-${segment}`} variants={fadeInBlur} transition={{ duration: baseDuration }}>
        {segment}
      </motion.span>
    ))}
  </motion.span>
}
