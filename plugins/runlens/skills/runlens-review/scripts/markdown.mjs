import { tokens } from './tokens.ts'
import { reportTarget } from './links.ts'

const period = { 1: '今天', 7: '近 7 天', 30: '近 30 天', all: '全部时间' }
const agents = { codex: 'Codex', claude: 'Claude Code', all: '全部已启用来源' }

// Only the verified counters and the locally chosen request options reach here.
export function markdown({ source: mode, agent, days, current, previous, undated }, port) {
  agent ??= mode === 'demo' ? 'all' : 'codex'
  function link(view, name) {
    const query = new URLSearchParams({ mode, agent, days, view })
    if (!reportTarget(query) || !Number.isInteger(port) || port < 1 || port > 65535) throw Error()
    return '[' + name + '](http://127.0.0.1:' + port + '/?' + query + ')'
  }
  const rows = [
    ['会话 / 轮次', (c) => c.sessions + ' / ' + c.turns],
    ['已知 Token', (c) => tokens(c.tokens)],
    [
      '用量覆盖',
      (c) =>
        c.turns
          ? c.tokenTurns + '/' + c.turns + ' 轮（' + +((100 * c.tokenTurns) / c.turns).toFixed(2) + '%）'
          : '无任务',
    ],
    ['缺少用量', (c) => c.turns - c.tokenTurns + ' 轮'],
    ['失败 / 工具操作', (c) => c.errors + ' / ' + c.calls],
    ['疑似重试', (c) => c.retries],
    ['MCP / 网页操作', (c) => c.mcp + ' / ' + c.web],
    ['子代理轮次', (c) => c.childTurns],
    ['文件改动', (c) => c.changes],
    ['另列推断操作', (c) => c.inferred],
  ]
  return [
    '**Runlens · ' +
      (mode === 'demo' ? '合成演示' : '本机') +
      ' · ' +
      agents[agent] +
      ' · ' +
      period[days] +
      '**',
    '',
    previous ? '| 指标 | 本期 | 上期 |' : '| 指标 | 合计 |',
    previous ? '| --- | ---: | ---: |' : '| --- | ---: |',
    ...rows.map(
      ([name, read]) =>
        '| ' + name + ' | ' + read(current) + ' |' + (previous ? ' ' + read(previous) + ' |' : ''),
    ),
    '',
    [link('overview', '用量概览'), link('tools', '工具与失败'), link('budget', '预算')].join(' · '),
    '',
    '端口 ' +
      port +
      ' · 全部项目，含子代理。工具操作数不代表网络请求数。' +
      (previous
        ? '上期为相邻的等长日历区间。' + (undated ? '另有 ' + undated + ' 轮无日期，未计入。' : '')
        : ''),
  ].join('\n')
}
