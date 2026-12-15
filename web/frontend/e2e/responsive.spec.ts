import { expect, test, type Locator } from '@playwright/test'

import { openEvidence, settleRun, startNewTopic } from './helpers'

// Sample the displayed bitmap itself, not CSS, a timestamp or a running flag.
// Always take the same part of the lens even after adaptive resolution changes.
const sample = (canvas: Locator) => canvas.evaluate((el: HTMLCanvasElement) => {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.canvas.width = 128
  ctx.canvas.height = 112
  // The spine and airborne leaves, independent of device pixel ratio.
  ctx.drawImage(el, -96, -46, 320, 210)
  const data = ctx.getImageData(0, 0, 128, 112).data
  return Array.from(data.filter((_, index) => index % 4 === 0))
})
const changed = (a: number[], b: number[]) => a.reduce((n, v, i) => n + Number(Math.abs(v - b[i]) > 20), 0)
async function frozen(canvas: Locator) {
  const before = await sample(canvas)
  await canvas.evaluate(async () => {
    for (let i = 0; i < 9; i++) await new Promise(requestAnimationFrame)
  })
  expect(await sample(canvas)).toEqual(before)
}

/** 移动端适配（P1-7）：窄屏**不得出现横向滚动**。

 这是能客观判定的一条：宽表 / 长 URL / 代码块是报告页面最常见的三种撑破布局的元素，
 判据统一成 `scrollWidth <= clientWidth`，不靠肉眼看截图。 */
test.describe('移动端布局', () => {
  test.afterEach(async ({ page }) => {
    await settleRun(page)
  })

  test('提问页与专注阅读切换时保留原报告，键盘可添加要求并提交', async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const capture = async (view: string) => {
      if (process.env.DR_LAYOUT_CAPTURE !== '1') return
      await page.screenshot({ path: `../../.tmp/folio-${info.project.name}-${view}.png`, scale: 'css', animations: 'disabled' })
    }
    await page.goto('/')
    const ask = page.locator('#topic')
    await expect(ask).toBeVisible()
    await expect(page.locator('#stage-run, #stage-verify, #instructions')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '开始研究' })).toBeDisabled()
    await expect(page.getByRole('radio').first()).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await capture('home')
    await page.getByRole('button', { name: '附加要求' }).click()
    await expect(page.locator('#instructions')).toBeFocused()
    await page.fill('#instructions', '以公开论文为准')
    await ask.fill('深海生物如何在黑暗中交流？')
    await ask.press('Control+Enter')
    await expect(page.getByTestId('status-badge')).toContainText('研究进行中')
    await capture('live')
    await expect(page.getByTestId('report-heading')).toBeVisible()
    await expect(page.locator('#stage-report article h1')).toHaveText('深海生物如何在黑暗中交流？')
    await expect(page.getByTestId('report-heading')).toContainText('演示')
    await capture('report')
    await page.getByRole('button', { name: '专注阅读' }).click()
    await expect(page.locator('#stage-verify')).toBeHidden()
    await expect(page.locator('#stage-report article')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '专注阅读' })).toHaveAttribute('aria-pressed', 'false')
    await openEvidence(page)
    await expect(page.locator('#stage-verify')).toBeVisible()
    await page.keyboard.press('Escape')
    await startNewTopic(page)
    await expect(ask).toBeFocused()
    await expect(page.locator('#stage-report')).toHaveCount(0)
    await page.getByRole('button', { name: '返回上份报告' }).click()
    await expect(page.locator('#stage-report article h1')).toHaveText('深海生物如何在黑暗中交流？')
    await expect(page.getByTestId('report-heading')).toContainText('演示')
  })

  test('卷首与阅读交互：窄面板、手机和桌面都能沿章节跳转并从引文回到原句', async ({ page }, info) => {
    const mobile = info.project.name === 'mobile'
    const sizes = mobile ? [[390, 844]] : [[1440, 900], [1149, 820], [945, 800], [644, 719]]
    await page.setViewportSize({ width: sizes[0][0], height: sizes[0][1] })
    await page.goto('/')
    await page.fill('#topic', '世界十大未解之谜')
    await page.getByRole('button', { name: '开始研究' }).click()
    const title = page.locator('#stage-report article h1')
    await expect(title).toHaveText('世界十大未解之谜')
    await expect(page.getByTestId('report-heading')).toContainText('演示')
    await page.evaluate(() => document.fonts.ready)
    const capture = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
      if (process.env.DR_LAYOUT_CAPTURE === '1') await page.screenshot({ path: `../../.tmp/folio-${page.viewportSize()!.width}-${name}.png`, scale: 'css', animations: 'disabled' })
    }
    const index = page.getByRole('button', { name: /章节目录/ })
    const progress = page.getByRole('progressbar', { name: '阅读进度' })
    await expect(index).toContainText('执行摘要')
    await expect(progress).toHaveAttribute('aria-valuenow', '0')
    // Check the whole compact breakpoint, not just the two popular widths.
    // A one-pixel flex squeeze used to ellipsize the chapter at 321–322px.
    for (let width = 320; width <= 333; width++) {
      await page.setViewportSize({ width, height: 568 })
      const layout = await page.locator('.reader-dock').evaluate(dock => {
        const caption = dock.querySelector('.dock-chapter')!
        const buttons = Array.from(dock.querySelectorAll('button'), b => b.getBoundingClientRect())
        return {
          chapter: caption.textContent,
          fits: caption.scrollWidth <= caption.clientWidth,
          targets: buttons.filter(b => b.width >= 44 && b.height >= 44 && b.left >= 0 && b.right <= innerWidth).length,
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        }
      })
      expect(layout, `紧凑阅读工具 ${width}px`).toEqual({ chapter: '执行摘要', fits: true, targets: 5, overflow: false })
    }
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      await expect(page.locator('.report-prose > h2').first()).toHaveAttribute('data-current', 'true')
      const position = await title.boundingBox()
      console.log(`阅读首屏 ${width}x${height} 标题 y=${position!.y}`)
      expect(position!.y).toBeGreaterThan(0)
      expect(position!.y).toBeLessThanOrEqual(130)
      const book = (await page.locator('.folio-pages').boundingBox())!
      // Leave the title outside even the left-most folded corner.
      expect(position!.x + position!.width).toBeLessThanOrEqual(book.x + book.width * .05)
      await capture('top')
    }
    // 光点既能跟随滚动，又能用键盘或拖动调整阅读位置。
    const scrub = page.getByRole('slider', { name: '拖动光点定位正文' })
    await expect(scrub).toBeEnabled()
    await scrub.press('End')
    await expect(progress).toHaveAttribute('aria-valuenow', '100')
    await scrub.press('Home')
    await expect(progress).toHaveAttribute('aria-valuenow', '0')
    const rail = (await scrub.boundingBox())!
    const center = rail.y + rail.height / 2
    await page.mouse.move(rail.x + 12, center)
    await page.mouse.down()
    await page.mouse.move(rail.x + rail.width / 2, center, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => Number(await progress.getAttribute('aria-valuenow'))).toBeCloseTo(50, 0)
    await expect(page.locator('.confidence-value')).toHaveText(['0.82', '0.86', '0.55'])
    await expect(page.locator('.confidence-value').first()).toHaveCSS('--fraction', '0.82')
    await scrub.press('Home')
    await expect(progress).toHaveAttribute('aria-valuenow', '0')
    await index.press('Enter')
    await expect(page.getByRole('navigation', { name: '章节目录' }).getByRole('button')).toHaveCount(6)
    await capture('chapters')
    await page.getByRole('button', { name: '关键发现' }).click()
    await expect(index).toContainText('关键发现')
    const section = page.getByRole('heading', { name: /关键发现/ })
    await expect(section).toBeFocused()
    await expect.poll(async () => (await section.boundingBox())!.y).toBeLessThan(100)
    // 标题进入顶部 100px 时仍可能在滚动，连续四帧静止后再取引文基准。
    await page.evaluate(async () => {
      let previous = window.scrollY
      let stable = 0
      while (stable < 4) {
        await new Promise<number>(requestAnimationFrame)
        stable = window.scrollY === previous ? stable + 1 : 0
        previous = window.scrollY
      }
    })
    expect(Number(await progress.getAttribute('aria-valuenow'))).toBeGreaterThan(0)
    await capture('reading')
    const ref = page.getByTestId('citation-ref-1').last()
    await ref.focus()
    const sentence = await page.evaluate(() => Array.from(CSS.highlights.get('folio-sentence') ?? [])[0]?.toString())
    expect(sentence).toContain('公开证据与研究资料')
    await capture('ink')
    const before = (await ref.boundingBox())!.y
    await page.getByRole('button', { name: '专注阅读' }).click()
    await ref.press('Enter')
    await expect(page.locator('#citation-1')).toBeFocused()
    await capture('evidence')
    await page.getByRole('button', { name: '返回原句' }).click()
    await expect(ref).toBeFocused()
    await ref.evaluate(async node => {
      await Promise.all(node.getAnimations().map(animation => animation.finished))
    })
    expect(Math.abs((await ref.boundingBox())!.y - before)).toBeLessThan(2)
    await expect(page.getByRole('button', { name: '退出专注' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '复制与导出' }).click()
    await capture('export')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '复制与导出' })).toBeFocused()
    // 验证普通动画和系统减少动画下，二级抽屉关闭均回到原触发器。
    if (!mobile) await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: '更多操作' }).click()
    await capture('more')
    await page.getByTestId('history-toggle').click()
    await expect(page.getByTestId('history-panel')).toBeVisible()
    await expect(page.getByTestId('launch-expand')).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('history-panel')).toBeHidden()
    await expect(page.getByTestId('history-toggle')).toBeFocused()
    await page.getByTestId('kb-toggle').click()
    await expect(page.getByTestId('kb-panel')).toBeVisible()
    await expect(page.getByTestId('history-toggle')).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('kb-toggle')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '更多操作' })).toBeFocused()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: '回到卷首' }).click()
    await expect(progress).toHaveAttribute('aria-valuenow', '0')
    await expect(index).toContainText('执行摘要')
    await page.getByTestId('inspect-run').click()
    await expect(page.getByTestId('quality-summary')).toContainText('全部通过')
    await capture('detail')
  })

  for (const withSubhead of [false, true]) {
    test(`短导语：${withSubhead ? '小标题后接列表' : '直接接长段落'}避开书页底边`, async ({ page }, info) => {
      const topic = '世界十大未解之谜'
      const lede = '本节区分史料与推测。'
      const text = '这里是额外的摘要段落，用来检验短导语后正文有无被插画遮挡。'.repeat(5)
      const report = `# ${topic}\n\n${withSubhead ? '## 摘要\n\n' : ''}${lede}\n\n${withSubhead ? '- ' : ''}${text}`
      await page.emulateMedia({ reducedMotion: withSubhead ? 'reduce' : 'no-preference' })
      // Only the input is mocked. Exercise the real terminal event, Markdown and reader layout.
      await page.route('**/api/research', route => route.fulfill({ json: { run_id: 'short-lede' } }))
      await page.route('**/api/research/short-lede/stream*', route => route.fulfill({
        contentType: 'text/event-stream',
        body: `id: 0\nevent: RUN_FINISHED\ndata: ${JSON.stringify({
          type: 'RUN_FINISHED', run_id: 'short-lede', timestamp: Date.now(),
          cancelled: false, stop_reason: 'completed', has_report: true,
          result: { report, citations: [], validator_stats: {}, depth: 1, visited_sources: [], reflection_log: [] },
        })}\n\n`,
      }))
      await page.goto('/')
      await page.fill('#topic', topic)
      await page.click('button[type="submit"]')
      const prose = page.locator('#stage-report article')
      const following = prose.locator(withSubhead ? 'h2 + p + ul > li' : 'h1 + p + p')
      await expect(following).toHaveText(text)
      const book = page.locator(withSubhead ? '.folio-still' : '.folio-pages')
      await expect(book).toBeVisible()
      await expect(book).toHaveCSS('opacity', '1')
      await page.evaluate(() => document.fonts.ready)
      const widths = info.project.name === 'mobile' ? [390, 620] : [1440, 1150, 1149, 945, 644, 621]
      for (const width of widths) {
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 820 })
        const plate = (await book.boundingBox())!
        const firstLine = await following.evaluate(block => {
          const range = document.createRange()
          range.selectNodeContents(document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode()!)
          return range.getClientRects()[0].top
        })
        expect(firstLine, `${width}px 首行必须在整幅插图下方`).toBeGreaterThanOrEqual(plate.y + plate.height)
        expect((await prose.locator('h1').boundingBox())!.y).toBeLessThanOrEqual(130)
      }
    })
  }

  test('卷首与阅读交互：书页的离屏暂停、Dock 联动与减少动态效果', async ({ page }, info) => {
    const mobile = info.project.name === 'mobile'
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    const topic = '世界十大未解之谜'
    await page.fill('#topic', topic)
    await page.getByRole('button', { name: '开始研究' }).click()
    const title = page.locator('#stage-report article h1')
    await expect(title).toHaveText(topic)
    await expect(title.locator('.type-reveal > span')).toHaveCount(topic.length)
    const sky = page.locator('.folio')
    const canvas = sky.locator('canvas.folio-pages')
    await expect(sky).toHaveAttribute('data-active', 'true')
    await expect(canvas).toHaveCSS('opacity', '1')
    const first = await sample(canvas)
    await expect.poll(async () => changed(first, await sample(canvas))).toBeGreaterThan(1100)
    const toggle = page.getByRole('button', { name: '暂停翻页动效' })
    await toggle.click()
    await expect(sky).toHaveAttribute('data-active', 'false')
    await frozen(canvas)
    const paused = await sample(canvas)
    await page.getByRole('button', { name: '播放翻页动效' }).click()
    await expect.poll(async () => changed(paused, await sample(canvas))).toBeGreaterThan(1100)

    // Sample the top margin, clear of the printed lines. A pointer introduces
    // yellow ink here; the mark should dissipate while the pages keep turning.
    const book = (await canvas.boundingBox())!
    const x = book.x + book.width * 192 / 640, y = book.y + book.height * 76 / 420
    const wakeLight = () => canvas.evaluate((el: HTMLCanvasElement) => {
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.drawImage(el, el.width * 172 / 640, el.height * 56 / 420, el.width * 40 / 640, el.height * 40 / 420, 0, 0, 40, 40)
      const rgba = ctx.getImageData(0, 0, 40, 40).data
      return rgba.filter((v, i) => i % 4 === 0 && v > 170 && v - rgba[i+2] > 70 && rgba[i+3] > 55).length
    })
    expect(await wakeLight()).toBeLessThan(20)
    if (!mobile) {
      await page.mouse.move(x, y)
      await expect.poll(wakeLight, { intervals: [25] }).toBeGreaterThan(30)
      await expect.poll(wakeLight).toBeLessThan(20)
      await page.mouse.click(x, y)
    } else await page.touchscreen.tap(x, y)
    await expect.poll(wakeLight, { intervals: [25] }).toBeGreaterThan(110)
    await expect.poll(wakeLight).toBeLessThan(20)
    await page.getByRole('button', { name: '专注阅读' }).click()
    await expect(sky).toHaveAttribute('data-active', 'false')
    await frozen(canvas)
    await page.keyboard.press('Escape')
    await expect(sky).toHaveAttribute('data-active', 'true')
    const masks = page.locator('.reader-falloff.bottom > div')
    await expect(masks).toHaveCount(4)
    await expect(masks.last()).toHaveCSS('backdrop-filter', 'blur(5.25px)')
    const dock = page.getByRole('toolbar', { name: '阅读工具' })
    const actions = dock.getByRole('button')
    await expect(actions).toHaveCount(5)
    const icons = dock.locator('.dock-icon')
    const widths = () => icons.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().width))
    const evidence = dock.getByRole('button', { name: '引用证据' })
    const next = dock.getByRole('button', { name: '复制与导出' })
    if (mobile) {
      for (const button of await actions.all()) {
        const rect = (await button.boundingBox())!
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44)
      }
      await evidence.tap()
      await expect(page.getByTestId('reader-sheet')).toBeVisible()
      await frozen(canvas)
      await page.getByRole('button', { name: '关闭', exact: true }).tap()
    } else {
      const rail = page.getByRole('navigation', { name: '章节速览' })
      await expect(rail.getByRole('button')).toHaveCount(6)
      await evidence.hover()
      await expect(evidence.locator('.dock-label')).toHaveText('引用证据')
      await expect.poll(async () => {
        const [far, before, center, after] = await widths()
        return center > 30 && before > far && after > far && center > before && center > after
      }).toBe(true)
      await page.mouse.move(0, 0)
      await rail.getByRole('button', { name: '关键发现' }).click()
      await expect(page.getByRole('heading', { name: '关键发现' })).toBeFocused()
    }
    await evidence.press('ArrowRight')
    await expect(next).toBeFocused()
    await expect(next.locator('.dock-label')).toHaveText('复制与导出')
    await expect.poll(async () => (await widths())[3]).toBeGreaterThan(29)
    const slider = page.getByRole('slider', { name: '拖动光点定位正文' })
    await slider.press('End')
    await expect(sky).toHaveAttribute('data-active', 'false')
    await frozen(canvas)
    const offscreen = await sample(canvas)
    const last = page.locator('article.report-prose > :last-child')
    await expect.poll(async () => (await last.boundingBox())!.y + (await last.boundingBox())!.height).toBeLessThan((await dock.boundingBox())!.y)
    await slider.press('Home')
    await expect(sky).toHaveAttribute('data-active', 'true')
    await expect.poll(async () => changed(offscreen, await sample(canvas))).toBeGreaterThan(1100)
    const text = await page.locator('article.report-prose').textContent()
    await expect(page.locator('.scroll-reader')).toHaveCSS('color-scheme', 'light')
    await page.getByRole('button', { name: '切换深色' }).click()
    await expect(page.locator('.scroll-reader')).toHaveCSS('color-scheme', 'dark')
    await page.getByRole('button', { name: '切换浅色' }).click()
    await expect(page.locator('.scroll-reader')).toHaveCSS('color-scheme', 'light')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(sky.locator('.folio-still')).toHaveCSS('animation-name', 'none')
    await expect(canvas).toHaveCSS('opacity', '0')
    await expect(toggle).toHaveCount(0)
    await frozen(canvas)
    await expect(title.locator('.type-reveal')).toHaveCount(0)
    await expect(title).toHaveText(topic)
    await evidence.press('ArrowRight')
    await expect(next).toBeFocused()
    await expect.poll(widths).toEqual([20, 20, 20, 20, 20])
    await next.press('Enter')
    await expect(page.getByTestId('export-button')).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '复制正文' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(next).toBeFocused()
    expect(await page.locator('article.report-prose').textContent()).toBe(text)
  })

  test('翻页卷首：抽屉、上下文丢失与恢复，禁用画布仍可提问', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    const canvas = page.locator('canvas.folio-pages')
    const plate = page.locator('.folio-still')
    await expect(canvas).toHaveCSS('opacity', '1')
    const history = page.getByTestId('history-toggle')
    await history.click()
    await expect(page.getByTestId('history-panel')).toBeVisible()
    await frozen(canvas)
    const before = await sample(canvas)
    await page.keyboard.press('Escape')
    await expect(history).toBeFocused()
    await expect.poll(async () => changed(before, await sample(canvas))).toBeGreaterThan(1100)
    await canvas.dispatchEvent('contextlost')
    await expect(canvas).toHaveCSS('opacity', '0')
    await expect(plate).toBeVisible()
    await frozen(canvas)
    const lost = await sample(canvas)
    await canvas.dispatchEvent('contextrestored')
    await expect(canvas).toHaveCSS('opacity', '1')
    await expect.poll(async () => changed(lost, await sample(canvas))).toBeGreaterThan(1100)
    await page.addInitScript(() => {
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null })
    })
    await page.reload()
    await expect(plate.locator('path').first()).toBeVisible()
    expect(await plate.locator('path').count()).toBeGreaterThan(10)
    await expect(canvas).toHaveCSS('opacity', '0')
    await expect(page.getByRole('button', { name: '暂停翻页动效' })).toBeHidden()
    await page.fill('#topic', '世界十大未解之谜')
    await expect(page.getByRole('button', { name: '开始研究' })).toBeEnabled()
  })

  test('iPhone 级窄屏下表单与报告都不产生横向滚动', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#topic')).toBeVisible()

    const noOverflow = async (label: string) => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(overflow.scrollWidth, `${label} 出现横向滚动`).toBeLessThanOrEqual(overflow.clientWidth + 1)
    }

    await noOverflow('表单页')

    await page.fill('#topic', '窄屏报告渲染')
    await page.click('button[type="submit"]')
    await expect(page.locator('[data-testid="report-heading"]')).toBeVisible({ timeout: 90_000 })

    await noOverflow('报告页（含宽表与长链接）')

    // 宽表**没被裁掉**：它仍在 DOM 里，且被可横向滚动的容器包着（不是被裁掉看不见）
    await expect(page.locator('article.report-prose div.overflow-x-auto > table')).toHaveCount(1)
    // 超长 URL 也要在窄屏内换行显示，而不是把页面顶宽
    const longLink = page.locator('article.report-prose a[href^="https://example.com/industry-reports"]')
    await expect(longLink).toHaveCount(1)
    const linkBox = await longLink.boundingBox()
    const viewport = page.viewportSize()
    expect(linkBox).not.toBeNull()
    expect(linkBox!.width).toBeLessThanOrEqual(viewport!.width)
  })

  // P6-B：账号条与历史面板（含筛选/分页行）在窄屏同样不得撑破布局
  test('窄屏下账号条、历史与知识库面板不产生横向滚动', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('account-panel')).toBeVisible()

    const noOverflow = async (label: string) => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(overflow.scrollWidth, `${label} 出现横向滚动`).toBeLessThanOrEqual(overflow.clientWidth + 1)
    }

    await noOverflow('账号条')

    await page.getByTestId('history-toggle').click()
    await expect(page.getByTestId('history-panel')).toBeVisible()
    await noOverflow('历史面板')

    await page.getByTestId('kb-toggle').click()
    await expect(page.getByTestId('kb-panel')).toBeVisible()
    await noOverflow('知识库面板')
  })
})
