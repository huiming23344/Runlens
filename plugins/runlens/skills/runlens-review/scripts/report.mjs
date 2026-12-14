import { markdown } from './markdown.mjs'
import { get } from 'node:http'
import { parseArgs } from 'node:util'

const count = (value) => Number.isSafeInteger(value) && value >= 0
const keys = [
  'sessions',
  'turns',
  'childTurns',
  'tokenTurns',
  'tokens',
  'calls',
  'errors',
  'retries',
  'inferred',
  'mcp',
  'web',
  'changes',
]

// A different local application could own the port. Never print its response,
// error messages, or any fields outside the fixed numeric report schema.
function counters(obj) {
  const result = {}
  for (const key of keys) {
    const value = obj[key]
    if (key === 'tokens' && obj.tokenTurns === 0 ? value !== null : !count(value)) throw Error()
    result[key] = value
  }
  const { sessions, turns, childTurns, tokenTurns, calls, errors, retries, mcp, web } = result
  if (Math.max(sessions, childTurns, tokenTurns) > turns || Math.max(errors, retries, mcp + web) > calls)
    throw Error()
  return result
}

function options() {
  const { values } = parseArgs({
    options: {
      local: { type: 'boolean' },
      markdown: { type: 'boolean' },
      days: { type: 'string', default: 'all' },
      port: { type: 'string', default: '4317' },
      agent: { type: 'string' },
    },
  })
  const { days, port, agent } = values
  if (agent !== undefined && !['codex', 'claude', 'all'].includes(agent)) throw Error()
  if (!['all', '1', '7', '30'].includes(days) || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw Error()
  return {
    source: values.local ? 'local' : 'demo',
    port: Number(port),
    days,
    agent,
    formatted: values.markdown,
  }
}

async function read({ source, port, days, agent, formatted }) {
  const scope = agent ? { agent } : {}
  const request = get({
    hostname: '127.0.0.1',
    port,
    path: '/api/summary?' + new URLSearchParams({ source, days, ...scope }),
    agent: false,
    signal: AbortSignal.timeout(5000),
  })
  const response = await new Promise((resolve, reject) => {
    request.once('error', reject)
    request.once('response', resolve)
  })
  try {
    if (response.statusCode === 409) return fail('服务模式不符，请核对所选数据源和端口。')
    if (response.statusCode === 422) return fail('未启用该来源，请检查本机 Runlens 的启动选项。')
    if (response.statusCode === 503) return fail('索引尚未就绪或读取失败，请在看板检查后重试。')
    if (response.statusCode !== 200 || !/^application\/json(?:;|$)/i.test(response.headers['content-type']))
      throw Error()
    const chunks = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > 4096) throw Error()
      chunks.push(chunk)
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (data.source !== source || data.days !== days || data.agent !== agent || !count(data.undated))
      throw Error()
    if (days === 'all' && data.previous !== null) throw Error()
    const report = {
      source,
      days,
      ...scope,
      undated: data.undated,
      current: counters(data.current),
      previous: days === 'all' ? null : counters(data.previous),
    }
    console.log(formatted ? markdown(report, port) : JSON.stringify(report))
  } finally {
    response.destroy()
  }
}

function fail(message) {
  process.exitCode = 1
  console.error(message)
}

let args
try {
  args = options()
} catch {
  fail(
    '用法：node report.mjs [--markdown] [--local] [--agent codex|claude|all] [--days 1|7|30|all] [--port 4317]',
  )
}
if (args) {
  await read(args).catch((error) => {
    if (error.code === 'EPERM' || error.code === 'EACCES')
      return fail('无法连接本机服务，请检查当前沙箱是否允许访问回环端口。')
    if (error.code === 'ECONNREFUSED')
      return fail('本机端口未连接，请检查 Runlens 服务是否已启动、端口是否正确。')
    fail('无法取得可信的汇总，请检查本机 Runlens 版本、服务、端口和回环访问权限。')
  })
}
