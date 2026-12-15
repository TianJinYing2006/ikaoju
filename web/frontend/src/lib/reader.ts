/** 只重排内置演示夹具的固定稿头。真实报告、导出、复制和引文匹配始终使用原串。 */
const template = /^# ([^\r\n]+)：演示研究报告\n\n> 这是 `DR_DEMO=1` 生成的界面演示数据，不代表真实研究结论。\n\n(?=## 执行摘要\n)/

/** 预览只接受回环地址上的单一演示编号，是否允许回放仍以服务端健康检查及快照为准。 */
export function localPreviewId({ hostname, hash }: Pick<Location, 'hostname' | 'hash'>) {
  return (hostname === '127.0.0.1' || hostname === 'localhost')
    ? /^#demo-run=([a-f0-9]{12})$/.exec(hash)?.[1] : undefined
}

export function demoHeading(report: string) {
  return report.match(template)?.[0] ?? null
}

export function readerText(text: string) {
  return text.replace(template, '# $1\n\n')
}

/** 只为明确标为置信度的列补画比例，保留原文、精度和缺失值。 */
export function confidenceFraction(raw: string): number | null {
  const value = raw.trim()
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)\s*[%％]?$/.test(value)) return null
  const fraction = parseFloat(value) / (/[%％]$/.test(value) ? 100 : 1)
  return fraction <= 1 ? fraction : null
}

/** 章节位置按 DOM 读取；同名章节以顺序区分，不解析代码块里的伪标题。 */
export function currentSection(tops: number[], position: number) {
  let current = 0
  for (let i = 1; i < tops.length && tops[i] <= position; i++) current = i
  return current
}
