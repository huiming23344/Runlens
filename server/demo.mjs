// Fictional tasks only. Never import the local index in this module.
const base = Date.now() - 180_000
function step(id, category, title, s, e, input, output, extra = {}) {
  return {
    id: String(id),
    category,
    name: {
      command: 'exec_command',
      file: 'apply_patch',
      mcp: 'docs.search',
      agent: 'spawn_agent',
      web: 'web.search',
    }[category],
    title,
    start: base + s * 1000,
    end: base + e * 1000,
    input,
    output,
    status: 'success',
    line: 10 + id * 3,
    ...extra,
  }
}
const change = (path, diff, kind = 'update') => ({ changes: [{ path, diff, kind }] })
const path = 'src/cart.ts'
const steps = [
  step(
    1,
    'command',
    '定位购物车的计价逻辑',
    1,
    17,
    'rg -n "subtotal|discount" src',
    'src/cart.ts:12  const total = subtotal - discount',
  ),
  step(
    2,
    'agent',
    '子任务 · 核对边界条件',
    6,
    48,
    '检查空购物车和优惠券超额两种场景',
    '优惠金额超过小计时应返回零。',
    { agentId: 'edge' },
  ),
  step(
    3,
    'mcp',
    '查询金额舍入规则',
    10,
    32,
    '{"library":"currency","query":"rounding"}',
    '先按分计算，再转换为元。',
  ),
  step(4, 'web', '查阅浮点数精度说明', 20, 43, 'Number.EPSILON MDN', '浮点数运算可能带来舍入误差。'),
  step(
    5,
    'file',
    '调整优惠券抵扣逻辑',
    45,
    61,
    path,
    '已应用补丁',
    change(path, '@@ -12 +12 @@\n- return subtotal - discount\n+ return Math.max(0, subtotal - discount)'),
  ),
  step(
    6,
    'file',
    '补充金额边界测试',
    57,
    78,
    'tests/cart.test.ts',
    '新增 2 个断言',
    change(
      'tests/cart.test.ts',
      '@@ -0,0 +1,2 @@\n+expect(total(5, 8)).toBe(0)\n+expect(total(0.3, 0.1)).toBe(0.2)',
      'add',
    ),
  ),
  step(
    7,
    'command',
    '运行购物车单元测试',
    79,
    96,
    'npm test -- cart',
    'Expected: 0.2\nReceived: 0.19999999999999998\n1 failed, 1 passed',
    { status: 'error' },
  ),
  step(
    8,
    'file',
    '改用整数分计算',
    97,
    111,
    path,
    '已应用补丁',
    change(
      path,
      '@@ -12 +12,2 @@\n- return Math.max(0, subtotal - discount)\n+ const cents = Math.round(subtotal * 100) - Math.round(discount * 100)\n+ return Math.max(0, cents) / 100',
    ),
  ),
  step(9, 'command', '重新运行单元测试', 112, 137, 'npm test -- cart', '2 passed', { retryOf: '7' }),
  step(10, 'command', '检查代码格式', 114, 128, 'npm run lint', '0 errors'),
]
function task(id, prompt, answer, steps, tokens) {
  return {
    id,
    prompt,
    answer,
    steps,
    tokens,
    usage: {
      input: Math.round(tokens * 0.8),
      output: tokens - Math.round(tokens * 0.8),
      cached: Math.floor(tokens * 0.51),
      reasoning: Math.floor(tokens * 0.08),
    },
    model: 'gpt-5',
    start: steps[0].start - 1000,
    end: Math.max(...steps.map((s) => s.end)) + 5000,
    status: 'success',
  }
}
function session(id, project, title, turns, parentId) {
  return {
    id,
    source: 'codex',
    project,
    title,
    turns,
    start: turns[0].start,
    updated: turns.at(-1).end,
    status: 'success',
    parentId,
  }
}
const primary = task(
  'fix',
  '修复购物车优惠券计算错误，并补齐边界测试',
  '已将金额转换为整数分，最低应付金额限制为零。超额优惠和小数精度两项测试均通过，代码格式检查无报错。',
  steps,
  18426,
)
function brief(id, title, s, cmd, result) {
  return task(id, title, result, [step(1, 'command', title, s, s + 18, cmd, result)], 1260)
}
export const sessions = [
  session('cart', 'Storefront', '修复购物车优惠券计算错误', [
    brief('before', '先找出结算页负数金额的原因', -120, 'rg discount src/cart.ts', '抵扣金额没有上限。'),
    primary,
  ]),
  session(
    'edge',
    'Storefront',
    '核对优惠券边界条件',
    [brief('edge', '检查空购物车和超额优惠', 7, 'cat src/cart.ts', '优惠金额超过小计时应返回零。')],
    'cart',
  ),
  ...[
    ['Storefront', '优化商品卡片加载速度', 'npm run profile', '首屏加载耗时 840 ms'],
    ['Atlas', '排查地图定位偏移', 'npm test -- geo', '坐标转换测试通过'],
    ['Storefront', '检查结算页的无障碍标签', 'npm run audit:ui', '发现两个缺失的标签'],
    ['Orbit API', '验证订单接口分页', 'npm test -- pagination', '12 项测试通过'],
    ['Atlas', '分析离线缓存占用', 'du -sh tiles', '42 MB'],
    ['Orbit API', '生成接口变更摘要', 'git diff --stat', '3 个文件发生变化'],
  ].map(([p, t, c, r], i) => session('demo' + i, p, t, [brief('a', t, -86400 * (i + 1), c, r)])),
]

// A cross-session file history, and a same-name file in a different project.
for (const [i, project] of ['Storefront', 'Atlas'].entries()) {
  const at = -(i + 7) * 86400
  const patch = step(
    1,
    'file',
    '更新金额展示',
    at,
    at + 35,
    path,
    '补丁已应用',
    change(
      path,
      i === 0
        ? '@@ -12 +12 @@\n- return subtotal\n+ return subtotal - discount'
        : '@@ -6 +6 @@\n- const currency = "USD"\n+ const currency = "EUR"',
    ),
  )
  const turn = task('price', '更新商品金额计算与展示', '金额逻辑已更新。', [patch], 6400)
  sessions.push(session('price-' + i, project, '更新商品金额展示', [turn]))
}
for (const [i, name] of ['检查远程订单状态', '构建商品图片索引', '验证退款接口'].entries()) {
  const at = i === 0 ? 120 : i === 1 ? -7200 : -86400 * 10
  const command = step(
    1,
    i === 0 ? 'mcp' : 'command',
    name,
    at,
    at + 60,
    i === 0 ? '{"status":"pending"}' : i === 1 ? 'npm run index' : 'npm test -- refunds',
    '等待返回',
  )
  if (i === 0) command.name = 'orders.list'
  const work = task('queue', name, '', [command], 1200)
  if (i === 2) {
    command.status = work.status = 'error'
    command.output = 'Request timed out'
  } else {
    command.status = work.status = 'running'
    delete work.end
    delete command.end
    delete command.output
  }
  if (i !== 0) {
    delete work.tokens
    delete work.usage
  }
  const record = session('queue-' + i, i === 1 ? 'Storefront' : 'Orbit API', name, [work])
  record.status = work.status
  record.updated = work.end ?? command.start
  sessions.push(record)
}
for (const [i, s] of sessions.entries()) {
  if (i >= 2 && i % 2 === 0) for (const turn of s.turns) turn.model = 'gpt-5-mini'
}

// Separate review sessions vary activity over time without changing the main replay.
const reviews = [
  ['Orbit API', '检查订单创建时区', '核对订单日期格式', 'npm test -- timezone'],
  ['Atlas', '核对路由匹配', '列出重复路径', 'npm run routes'],
  ['Storefront', '首页响应时间复查', '汇总首屏资源', 'npm run profile'],
  ['Orbit API', '确认缓存过期策略', '检查过期时间', 'npm test -- expiry'],
  ['Atlas', '检查矢量瓦片构建', '核对索引完整性', 'npm run verify'],
]
for (const [i, [project, title, review, cmd]] of reviews.entries()) {
  const at = -[2, 3, 3, 6, 9][i] * 86400 - 3600 * (i + 1)
  const child = 'review-' + i
  const sub = step(1, 'agent', review, at, at + 66, review, '核对完成', { agentId: child })
  const check = step(1, 'command', review, at + 4, at + 45, cmd, '检查通过')
  const primary = task('review', title, '复查完成。', [sub], 2000 + i * 760)
  const secondary = task('verify', review, '验证通过。', [check], 920 + i * 320)
  secondary.model = 'gpt-5-mini'
  sessions.push(
    session('run-' + i, project, title, [primary]),
    session(child, project, review, [secondary], 'run-' + i),
  )
}

// Comparable tasks in two clients. No real directories are used by the demo.
for (const record of sessions) {
  if (!/^(demo[0-5]|price-1|run-4|review-4)$/.test(record.id)) continue
  record.source = 'claude'
  for (const turn of record.turns) {
    turn.model = 'claude-sonnet-4-5'
    Object.assign(turn.usage, { cacheWrite: 128, cacheWrite5m: 96, cacheWrite1h: 32 })
    delete turn.usage.reasoning
    for (const step of turn.steps) {
      step.name = { command: 'Bash', file: 'Edit', agent: 'Agent' }[step.category] ?? step.name
    }
    if (record.id === 'demo3') turn.costUsd = 0.0072
  }
}
Object.assign(primary, { measuredOutput: 918, outputMs: 20400, inferredOutput: 640, inferredMs: 16500 })
