import { Signature } from '../../components/Scenery'
import type { WorkflowStageKey, WorkflowState } from '../../lib/workflow'

/** 阅读态的阶段入口直接打开相应操作，而不是跳到收起的控件。 */
export function WorkflowRail({ state, onNavigate }: { state: WorkflowState; onNavigate?: (key: WorkflowStageKey) => void }) {
  return (
    <nav className="research-nav" data-testid="workflow-rail" aria-label="研究流程">
      {state.stages.map(({ key, label, done, current, anchor }) => {
        const attributes = {
          'data-testid': `workflow-stage-${key}`,
          'data-stage-state': current ? 'current' : done ? 'done' : 'pending',
        }
        if (!done && !current) return <span key={key} {...attributes} hidden>{label}</span>
        if (onNavigate) return (
          <button key={key} type="button" {...attributes} onClick={() => onNavigate(key)}>
            {{ compose: '新研究', run: '研究过程', report: '卷首', verify: '证据', export: '导出' }[key]}
          </button>
        )
        return (
          <a key={key} {...attributes} href={`#${anchor}`} aria-label={label}
             aria-current={current ? 'step' : undefined}
             onClick={key === 'compose' ? () => document.getElementById('topic')?.focus() : undefined}>
            {key === 'compose' ? <Signature /> : { run: '进度', report: '报告', verify: '证据', export: '导出' }[key]}
          </a>
        )
      })}
      {state.interrupted && <span className="sr-only" data-testid="workflow-interrupted">本次流程在产出报告前停止</span>}
    </nav>
  )
}
