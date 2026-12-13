import type { Change, Step } from './types.ts'

export function diffLines(diff: string) {
  const rows = diff.replace(/\r\n/g, '\n').split('\n')
  if (!rows.at(-1)) rows.pop()
  let inHunk = false
  return rows.map((text, index) => {
    if (text.startsWith('@@')) inHunk = true
    if (text.startsWith('diff --git ')) inHunk = false
    const header =
      !inHunk &&
      ((text.startsWith('--- ') && rows[index + 1]?.startsWith('+++ ')) ||
        (text.startsWith('+++ ') && rows[index - 1]?.startsWith('--- ')))
    const type =
      header || text.startsWith('@@') || text.startsWith('*** ')
        ? 'meta'
        : text.startsWith('+')
          ? 'add'
          : text.startsWith('-')
            ? 'del'
            : 'context'
    return { text, type }
  })
}

type Revision = { step: Step; changes: Change[] }
export type History = { path: string; versions: Revision[]; successes: number }

export function histories(steps: Step[]) {
  const files = new Map<string, History>()
  for (const step of steps) {
    for (const change of step.changes ?? []) {
      const file: History = files.get(change.path) ?? { path: change.path, versions: [], successes: 0 }
      const last = file.versions.at(-1)
      if (last?.step === step) last.changes.push(change)
      else {
        file.versions.push({ step, changes: [change] })
        if (step.status === 'success' && !step.inferred) file.successes++
      }
      files.set(change.path, file)
    }
  }
  return [...files.values()].sort(
    (a, b) => b.successes - a.successes || b.versions.length - a.versions.length,
  )
}

export const categories = {
  command: '命令',
  file: '文件',
  mcp: 'MCP',
  web: '网页',
  agent: '代理',
  other: '其他',
} as const
export type Category = keyof typeof categories
export type Operation = Step & { category: Category }
export function operations(steps: Step[]) {
  return steps.filter((s): s is Operation => s.category !== 'message')
}

export function groupedTools(ops: Operation[]) {
  const tools = new Map<string, Operation[]>()
  for (const step of ops) {
    const key = step.category + '/' + step.name
    const list = tools.get(key) ?? []
    list.push(step)
    tools.set(key, list)
  }
  return [...tools.values()].sort((a, b) => b.length - a.length)
}

export function elapsed(step: Step) {
  return step.inferred || step.end === undefined || step.end < step.start ? undefined : step.end - step.start
}

export function duration(ms?: number) {
  if (ms === undefined) return '未知'
  if (ms < 1000) return ms + ' ms'
  if (ms < 60000) return +(ms / 1000).toFixed(1) + ' 秒'
  return Math.floor(ms / 60000) + ' 分 ' + Math.floor((ms % 60000) / 1000) + ' 秒'
}

// Inferred children share an exec time range and cannot prove overlap.
export function overlap(ops: Operation[]) {
  const sorted = ops.filter((s) => (elapsed(s) ?? 0) > 0).sort((a, b) => a.start - b.start)
  const active: Operation[] = []
  let pair: Step[] = []
  for (const s of sorted) {
    for (let i = active.length - 1; i >= 0; i--) if (active[i].end! <= s.start) active.splice(i, 1)
    active.push(s)
    if (active.length === 3) return active
    if (active.length === 2) pair = [...active]
  }
  return pair
}

export type Observation = {
  kind: 'retry' | 'failure' | 'revision' | 'overlap' | 'slow' | 'external' | 'agent' | 'message'
  heading: string
  text: string
  suggestion: string
  evidence: Step[]
}
export function observations(steps: Step[]): Observation[] {
  const ops = operations(steps)
  const items: Observation[] = []
  const byId = new Map(ops.map((s) => [s.id, s]))
  const retry = ops.find(
    (s) =>
      s.retryOf && !s.inferred && byId.get(s.retryOf)?.status === 'error' && !byId.get(s.retryOf)?.inferred,
  )
  const errors = ops.filter((s) => s.status === 'error' && !s.inferred)
  if (retry) {
    const first = byId.get(retry.retryOf!)!
    const between = ops.filter(
      (s) =>
        s.changes?.length &&
        s.status === 'success' &&
        !s.inferred &&
        first.end !== undefined &&
        s.start >= first.end &&
        s.end !== undefined &&
        s.end <= retry.start,
    )
    const edits = between.length
      ? '两次之间有 ' + between.length + ' 次文件操作成功。可对照补丁和操作输出，判断修改是否有效。'
      : '请对照两次输出，确认重试条件有何变化。'
    items.push({
      kind: 'retry',
      heading: '疑似重试' + (retry.status === 'success' && !retry.inferred ? '，后一次成功' : ''),
      text: '同一个工具（' + first.name + '）失败后，又用相同的输入执行了一次。' + edits,
      suggestion: '遇到报错时，先解释失败原因和准备改变的条件，再重试并对照两次结果。',
      evidence: [first, ...between, retry],
    })
  }
  const others = errors.filter((s) => s.id !== retry?.retryOf && s !== retry)
  if (others.length)
    items.push({
      kind: 'failure',
      heading: others.length + ' 次操作报错' + (retry ? '（重试记录之外）' : ''),
      text:
        '先检查 ' +
        others[0].name +
        ' 的返回内容。单步失败不能说明整轮任务失败，测试或搜索也可能返回非零退出码。',
      suggestion: '请区分预期内的检查失败和真正的阻塞，并在最后列出尚未解决的问题。',
      evidence: others,
    })
  const file = histories(steps)[0]
  if (file?.successes > 1)
    items.push({
      kind: 'revision',
      heading: (file.path.split('/').pop() || file.path) + ' 改了 ' + file.successes + ' 次',
      text: '多次保存可能是分步实现，也可能是返工。对照每次改动和中间的验证结果，可以分清是哪一种。',
      suggestion: '动手前列出验收条件，每完成一个独立改动就验证，并说明为什么需要再次修改。',
      evidence: file.versions.map((v) => v.step).filter((s) => s.status === 'success' && !s.inferred),
    })
  const agents = ops.filter((s) => s.agentId && !s.inferred)
  if (agents.length)
    items.push({
      kind: 'agent',
      heading: '有子代理关联记录',
      text: '子代理可以独立处理部分任务。打开关联会话，检查它收到的目标和交回的结果。',
      suggestion: '请为每个子代理写清任务边界、可改动的文件和验收方式，最后由主代理汇总。',
      evidence: agents,
    })
  const concurrent = overlap(ops)
  if (concurrent.length)
    items.push({
      kind: 'overlap',
      heading: '有多项操作在同一时间进行',
      text: '这些操作的起止时间有重叠。等待返回也会形成重叠，单靠这些时间无法判断节省了多久。',
      suggestion: '把互不依赖的读取和检查并行处理，修改同一文件的步骤按顺序执行。',
      evidence: concurrent,
    })
  const timed = ops.filter((s) => elapsed(s) !== undefined)
  const slowest = timed.reduce<Operation | undefined>(
    (longest, s) => (!longest || elapsed(s)! > elapsed(longest)! ? s : longest),
    undefined,
  )
  if (slowest)
    items.push({
      kind: 'slow',
      heading: slowest.name + ' 用了 ' + duration(elapsed(slowest)),
      text:
        '这是 ' + timed.length + ' 项有起止时间的操作中耗时最长的一项。耗时包含等待，不能直接当作计算时间。',
      suggestion: '先跑范围最小的验证，再按结果决定是否扩大检查范围。遇到长时间等待时说明进度。',
      evidence: [slowest],
    })
  const external = ops.filter((s) => s.category === 'mcp' || s.category === 'web')
  if (external.length)
    items.push({
      kind: 'external',
      heading:
        '网页和 MCP 工具共 ' +
        external.length +
        ' 项' +
        (external.some((s) => s.inferred) ? '（含推断）' : ''),
      text: 'MCP 让代理调用其他服务提供的工具，也可在本机执行。这些记录无法证明发出了多少次网络请求。',
      suggestion: '引用外部信息时列出来源和关键证据，并说明哪些结论尚未验证。',
      evidence: external,
    })
  if (!items.length && steps.length)
    items.push({
      kind: 'message',
      heading: '先核对任务与输出',
      text: '现有记录不足以判断耗时或重试情况。可以从最近一条记录开始核对。',
      suggestion: '完成后逐项说明验证方法、结果和未确认的部分。',
      evidence: steps.slice(-1),
    })
  return items
}
