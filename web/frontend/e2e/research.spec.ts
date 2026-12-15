import { expect, test } from '@playwright/test'

import { openEvidence, openExports, openMore, settleRun, startNewTopic } from './helpers'

/** 桌面端主流程：发起 → 实时事件 → 报告 → 导出。

 用 `DR_DEMO=1` 的假图（无 LLM、无网络），但**走真实的 SSE 管线**，
 因此断言的是「前端真的消费了后端事件」，不是静态页面快照。 */
test.describe('研究主流程（桌面端）', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test.afterEach(async ({ page }) => {
    await settleRun(page)
  })

  test('发起研究后能看到实时进度与最终报告', async ({ page }) => {
    await page.fill('#topic', '端到端演示主题')

    await Promise.all([
      // 后端是前台模型：点提交后立刻进入 running，状态徽标先变，再等报告
      expect(page.getByTestId('status-badge')).toContainText('研究进行中'),
      page.click('button[type="submit"]'),
    ])

    // 活动流：至少出现一个节点完成事件（演示图第一个是「规划问题」）
    await expect(page.getByText('规划问题').first()).toBeVisible({ timeout: 60_000 })

    // 终局：报告区渲染出来
    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 90_000 })
    const report = page.locator('article.report-prose')
    await expect(report.locator('h1')).toHaveText('端到端演示主题')
    await expect(page.getByTestId('report-heading')).toContainText('演示')
    await expect(page.getByTestId('status-badge')).toContainText('研究完成')

    // #14 运行摘要：总耗时 / 节点数 / 检索跳数 / 降级条目 / 报告字数 / 成本估算
    await page.getByTestId('inspect-run').click()
    const summary = page.locator('[data-testid="run-summary"]')
    await summary.getByText('运行明细').click()
    await expect(summary).toBeVisible()
    await expect(summary).toContainText('报告字数')
    await expect(summary).toContainText('成本估算')
  })

  test('刷新页面后恢复当前运行并继续到报告', async ({ page }) => {
    await page.fill('#topic', '刷新恢复')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('status-badge')).toContainText('研究进行中')
    // 先让回放里有真实内容（至少一个节点完成）
    await expect(page.getByText('规划问题').first()).toBeVisible({ timeout: 60_000 })

    await page.reload()

    // 恢复态：状态徽标与 run_id 都回来（run_id 从会话存储恢复）
    await expect(page.locator('[data-testid="status-badge"]')).toBeVisible()
    await expect(page.locator('text=/RUN [a-f0-9]{12}/')).toBeVisible({ timeout: 30_000 })
    // 回放重建活动流并继续消费后续事件，最终走到报告
    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 90_000 })
    await expect(page.getByTestId('status-badge')).toContainText('研究完成')
  })

  test('完成后刷新仍能回看最终报告', async ({ page }) => {
    await page.fill('#topic', '完成后续看')
    await page.click('button[type="submit"]')
    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 90_000 })
    await expect(page.getByTestId('status-badge')).toContainText('研究完成')

    await page.reload()

    // 终局后保留 run_id（#12）⇒ 回放重建最终态，刷新不丢报告
    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('status-badge')).toContainText('研究完成')
    await expect(page.locator('article.report-prose h1')).toHaveText('完成后续看')
    await expect(page.getByTestId('report-heading')).toContainText('演示')
  })

  test('本地演示链接只回放已完成的演示任务，不提交、不借用或写入原会话', async ({ page }) => {
    await page.fill('#topic', '世界十大未解之谜')
    await page.getByRole('button', { name: '开始研究' }).click()
    await expect(page.getByTestId('report-heading')).toBeVisible()
    const id = await page.evaluate(() => sessionStorage.getItem('dr.lastRunId'))
    expect(id).toMatch(/^[0-9a-f]{12}$/)
    await page.goto('about:blank')
    const saved = { 'dr.lastRunId': 'old-run', 'dr.draft': '{"topic":"旧草稿"}', 'dr.lastRequest': '{"topic":"旧参数"}' }
    await page.addInitScript(values => {
      for (const [key, value] of Object.entries(values)) sessionStorage.setItem(key, value)
    }, saved)
    const writes: string[] = []
    page.on('request', req => { if (req.method() !== 'GET') writes.push(req.method()) })
    await page.goto(`/#demo-run=${id}`)
    await expect(page.locator('article.report-prose h1')).toHaveText('世界十大未解之谜', { timeout: 8000 })
    await openMore(page)
    await page.getByTestId('launch-expand').click()
    await expect(page.locator('#topic')).toHaveValue('世界十大未解之谜')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    expect(await page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage)))).toMatchObject(saved)
    expect(writes).toEqual([])
  })

  test('健康检查非演示时忽略演示编号；未完成的演示不能进入回放', async ({ page }) => {
    let preview = false
    let requests = 0
    const id = 'abc123abc123'
    await page.route('**/api/health', route => route.fulfill({ json: { demo_mode: preview } }))
    await page.route(`**/api/research/${id}**`, route => {
      requests++
      return route.fulfill({ json: { status: 'running', has_report: false } })
    })
    await page.goto(`/?reload=1#demo-run=${id}`)
    await expect(page.locator('#topic')).toBeVisible()
    expect(requests).toBe(0)
    preview = true
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('只能预览已完成的演示报告')
    expect(requests).toBe(1)
  })

  test('降级事件在运行中实时可见', async ({ page }) => {
    await page.fill('#topic', '降级可见性')
    await page.click('button[type="submit"]')

    // 演示图在第 5 个节点注入一次 web_search 降级；这里断言它**在报告出现之前**就被推到界面。
    // 同一条降级会同时出现在「活动流」和「降级与恢复」两块 ⇒ 取第一个即可。
    await expect(page.getByText('Bocha 返回 429，已跳过该源').first()).toBeVisible({ timeout: 60_000 })
    // 回退动作同样要可见：降级卡写的是 `fallback_action=empty_list`，不是「已由后端处理」
    await expect(page.getByText('empty_list').first()).toBeVisible()
  })

  test('报告导出走后端接口并带上 run_id', async ({ page }) => {
    await page.fill('#topic', '导出验证')
    await page.click('button[type="submit"]')
    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 90_000 })

    await openExports(page)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-button"]'),
    ])
    // 需求 17：文件名 = 话题名（RFC 6266 filename*）
    expect(download.suggestedFilename()).toBe('导出验证.md')

    // run_id 从会话存储取（终局后保留，见 useResearchStream ACTIVE_RUN_KEY）；
    // 不依赖 /api/runs 历史接口——CI demo 环境无任务库，历史列表为空。
    const runId = await page.evaluate(() => sessionStorage.getItem('dr.lastRunId') ?? '')
    expect(runId).toMatch(/^[a-f0-9]{6,}$/)
    const response = await page.request.get(`/api/research/${runId}/report?format=md`)
    expect(response.ok()).toBeTruthy()
    const body = await response.text()
    expect(body).toContain(runId)
    expect(body).toContain('## 引用清单')
    expect(body).toContain('run_status')
  })

  test('文档摄取状态列出命中的知识库文件', async ({ page }) => {
    await page.fill('#topic', '知识库命中展示')
    await page.click('button[type="submit"]')
    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 90_000 })

    // 演示图固定命中 local://knowledge-base/market-notes ⇒ 面板要列出文件名，而不是只给计数
    await openEvidence(page)
    await expect(page.getByTestId('rag-hit-list').getByTestId('rag-hit-item'))
      .toContainText('knowledge-base/market-notes')
  })

  test('草稿在刷新后保留', async ({ page }) => {
    await page.fill('#topic', '草稿保留验证')
    await page.fill('#instructions', '附加要求也要保留')
    await page.reload()

    await expect(page.locator('#topic')).toHaveValue('草稿保留验证')
    await expect(page.locator('#instructions')).toHaveValue('附加要求也要保留')
  })

  test('报告完成后启动表单折叠，可展开修改', async ({ page }) => {
    await page.fill('#topic', '折叠验证')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })

    // 终稿将参数收进更多操作，展开仍可接着编辑。
    await openMore(page)
    await expect(page.getByTestId('launch-expand')).toBeVisible()
    await expect(page.locator('#topic')).toHaveCount(0)

    await page.getByTestId('launch-expand').click()
    await expect(page.locator('#topic')).toBeVisible()
    await expect(page.locator('#topic')).toHaveValue('折叠验证')
  })

  test('完成后一键开启新话题（清空输入并聚焦）', async ({ page }) => {
    await page.fill('#topic', '新话题A')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })

    // 需求 18（#74）：更多操作中的「新研究」回到干净起点（档位保留）
    await startNewTopic(page)
    await expect(page.locator('#topic')).toBeVisible()
    await expect(page.locator('#topic')).toHaveValue('')
    await expect(page.locator('#topic')).toBeFocused()

    // 不刷新页面直接提交第二单：旧报告先退场，再等新报告出现
    await page.fill('#topic', '新话题B')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('report-heading')).toBeHidden({ timeout: 10_000 })
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })
  })

  test('引用证据显示在页边栏', async ({ page }) => {
    await page.fill('#topic', '页边证据')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })

    await openEvidence(page)
    const margin = page.locator('aside[aria-label="证据边栏"]')
    await expect(margin).toBeVisible()
    await expect(margin.getByText('引用校验')).toBeVisible()
  })

  test('引用证据可按核验状态筛选，并保留空态说明', async ({ page }) => {
    await page.fill('#topic', '引用筛选')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })

    await openEvidence(page)
    const margin = page.locator('aside[aria-label="证据边栏"]')
    const cards = margin.getByTestId('citation-card')
    await expect(margin.getByTestId('evidence-filter-all')).toHaveAttribute('aria-pressed', 'true')
    await expect(cards).toHaveCount(2)

    await margin.getByTestId('evidence-filter-verified').click()
    await expect(margin.getByTestId('evidence-filter-verified')).toHaveAttribute('aria-pressed', 'true')
    await expect(cards).toHaveCount(2)

    await margin.getByTestId('evidence-filter-relaxed').click()
    await expect(cards).toHaveCount(0)
    await expect(margin.getByText('暂无宽松通过引用')).toBeVisible()
  })

  test('正文引用标记可定位并高亮对应证据卡', async ({ page }) => {
    await page.fill('#topic', '正文引用定位')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })

    await openEvidence(page)
    const margin = page.locator('aside[aria-label="证据边栏"]')
    await margin.getByTestId('evidence-filter-relaxed').click()
    await expect(margin.getByTestId('citation-card')).toHaveCount(0)

    await page.keyboard.press('Escape')
    await page.getByTestId('citation-ref-1').first().click()
    await expect(margin.getByTestId('evidence-filter-all')).toHaveAttribute('aria-pressed', 'true')
    await expect(margin.locator('#citation-1')).toHaveAttribute('data-active', 'true')
  })

  test('运行中可停止，且不会被记成失败', async ({ page }) => {
    await page.fill('#topic', '取消语义')
    await page.click('button[type="submit"]')
    await expect(page.getByTestId('status-badge')).toContainText('研究进行中')

    await page.click('button:has-text("停止研究")')
    // R4b：停止需二次确认
    await page.getByTestId('stop-confirm').click()
    await expect(page.getByTestId('status-badge')).toContainText('已取消', { timeout: 60_000 })
    // 取消不是故障 ⇒ 不得出现错误卡、不得显示「运行失败」
    await expect(page.locator('[data-testid="error-card"]')).toHaveCount(0)
    await expect(page.getByText('运行失败')).toHaveCount(0)
  })

  // 验收点①：阶段栏是「整条链路走到哪」的唯一指示，它必须真的随流程推进，
  // 而不是一个静态装饰。判据用 data-stage-state，不去断言颜色类名。
  test('工作流阶段栏随流程从新建推进到报告与引用核查', async ({ page }) => {
    const rail = page.getByTestId('workflow-rail')
    await expect(rail).toBeVisible()

    // 未开始：当前是「新建研究」，运行阶段尚未到达
    await expect(page.getByTestId('workflow-stage-compose')).toHaveAttribute('data-stage-state', 'current')
    await expect(page.getByTestId('workflow-stage-run')).toHaveAttribute('data-stage-state', 'pending')
    await expect(page.getByTestId('workflow-stage-verify')).toHaveAttribute('data-stage-state', 'pending')

    await page.fill('#topic', '阶段栏推进')
    await page.click('button[type="submit"]')

    // 运行中：新建完成、运行是当前阶段
    await expect(page.getByTestId('workflow-stage-run')).toHaveAttribute('data-stage-state', 'current')
    await expect(page.getByTestId('workflow-stage-compose')).toHaveAttribute('data-stage-state', 'done')

    // 报告产出且质量结论随之产生 ⇒ 后两段都完成
    await expect(page.getByTestId('report-heading')).toBeVisible({ timeout: 90_000 })
    await openMore(page)
    await expect(rail).toBeVisible()
    await expect(page.getByTestId('workflow-stage-report')).toHaveAttribute('data-stage-state', 'done')
    await expect(page.getByTestId('workflow-stage-verify')).toHaveAttribute('data-stage-state', 'done')
  })

  test('阶段栏渲染出的每个链接都指向真实存在的区块', async ({ page }) => {
    // 防「坏门面」：未到达的阶段在页面上还没有对应区块（`#stage-report` 由
    // `{result && <ReportCard/>}` 决定存在与否），若把它们也渲染成链接，点了就没反应。
    const links = page.getByTestId('workflow-rail').locator('a[data-testid^="workflow-stage-"]')
    const hrefs = await links.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('href') ?? ''),
    )
    expect(hrefs.length, '未开始时至少「新建研究」应是可达链接').toBeGreaterThan(0)

    for (const href of hrefs) {
      expect(href, '锚点必须以 # 开头').toMatch(/^#[a-z-]+$/)
      await expect(page.locator(href), `锚点 ${href} 应指向恰好一个真实区块`).toHaveCount(1)
    }
  })
})
