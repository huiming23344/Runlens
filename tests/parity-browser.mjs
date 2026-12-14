// Isolated browser profiles and the in-memory demo only. Downloads are read
// from the browser's temporary directory and deleted after each assertion.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { tokens } from '../src/tokens.ts'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { start } from '../server/index.mjs'

async function exported(button, page) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
  try {
    const content = await readFile(await file.path(), 'utf8')
    assert.doesNotMatch(content, /Storefront|购物车|src\/cart|exec_command|npm test|Received:|"(cart|fix)"/)
    return JSON.parse(content)
  } finally {
    await file.delete()
  }
}

const file = (value) => ({
  name: 'fixture.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(value)),
})
const label = '边界复查'
const preset = '回顾本轮'
const claudeModel = 'claude-sonnet-4-5'

async function run(browser, app, width, report, index) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: 'Asia/Shanghai' })
  const errors = []
  const requested = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const request = route.request()
    requested.push(request.url())
    if (new URL(request.url()).origin !== app.url || request.method() !== 'GET' || request.postData()) {
      errors.push('Unexpected network request outside the read-only demo')
      return route.abort()
    }
    return route.continue()
  })
  page.setDefaultTimeout(6500)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click()
  const layout = async (name) => {
    assert(
      await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('dialog[open]')].every(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ),
      width + 'px overflow on ' + name,
    )
    assert.deepEqual(errors, [])
  }
  const close = () => page.keyboard.press('Escape')
  const confirm = () => page.once('dialog', (d) => d.accept())
  const summary = page.locator('.an-heading')
  const scope = async (source, rows) => {
    await field('分析来源').selectOption(source)
    assert.match(await summary.innerText(), new RegExp('· ' + rows.length + ' 轮任务'))
  }
  const activity = report.rows
  const sources = index.sources
  assert.deepEqual([...sources].sort(), ['claude', 'codex'])
  assert.equal(index.sessions.length, 23)
  assert.equal(activity.length, 24)
  const codex = activity.filter((r) => r.source === 'codex')
  const claude = activity.filter((r) => r.source === 'claude')
  assert.equal(codex.length, 15)
  assert.equal(claude.length, 9)
  assert(claude.every((r) => r.model === claudeModel))
  const child = claude.find((r) => r.sessionId === 'review-4')
  assert.equal(child.parentId, 'run-4')
  const parent = claude.find((r) => r.sessionId === child.parentId)
  await page.goto(app.url)
  await page.getByRole('heading', { name: /修复购物车/ }).waitFor()
  if (width < 860) await button('展开侧栏').click()
  const list = page.locator('nav button')
  const outside = page.getByText(/当前回放不在本页会话中/)
  await field('会话来源').selectOption('claude')
  await outside.first().waitFor()
  assert.equal(await list.count(), 9)
  assert.equal(await list.filter({ hasText: 'Claude Code' }).count(), 9)
  await list.filter({ hasText: parent.title }).click()
  await page.getByRole('heading', { name: parent.prompt }).waitFor()
  await outside.first().waitFor({ state: 'hidden' })
  await button('子代理 1').click()
  await page
    .getByRole('dialog', { name: '本会话的子代理' })
    .locator('.child')
    .filter({ hasText: child.title })
    .click()
  await page.getByRole('heading', { name: child.prompt }).waitFor()
  await button('查看本轮 Token 明细').click()
  const usage = page.getByRole('dialog', { name: '本轮 Token 明细' })
  assert.match(await usage.innerText(), /Claude Code/)
  assert((await usage.innerText()).includes(claudeModel))
  for (const [name, count] of [
    ['总用量', child.tokens],
    ['其中缓存命中', child.usage.cached],
    ['其中缓存写入', child.usage.cacheWrite],
  ]) {
    assert.equal(
      await usage.locator('.usage-list div').filter({ hasText: name }).locator('dd').innerText(),
      tokens(count) + (count >= 1000 ? '\n' + count.toLocaleString('en-US') : ''),
    )
  }
  await layout('Claude child replay')
  await close()
  await button('返回主会话').click()
  await page.getByRole('heading', { name: parent.prompt }).waitFor()
  if (width < 860) await button('展开侧栏').click()
  await field('会话来源').selectOption('codex')
  await outside.first().waitFor()
  assert.equal(await list.count(), 14)
  assert.equal(await list.filter({ hasText: 'Codex' }).count(), 14)
  await list.filter({ hasText: '修复购物车' }).click()

  await button('Git 证据').click()
  const git = page.getByRole('dialog')
  await button('查看步骤 8').waitFor()
  assert.match(await git.innerText(), /合成提交/)
  assert.match(await git.innerText(), /仅时间重合无法证明/)
  assert.match(await git.innerText(), /docs\/checkout\.md/)
  assert.equal(
    await git.locator('.git-proof-file').filter({ hasText: 'docs/checkout.md' }).getByRole('button').count(),
    0,
  )
  assert.match(await git.innerText(), /src\/cart\.ts/)
  await layout('Git evidence')
  await button('查看步骤 8').click()
  await page.getByRole('dialog', { name: '步骤详情' }).waitFor()
  assert.match(await page.getByRole('dialog').innerText(), /Math\.round/)
  await close()

  await button('管理任务标签').click()
  const longLabel = 'X'.repeat(40)
  await field('新标签名称').fill(longLabel)
  await button('创建标签').click()
  await button('重命名 ' + longLabel).waitFor()
  await layout('40-character label')
  await button('重命名 ' + longLabel).click()
  await field('修改标签名称').fill(label)
  await button('保存').click()
  assert(await page.getByRole('checkbox', { name: label }).isChecked())
  const tags = await exported(button('导出标签'), page)
  const hash = createHash('sha256')
    .update(JSON.stringify(['cart', 'fix']))
    .digest('hex')
  assert.deepEqual(tags, { format: 'runlens.labels.v1', demo: true, names: [label], tasks: { [hash]: [0] } })
  await button('删除 ' + label).click()
  await button('确认删除').click()
  await field('导入标签文件').setInputFiles(file({ ...tags, demo: false }))
  await page.getByText(/演示标签与本机标签独立保存/).waitFor()
  await field('导入标签文件').setInputFiles(file(tags))
  await button('合并导入').click()
  assert(await page.getByRole('checkbox', { name: label }).isChecked())
  await layout('tag restore')
  await close()

  await button('多维分析').click()
  await field('分析来源').waitFor()
  await layout('overview')
  await button('来源').click()
  assert.equal(await page.locator('.ov-ranks button').count(), sources.length)
  for (const [name, rows] of [
    ['Codex', codex],
    ['Claude Code', claude],
  ]) {
    const source = page.locator('.ov-sources button.ov-source-row').filter({ hasText: name })
    assert.equal(await source.locator('[data-title="任务轮次"]').textContent(), String(rows.length))
    assert.equal(
      await source.locator('[data-title="子代理轮次"]').textContent(),
      String(rows.filter((row) => row.parentId).length),
    )
  }
  await page.locator('.ov-sources button.ov-source-row').filter({ hasText: 'Claude Code' }).click()
  await page.locator('button.ov-model-row').filter({ hasText: claudeModel }).click()
  await button('查看这 9 轮').click()
  const usageCard = page.locator('.ov-usage')
  assert.equal(await usageCard.evaluate((card) => document.activeElement === card), true)
  assert.match(await usageCard.locator('.ov-scope').innerText(), /Claude Code · claude-sonnet-4-5 · 9 轮/)
  const writeField = usageCard.locator('.ov-fields > div').filter({ hasText: '缓存写入' })
  assert.equal(await writeField.locator('b').innerText(), '1.15K')
  assert.match(await writeField.innerText(), /9 \/ 9 轮已知/)
  await page.locator('.ov-list .ov-clear').click()
  await page.locator('.ov-sources button.ov-source-row').filter({ hasText: 'Codex' }).first().click()
  const model = page.locator('button.ov-model-row').filter({ hasText: 'gpt-5' }).first()
  await model.click()
  assert.equal(await model.getAttribute('aria-pressed'), 'true')
  const selectedName = await model.locator('b').first().innerText()
  const expectedModelRows = activity.filter(
    (r) => (r.source || 'codex') === 'codex' && r.model === selectedName,
  )
  assert.match(
    await page.locator('.ov-list').innerText(),
    new RegExp('任务明细 · ' + expectedModelRows.length + ' 轮'),
  )
  await page.locator('.ov-list .ov-clear').click()
  await tab('对比')
  const metric = (name) =>
    page.locator('table[aria-label="执行指标对比"] tr').filter({
      has: page.getByRole('rowheader', { name, exact: true }),
    })
  await button('按来源').click()
  const rounds = metric('轮次').locator('td')
  const before = await rounds.allTextContents()
  assert.deepEqual(before.slice(0, 2).sort(), ['15', '9'])
  assert.equal(before[2], before[0] === '15' ? '−6' : '+6')
  const writes = await metric('其中缓存写入').locator('td').allTextContents()
  assert.equal(writes[before.indexOf('9')], '1.15K')
  assert.equal(writes[before.indexOf('15')], '未知')
  assert.equal(writes[2], '—')
  await button('交换 A / B').click()
  assert.deepEqual(await rounds.allTextContents(), [before[1], before[0], before[0] === '15' ? '+6' : '−6'])
  await layout('source totals')
  await button('按会话').click()
  await field('A 选择会话').selectOption('cart')
  await field('A 选择轮次').selectOption('fix')
  await button('B 搜索会话').click()
  await field('B 搜索关键词').fill('Claude Code')
  await field('B 选择会话').selectOption('demo0')
  assert.match(await page.locator('.cmp-A .cmp-model').innerText(), /Codex · gpt-5/)
  assert.match(await page.locator('.cmp-B .cmp-model').innerText(), /Claude Code · claude-sonnet-4-5/)
  const delta = metric('Token')
  assert.match(await delta.innerText(), /−17\.17K/)
  await button('交换 A / B').click()
  assert.match(await delta.innerText(), /\+17\.17K/)
  await layout('cross-source comparison')
  await tab('概览')
  await scope('claude', claude)
  await scope('codex', codex)
  await field('分析标签').selectOption({ label })
  assert.match(await summary.innerText(), /1 个会话 · 1 轮任务/)
  assert.match(await page.locator('.ov-task').innerText(), /修复购物车/)
  await button('筛选方案').click()
  await field('方案名称').fill(preset)
  await button('保存当前筛选').click()
  await button('应用方案 ' + preset).waitFor()
  await page.reload()
  await button('多维分析').click()
  await button('筛选方案').click()
  await button('应用方案 ' + preset).click()
  assert.equal(await field('分析来源').inputValue(), 'codex')
  assert.equal(await field('分析标签').locator('option:checked').textContent(), label)
  assert.match(await summary.innerText(), /1 个会话 · 1 轮任务/)
  await button('关闭筛选方案').click()
  await tab('预算')
  assert.equal(await button('历史价格').getAttribute('aria-pressed'), 'true')
  const prices = page.locator('.bud-summary')
  assert.match(await prices.innerText(), /内置参考 1 轮/)
  async function add(
    effective,
    price,
    model = 'gpt-5',
    tier = '',
    write = '',
    cached = price,
    output = price,
  ) {
    await field('精确模型名').fill(model)
    await field('生效时间').fill(effective)
    await field('服务档位').fill(tier)
    await field('历史缓存写入单价').fill(write)
    await field('历史普通输入单价').fill(price)
    await field('历史缓存输入单价').fill(cached)
    await field('历史输出单价').fill(output)
    await button('保存价格版本').click()
  }
  await add('2020-01-02T00:00', '1')
  await add('2021-01-02T00:00', '3', 'gpt-5', 'priority', '4.1')
  await add('2090-01-02T00:00', '2')
  assert.match(await prices.innerText(), /\$0\.018426/)
  assert.match(await prices.innerText(), /历史价格 1 轮/)
  await layout('historical rates')
  const book = await exported(button('导出价格表'), page)
  assert.deepEqual(book, {
    format: 'runlens.prices.v1',
    unit: 'USD/1M',
    entries: [
      { model: 'gpt-5', effective: '2090-01-01T16:00:00.000Z', input: '2', cached: '2', output: '2' },
      {
        model: 'gpt-5',
        effective: '2021-01-01T16:00:00.000Z',
        input: '3',
        cached: '3',
        output: '3',
        tier: 'priority',
        write: '4.1',
      },
      { model: 'gpt-5', effective: '2020-01-01T16:00:00.000Z', input: '1', cached: '1', output: '1' },
    ],
  })
  confirm()
  await button('清空价格表').click()
  assert.match(await prices.innerText(), /内置参考 1 轮/)
  await field('选择价格表文件').setInputFiles(file(book))
  await button('确认导入').click()
  assert.match(await prices.innerText(), /\$0\.018426/)
  const tampered = structuredClone(book)
  tampered.entries[2].input = '99'
  await field('选择价格表文件').setInputFiles(file(tampered))
  await page.getByText(/导入版本与现有价格冲突/).waitFor()
  assert.match(await prices.innerText(), /\$0\.018426/)
  await button('管理标签库').click()
  await button('删除 ' + label).click()
  await button('确认删除').click()
  await close()
  assert.equal(await field('分析标签').locator('option:checked').textContent(), '标签已删除')
  assert.match(await summary.innerText(), /0 个会话 · 0 轮任务/)
  await button('重置分析筛选').click()
  await scope('claude', claude)
  await button('历史价格').click()
  const logged = claude.find((r) => r.sessionId === 'demo3')
  assert.equal(logged.costUsd, 0.0072)
  assert(
    claude.every(
      ({ usage }) =>
        usage.cached > 0 &&
        usage.cacheWrite === 128 &&
        usage.cacheWrite5m === 96 &&
        usage.cacheWrite1h === 32,
    ),
  )
  // Fixed totals independently computed for this fixture. The reference
  // quote separates 5-minute and 1-hour writes; custom rates combine them.
  const total = prices.locator('section strong').first()
  assert.match(await prices.innerText(), /内置参考 8 轮/)
  assert.equal(await total.innerText(), '$0.088772')
  await add('2020-01-02T00:00', '1', claudeModel, '', '', '2', '3')
  assert.match(await prices.innerText(), /日志金额 1 轮/)
  assert.match(await prices.innerText(), /缺少缓存写入价 8/)
  assert.equal(await total.innerText(), '$0.0072')
  await add('2021-01-02T00:00', '1', claudeModel, '', '4', '2', '3')
  assert.match(await prices.innerText(), /已估算 9 \/ 9 轮/)
  assert.match(await prices.innerText(), /历史价格 8 轮/)
  assert.equal(await total.innerText(), '$0.048354')
  await button('手填试算').click()
  for (const [name, value] of [
    ['普通输入', '1'],
    ['缓存输入', '2'],
    ['输出', '3'],
    ['缓存写入', '4'],
  ]) {
    await field(claudeModel + ' ' + name + '单价').fill(value)
  }
  assert.equal(await total.innerText(), '$0.043944')
  await layout('Claude cache pricing')
  await button('重置分析筛选').click()
  await tab('实时')
  const diagnostic = (response) => response.url() === app.url + '/api/diagnostics' && response.ok()
  const [first] = await Promise.all([page.waitForResponse(diagnostic), button('服务诊断').click()])
  const snapshot = await first.json()
  assert(snapshot.demo)
  assert.deepEqual(new Set(snapshot.sourceStatus.map(({ source }) => source)), new Set(sources))
  await page.locator('.mon-sources li').first().waitFor()
  assert.equal(await page.locator('.mon-sources li').count(), sources.length)
  assert.deepEqual(
    snapshot.windows.map((row) => row.minutes),
    [1, 5, 15, 30],
  )
  assert.doesNotMatch(JSON.stringify(snapshot), /Storefront|购物车|src\/cart|exec_command/)
  for (const minutes of [1, 5, 15, 30]) {
    const window = button(minutes + ' 分钟')
    await window.click()
    assert.equal(await window.getAttribute('aria-pressed'), 'true')
  }
  await layout('diagnostics')
  if (width === 1440) {
    const next = await page.waitForResponse(diagnostic)
    assert((await next.json()).now > snapshot.now)
  }
  await button('暂停更新').click()
  await page
    .locator('.mon-dtop')
    .getByText(/已暂停/)
    .waitFor()
  if (width === 1440) {
    await assert.rejects(
      page.waitForRequest((request) => request.url() === app.url + '/api/diagnostics', { timeout: 3300 }),
      { name: 'TimeoutError' },
    )
  }
  const [resumed] = await Promise.all([page.waitForResponse(diagnostic), button('恢复更新').click()])
  assert((await resumed.json()).now > snapshot.now)
  await page.close()
  assert.deepEqual(errors, [])
  assert(
    !requested.some((url) => new URL(url).origin !== app.url),
    'Requests must stay on the isolated demo origin',
  )
  assert(
    !requested.some((url) =>
      [label, preset, longLabel, hash].some((value) => decodeURIComponent(url).includes(value)),
    ),
    'Private labels and saved filters must not enter URLs',
  )
}

const app = await start({ demo: true, port: 0 })
let browser
try {
  const report = await (await fetch(app.url + '/api/activity')).json()
  const index = await (await fetch(app.url + '/api/sessions')).json()
  assert.equal(index.demo, true)
  browser = await chromium.launch()
  for (const width of [1440, 320]) await run(browser, app, width, report, index)
  console.log('会话来源、Git 证据、标签、历史价格和诊断回归通过')
} finally {
  await browser?.close()
  await app.close()
}
