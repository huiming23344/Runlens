// Optional local comparison. Start all three web interfaces with only competitive-fixtures.mjs data.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.launch()
try {
  for (const port of [4380, 4381, 4383]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(12000)
    const text = (name) => page.getByText(name, { exact: true })
    const click = (name) => text(name).first().click()
    const found = (phrase) => page.getByText(phrase).first().waitFor()
    await page.goto('http://127.0.0.1:' + port)
    await found('Fix the pear counter')
    if (port === 4380) {
      await page.locator('button').filter({ hasText: /^all$/i }).last().click()
      await found('840')
      await click('SES')
      await found(/3 sessions.*6 turns.*840 tok/i)
      await page.getByPlaceholder(/Search by label/i).fill('pear')
      await page.waitForTimeout(400)
      await found('Fix the pear counter')
      await text('Fix the pear counter').last().click()
      await found('exec_command')
      await found('exec')
      await found('Tests passed.')
      console.log('Agent Trail · 840 Token，列表 6 轮，原样本可展开轨迹')
    } else if (port === 4381) {
      await page.getByPlaceholder('用户 / Agent 问答内容').fill('pear')
      await page.getByRole('button', { name: '搜索', exact: true }).click()
      await found('命中会话')
      await found('Check the pear counter')
      await click('用量分析')
      await click('每日历史')
      await click('全部日期')
      await found('840')
      const pending = page.waitForEvent('download')
      await click('导出 CSV')
      const download = await pending
      const rows = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/).slice(1)
      assert.equal(rows.length, 3)
      assert.equal(
        rows.reduce((s, r) => {
          const c = r.split(',')
          return s + Number(c[4]) + Number(c[7])
        }, 0),
        840,
      )
      console.log('Session Observer · 问答检索、三日历史与 CSV 840 Token')
    } else {
      await click('多维分析')
      await found('3 个会话 · 3 轮任务')
      await found('840')
      await click('文件')
      await found('pear.js')
      await click('工具')
      await found('mcp__books__find')
      await found('1 / 25%')
      await page.getByLabel('分析条件', { exact: true }).selectOption('retry')
      await found('1 个会话 · 1 轮任务')
      console.log('Runlens · 3 轮，840 Token，文件、MCP、失败率与重试筛选')
    }
    await page.close()
  }
} finally {
  await browser.close()
}
