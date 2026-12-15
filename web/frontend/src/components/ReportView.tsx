import { cloneElement, Fragment, isValidElement, lazy, memo, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Options } from 'react-markdown'

import { TextEffect } from './MotionPrimitives'
import { citationLocator } from '../lib/quality'
import { shouldResetChunks } from '../lib/reportChunks'
import { confidenceFraction, demoHeading, readerText } from '../lib/reader'
import type { CitationResult } from '../types/agui'

// Markdown 解析器只在正文首次出现时下载；弱网加载失败时保留可读纯文本。
const Markdown = lazy(async () => {
  try {
    const [{ default: Render }, { default: gfm }] = await Promise.all([
      import('react-markdown'), import('remark-gfm'),
    ])
    return { default: (props: Options) => <Render {...props} remarkPlugins={[gfm]} /> }
  } catch {
    return { default: ({ children }: Options) => (
      <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        <p role="status">排版组件加载失败，已显示原文。刷新页面可重试。</p>
        {children}
      </div>
    ) }
  }
})

/** 单段渲染的字符上限。

 依据：报告是服务端生成的一次性 Markdown（实测数千~数万字），`react-markdown`
 需要整篇 parse + 建 AST 再渲染，**同步**占用主线程。一次性喂进去几万字时，
 页面会在这段时间里完全无响应（点不动停止按钮）。分段 + `useDeferredValue`
 让首屏先出、后续按需追加，把一次长任务拆成几次短任务。 */
const CHUNK_CHARS = 20_000

/** 在**安全边界**处切分：优先空行，且绝不切在围栏代码块内部。

 直接按字符数硬切会把 ``` 代码块拦腰截断 ⇒ 后半段被当成普通段落渲染出来，
 报告看起来「格式崩了」。这里扫一遍行，跟踪围栏开关，只在围栏外取最后一个
 不超过 limit 的空行位置。 */
function sliceAtSafeBoundary(text: string, limit: number): number {
  if (text.length <= limit) return text.length
  let inFence = false
  let blankCut = 0
  let lineCut = 0
  let consumed = 0
  for (const line of text.split('\n')) {
    const lineEnd = consumed + line.length + 1
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    if (lineEnd <= limit) {
      lineCut = Math.min(lineEnd, text.length)
      if (!inFence && line.trim() === '') blankCut = lineCut
    } else {
      break
    }
    consumed = lineEnd
  }
  if (blankCut > 0) return blankCut
  if (lineCut > 0) return lineCut
  return Math.min(limit, text.length)
}

/** 取 React 节点的纯文本（用于「无引用段落」示警判定）。 */
function nodeText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (typeof node === 'object' && 'props' in node) {
    return nodeText((node as { props?: { children?: ReactNode } }).props?.children)
  }
  return ''
}

type ReportViewProps = {
  report: string
  /** 提供回调时，把正文中的引用编号渲染成可定位到证据栏的按钮。 */
  onCitationClick?: (citationNumber: number) => void
  citations?: CitationResult[]
}

/** Paint the sentence immediately before this exact reference. No wrapping or
 * mutating the Markdown: a range can cross <strong> and the Chinese word spans.
 * This is a reading aid, not a change to citationLocator's evidence mapping. */
const inkKey = 'folio-sentence'
function eraseInk() {
  if (typeof CSS !== 'undefined') CSS.highlights?.delete(inkKey)
}
function underlineClaim(button: HTMLButtonElement) {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return
  eraseInk()
  const marker = button.closest('.citation-mark')
  const block = marker?.closest('p,li,blockquote')
  if (!marker || !block) return
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  walker.currentNode = marker
  const range = document.createRange()
  let started = false
  let text: Node | null
  while ((text = walker.previousNode())) {
    if (text.parentElement?.closest('.source-note-text, .citation-mark, button, pre')) {
      if (started) break
      continue
    }
    const value = text.textContent ?? ''
    const tail = started ? value : value.replace(/[\s。！？；]+$/u, '')
    if (!tail.length) continue
    if (!started) range.setEnd(text, tail.length)
    const start = Math.max(...['。', '！', '？', '；', '\n'].map(mark => tail.lastIndexOf(mark))) + 1
    if (start === tail.length) break
    range.setStart(text, start)
    started = true
    if (start > 0) break
  }
  if (started && !range.collapsed) CSS.highlights.set(inkKey, new Highlight(range))
}

function citationButton(number: number, label: string, onClick: () => void, keySuffix: string) {
  return (
    <button
      key={`citation-ref-${number}-${keySuffix}`}
      type="button"
      className="citation-link rounded px-1 text-stamp-blue hover:bg-stamp-blue/10"
      aria-label={`查看引用 ${number}`}
      aria-haspopup="dialog"
      data-testid={`citation-ref-${number}`}
      onPointerEnter={event => { if (event.pointerType !== 'touch') underlineClaim(event.currentTarget) }}
      onPointerLeave={event => { if (document.activeElement !== event.currentTarget) eraseInk() }}
      onFocus={event => underlineClaim(event.currentTarget)}
      onBlur={eraseInk}
      onClick={event => {
        // 触屏浏览器不一定在点按时聚焦，抽屉应归还到这一次点中的标记而非同号首项。
        event.currentTarget.focus({ preventScroll: true })
        onClick()
      }}
    >
      {label}
    </button>
  )
}

/** 把报告正文里的引用标记变成可聚焦的证据入口，代码块和链接内容保持原样。 */
function decorateCitationNodes(
  node: ReactNode,
  onCitationClick: ((citationNumber: number) => void) | undefined,
  locate: ReturnType<typeof citationLocator>,
  prefix = '',
): ReactNode {
  if (!onCitationClick) return node
  if (typeof node === 'string') {
    const marker = /\[(来源:\s*)?(\d[^\[\]\n]*)\]/g
    const parts: ReactNode[] = []
    let cursor = 0
    let match: RegExpExecArray | null
    while ((match = marker.exec(node)) !== null) {
      const legacy = !match[1]
      if (legacy && !/^\d+(?:\s*[,，]\s*\d+)*$/.test(match[2])) continue
      const items = match[2].split(/(\s*[,，]\s*)/)
      const preceding = prefix + node.slice(0, match.index)
      // 只增强编号，不重排或去掉原文中的类型标志、警示、分隔符。
      const refs = items.map((item, index) => {
        if (index % 2) return item
        const parsed = /^(\d+)(\s*·.*)?$/.exec(item)
        if (!parsed || (legacy && parsed[2])) return item
        const target = locate(parsed[1], preceding, legacy)
        if (!target) return item
        return (
          <Fragment key={index}>
            {citationButton(Number(parsed[1]), parsed[1], () => onCitationClick(target), String(index))}
            {parsed[2]}
          </Fragment>
        )
      })
      if (refs.every((item) => typeof item === 'string')) continue
      if (match.index > cursor) parts.push(node.slice(cursor, match.index))
      parts.push(<span className="citation-mark" key={match.index}>[{match[1]}{refs}]</span>)
      cursor = match.index + match[0].length
    }
    if (parts.length === 0) return node
    if (cursor < node.length) parts.push(node.slice(cursor))
    return parts
  }
  if (Array.isArray(node)) {
    // 加粗、斜体、链接会把一句话拆为多个兄弟节点；前文必须含已遍历的可见文本。
    let preceding = prefix
    return node.map((child, index) => {
      const content = decorateCitationNodes(child, onCitationClick, locate, preceding)
      preceding += nodeText(child)
      return <Fragment key={index}>{content}</Fragment>
    })
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    // 列表/引用中的自定义段落会自行处理，避免同一标记被装饰两次。
    if (typeof node.type !== 'string' || ['code', 'pre', 'a', 'button'].includes(node.type)) return node
    return cloneElement(node, undefined, decorateCitationNodes(node.props.children, onCitationClick, locate, prefix))
  }
  return node
}

// Only group short Han words for line breaking, after all citation work is
// complete. Do not inject spaces, edit links or descend into citation buttons.
// The opening has a fixed budget; a very long report stays a plain text tree.
let segmenter: Intl.Segmenter | undefined
export function openingWords(node: ReactNode, offset = 0): ReactNode {
  if (offset > 1200 || !Intl.Segmenter) return node
  if (Array.isArray(node)) return node.map(child => openingWords(child))
  if (isValidElement<{ children?: ReactNode }>(node) && node.type === Fragment) {
    return cloneElement(node, undefined, openingWords(node.props.children))
  }
  if (typeof node !== 'string' || node.length > 360 || !/\p{Script=Han}/u.test(node)) return node
  segmenter ??= new Intl.Segmenter('zh-CN', { granularity: 'word' })
  return Array.from(segmenter.segment(node), ({ segment, index }) => /^\p{Script=Han}{2,4}$/u.test(segment)
    ? <span className="reader-word" key={index}>{segment}</span> : segment)
}

/** 不重写 Markdown 中的任何值，只对有明确列名的数值添加等比例底线。 */
function ReportTable({ children, enhanced }: { children?: ReactNode; enhanced: boolean }) {
  const table = useRef<HTMLTableElement>(null)
  useEffect(() => {
    const node = table.current
    if (!node || !enhanced) return
    const header = node.tHead?.rows[0]
    if (!header) return
    const index = Array.from(header.cells).findIndex(cell => /^(置信度|confidence)$/i.test(cell.textContent?.trim() ?? ''))
    if (index < 0) return
    const cells: HTMLTableCellElement[] = []
    for (const body of node.tBodies) {
      for (const row of body.rows) {
        const cell = row.cells[index]
        if (!cell) continue
        const ratio = confidenceFraction(cell.textContent ?? '')
        if (ratio === null) continue
        cell.classList.add('confidence-value')
        cell.style.setProperty('--fraction', String(ratio))
        cells.push(cell)
      }
    }
    return () => {
      for (const cell of cells) {
        cell.classList.remove('confidence-value')
        cell.style.removeProperty('--fraction')
      }
    }
  }, [children, enhanced])
  return <div className="my-5 overflow-x-auto" tabIndex={0} role="region" aria-label="报告表格">
    <table ref={table}>{children}</table>
  </div>
}

function SourceNote() {
  const [expanded, setExpanded] = useState(false)
  return <>
    <button type="button" className="source-note" aria-label="未见标准来源标记" aria-expanded={expanded}
      title="未见标准来源标记" onClick={() => setExpanded(value => !value)} />
    {expanded && <span className="source-note-text">本段没有「来源:」标记，请核对原文。</span>}
  </>
}

export const ReportView = memo(function ReportView({ report, onCitationClick, citations }: ReportViewProps) {
  const locate = useMemo(() => citationLocator(citations ?? [], report), [citations, report])
  const [chunks, setChunks] = useState(1)
  const previousReportRef = useRef(report)

  // 换了一份报告（重试 / 新研究 / REPORT_RESET 清空）才重置分段；
  // 流式增量（新 report 是旧文本的前缀扩展）不重置 —— 否则用户点开的
  // 「继续渲染剩余 N 字符」会被下一帧 REPORT_DELTA 打回第一段（审计 #341 / F7）。
  useEffect(() => {
    const previous = previousReportRef.current
    previousReportRef.current = report
    if (shouldResetChunks(previous, report)) setChunks(1)
  }, [report])

  const { visible, remaining } = useMemo(() => {
    if (report.length <= CHUNK_CHARS) return { visible: report, remaining: 0 }
    const cut = sliceAtSafeBoundary(report, chunks * CHUNK_CHARS)
    return { visible: report.slice(0, cut), remaining: report.length - cut }
  }, [report, chunks])

  // 让 React 把这段渲染标为「可延后」：期间其它交互（停止按钮等）仍能响应
  const deferred = useDeferredValue(visible)
  useEffect(() => onCitationClick ? eraseInk : undefined, [deferred, onCitationClick])

  // 流式输入先走轻量渲染。deferred 没变化时复用 Markdown 树，不重复解析整段。
  const body = useMemo(() => (
    <Markdown components={{
      // 只让终稿首个纯文本题目入场。嵌套 Markdown、分段和标题原文均保留。
      h1: ({ children, node }) => onCitationClick && node?.position?.start.line === 1 && typeof children === 'string'
        ? <h1 aria-label={children} data-long={children.length > 18 || undefined}>
          {children.length > 18 ? openingWords(children) : <TextEffect speedSegment={.8}>{children}</TextEffect>}
        </h1>
        : <h1>{children}</h1>,
      // 只缩短直接裸露的长网址。自定义链接文字、真实目标、复制及导出原文不变。
      a: ({ href, children, title }) => {
        if (onCitationClick && href && href.length > 60 && /^https?:\/\//i.test(href) && nodeText(children) === href) {
          try {
            const url = new URL(href)
            return <a href={href} title={href} className="reader-source">{url.hostname}<span aria-hidden="true">↗</span></a>
          } catch { /* 无法解析则保留原始可见文本。 */ }
        }
        return <a href={href} title={title}>{children}</a>
      },
      // 宽表可在窄屏横向滚动，保留键盘阅读入口。
      table: ({ children }) => <ReportTable enhanced={Boolean(onCitationClick)}>{children}</ReportTable>,
      // 判据不变；终稿用页边笔迹示警，读屏与键盘也能展开说明。
      p: ({ children, node }) => {
        const text = nodeText(children).trim()
        // 演示夹具使用 [1] 旧标记；仅当它确实可定位时，不再重复提示缺少 [来源:]。
        const demoReference = demoHeading(deferred) && Array.from(text.matchAll(/\[(\d+)\]/g))
          .some(match => locate(match[1], '', true) !== null)
        const unsourced = text.length >= 30 && !text.includes('[来源:') && !demoReference
        return <p className={unsourced ? 'claim-unsourced' : undefined}>
          {unsourced && onCitationClick && <SourceNote />}
          {onCitationClick ? openingWords(decorateCitationNodes(children, onCitationClick, locate), node?.position?.start.offset) : children}
        </p>
      },
      li: ({ children, node }) => <li>{onCitationClick
        ? openingWords(decorateCitationNodes(children, onCitationClick, locate), node?.position?.start.offset) : children}</li>,
      blockquote: ({ children }) => <blockquote>{decorateCitationNodes(children, onCitationClick, locate)}</blockquote>,
    }}>{onCitationClick ? readerText(deferred) : deferred}</Markdown>
  ), [deferred, locate, onCitationClick])

  return (
    <div>
      <article className="report-prose mx-auto max-w-4xl">
        <Suspense fallback={<p role="status">正在排版…</p>}>{body}</Suspense>
      </article>
      {remaining > 0 && (
        <button type="button" className="report-continue" onClick={() => setChunks(value => value + 1)}>
          继续阅读<span className="sr-only">，还剩 {remaining.toLocaleString('zh-CN')} 个字符</span>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="m3 6 5 5 5-5" /></svg>
        </button>
      )}
    </div>
  )
})
