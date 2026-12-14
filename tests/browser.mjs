import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { start } from '../server/index.mjs'
async function checkReportLinks(browser, app) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5500)
  const unexpected = []
  page.on('pageerror', (e) => unexpected.push(e.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === app.url) return route.continue()
    unexpected.push('unexpected non-demo request')
    return route.abort()
  })
  const report = fileURLToPath(
    new URL('../plugins/runlens/skills/runlens-review/scripts/report.mjs', import.meta.url),
  )
  const { stdout } = await promisify(execFile)(process.execPath, [
    report,
    '--markdown',
    '--agent',
    'codex',
    '--port',
    new URL(app.url).port,
  ])
  const links = Array.from(stdout.matchAll(/\]\(([^)]+)\)/g), (m) => m[1])
  assert.equal(links.length, 3)
  for (const [i, name] of ['概览', '工具', '预算'].entries()) {
    await page.goto(links[i])
    await page.getByRole('tab', { name, exact: true, selected: true }).waitFor()
    assert.equal(await page.getByLabel('分析来源').inputValue(), 'codex')
    assert.equal(await page.getByLabel('分析时间').inputValue(), '')
    assert.match(await page.locator('.an-heading').innerText(), /14 个会话 · 15 轮任务/)
    if (i === 0) assert.equal(await page.locator('.ov-cards b').nth(1).textContent(), '46.71K')
    if (i === 1) {
      await page.locator('.pt-detail summary').filter({ hasText: 'exec_command' }).click()
      await page.getByRole('button', { name: '首个失败', exact: true }).click()
      assert.match(await page.getByRole('dialog').innerText(), /Expected: 0\.2/)
    }
  }
  await page.goto(links[0].replace('agent=codex&days=all', 'agent=claude&days=7'))
  await page.getByRole('tab', { name: '概览', selected: true }).waitFor()
  assert.equal(await page.getByLabel('分析来源').inputValue(), 'claude')
  assert.equal(await page.getByLabel('分析时间').inputValue(), '7')
  // Replace the demo totals only. Raw numbers remain in the API and CSV.
  await page.route('**/api/activity', async (route) => {
    const json = await (await route.fetch()).json()
    const measured = json.rows.filter((r) => r.tokens !== undefined)
    for (const row of measured) row.tokens = 0
    measured[0].tokens = 1_219_000_000
    measured[1].tokens = 6_000_000
    await route.fulfill({ json })
  })
  await page.goto(links[0].replace('agent=codex', 'agent=all'))
  const card = page.locator('.ov-cards b').nth(1)
  assert.equal(await card.textContent(), '1.23B')
  assert.equal(await card.getAttribute('title'), '1,225,000,000 Token')
  await page.getByLabel('任务明细排序').selectOption('tokens')
  assert.match(await page.locator('.ov-task').nth(1).innerText(), /6M/)
  await page.getByRole('button', { name: 'Token', exact: true }).click()
  assert.match(await page.locator('.ov-axis span').first().innerText(), /B$/)
  await page.setViewportSize({ width: 320, height: 844 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const mismatch = await page.goto(links[0].replace('mode=demo', 'mode=local'))
  assert.equal(mismatch.status(), 409)
  assert.doesNotMatch(await page.locator('body').innerText(), /购物车|Storefront/)
  assert.deepEqual(unexpected, [])
  await page.close()
}

const app = await start({ demo: true, port: 0 })
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Shanghai' })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith(app.url + '/')) errors.push('unexpected network')
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const tab = (name) => page.getByRole('tab', { name }).click()
  const check = async () =>
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.goto(app.url)
  await page.locator('.wf-row').first().waitFor()
  await check()
  await button('子代理 1').waitFor()
  const labels = await page
    .locator('nav .source-name')
    .evaluateAll((nodes) =>
      Object.fromEntries(
        nodes.map((n) => [
          n.dataset.source,
          [getComputedStyle(n).color, getComputedStyle(n, '::before').transform],
        ]),
      ),
    )
  assert.notEqual(labels.codex[0], labels.claude[0])
  assert.notEqual(labels.codex[1], labels.claude[1])
  assert.equal(await page.locator('.usage-button b').innerText(), '18.43K')
  assert.equal(await page.locator('.usage-button').getAttribute('title'), '18,426 Token')
  assert.equal(await page.locator('.wf-error .wf-failed').innerText(), '失败')
  assert(await page.locator('.wf-icon span').first().isVisible())
  if (process.argv.includes('--capture')) await page.screenshot({ path: 'docs/dashboard.png' })
  if (process.argv.includes('--capture')) {
    await button('多维分析').click()
    await page.locator('.ov-plot').waitFor()
    await page.screenshot({ path: 'docs/analytics.png' })
    await button('任务回放').click()
    await page.locator('.wf-row').first().waitFor()
  }
  await button('播放回放').click()
  await button('暂停回放').click()
  await page.locator('.wf-row button').first().click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  assert(
    await page
      .locator('.wf-open')
      .first()
      .evaluate((e) => document.activeElement === e),
  )
  await button('子代理 1').click()
  await page.locator('.child').click()
  await button('返回主会话').click()
  await tab('文件变更')
  const version = page.getByLabel('选择改动记录')
  assert.equal(await version.locator('option').count(), 2)
  await version.selectOption({ index: 0 })
  const diff = page.getByLabel('补丁内容')
  const first = await diff.innerText()
  await version.selectOption({ index: 1 })
  assert.notEqual(await diff.innerText(), first)
  await tab('工具统计')
  await page.locator('.ins-tools button').filter({ hasText: 'MCP' }).first().click()
  await page.locator('.ins-tool summary').first().click()
  await tab('学习复盘')
  if (process.argv.includes('--capture')) await page.screenshot({ path: 'docs/learn.png' })
  await page.locator('.ins-link').first().click()
  await button('关闭').click()
  await page.getByLabel('切换任务轮次').selectOption({ index: 0 })
  assert.match(await page.getByRole('heading', { level: 1 }).innerText(), /负数/)
  await page.getByLabel('搜索会话').fill('地图')
  await page.locator('nav button').filter({ hasText: '地图' }).click()
  await page.getByText('排查地图定位偏移', { exact: true }).last().waitFor()
  await button('清空搜索').click()
  await page.getByLabel('选择项目').selectOption('Storefront')
  await page.locator('nav button').filter({ hasText: '修复购物车' }).click()
  await page.getByRole('heading', { name: /修复购物车/ }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('展开侧栏').waitFor()
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    for (const v of ['执行瀑布', '学习复盘', '工具统计', '文件变更']) {
      await tab(v)
      await check()
    }
  }
  assert.deepEqual(errors, [])
  await checkReportLinks(browser, app)
  console.log('来源色标、Token 大数、插件直达链接、交互、布局、网络检查通过')
} finally {
  await browser?.close()
  await app.close()
}
