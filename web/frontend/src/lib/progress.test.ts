import { describe, expect, it } from 'vitest'
import type { AguiEvent } from '../types/agui'
import { applyEvent, computeProgress, emptySummary, snapshotStop, summarize } from './progress'

describe('无终帧时只信任明确的停止快照', () => {
  it('排队取消、审批过期或执行者丢失没有终帧也能收口', () => {
    expect(snapshotStop({ status: 'finished', stop_reason: 'user_cancelled' })).toBe('cancelled')
    expect(snapshotStop({ status: 'finished', stop_reason: 'approval_expired' })).toBe('timeout')
    expect(snapshotStop({ status: 'finished', stop_reason: 'lost' })).toBe('error')
  })
  it('等待中、仍有终帧待回放或部分报告时不得用空结果覆盖', () => {
    expect(snapshotStop({ status: 'running', cancelled: true })).toBeNull()
    expect(snapshotStop({ status: 'finished', cancelled: true, has_report: true })).toBeNull()
    expect(snapshotStop({ status: 'finished', cancelled: true, last_event_type: 'RUN_FINISHED' })).toBeNull()
    expect(snapshotStop({ status: 'finished', stop_reason: 'completed' })).toBeNull()
  })
})

/** 事件构造器：测试只关心 type 与个别字段，其余由 AguiEvent 的索引签名兜底。 */
function ev(type: string, extra: Record<string, unknown> = {}): AguiEvent {
  return { type, ...extra } as AguiEvent
}

function step(node: string, index: number, depth = 0): AguiEvent {
  return ev('STEP_FINISHED', { node, index, duration_ms: 1200, depth, token_used: 100 })
}

describe('progress.computeProgress（#308 失败/取消不得显示完成）', () => {
  it('RUN_ERROR：显示运行失败，percent < 100 且不点亮全部阶段', () => {
    const progress = computeProgress(
      summarize([
        ev('RUN_STARTED', { max_total_hops: 20 }),
        step('plan', 1),
        ev('RUN_ERROR', { message: 'Error code: 429 - limit_requests' }),
      ]),
    )
    expect(progress.outcome).toBe('error')
    expect(progress.stageName).toBe('运行失败')
    expect(progress.percent).toBeLessThan(100)
    expect(progress.stageIndex).toBeLessThan(5)
    expect(progress.etaSeconds).toBeNull()
  })

  it('RUN_ERROR 且尚无 STEP_FINISHED：0%、阶段 0，不显示完成', () => {
    const progress = computeProgress(
      summarize([ev('RUN_STARTED', { max_total_hops: 20 }), ev('RUN_ERROR', { message: 'boom' })]),
    )
    expect(progress.outcome).toBe('error')
    expect(progress.stageName).toBe('运行失败')
    expect(progress.percent).toBe(0)
    expect(progress.stageIndex).toBe(0)
  })

  it('RUN_FINISHED(cancelled)：显示已停止，percent < 100', () => {
    const progress = computeProgress(
      summarize([
        ev('RUN_STARTED', { max_total_hops: 20 }),
        step('research', 1, 3),
        ev('RUN_FINISHED', { cancelled: true, stop_reason: 'cancelled' }),
      ]),
    )
    expect(progress.outcome).toBe('cancelled')
    expect(progress.stageName).toBe('已停止')
    expect(progress.percent).toBeLessThan(100)
  })

  it('RUN_FINISHED(timeout)：显示已到时限停止，不是完成', () => {
    const progress = computeProgress(
      summarize([
        ev('RUN_STARTED', { max_total_hops: 20 }),
        step('write', 5),
        ev('RUN_FINISHED', { cancelled: false, stop_reason: 'timeout' }),
      ]),
    )
    expect(progress.outcome).toBe('timeout')
    expect(progress.stageName).toBe('已到时限停止')
    expect(progress.percent).toBeLessThan(100)
  })

  it('RUN_FINISHED(budget_exceeded)：按停止原因而不是 cancelled 布尔值或报告是否可用判断', () => {
    for (const cancelled of [false, true]) {
      for (const has_report of [false, true]) {
        const progress = computeProgress(summarize([
          step('write', 1), ev('RUN_FINISHED', { stop_reason: 'budget_exceeded', cancelled, has_report }),
        ]))
        expect(progress.outcome).toBe('budget_exceeded')
        expect(progress.stageName).toContain('预算')
        expect(progress.percent).toBeLessThan(100)
        expect(progress.etaSeconds).toBeNull()
      }
    }
    expect(snapshotStop({ status: 'finished', stop_reason: 'budget_exceeded' })).toBe('budget_exceeded')
    expect(snapshotStop({ status: 'finished', stop_reason: 'budget_exceeded', has_report: true })).toBeNull()
  })

  it('RUN_FINISHED(completed)：正常完成才是 100% / 完成', () => {
    const progress = computeProgress(
      summarize([
        ev('RUN_STARTED', { max_total_hops: 20 }),
        step('render', 8),
        ev('RUN_FINISHED', { cancelled: false, stop_reason: 'completed' }),
      ]),
    )
    expect(progress.outcome).toBe('finished')
    expect(progress.stageName).toBe('完成')
    expect(progress.percent).toBe(100)
    expect(progress.stageIndex).toBe(5)
  })

  it('applyEvent：RUN_ERROR 置 error，RUN_FINISHED 区分取消/完成', () => {
    const running = emptySummary()
    expect(running.outcome).toBe('running')
    expect(applyEvent(running, ev('RUN_ERROR')).outcome).toBe('error')
    expect(
      applyEvent(running, ev('RUN_FINISHED', { cancelled: true })).outcome,
    ).toBe('cancelled')
    expect(
      applyEvent(running, ev('RUN_FINISHED', { cancelled: false })).outcome,
    ).toBe('finished')
  })
})
