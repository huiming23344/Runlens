import assert from 'node:assert/strict'
import { mkdtemp, writeFile, appendFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright-core'
import { start } from '../server/index.mjs'

// New SSE notifications must not repeatedly cancel an already running body search.
async function searchDuringUpdates(browser) {
  const dir = await mkdtemp(join(tmpdir(), 'runlens-synthetic-'))
  const file = join(dir, 'test.jsonl')
  const line = (type, payload) =>
    JSON.stringify({ type, payload, timestamp: new Date().toISOString() }) + '\n'
  let app, page, timer
  try {
    await writeFile(
      file,
      line('session_meta', { id: 'synthetic', cwd: 'demo' }) +
        line('event_msg', { type: 'user_message', message: '搜索期间持续写入' }),
    )
    app = await start({ port: 0, root: dir, sources: {}, cache: join(dir, 'cache') })
    page = await browser.newPage()
    page.setDefaultTimeout(5500)
    await page.route('**/api/sessions?**scope=body**', async (route) => {
      const result = await route.fetch()
      await new Promise((resolve) => setTimeout(resolve, 2000))
      await route.fulfill({ response: result }).catch(() => {})
    })
    await page.goto(app.url)
    await page.locator('nav button').first().waitFor()
    timer = setInterval(
      () => appendFile(file, line('event_msg', { type: 'agent_message', message: '普通消息' })),
      900,
    )
    await page.getByLabel('搜索参数、结果和 Diff').check()
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('scope=body') && r.ok()),
      page.getByLabel('搜索会话').fill('搜索期间持续写入'),
    ])
    await page.locator('nav button').filter({ hasText: '搜索期间持续写入' }).waitFor()
  } finally {
    clearInterval(timer)
    await page?.close()
    await app?.close()
    await rm(dir, { recursive: true, force: true })
  }
}

// Always run against isolated synthetic data. No screenshots or user logs.
const server = await start({ demo: true, port: 0 })
let browser
try {
  browser = await chromium.launch()
  const errors = []
  for (const width of [1440, 1024, 390, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== server.url) errors.push('unexpected request')
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const tab = (name) => page.getByRole('tab', { name, exact: true })
    const field = (name) => page.getByLabel(name, { exact: true })
    const select = (name, value) => field(name).selectOption(value)
    const check = async (label) => {
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        width + 'px overflow at ' + label,
      )
      assert.deepEqual(errors, [])
    }
    const summary = page.locator('.an-heading')
    async function screen(name) {
      await tab(name).click()
      assert.equal(await tab(name).getAttribute('aria-selected'), 'true')
      await check(name)
    }
    async function evidence(expected) {
      const dialog = page.getByRole('dialog', { name: '步骤详情' })
      await dialog.waitFor()
      assert.match(await dialog.innerText(), expected)
      await check('步骤详情')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await button('多维分析').click()
    }

    await page.goto(server.url)
    await button('收藏本轮任务').click()
    await page.reload()
    await button('收藏本轮任务').waitFor()
    assert.equal(await button('收藏本轮任务').getAttribute('aria-pressed'), 'true')
    await button('多维分析').click()
    await screen('概览')
    assert.match(await summary.innerText(), /23 个会话 · 24 轮任务/)
    assert.match(await page.locator('.ov-usage').innerText(), /22 \/ 24 轮已知/)
    await select('分析条件', 'starred')
    assert.equal(await page.locator('.ov-task').count(), 1)
    assert.match(await page.locator('.ov-task').innerText(), /修复购物车/)
    await button('重置分析筛选').click()
    await select('分析项目', { label: 'Storefront' })
    await select('分析角色', 'child')
    await select('分析时间', '7')
    await select('分析模型', 'gpt-5')
    assert.match(await summary.innerText(), /1 个会话 · 1 轮任务/)
    await button('筛选方案').click()
    await field('方案名称').fill('图表回查')
    await button('保存当前筛选').click()
    await check('保存筛选')
    await page.reload()
    await button('多维分析').click()
    await button('筛选方案').click()
    await button('应用方案 图表回查').click()
    assert.equal(await field('分析角色').inputValue(), 'child')
    assert.match(await summary.innerText(), /1 个会话 · 1 轮任务/)
    page.once('dialog', async (d) => d.accept())
    await button('删除方案 图表回查').click()
    await button('应用方案 图表回查').waitFor({ state: 'detached' })
    await button('关闭筛选方案').click()
    const [download] = await Promise.all([page.waitForEvent('download'), button('导出每日 CSV').click()])
    assert.equal(download.suggestedFilename(), 'runlens-daily.csv')
    const [headers, record, ...more] = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/)
    assert.equal(more.length, 0)
    assert.match(record, /^\d{4}-\d{2}-\d{2}(,\d*)+$/)
    const fields = headers.split(',')
    const values = record.split(',')
    assert.equal(fields.length, values.length)
    assert.equal(values[fields.indexOf('Token 总量')], '1260')
    assert.equal(values[fields.indexOf('子代理轮数')], '1')
    await download.delete()
    await select('分析条件', 'errors')
    assert(await button('导出每日 CSV').isDisabled())
    await button('清空全部条件').click()
    assert.match(await summary.innerText(), /23 个会话 · 24 轮任务/)
    await select('分析时间', 'custom')
    await field('开始日').fill('2026-03-20')
    await field('结束日').fill('2026-03-18')
    await page.getByText('开始日期晚于结束日期').waitFor()
    await check('自定义日期')
    await button('重置分析筛选').click()
    await button('Token').click()
    await button('模型').click()
    await button('热力图').click()
    const squares = page.locator('.ov-heat button')
    assert.equal(await squares.count(), 168)
    const square = page.locator('.ov-heat button:enabled').first()
    const count = Number((await square.getAttribute('aria-label')).match(/ · (\d+) 轮/)[1])
    await square.click()
    assert.equal(await page.locator('.ov-task').count(), count)
    await check('热力图')
    await page.locator('.ov-clear').click()
    await select('任务明细排序', 'tokens')
    const top = page.locator('.ov-task').first()
    assert.match(await top.innerText(), /优惠券/)
    await top.click()
    await button('查看本轮 Token 明细').click()
    assert.match(await page.getByRole('dialog').innerText(), /18,426/)
    await button('关闭').click()
    await button('多维分析').click()
    assert.equal(await field('任务明细排序').inputValue(), 'tokens')

    await screen('对比')
    await select('A 选择会话', 'cart')
    await select('B 选择会话', 'cart')
    await select('A 选择轮次', 'before')
    await select('B 选择轮次', 'fix')
    const compare = page.getByRole('table', { name: '执行指标对比' })
    const tokenDiff = compare
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'Token', exact: true }) })
    assert.match(await tokenDiff.innerText(), /\+17\.17K/)
    await button('交换 A / B').click()
    assert.match(await tokenDiff.innerText(), /−17\.17K/)
    await button('打开 A 的 exec_command 证据').click()
    await evidence(/Received: 0\.199/)
    assert.equal(await field('A 选择轮次').inputValue(), 'fix')
    await button('文件改动').click()
    await button('打开 A 的 src/cart.ts 证据').click()
    await evidence(/Math\.round/)
    await select('B 选择会话', 'queue-2')
    assert.match(await tokenDiff.innerText(), /未知\s+—/)
    await screen('实时')
    await button('暂停更新').click()
    await page.getByRole('button', { name: /^久未更新 1$/ }).click()
    assert.match(await page.locator('.mon-row').innerText(), /商品图片索引/)
    await button('恢复更新').click()
    await page.getByRole('button', { name: /^进行中 1$/ }).click()
    assert.match(await page.locator('.mon-row').innerText(), /远程订单/)
    await screen('工具')
    await select('分析条件', 'retry')
    await select('工具排名依据', 'errors')
    await page.locator('.pt-detail summary').filter({ hasText: 'exec_command' }).click()
    await button('有疑似重试').click()
    await button('首个失败').click()
    await evidence(/Expected: 0\.2/)
    assert.equal(await field('分析条件').inputValue(), 'retry')
    assert.equal(await field('工具排名依据').inputValue(), 'errors')
    await button('疑似重试').click()
    await evidence(/2 passed/)
    await button('重置分析筛选').click()
    await screen('文件')
    const paths = page.locator('.pt-detail summary').filter({ hasText: 'src/cart.ts' })
    assert.equal(await paths.count(), 2)
    await select('筛选文件历史', 'sessions')
    assert.equal(await paths.count(), 1)
    assert.match(await paths.innerText(), /Storefront/)
    await paths.click()
    await button('第 2 次').click()
    await evidence(/Math\.round/)
    assert.equal(await field('筛选文件历史').inputValue(), 'sessions')
    await page.locator('.pt-entry').filter({ hasText: '更新商品金额' }).getByRole('button').click()
    await evidence(/return subtotal - discount/)
    await check('文件历史')
    await screen('复盘')
    await page.getByRole('button', { name: /失败记录.*购物车/ }).click()
    await evidence(/1 failed/)
    await page.getByRole('button', { name: /最早轮首改/ }).click()
    await evidence(/return subtotal - discount/)
    await screen('预算')
    await button('手填试算').click()
    await select('分析条件', 'retry')
    const costs = page.locator('.bud-summary')
    assert.match(await costs.innerText(), /未知/)
    const normal = field('gpt-5 普通输入单价')
    await normal.fill('-1')
    assert.equal(await normal.getAttribute('aria-invalid'), 'true')
    await normal.fill('1')
    await field('gpt-5 缓存输入单价').fill('1')
    await field('gpt-5 输出单价').fill('1')
    await field('筛选范围预算（美元）').fill('0.01')
    assert.match(await costs.innerText(), /\$0\.018426/)
    assert.match(await costs.innerText(), /已超出 \$0\.008426/)
    await select('任务排行依据', 'cost')
    await check('估算和预算')
    await button('清空全部设置').click()
    assert.match(await costs.innerText(), /未知/)
    await page.keyboard.press('Control+k')
    const search = field('搜索会话')
    await search.fill('0.19999999999999998')
    await page.getByText('没有匹配的会话').waitFor()
    await field('搜索参数、结果和 Diff').check()
    await page.locator('nav button').filter({ hasText: '修复购物车' }).click()
    await select('查看匹配的步骤', { index: 1 })
    await evidence(/Received: 0\.199/)
    await tab('预算').focus()
    await page.keyboard.press('ArrowRight')
    await page.locator('.ov-root').waitFor()
    assert.equal(await tab('概览').getAttribute('aria-selected'), 'true')
    await page.close()
  }
  assert.deepEqual(errors, [])
  await searchDuringUpdates(browser)
  console.log('多维分析七页签、筛选、回查、对比与隔离网络检查通过')
} finally {
  await browser?.close()
  await server.close()
}
