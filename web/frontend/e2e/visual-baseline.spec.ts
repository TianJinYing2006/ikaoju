import { expect, test } from '@playwright/test'

import { openEvidence, settleRun } from './helpers'

/** 截图基线（方向 B 视觉回归防线，docs/web-frontend-redesign-directions.md R7 遗留项）。
 *
 * 口径（轻量，有意收窄）：
 * - 仅桌面视口：mobile project 的 testMatch 不含本文件，天然只跑 desktop（1280x720）；
 * - 只收 4 屏：落地页首屏 / 工作台启动态 / 报告卡 / 页边证据栏；
 * - `animations: 'disabled'` 冻结全部 CSS 动效（rise 入场 / marquee / shimmer / 进度过渡）；
 * - `reducedMotion: 'reduce'` 让 JS 动效也确定化（打字机 / 滚动视差 / reveal 扫描），
 *   见下方 `test.use` 说明 —— 这是落地页能被稳定截图的前提；
 * - 动态区用 mask 遮掉：顶部滚动进度条（landing-progress）。
 *
 * ⚠️ 金标准的**基准环境 = CI 的 e2e job**（`ubuntu-latest` + 官方 chromium + `fonts-noto-cjk`）。
 * 当初放弃截图基线的根因就是跨环境字体：同一份 UI 在本地 noble 容器与 CI runner 上，
 * 字体 hinting/fontconfig 版本略有差异 ⇒ 文本像素整体偏移（实测 3% 差，远超容差），
 * 所以金标准必须钉在**跑 CI 的那台机器**上，而不是随便一个 Linux。
 *
 * 稳定性设计：
 * - demo 后端数据全是代码内固定夹具（报告正文 / 引用 / 计数），跨跑确定；
 * - 截图前把焦点从输入框移开（`#stage-report` 点一下），避开系统光标闪烁；
 * - 容差 `threshold 0.2 + maxDiffPixelRatio 0.5%` 吸收同机 AA 微差。
 *
 * 更新金标准（唯一可靠路径：用 CI 环境自身的渲染）：
 *   1. 改完 UI 推 PR → e2e job 失败 → 从 Actions artifact `e2e-playwright-results`
 *      下载 test-results 目录下的 `*-actual.png`（即 CI 真实渲染）；
 *   2. 覆盖到本目录并改名：`<name>-actual.png` → `<name>-desktop-linux.png`；
 *   3. 提交。次轮 CI 即通过。
 *   （本机 Linux 可用下方 docker 命令近似生成，但与 CI 可能有字体微差，仅作预览。）
 *   docker run --rm -v "<仓库根>:/work" -w /work mcr.microsoft.com/playwright:v1.63.0-noble bash -lc "
 *     apt-get update -qq && apt-get install -y -qq python3-venv libpango-1.0-0 libpangoft2-1.0-0 fonts-noto-cjk >/dev/null &&
 *     python3 -m venv /tmp/e2e && /tmp/e2e/bin/pip install -q -r requirements-lock.txt &&
 *     npm --prefix web/frontend ci --no-audit --no-fund && npm --prefix web/frontend run build >/dev/null &&
 *     cd web/frontend && E2E_CHANNEL=chromium DR_PYTHON=/tmp/e2e/bin/python OTEL_SDK_DISABLED=true npx playwright test visual-baseline --update-snapshots"
 */

// 金标准按平台后缀命名（Playwright 默认行为）：本文件只提交 `-desktop-linux.png`。
// 非 Linux 平台（本地 Windows/macOS）比对时会找不到 `win32`/`darwin` 金标准而
// 「自动播种 + 判失败」⇒ 直接跳过。CI 是 Linux，会真实执行本文件。
test.skip(process.platform !== 'linux', '视觉基线金标准钉在 CI（Linux）环境；本地用文件头流程重生成')

const AUTH_OPTIONS = {
  search_providers: [],
  default_provider: 'bocha',
  enable_arxiv_default: false,
  max_total_hops_default: 2,
  max_subquestions_default: 2,
  run_timeout_seconds: 3,
  auth_required: true,
}

// 抗锯齿/渲染容差：金标准钉在 CI（Linux + 官方 chromium）环境；比对侧允许
// 0.5% 像素差 + 单像素色阈 0.2（吸收同机 AA 微差与字体 hinting 抖动），
// 仍能抓住布局位移、配色改动、元素增删这类真回归。
const SHOT = {
  animations: 'disabled' as const,
  threshold: 0.2,
  maxDiffPixelRatio: 0.005,
}

// 减动下使用静态书页。正常动画的实际像素、暂停、事件与焦点由 responsive.spec.ts 验证。
test.use({ reducedMotion: 'reduce' })

test.describe('视觉基线（桌面端）', () => {
  test.afterEach(async ({ page }) => {
    await settleRun(page)
  })

  test('落地页首屏', async ({ page }) => {
    await page.route('**/api/options', (route) => route.fulfill({ json: AUTH_OPTIONS }))
    await page.route('**/api/auth/session', (route) =>
      route.fulfill({ status: 401, json: { detail: { code: 'unauthenticated', message: '未登录' } } }),
    )

    await page.goto('/')
    await expect(page.getByTestId('landing-page')).toBeVisible()
    await expect(page.getByTestId('landing-cta')).toBeVisible()

    await expect(page).toHaveScreenshot('landing-hero.png', {
      ...SHOT,
      mask: [page.getByTestId('landing-progress')],
    })
  })

  test('工作台启动态', async ({ page }) => {
    // demo 默认免登录（与 research.spec 同口径，不拦截即进工作台）。
    await page.goto('/')
    await expect(page.locator('#topic')).toBeVisible()
    await expect(page.getByRole('radio').first()).toBeVisible()
    await expect(page.getByRole('button', { name: '开始研究' })).toBeDisabled()
    await expect(page.getByTestId('status-badge')).toHaveCount(0)
    await page.evaluate(() => document.fonts.ready)
    await expect(page).toHaveScreenshot('workbench-idle.png', SHOT)
  })

  test('报告卡与页边证据栏', async ({ page }) => {
    await page.goto('/')
    await page.fill('#topic', '视觉基线演示主题')
    await page.click('button[type="submit"]')

    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 90_000 })
    await expect(page.getByTestId('status-badge')).toContainText('研究完成', { timeout: 30_000 })
    // 终帧可能先于异步 Markdown 挂载。避免点击长文中心时误开链接或脚注。
    await expect(page.locator('#stage-report article h1')).toHaveText('视觉基线演示主题')
    await page.evaluate(() => document.fonts.ready)
    // 两项均为阻塞断言；首张图不一致时仍采集抽屉的实际渲染供审查。
    await expect.soft(page.locator('#stage-report')).toHaveScreenshot('report-card.png', SHOT)
    await openEvidence(page)
    const sheet = page.getByTestId('reader-sheet').getByRole('dialog')
    await expect(sheet.locator('#stage-verify')).toBeVisible()
    await expect(sheet).toHaveScreenshot('evidence-margin.png', SHOT)
  })
})
