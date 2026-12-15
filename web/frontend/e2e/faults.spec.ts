import { expect, test } from '@playwright/test'

import { openExports, settleRun, startNewTopic } from './helpers'

/** 异常态回归（验收点④）：断线恢复 / 取消中 / 配额耗尽。
 *
 * 为什么单开一个 spec：
 * 这三条在**任何视口下都没有覆盖** —— 既不在 `research.spec`（只覆盖停止成功路径，
 * 不覆盖「停止请求在途」这个中间态），也不在 `error-handling.spec`（只有并发闸 429，
 * 没有配额耗尽的 `quota_exceeded`），更没有断线重连。
 *
 * 与 `responsive.spec` 不同，这三条与视口无关（判据是状态徽标与错误码，不是布局），
 * 因此**两个视口都跑**：窄屏下同样的状态机也必须成立。
 *
 * 全部用路由拦截或 DR_DEMO 假数据构造，零 LLM、零真实任务库占用。
 */
function frame(id: number, type: string, payload: Record<string, unknown>) {
  return `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`
}

const finalReport = frame(2, 'RUN_FINISHED', {
  cancelled: false, stop_reason: 'completed', has_report: true,
  result: { report: '# 可核对的最终报告', citations: [], validator_stats: {}, depth: 1,
    visited_sources: [], reflection_log: [] },
})

test.describe('任务恢复与操作边界', () => {
  test('永久断流可只重连原任务，不重提、不重复预览；复制失败有可操作提示', async ({ page }) => {
    let submissions = 0
    let streams = 0
    await page.route('**/api/research', (route) => {
      submissions++
      return route.fulfill({ json: { run_id: 'retry-stream' } })
    })
    await page.route('**/api/research/retry-stream', (route) => route.fulfill({ json: { status: 'running' } }))
    await page.route('**/api/research/retry-stream/stream*', (route) => {
      streams++
      if (streams === 1) return route.fulfill({ status: 429, json: { detail: { code: 'too_many_streams' } } })
      return route.fulfill({ contentType: 'text/event-stream',
        body: frame(0, 'REPORT_DELTA', { text: '临时正文', offset: 4 }) + finalReport })
    })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async () => { throw new Error('permission denied') },
      } })
    })
    await page.goto('/')
    await page.fill('#topic', '恢复测试'.repeat(20))
    await page.click('button[type="submit"]')
    await page.getByRole('button', { name: '重新连接' }).click({ timeout: 5000 })
    await expect(page.locator('#stage-report article')).toHaveText('可核对的最终报告')
    await expect(page.getByTestId('report-preview')).toHaveCount(0)
    expect(submissions).toBe(1)
    expect(streams).toBe(2)
    await openExports(page)
    await page.getByRole('button', { name: '复制正文' }).click()
    await expect(page.locator('#stage-export').getByRole('alert')).toContainText('手动复制', { timeout: 3000 })
  })

  test('等待卡片关流后折叠仍可键盘停止，按快照确认无终帧取消', async ({ page }) => {
    let cancelled = false
    const card = { interaction_id: 'ask-1', kind: 'clarification', round: 1, content: { questions: ['范围？'] } }
    await page.route('**/api/research', (route) => route.fulfill({ json: { run_id: 'wait-cancel' } }))
    await page.route('**/api/research/wait-cancel/stream*', (route) => route.fulfill({
      contentType: 'text/event-stream', body: cancelled ? ': ended\n\n' : frame(0, 'CLARIFY_REQUESTED', card),
    }))
    await page.route('**/api/research/wait-cancel', (route) => route.fulfill({ json: cancelled
      ? { status: 'finished', cancelled: true, stop_reason: 'user_cancelled', has_report: false }
      : { status: 'running', interaction: { ...card, card } } }))
    await page.route('**/api/research/wait-cancel/cancel', (route) => {
      cancelled = true
      return route.fulfill({ json: { ok: true } })
    })
    await page.goto('/')
    await page.fill('#topic', 'x'.repeat(160))
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('hitl-card')).toBeVisible()
    await expect(page.locator('header')).toContainText('连接已关闭')
    await page.getByTestId('launch-collapse').click()
    const stop = page.getByTestId('stop-button')
    await stop.press('Enter', { timeout: 4000 })
    await expect(page.getByTestId('stop-resume')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(stop).toBeFocused()
    expect(cancelled).toBe(false)
    await stop.press('Enter')
    await page.getByTestId('stop-confirm').press('Enter')
    await expect(page.getByTestId('status-badge')).toHaveText('已取消', { timeout: 5000 })
    await expect(page.getByTestId('hitl-card')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByTestId('launch-new-topic').click()
    await expect(page.locator('#topic')).toBeFocused()
    await expect(page.locator('#topic')).toHaveValue('')
  })

  test('刷新遇到临时 503 保留恢复点，重连不重提', async ({ page }) => {
    let snapshots = 0
    await page.addInitScript(() => sessionStorage.setItem('dr.lastRunId', 'resume-503'))
    await page.route('**/api/research/resume-503', (route) => {
      snapshots++
      if (snapshots === 1) return route.fulfill({ status: 503, json: { detail: { code: 'persistence_unavailable' } } })
      return route.fulfill({ json: { status: 'finished', has_report: true, elapsed_seconds: 45 } })
    })
    await page.route('**/api/research/resume-503/stream*', (route) => route.fulfill({
      contentType: 'text/event-stream', body: finalReport,
    }))
    await page.goto('/')
    await page.getByRole('button', { name: '重新连接' }).click({ timeout: 4000 })
    await expect(page.locator('#stage-report article')).toContainText('可核对的最终报告')
    expect(await page.evaluate(() => sessionStorage.getItem('dr.lastRunId'))).toBe('resume-503')
    expect(snapshots).toBe(2)
  })

  test('旧快照迟到 404 不得清空新恢复点，下一次启动失败不串参数', async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem('dr.lastRunId', 'old-snapshot')
      const original = window.fetch
      window.fetch = (url, init) => {
        if (String(url) !== '/api/research/old-snapshot') return original(url, init)
        // 模拟已进入响应阶段、无法再被 abort 拦住的旧请求。
        return new Promise(resolve => {
          document.addEventListener('release-old', () => resolve(new Response(null, { status: 404 })), { once: true })
        })
      }
    })
    let submissions = 0
    await page.route('**/api/research', route => ++submissions === 1
      ? route.fulfill({ json: { run_id: 'new-snapshot' } })
      : route.fulfill({ status: 503, json: { detail: { code: 'persistence_unavailable', message: '暂不可用' } } }))
    await page.route('**/api/research/new-snapshot/stream*', route => route.fulfill({
      contentType: 'text/event-stream', body: finalReport,
    }))
    await page.goto('/')
    await page.fill('#topic', '新任务')
    await page.click('button[type="submit"]')
    await expect(page.locator('#stage-report article')).toContainText('可核对的最终报告')
    await page.evaluate(() => document.dispatchEvent(new Event('release-old')))
    await startNewTopic(page)
    await page.fill('#topic', '未被接收的任务')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('error-code')).toHaveText('persistence_unavailable')
    expect(await page.evaluate(() => sessionStorage.getItem('dr.lastRunId'))).toBe('new-snapshot')
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('dr.lastRequest')!).topic)).toBe('新任务')
    await expect(page.locator('#stage-report article')).toContainText('可核对的最终报告')
  })

  test('等待回答后携带游标续流，重复帧不重复计数', async ({ page }) => {
    const card = { interaction_id: 'ask-2', kind: 'clarification', round: 1, content: { questions: ['范围？'] } }
    const step = frame(0, 'STEP_FINISHED', { node: 'plan', index: 0, depth: 0, duration_ms: 1, token_used: 1 })
    let answered = false
    let cursor: string | null = null
    await page.route('**/api/research', route => route.fulfill({ json: { run_id: 'answer' } }))
    await page.route('**/api/research/answer', route => route.fulfill({ json: { status: 'running', interaction: { ...card, card } } }))
    await page.route('**/api/research/answer/interaction', route => {
      answered = route.request().postDataJSON().interaction_id === card.interaction_id
      return route.fulfill({ json: { ok: true } })
    })
    await page.route('**/api/research/answer/stream*', route => {
      cursor = new URL(route.request().url()).searchParams.get('last_event_id')
      return route.fulfill({ contentType: 'text/event-stream',
        body: step + (answered ? finalReport : frame(1, 'CLARIFY_REQUESTED', card)),
      })
    })
    await page.goto('/')
    await page.fill('#topic', '回答后继续')
    await page.click('button[type="submit"]')
    await page.getByTestId('hitl-clarify-input').fill('最近三年')
    await page.getByTestId('hitl-clarify-submit').click()
    await expect(page.locator('#stage-report article')).toContainText('可核对的最终报告')
    expect(cursor).toBe('1')
    await expect(page.getByTestId('hitl-card')).toHaveCount(0)
    await page.getByTestId('inspect-run').click()
    await page.getByText('运行明细', { exact: true }).click()
    await expect(page.getByTestId('run-summary')).toContainText('节点 1')
    await expect(page.getByRole('region', { name: '研究活动事件流' }).getByText('规划问题')).toHaveCount(1)
  })

  test('真实来源编号不是裁决序号，过滤后可反复定位对应原文', async ({ page }) => {
    const citations = ['8', '1', '8'].map((id, index) => ({
      finding_id: id, source: `https://example.org/${id}`, source_type: 'web', confidence: 0.8,
      claim: `论断${index}`, quote: `原文片段${index}`, quote_status: 'located',
      verified: index !== 1, supported: true, existence: true,
    }))
    await page.route('**/api/research', (route) => route.fulfill({ json: { run_id: 'cite' } }))
    await page.route('**/api/research/cite/stream*', (route) => route.fulfill({
      contentType: 'text/event-stream', body: frame(0, 'RUN_FINISHED', {
        cancelled: false, stop_reason: 'completed', has_report: true,
        result: { report: '论断0[来源: 8 · web]。论断1[来源: 1]。论断2[来源: 8 · web]。\n\n示例[来源: 8]。',
          citations, validator_stats: {}, depth: 1, visited_sources: [], reflection_log: [] },
      }),
    }))
    await page.goto('/')
    await page.fill('#topic', '跳转来源')
    await page.click('button[type="submit"]')
    const ref = page.getByTestId('citation-ref-1')
    await ref.press('Enter', { timeout: 5000 })
    await expect(page.locator('#citation-2')).toBeFocused({ timeout: 2000 })
    await expect(page.locator('#citation-2')).toContainText('原文片段1')
    await page.getByTestId('evidence-filter-verified').click()
    await expect(page.locator('#citation-2')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(ref).toBeFocused()
    await ref.press('Enter')
    await expect(page.locator('#citation-2')).toBeFocused()
    await page.getByRole('button', { name: '返回原句' }).click()
    await expect(ref).toBeFocused()
    await expect(page.getByTestId('citation-ref-8')).toHaveCount(2)
    await page.getByTestId('citation-ref-8').last().press('Enter')
    await expect(page.locator('#citation-3')).toBeFocused()
    await expect(page.locator('#citation-3')).toContainText('原文片段2')
  })

  for (const scenario of [
    { name: '加粗否定不能跳到相反结论', report: '收入增长 [来源: 1 · web]。**没有**收入增长 [来源: 1 · web · 警示]',
      claims: ['收入增长', '没有收入增长'], filtered: 0 },
    { name: '同号被过滤的导读不可借用后文裁决', report: '本节导读 [来源: 1 · web]。样本甲的收入增长 [来源: 1 · web]',
      claims: ['样本甲的收入增长'], filtered: 1 },
  ]) {
    test(`证据锚点：${scenario.name}`, async ({ page }) => {
      const citations = scenario.claims.map((claim, index) => ({
        finding_id: '1', source: 'https://example.org/income', source_type: 'web', confidence: 0.9,
        claim, quote: `原文片段：${claim}`, quote_status: 'located', verified: index === 0, existence: true,
      }))
      await page.route('**/api/research', route => route.fulfill({ json: { run_id: 'inline-cite' } }))
      await page.route('**/api/research/inline-cite/stream*', route => route.fulfill({
        contentType: 'text/event-stream', body: frame(0, 'RUN_FINISHED', {
          cancelled: false, stop_reason: 'completed', has_report: true,
          result: { report: scenario.report, citations, validator_stats: { filtered_citation_count: scenario.filtered },
            depth: 1, visited_sources: [], reflection_log: [] },
        }),
      }))
      await page.goto('/')
      await page.fill('#topic', '含格式的同号来源')
      await page.click('button[type="submit"]')
      const report = page.locator('#stage-report article')
      await expect(report).toHaveText(scenario.report.replaceAll('**', ''))
      const links = report.getByTestId('citation-ref-1')
      await expect(links).toHaveCount(scenario.claims.length, { timeout: 2000 })
      if (scenario.filtered) {
        // 导读所在的原文节点必须还是纯文本，唯一按钮出现在第二句。
        expect(await links.evaluate(link => {
          const before = document.createRange()
          before.selectNodeContents(link.closest('p')!)
          before.setEndBefore(link)
          return before.toString()
        })).toContain('样本甲的收入增长')
      } else await expect(report.locator('strong')).toHaveText('没有')
      for (const [index, claim] of scenario.claims.entries()) {
        const footnote = links.nth(index)
        await footnote.focus()
        // A shared number is not a shared claim. Include bold negations in the
        // ink mark, not an earlier statement with the same source number.
        await expect.poll(() => page.evaluate(() => {
          const mark = CSS.highlights.get('folio-sentence')
          return mark && Array.from(mark)[0]?.toString().trim()
        })).toBe(claim)
        await footnote.press('Enter')
        const card = page.locator(`#citation-${index + 1}`)
        await expect(card).toBeFocused({ timeout: 2000 })
        await expect(card).toContainText(index === 0 ? '严格通过' : '确证失败')
        await expect(card.getByTestId('citation-quote')).toHaveText(`原文片段：${claim}`)
        await expect(card.locator('a')).toHaveAttribute('href', 'https://example.org/income')
        await page.keyboard.press('Escape')
        await expect(links.nth(index)).toBeFocused()
      }
    })
  }

  for (const hasReport of [false, true]) {
    test(`预算停止：${hasReport ? '保留已有报告和导出' : '无报告时中断流程'}，不误报完成、用户取消或超时`, async ({ page }) => {
      await page.route('**/api/research', route => route.fulfill({ json: { run_id: 'budget-stop' } }))
      await page.route('**/api/research/budget-stop/stream*', route => route.fulfill({
        contentType: 'text/event-stream', body: frame(0, 'STEP_FINISHED', {
          node: 'research', depth: 2, index: 1, duration_ms: 200, token_used: 220,
        }) + frame(1, 'RUN_FINISHED', {
          cancelled: false, stop_reason: 'budget_exceeded', has_report: hasReport, token_used: 220,
          degradation_count: 0, elapsed_seconds: 1, cost_estimate_cny: 0.01,
          result: { report: hasReport ? '# 预算截止前保留的内容' : '', citations: [],
            validator_stats: {}, depth: 2, visited_sources: [], reflection_log: [] },
        }),
      }))
      await page.goto('/')
      await page.fill('#topic', '预算停止测试')
      await page.click('button[type="submit"]')
      await expect(page.getByTestId('report-heading')).toBeVisible()
      await expect(page.getByTestId('status-badge')).toContainText('预算', { timeout: 2000 })
      await expect(page.getByTestId('live-region')).toContainText('预算')
      await expect(page.locator('#stage-run')).not.toContainText(/研究完成|已完成|100%|已取消|到时限|超时/)
      await expect(page.getByTestId('timeout-card')).toHaveCount(0)
      await expect(page.getByTestId('error-card')).toHaveCount(0)
      const progress = page.getByRole('progressbar', { name: '研究进度' })
      await expect(progress).toHaveAttribute('aria-valuetext', /预算/)
      expect(Number(await progress.getAttribute('aria-valuenow'))).toBeLessThan(100)
      if (hasReport) await page.getByTestId('inspect-run').click()
      const activity = page.getByRole('region', { name: '研究活动事件流' })
      await expect(activity).toContainText('预算')
      await expect(activity).not.toContainText('研究已完成')
      if (hasReport) {
        await expect(page.locator('#stage-report article')).toContainText('预算截止前保留的内容')
        await expect(page.getByTestId('workflow-interrupted')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await openExports(page)
        await expect(page.getByTestId('export-button')).toBeEnabled()
        await expect(page.locator('#stage-run')).toContainText('保留已有报告')
      } else {
        await expect(page.getByTestId('workflow-interrupted')).toBeVisible()
        await expect(page.getByTestId('export-button')).toBeDisabled()
        await expect(page.locator('#stage-run')).toContainText('未生成报告')
      }
    })
  }

  test('错误终局清除在写正文和待答卡，不把未验证预览当成完成报告', async ({ page }) => {
    await page.route('**/api/research', (route) => route.fulfill({ json: { run_id: 'terminal-error' } }))
    await page.route('**/api/research/terminal-error/stream*', (route) => route.fulfill({
      contentType: 'text/event-stream',
      body: frame(0, 'CLARIFY_REQUESTED', { interaction_id: 'expired', kind: 'clarification' }) +
        frame(1, 'REPORT_DELTA', { text: '临时正文', offset: 4 }) +
        frame(2, 'RUN_ERROR', { code: 'internal', message: '运行异常', retryable: true }),
    }))
    await page.goto('/')
    await page.fill('#topic', '失败清理')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('error-code')).toHaveText('internal')
    await expect(page.getByTestId('report-preview')).toHaveCount(0, { timeout: 2000 })
    await expect(page.getByTestId('hitl-card')).toHaveCount(0)
    await page.getByTestId('launch-new-topic').click()
    await expect(page.locator('#topic')).toBeFocused()
  })
})

test.describe('异常态回归', () => {
  test.afterEach(async ({ page }) => {
    // 后端并发闸为 1：任何真的发起了研究的用例都必须等它终局，否则失败会传染（见 helpers.ts）
    await settleRun(page)
  })

  test('实时流断开时显示「正在重连」，恢复后仍能跑到报告', async ({ page }) => {
    // 只掐断**第一次**流请求：EventSource 会自动重连，第二次放行走真实后端。
    // 这样既验证了错误态呈现，也验证了「重连不会重新启动研究」（不是新开一个 run）。
    let abortedOnce = false
    await page.route('**/api/research/*/stream', async (route) => {
      if (abortedOnce) return route.fallback()
      abortedOnce = true
      await route.abort()
    })

    await page.goto('/')
    await page.fill('#topic', '断线恢复')
    await page.click('button[type="submit"]')

    // 连接状态徽标在页头（与运行状态徽标是两个独立通道）
    await expect(page.locator('header')).toContainText('正在重连', { timeout: 30_000 })
    // 恢复的判据不是「徽标变回绿的」，而是**报告真的产出** —— 否则只证明 UI 改了字
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })
    // 终局后 EventSource 正常关闭 ⇒ 页头最终是「连接已关闭」而不是「实时连接」。
    // 因此这里只断言「已经脱离重连态」，不断言具体的终态文案。
    await expect(page.locator('header')).not.toContainText('正在重连')
  })

  test('取消请求在途时状态呈现「正在安全停止」', async ({ page }) => {
    // 把取消请求拖住 3s，制造「已请求取消、后端尚未确认」的窗口
    await page.route('**/api/research/*/cancel', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.fallback()
    })

    await page.goto('/')
    await page.fill('#topic', '取消中状态')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('status-badge')).toContainText('研究进行中', { timeout: 30_000 })

    // R4b：停止为两步确认
    await page.locator('button:has-text("停止研究")').first().click()
    await page.locator('[data-testid="stop-confirm"]').click()

    // 关键判据：这一档**不是**「已取消」——它是「已请求、等后端在安全边界停」。
    // 把中间态显示成终态，用户会以为已经停了而去关页面（D-19 前台模型下等于丢任务）。
    await expect(page.getByTestId('status-badge')).toContainText('正在安全停止')
  })

  test('配额耗尽时展示结构化错误码而非整句文案', async ({ page }) => {
    await page.route('**/api/research', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          detail: {
            code: 'quota_exceeded',
            message: '本月预算已用完，新任务暂不可提交',
            component: 'web',
            node: null,
            detail: 'month_cost_cny=10.00; monthly_budget_cny=10.00',
            retryable: false,
            hint: '月度预算熔断：下月自动恢复，或联系管理员调整预算。',
          },
        }),
      })
    })

    await page.goto('/')
    await page.fill('#topic', '配额耗尽')
    await page.click('button[type="submit"]')

    const card = page.getByTestId('error-card')
    await expect(card).toBeVisible()
    await expect(page.getByTestId('error-code')).toHaveText('quota_exceeded')
    await expect(page.getByTestId('error-hint')).toContainText('月度预算')
    // retryable=false ⇒ 不提供「用同样参数重试」这个注定失败的入口
    await expect(page.getByTestId('retry-button')).toHaveCount(0)
  })
})
