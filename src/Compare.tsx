import { tokens, tokenTitle } from './tokens'
import { sourceName } from './sources'
import { useMemo, useState } from 'react'
import { ArrowLeftRight, ArrowUpRight, ChevronDown, Search, X } from 'lucide-react'
import type { Activity, AnalysisProps, OpenActivity } from './activity'
import { channelPair, sessionGroups, searchGroup, summarize, changesBetween, difference } from './compareData'
import './compare.css'

type Selection = { session: string; turn?: string }
type Side = 'A' | 'B'
type Totals = ReturnType<typeof summarize>

const role = (row: Activity) => (row.parentId ? '子代理' : '主会话')
const formatNumber = (n: number) => n.toLocaleString('zh-CN')
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const date = (row: Activity) => (row.start ? dateFormat.format(row.start) : '时间未知')
const duration = (n: number) =>
  n < 1000
    ? n + ' ms'
    : n < 60000
      ? +(n / 1000).toFixed(2) + ' 秒'
      : formatNumber(Math.floor(n / 60000)) + ' 分 ' + Math.floor((n % 60000) / 1000) + ' 秒'
function signed(n: number | undefined, time = false) {
  if (n === undefined) return '—'
  if (!n) return '持平'
  return (n > 0 ? '+' : '−') + (time ? duration(Math.abs(n)) : formatNumber(Math.abs(n)))
}
const category: Record<string, string> = {
  mcp: 'MCP',
  command: '命令',
  web: '网页',
  agent: '代理',
  file: '文件',
  other: '其他',
}

function Picker({
  side,
  group,
  groups,
  scope,
  choose,
  open,
}: {
  side: Side
  group: Activity[]
  groups: Activity[][]
  scope: Activity[]
  choose: (s: Selection) => void
  open: OpenActivity
}) {
  const [query, setQuery] = useState<string | null>(null)
  const session = group[0]
  const selected = scope[0]
  const sameName = groups.some(
    ([other]) => other.project === session.project && other.projectId !== session.projectId,
  )
  const project = sameName ? session.project + ' · ' + session.projectId.slice(0, 6) : session.project
  const models = [...new Set(scope.map((r) => r.model || '模型未知'))].join('、')
  const matches = groups.filter((g) => searchGroup(g, query ?? ''))
  return (
    <div className={'cmp-card cmp-' + side}>
      <div className="cmp-head">
        <b>{side}</b>
        <strong title={project}>{project}</strong>
        <span>{role(session)}</span>
        <button
          aria-label={side + ' 搜索会话'}
          aria-expanded={query !== null}
          onClick={() => setQuery(query === null ? '' : null)}
        >
          {query === null ? <Search size={16} /> : <X size={16} />}
        </button>
      </div>
      {query !== null && (
        <div className="cmp-search">
          <input
            autoFocus
            type="search"
            placeholder="来源、项目、标题、提问或模型"
            value={query}
            aria-label={side + ' 搜索关键词'}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery(null)
            }}
          />
          <span aria-live="polite">{matches.length} 项</span>
        </div>
      )}
      <label className="cmp-select">
        <select
          aria-label={side + ' 选择会话'}
          value={session.sessionId}
          onChange={(e) => {
            choose({ session: e.target.value })
            setQuery(null)
          }}
        >
          {!matches.includes(group) && <option value={session.sessionId}>当前 · {session.title}</option>}
          {matches.map(([row]) => (
            <option key={row.sessionId} value={row.sessionId}>
              {row.title || '未命名会话'} · {sourceName(row.source)} · {row.project} · {date(row)} ·{' '}
              {row.sessionId.slice(-6)}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </label>
      <label className="cmp-select">
        <select
          aria-label={side + ' 选择轮次'}
          value={scope === group ? '' : selected.turnId}
          onChange={(e) => choose({ session: session.sessionId, turn: e.target.value || undefined })}
        >
          <option value="">全部匹配轮次（{group.length}）</option>
          {group.map((r) => (
            <option key={r.turnId} value={r.turnId}>
              {date(r)} · {r.prompt || '未记录提问'}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </label>
      <div className="cmp-model">
        <span title={models}>
          <b className="source-name" data-source={session.source || 'codex'}>
            {sourceName(session.source)}
          </b>{' '}
          · {models}
        </span>
        <button onClick={() => open(selected)} aria-label={'打开 ' + side + ' 回放'}>
          {scope.length > 1 ? '回放最近一轮' : '打开回放'}
          <ArrowUpRight size={14} />
        </button>
      </div>
    </div>
  )
}

function Metric({
  title,
  left,
  right,
  time = false,
  usage = false,
}: {
  title: string
  left: number | Totals['tokens']
  right: number | Totals['tokens']
  time?: boolean
  usage?: boolean
}) {
  const values = [left, right].map((n) => (typeof n === 'number' ? { known: 1, size: 1, total: n } : n))
  const [a, b] = values
  const delta = difference(a, b)
  const max = Math.max(a.total, b.total, 1)
  return (
    <tr>
      <th scope="row">{title}</th>
      {values.map(({ total, size, known }, i) => (
        <td key={i} title={known && usage ? tokenTitle(total) : undefined}>
          {known ? (time ? duration(total) : usage ? tokens(total) : formatNumber(total)) : '未知'}
          {known > 0 && known < size && (
            <small>
              仅 {known}/{size} 轮
            </small>
          )}
          {delta !== undefined && (
            <div className="cmp-track" aria-hidden>
              <i style={{ width: (100 * total) / max + '%' }} />
            </div>
          )}
        </td>
      ))}
      <td title={usage ? tokenTitle(delta) : undefined}>
        {usage && delta ? (delta > 0 ? '+' : '') + tokens(delta) : signed(delta, time)}
      </td>
    </tr>
  )
}

function Breakdown({ a, b, open }: { a: Totals; b: Totals; open: OpenActivity }) {
  const [files, showFiles] = useState(false)
  const [limit, setLimit] = useState(10)
  const [diffOnly, filter] = useState(false)
  const firstA = a.files.values().next().value
  const firstB = b.files.values().next().value
  const collision =
    firstA && firstB && firstA.detail === firstB.detail && firstA.row.projectId !== firstB.row.projectId
  const changes = changesBetween(files ? a.files : a.tools, files ? b.files : b.tools)
  const visible = diffOnly
    ? changes.filter((c) => c.delta !== 0 || c.left?.errors !== c.right?.errors)
    : changes
  return (
    <div className="cmp-box">
      <div className="cmp-pills">
        <button
          aria-pressed={!files}
          onClick={() => {
            showFiles(false)
            setLimit(10)
          }}
        >
          工具调用
        </button>
        <button
          aria-pressed={files}
          onClick={() => {
            showFiles(true)
            setLimit(10)
          }}
        >
          文件改动
        </button>
        <label>
          <input type="checkbox" checked={diffOnly} onChange={(e) => filter(e.target.checked)} />
          只看差异
        </label>
      </div>
      <p>
        {files
          ? '按项目和路径区分文件。点击次数，查看对应会话最近一次成功改动。'
          : '点击次数查看调用示例，优先打开失败记录。失败次数计入调用总数。'}
      </p>
      {visible.length ? (
        <table className="cmp-breakdown" aria-label={files ? '文件改动对比' : '工具调用对比'}>
          <thead>
            <tr>
              <th>{files ? '文件' : '工具'}</th>
              <th>A</th>
              <th>B</th>
              <th>B − A</th>
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, limit).map(({ key, left, right, delta }) => {
              const entry = left ?? right!
              return (
                <tr key={key}>
                  <th scope="row">
                    {entry.label}
                    <small>
                      {files ? entry.detail : (category[entry.detail] ?? entry.detail)}
                      {files && collision ? ' · ' + entry.row.projectId.slice(0, 6) : ''}
                    </small>
                  </th>
                  {[left, right].map((point, i) => (
                    <td key={i}>
                      {point ? (
                        <button
                          onClick={() => open(point.row, point.step)}
                          aria-label={'打开 ' + (i ? 'B' : 'A') + ' 的 ' + point.label + ' 证据'}
                        >
                          {formatNumber(point.count)}
                          <ArrowUpRight size={13} />
                          {point.errors > 0 && <small>失败 {point.errors} 次</small>}
                        </button>
                      ) : (
                        0
                      )}
                    </td>
                  ))}
                  <td>{signed(delta)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <div className="cmp-empty">{diffOnly ? '当前没有数量差异' : '当前范围没有对应记录'}</div>
      )}
      {visible.length > limit && (
        <button className="cmp-more" onClick={() => setLimit(limit + 20)}>
          查看更多（剩余 {visible.length - limit} 项）
        </button>
      )}
    </div>
  )
}

function selectedGroup(groups: Activity[][], selection: Selection | undefined, fallback: Activity[]) {
  const group = groups.find(([row]) => row.sessionId === selection?.session) ?? fallback
  const turn = group.find((r) => r.sessionId === selection?.session && r.turnId === selection.turn)
  return {
    group,
    scope: turn ? [turn] : group,
    selection: { session: group[0].sessionId, turn: turn?.turnId },
  }
}

function Channel({ side, rows, open }: { side: Side; rows: Activity[]; open: OpenActivity }) {
  const recent = rows.reduce((a, b) => (a.start >= b.start ? a : b))
  const models = [
    ...new Set(rows.map((row) => (row.model === 'mixed' ? '混合模型' : row.model || '模型未知'))),
  ].join('、')
  return (
    <div className={'cmp-card cmp-' + side} data-source={recent.source || 'codex'}>
      <div className="cmp-head">
        <b>{side}</b>
        <strong>{sourceName(recent.source)}</strong>
        <span>
          {new Set(rows.map((row) => row.sessionId)).size} 个会话 · {rows.length} 轮
        </span>
      </div>
      <div className="cmp-model">
        <span title={models}>{models}</span>
        <button onClick={() => open(recent)} aria-label={'打开 ' + side + ' 最近一轮'}>
          回放最近一轮
          <ArrowUpRight size={14} />
        </button>
      </div>
    </div>
  )
}

export default function Compare({ rows, open }: AnalysisProps) {
  const [channels, switchMode] = useState(false)
  const [reversed, swap] = useState(false)
  const [leftChannel, rightChannel] = useMemo(() => channelPair(rows, reversed), [rows, reversed])
  const available = !!leftChannel.length && !!rightChannel.length
  const groups = useMemo(() => sessionGroups(rows), [rows])
  const [selection, set] = useState<{ A?: Selection; B?: Selection }>({})
  if (rows.length < 2) return <div className="cmp-empty">当前范围不足两轮，请放宽筛选条件后再对比。</div>
  const first = groups[0][0]
  const second =
    groups.slice(1).find(([r]) => r.projectId === first.projectId && !!r.parentId === !!first.parentId) ??
    groups[1] ??
    groups[0]
  const single = groups.length === 1
  const hasBoth = selection.A?.session === first.sessionId && selection.B?.session === first.sessionId
  const left = selectedGroup(
    groups,
    single && !hasBoth ? { session: first.sessionId, turn: groups[0][1].turnId } : selection.A,
    groups[0],
  )
  const right = selectedGroup(
    groups,
    single && !hasBoth ? { session: first.sessionId, turn: first.turnId } : selection.B,
    second,
  )
  const leftRows = channels ? leftChannel : left.scope
  const rightRows = channels ? rightChannel : right.scope
  const a = summarize(leftRows),
    b = summarize(rightRows)
  const same = !channels && left.group === right.group
  return (
    <section className="cmp" aria-label="双会话对比">
      <div className="cmp-intro">
        <div className="cmp-pills" role="group" aria-label="对比方式">
          <button aria-pressed={!channels} onClick={() => switchMode(false)}>
            按会话
          </button>
          <button aria-pressed={channels} onClick={() => switchMode(true)}>
            按来源
          </button>
        </div>
        <button onClick={() => (channels ? swap(!reversed) : set({ A: right.selection, B: left.selection }))}>
          <ArrowLeftRight size={15} />
          交换 A / B
        </button>
      </div>
      {channels && !available ? (
        <div className="cmp-empty">
          当前范围缺少另一来源的任务。请确认已配置 Codex 和 Claude Code，并放宽筛选条件。
        </div>
      ) : (
        <>
          <p>
            {channels
              ? '汇总筛选范围内各来源的任务。任务数量不同时，可参考每轮平均用量，并核对已知轮次。'
              : '只对比筛选范围内的轮次。可选两个会话，也可比较同一会话中的不同轮次。'}
          </p>
          {channels ? (
            <div className="cmp-cards">
              <Channel side="A" rows={leftRows} open={open} />
              <Channel side="B" rows={rightRows} open={open} />
            </div>
          ) : (
            <div className="cmp-cards">
              <Picker
                side="A"
                group={left.group}
                groups={groups}
                scope={left.scope}
                open={open}
                choose={(A) => set({ A, B: right.selection })}
              />
              <Picker
                side="B"
                group={right.group}
                groups={groups}
                scope={right.scope}
                open={open}
                choose={(B) => set({ B, A: left.selection })}
              />
            </div>
          )}
          {same && left.scope.some((r) => right.scope.includes(r)) && (
            <p role="status">两侧选择包含相同任务，请分别选择不同轮次以避免重叠。</p>
          )}
          <div className="cmp-box">
            <table aria-label="执行指标对比">
              <thead>
                <tr>
                  <th>执行指标</th>
                  <th>A</th>
                  <th>B</th>
                  <th>B − A</th>
                </tr>
              </thead>
              <tbody>
                {channels && <Metric title="会话" left={a.sessions} right={b.sessions} />}
                <Metric title="轮次" left={leftRows.length} right={rightRows.length} />
                {channels && <Metric title="子代理轮次" left={a.children} right={b.children} />}
                <Metric title="耗时合计" left={a.duration} right={b.duration} time />
                <Metric usage title="Token" left={a.tokens} right={b.tokens} />
                {channels && <Metric usage title="每轮平均 Token" left={a.meanTokens} right={b.meanTokens} />}
                <Metric usage title="输入 Token" left={a.input} right={b.input} />
                <Metric usage title="其中缓存命中" left={a.cached} right={b.cached} />
                <Metric usage title="其中缓存写入" left={a.cacheWrite} right={b.cacheWrite} />
                <Metric usage title="输出 Token" left={a.output} right={b.output} />
                <Metric usage title="其中推理" left={a.reasoning} right={b.reasoning} />
                <Metric title="工具调用" left={a.calls} right={b.calls} />
                <Metric title="失败调用" left={a.errors} right={b.errors} />
                <Metric title="疑似重试" left={a.retries} right={b.retries} />
                <Metric title="改动文件数" left={a.files.size} right={b.files.size} />
                <Metric title="改动次数" left={a.changes} right={b.changes} />
              </tbody>
            </table>
            <p>
              缓存命中与写入属于输入，推理属于输出。耗时为各轮时长之和，包含等待和重叠区间。数据不全时只显示已知小计，不计算差值。任务难度可能不同，无法仅凭差值判断效果。
            </p>
            {!!(a.inferred + b.inferred) && (
              <p>
                推断操作单列，未计入工具调用。A 有 {a.inferred} 项，B 有 {b.inferred} 项。
              </p>
            )}
          </div>
          <Breakdown a={a} b={b} open={open} />
        </>
      )}
    </section>
  )
}
