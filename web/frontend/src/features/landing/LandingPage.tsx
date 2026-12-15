import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import BeianLink from '../../components/BeianLink'
import { Icon, Scenery, Signature } from '../../components/Scenery'
import { useScrollState } from '../../lib/useScrollFx'

type Props = {
  onStart: () => void
  onOpenLegal: (doc: 'privacy' | 'terms') => void
  onOpenHelp: () => void
}

const journey = [
  ['提问', '写下想弄清楚的问题，限定时间、范围或材料。'],
  ['查找', '沿着子问题，查找网页、论文和知识库里的线索。'],
  ['成文', '把分散的发现组织成一篇带出处的报告。'],
  ['核对', '点开原文，对照具体论断，辨别哪些还缺证据。'],
  ['留存', '复制正文，或将报告与引用清单一起带走。'],
]

export default function LandingPage({ onStart, onOpenLegal, onOpenHelp }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const [active, setActive] = useState(0)
  const { progress } = useScrollState(scroller)
  useEffect(() => {
    const root = document.getElementById('root')
    if (!root) return
    const previous = root.getAttribute('aria-hidden')
    const wasInert = root.inert
    root.inert = true
    root.setAttribute('aria-hidden', 'true')
    title.current?.focus()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) setActive(Number(entry.target.getAttribute('data-index')))
      }
    }, { root: scroller.current, rootMargin: `-${Math.round(window.innerHeight * 0.46)}px 0px` })
    scroller.current?.querySelectorAll('[data-index]').forEach(node => observer.observe(node))
    return () => {
      observer.disconnect()
      root.inert = wasInert
      if (previous === null) root.removeAttribute('aria-hidden')
      else root.setAttribute('aria-hidden', previous)
    }
  }, [])
  return createPortal(
    <div ref={scroller} className="visitor fixed inset-0 z-50 overflow-y-auto bg-paper" data-testid="landing-page">
      <div className="fixed left-0 top-0 z-50 h-0.5 bg-stamp-blue" data-testid="landing-progress" style={{ width: `${progress * 100}%` }} />
      <section className="visitor-cover">
        <Scenery />
        <header className="masthead"><Signature /><button className="quiet-action" type="button" data-testid="landing-nav-cta" onClick={onStart}>登录 / 注册</button></header>
        <div className="invitation">
          <h1 id="landing-title" ref={title} tabIndex={-1}>每一次追问，都有来处。</h1>
          <button type="button" className="primary-button" onClick={onStart} data-testid="landing-cta">开始研究 <Icon name="arrow" /></button>
        </div>
      </section>
      <section className="journey" id="workflow">
        <div className="journey-art" data-testid="landing-marquee" aria-hidden="true">
          <div className="journey-slice" style={{ transform: `rotate(${active * 2 - 4}deg)` }}><Scenery /></div>
          <div className="h-0.5 bg-stamp-blue transition-[width]" data-testid="workflow-progress" style={{ width: `${(active + 1) / journey.length * 100}%` }} />
        </div>
        <ol>{journey.map(([heading, copy], index) => (
          <li key={heading} data-index={index} data-testid="workflow-step" data-active={index === active}>
            <h2>{heading}</h2><p>{copy}</p>
          </li>
        ))}</ol>
      </section>
      <footer className="visitor-foot">
        <button type="button" className="primary-button" data-testid="landing-cta-bottom" onClick={onStart}>开始使用</button>
        <button data-testid="footer-help" onClick={onOpenHelp}>帮助中心</button>
        <button onClick={() => onOpenLegal('terms')}>用户协议</button>
        <button onClick={() => onOpenLegal('privacy')}>隐私政策</button>
        <BeianLink />
      </footer>
    </div>, document.body,
  )
}
