import { formatDuration } from '../lib/format'
import type { Progress } from '../lib/progress'

interface ProgressBarProps {
  progress: Progress
  cancelling: boolean
  waiting?: boolean
  hasReport?: boolean
}

export function ProgressBar({ progress, cancelling, waiting, hasReport }: ProgressBarProps) {
  const stage = cancelling ? '正在安全停止' : waiting ? '等待确认' : progress.stageName
  const percent = Math.max(0, Math.min(progress.percent, 100))
  const moving = progress.outcome === 'running' && !cancelling && !waiting
  const finished = progress.outcome === 'finished'
  return (
    <div className="measure" data-outcome={progress.outcome}>
      {!finished && (
        <div className="measure-caption">
          <strong>{stage}</strong>
          {!waiting && <span>{etaLabel(progress, cancelling, hasReport)}</span>}
          <b>{percent}%</b>
        </div>
      )}
      <div role="progressbar" aria-label="研究进度" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
           aria-valuetext={`${stage} ${percent}%`} className="measure-line">
        <i style={{ transform: `scaleX(${percent / 100})` }} />
        {moving && <span className="measure-tip" style={{ left: `${percent}%` }} aria-hidden="true" />}
      </div>
    </div>
  )
}

function etaLabel(progress: Progress, cancelling: boolean, hasReport?: boolean): string {
  if (cancelling) return '等待服务端确认'
  if (hasReport && progress.outcome !== 'running') return '已停止，保留已有报告'
  if (progress.outcome === 'error') return '运行失败，未生成报告'
  if (progress.outcome !== 'running') return '已停止，未生成报告'
  if (progress.etaSeconds === null) return ''
  if (progress.etaSeconds <= 0) return '即将完成'
  return `约剩 ${formatDuration(progress.etaSeconds * 1000)}`
}
