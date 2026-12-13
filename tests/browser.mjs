import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { start } from '../server/index.mjs'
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
  console.log('交互、布局、网络检查通过')
} finally {
  await browser?.close()
  await app.close()
}
