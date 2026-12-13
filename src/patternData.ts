import type { Activity, FileStat, ToolStat } from './activity.ts'

type Entry<T> = { row: Activity; stat: T }
type Group<T> = { key: string; entries: Entry<T>[] }
export type ToolGroup = Group<ToolStat> &
  Pick<
    ToolStat,
    'name' | 'category' | 'count' | 'inferred' | 'errors' | 'retries' | 'success' | 'duration' | 'measured'
  >
export type FileGroup = Group<FileStat> & {
  path: string
  project: string
  changes: number
  sessions: Set<string>
}

export function groupActivity(rows: Activity[]) {
  const tools = new Map<string, ToolGroup>()
  const files = new Map<string, FileGroup>()
  const projects = new Map<string, Set<string>>()
  for (const row of rows) {
    const ids = projects.get(row.project) ?? new Set<string>()
    ids.add(row.projectId)
    projects.set(row.project, ids)
  }
  for (const row of [...rows].sort((a, b) => b.start - a.start)) {
    for (const stat of row.tools) {
      if (stat.category === 'message') continue
      const key = JSON.stringify([stat.category, stat.name])
      const group: ToolGroup = tools.get(key) ?? {
        key,
        category: stat.category,
        name: stat.name,
        count: 0,
        inferred: 0,
        errors: 0,
        retries: 0,
        success: 0,
        duration: 0,
        measured: 0,
        entries: [],
      }
      for (const k of ['count', 'inferred', 'errors', 'retries', 'success', 'duration', 'measured'] as const)
        group[k] += stat[k]
      group.entries.push({ row, stat })
      tools.set(key, group)
    }
    for (const stat of row.files) {
      const key = JSON.stringify([row.projectId || row.project, stat.path])
      const project =
        (projects.get(row.project)?.size ?? 0) > 1 ? row.project + ' · ' + row.projectId : row.project
      const file: FileGroup = files.get(key) ?? {
        key,
        path: stat.path,
        project,
        changes: 0,
        entries: [],
        sessions: new Set(),
      }
      file.sessions.add(row.sessionId)
      file.changes += stat.changes
      file.entries.push({ row, stat })
      files.set(key, file)
    }
  }
  return {
    tools: [...tools.values()].sort((a, b) => b.count - a.count || b.inferred - a.inferred),
    files: [...files.values()].sort((a, b) => b.changes - a.changes || b.sessions.size - a.sessions.size),
  }
}

export function failureRate(tool: ToolGroup) {
  const known = tool.errors + tool.success
  return known
    ? ((100 * tool.errors) / known).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + '%'
    : '未知'
}
type Proof = { row: Activity; id?: string; label: string }
type Finding = {
  kind: 'failure' | 'edits' | 'wait' | 'services' | 'delegation' | 'review'
  title: string
  fact: string
  suggestion: string
  evidence: Proof[]
}

export function findings(rows: Activity[], { tools, files }: ReturnType<typeof groupActivity>): Finding[] {
  const cards: Finding[] = []
  const failures = tools.filter((t) => t.errors).sort((a, b) => b.errors - a.errors)[0]
  if (failures) {
    const affected = failures.entries.filter(({ stat }) => stat.errors)
    const proof: Proof[] = []
    for (const { row, stat } of affected.slice(0, 3)) {
      if (stat.failed) proof.push({ row, id: stat.failed, label: '失败记录' })
      if (stat.retry) proof.push({ row, id: stat.retry, label: '疑似重试' })
    }
    if (proof.length)
      cards.push({
        kind: 'failure',
        title: '先看失败次数最多的工具',
        fact:
          failures.name +
          ' 在 ' +
          affected.length +
          ' 轮里共失败 ' +
          failures.errors +
          ' 次。同一工具在 ' +
          (failures.success + failures.errors) +
          ' 次结果明确的操作中，失败率为 ' +
          failureRate(failures) +
          '。非零退出码可能来自预期的测试失败，请核对输出。',
        suggestion:
          '每次失败后先说明哪项预期没有满足。如果需要再试，请指出改变了什么，并用相同的检查验证结果。',
        evidence: proof,
      })
  }
  const file = files[0]
  if (file?.changes > 1) {
    const { row: last, stat: end } = file.entries[0]
    const { row: first, stat: start } = file.entries.at(-1)!
    cards.push({
      kind: 'edits',
      title: '检查反复修改的文件',
      fact:
        file.project +
        ' 的 ' +
        file.path +
        ' 在 ' +
        file.sessions.size +
        ' 个会话、' +
        file.entries.length +
        ' 轮中有 ' +
        file.changes +
        ' 次成功改动。对照首尾补丁，区分逐步实现和返工。',
      suggestion:
        '开始前列出验收条件。每次改动后说明它解决了哪一项，并附验证结果。再次修改同一文件时，说明为什么还要改。',
      evidence: [
        { row: first, id: start.ids[0], label: '最早轮首改' },
        { row: last, id: end.last, label: '最近轮末改' },
      ],
    })
  }
  const timed = rows.filter((r) => r.start > 0 && r.end !== undefined && r.end >= r.start)
  if (timed.length > 1) {
    const ranked = timed.map((row) => ({ row, ms: row.end! - row.start })).sort((a, b) => b.ms - a.ms)
    const middle = Math.floor(ranked.length / 2)
    const median = (ranked[middle].ms + ranked[ranked.length - 1 - middle].ms) / 2
    if (ranked[0].ms > median)
      cards.push({
        kind: 'wait',
        title: '查找等待时间较长的环节',
        fact:
          '有 ' +
          ranked.length +
          ' 轮记录了完整起止时间。最长一轮为 ' +
          (ranked[0].ms / 1000).toLocaleString('zh-CN') +
          ' 秒，中位数为 ' +
          (median / 1000).toLocaleString('zh-CN') +
          ' 秒。任务难度和等待外部服务都可能影响时长。',
        suggestion: '先做最小范围的验证。长时间等待时，请说清在等待什么，以及还能完成哪些互不依赖的检查。',
        evidence: [
          { row: ranked[0].row, label: '最长一轮' },
          { row: ranked[middle].row, label: '中位附近' },
        ],
      })
  }
  const external = rows
    .map((row) => ({
      row,
      services: row.tools.filter((t) => t.count && (t.category === 'web' || t.category === 'mcp')),
    }))
    .filter((x) => x.services.length)
  if (external.length) {
    const count = external.reduce((n, x) => n + x.services.reduce((m, s) => m + s.count, 0), 0)
    cards.push({
      kind: 'services',
      title: '检查资料来源和工具结果',
      fact:
        external.length +
        ' 轮包含 ' +
        count +
        ' 次网页或 MCP 操作。MCP 也能在本机运行，操作数无法说明实际请求次数。',
      suggestion: '请列出每条重要结论的依据。外部资料附链接，本地检查附关键结果，无法核实的内容单独标明。',
      evidence: external.slice(0, 3).map(({ row, services }) => ({
        row,
        id: services[0].first,
        label: services[0].category === 'web' ? '网页操作' : 'MCP 操作',
      })),
    })
  }
  const delegated = rows.filter((r) => r.parentId)
  if (delegated.length)
    cards.push({
      kind: 'delegation',
      title: '回看委派任务的交付条件',
      fact:
        new Set(delegated.map((r) => r.sessionId)).size +
        ' 个子会话包含 ' +
        delegated.length +
        ' 轮任务。查看子代理收到的任务与最终答复，检查主任务能否直接使用这些结果。',
      suggestion: '请为每个子代理列出独立目标、允许改动的范围和验收标准。汇总时注明哪些结果已独立复核。',
      evidence: delegated.slice(0, 3).map((row) => ({ row, label: '子任务' })),
    })
  if (!cards.length && rows.length)
    cards.push({
      kind: 'review',
      title: '从任务和答复开始',
      fact: '这组记录不足以判断重复改动或失败模式。挑一轮任务核对结果，看最初的目标能否逐项验收。',
      suggestion: '请先用一句话复述我的目标，列出可验证的完成条件。完成时逐项报告结果和遗留问题。',
      evidence: rows.slice(0, 2).map((row) => ({ row, label: '任务回放' })),
    })
  return cards
}
