import { useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  FileCode2,
  FileDiff,
  GitFork,
  Globe,
  Lightbulb,
  Puzzle,
  RotateCcw,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react'
import type { Step, Turn } from './types'
import {
  categories,
  diffLines,
  duration,
  elapsed,
  groupedTools,
  histories,
  observations,
  operations,
} from './insightData'
import type { Category, History, Operation } from './insightData'
import './insights.css'

type Props = {
  turn: Turn
  view: 'learn' | 'files' | 'tools'
  onSelect: (id: string) => void
  onAgent: (id: string) => void
}
type Context = Omit<Props, 'view'> & { numbers: Map<Step, number> }
const status = { success: '成功', error: '失败', running: '进行中', aborted: '已中止', unknown: '结果未知' }
const icons = { command: Terminal, file: FileCode2, mcp: Puzzle, web: Globe, agent: Bot, other: Wrench }
const kinds = {
  retry: RotateCcw,
  failure: AlertCircle,
  revision: FileDiff,
  overlap: GitFork,
  slow: Clock3,
  external: Globe,
  agent: Bot,
  message: Lightbulb,
}

export default function Insights({ turn, view, onSelect, onAgent }: Props) {
  const sorted = useMemo(
    () => ({ ...turn, steps: [...turn.steps].sort((a, b) => a.start - b.start) }),
    [turn],
  )
  const numbers = useMemo(() => new Map(sorted.steps.map((s, i) => [s, i + 1])), [sorted.steps])
  const Panel = view === 'learn' ? Learn : view === 'files' ? Files : Tools
  return (
    <div className="ins-root">
      <Panel key={turn.id + turn.start} turn={sorted} {...{ numbers, onSelect, onAgent }} />
    </div>
  )
}

function Empty({ children }: { children: string }) {
  return (
    <div className="ins-empty">
      <Search size={24} />
      {children}
    </div>
  )
}

function Evidence({ steps, ctx }: { steps: Step[]; ctx: Context }) {
  const [more, setMore] = useState(3)
  return (
    <div className="ins-row">
      {steps.slice(0, more).map((s) => (
        <button
          className="ins-link"
          data-outcome={s.inferred ? 'inferred' : s.status}
          key={s.id}
          title={s.title}
          onClick={() => ctx.onSelect(s.id)}
        >
          <span>
            #{ctx.numbers.get(s)} {s.name} · {s.inferred ? '推断' : status[s.status]}
          </span>
          <ArrowUpRight size={13} />
        </button>
      ))}
      {more < steps.length && (
        <button className="ins-muted" onClick={() => setMore(more + 12)}>
          另有 {steps.length - more} 项
        </button>
      )}
    </div>
  )
}

function CopyPrompt({ value }: { value: string }) {
  const [state, setState] = useState('复制建议')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setState('已复制')
    } catch {
      setState('请手动选择文字复制')
    }
    setTimeout(() => setState('复制建议'), 2300)
  }
  return (
    <button className="ins-copy" onClick={copy} aria-live="polite">
      {state === '已复制' ? <Check size={13} /> : <Copy size={13} />}
      {state}
    </button>
  )
}

function Learn(ctx: Context) {
  const items = useMemo(() => observations(ctx.turn.steps), [ctx.turn.steps])
  if (!items.length) return <Empty>还没有可复盘的步骤。等待日志记录操作或回复。</Empty>
  return (
    <div className="ins-learn">
      <div className="ins-intro">
        <h3>从这轮任务中学习</h3>
        <p>根据本轮日志在本机生成。点击步骤编号查看证据，按需复制建议到下一轮提问。</p>
      </div>
      {items.map((item) => {
        const Icon = kinds[item.kind]
        const child = item.kind === 'agent' && item.evidence[0].agentId
        return (
          <article className={'ins-lesson ins-' + item.kind} key={item.kind}>
            <span className="ins-icon">
              <Icon size={18} />
            </span>
            <div>
              <h3>{item.heading}</h3>
              <p>{item.text}</p>
              <Evidence steps={item.evidence} ctx={ctx} />
              {child && (
                <button className="ins-link" onClick={() => ctx.onAgent(child)}>
                  打开子会话 <ArrowUpRight size={14} />
                </button>
              )}
              <div className="ins-tip">
                <div>
                  <strong>下次可以这样说</strong>
                  {item.suggestion}
                </div>
                <CopyPrompt value={item.suggestion} />
              </div>
            </div>
          </article>
        )
      })}
    </div>
  )
}

function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string
  onChange: (s: string) => void
  label: string
}) {
  return (
    <label className="ins-search">
      <Search size={15} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </label>
  )
}

function Diff({ diff }: { diff: string }) {
  const lines = useMemo(() => diffLines(diff), [diff])
  const [page, setPage] = useState(0)
  const [wrap, setWrap] = useState(false)
  const count = 180
  const start = page * count
  const plus = lines.filter((l) => l.type === 'add').length
  const minus = lines.filter((l) => l.type === 'del').length
  return (
    <div className="ins-diff">
      <div className="ins-dhead">
        <strong>Diff</strong>
        <b className="ins-plus">+{plus}</b>
        <b className="ins-minus">−{minus}</b>
        <button className="ins-muted" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          自动换行
        </button>
        {lines.length > count && (
          <div className="ins-pages">
            <button disabled={!page} aria-label="上一页差异" onClick={() => setPage(page - 1)}>
              <ChevronLeft size={15} />
            </button>
            {page + 1} / {Math.ceil(lines.length / count)}
            <button
              disabled={start + count >= lines.length}
              aria-label="下一页差异"
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}
      </div>
      <div className="ins-scroll" tabIndex={0} role="region" aria-label="补丁内容" key={page}>
        <div className={wrap ? 'ins-wrap' : 'ins-pre'}>
          {lines.slice(start, start + count).map((l, i) => (
            <div className={'ins-code ins-' + l.type} key={i}>
              <span aria-hidden="true">{i + 1 + start}</span>
              <code>{l.text || ' '}</code>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function Versions({ file, ctx }: { file: History; ctx: Context }) {
  const [chosen, setChosen] = useState<string>()
  const index = Math.max(
    0,
    file.versions.findIndex((v) => v.step.id === chosen),
  )
  const { step, changes } = file.versions[index]
  return (
    <section className="ins-versions">
      <h3>{file.path}</h3>
      <div className="ins-row">
        <select aria-label="选择改动记录" value={step.id} onChange={(e) => setChosen(e.currentTarget.value)}>
          {file.versions.map((v, i) => (
            <option value={v.step.id} key={v.step.id}>
              第 {i + 1} / {file.versions.length} 次 · {v.step.inferred ? '推断' : status[v.step.status]}
            </option>
          ))}
        </select>
        <button className="ins-link" onClick={() => ctx.onSelect(step.id)}>
          步骤 #{ctx.numbers.get(step)}
          <ArrowUpRight size={14} />
        </button>
      </div>
      {(step.status !== 'success' || step.inferred) && <p>此操作未确认成功。这里展示的是计划改动。</p>}
      {changes.map((c, i) =>
        c.diff ? (
          <Diff key={step.id + '-' + i} diff={c.diff} />
        ) : (
          <p className="ins-note" key={i}>
            日志没有记录此次 Diff。可打开对应步骤查看原始操作。
          </p>
        ),
      )}
    </section>
  )
}

function Files(ctx: Context) {
  const files = useMemo(() => histories(ctx.turn.steps), [ctx.turn.steps])
  const [path, setPath] = useState<string>()
  const [query, setQuery] = useState('')
  const matches = files.filter((f) => f.path.toLowerCase().includes(query.trim().toLowerCase()))
  const current = matches.find((f) => f.path === path) ?? matches[0]
  if (!files.length) return <Empty>本轮没有可识别的文件改动记录。通过命令直接写入的内容可能没有 Diff。</Empty>
  return (
    <div className="ins-files">
      <div className="ins-sidebar">
        <h3>涉及 {files.length} 个文件</h3>
        <p>按成功改动次数排序。失败或推断的记录可查看，不计入成功次数。</p>
        <SearchBox label="搜索文件路径" value={query} onChange={setQuery} />
        <div className="ins-paths">
          {matches.map((f) => (
            <button key={f.path} aria-pressed={current === f} title={f.path} onClick={() => setPath(f.path)}>
              <FileCode2 size={15} />
              <span>{f.path}</span>
              <b>{f.successes} 次</b>
            </button>
          ))}
        </div>
      </div>
      {current ? <Versions key={current.path} file={current} ctx={ctx} /> : <Empty>没有匹配的文件</Empty>}
    </div>
  )
}

function ToolRow({ items, ctx }: { items: Operation[]; ctx: Context }) {
  const [limit, setLimit] = useState(30)
  const { category, name } = items[0]
  const Icon = icons[category]
  const failed = items.filter((s) => s.status === 'error' && !s.inferred).length
  const inferred = items.filter((s) => s.inferred).length
  return (
    <details className="ins-tool">
      <summary>
        <span className={'ins-icon ins-' + category}>
          <Icon size={16} />
        </span>
        <div>
          <h3 title={name}>{name}</h3>
          <small>
            {categories[category]}
            {failed ? ' · ' + failed + ' 次失败' : ''}
            {inferred ? ' · ' + inferred + ' 项推断' : ''}
          </small>
        </div>
        <strong>{items.length} 项</strong>
        <ChevronDown size={16} />
      </summary>
      <div className="ins-ops">
        {items.slice(0, limit).map((s) => (
          <button key={s.id} onClick={() => ctx.onSelect(s.id)}>
            <b>#{ctx.numbers.get(s)}</b>
            <span>{s.title || s.name}</span>
            <small>{duration(elapsed(s))}</small>
            <small className={'ins-state-' + s.status}>{s.inferred ? '推断' : status[s.status]}</small>
            <ArrowUpRight size={14} />
          </button>
        ))}
        {items.length > limit && <button onClick={() => setLimit(limit + 30)}>查看更多操作</button>}
      </div>
    </details>
  )
}

function Tools(ctx: Context) {
  const ops = useMemo(() => operations(ctx.turn.steps), [ctx.turn.steps])
  const [cat, setCat] = useState<Category>()
  const [query, setQuery] = useState('')
  const groups = groupedTools(
    ops.filter(
      (s) => (!cat || s.category === cat) && s.name.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )
  const counts = (Object.keys(categories) as Category[]).map((key) => ({
    key,
    count: ops.filter((s) => s.category === key).length,
  }))
  const inferred = ops.filter((s) => s.inferred).length
  const wrappers = new Set(ops.map((s) => s.group).filter(Boolean)).size
  if (!ops.length) return <Empty>本轮还没有工具操作。对话消息不计入统计。</Empty>
  return (
    <div className="ins-tools">
      <div className="ins-intro">
        <h3>
          共 {ops.length} 项工具操作{inferred ? '，其中 ' + inferred + ' 项为推断' : ''}
        </h3>
        <p>
          {wrappers ? '已按内部操作展开 ' + wrappers + ' 个调用组，外层不重复计算。' : ''}消息不计入统计。MCP
          工具可以在本机运行，网页工具一次也可能访问多个地址。实际网络请求数未知。
        </p>
        <div className="ins-bar" aria-hidden="true">
          {counts.map(
            ({ key, count }) =>
              count > 0 && <span key={key} className={'ins-' + key} style={{ flex: count }} />,
          )}
        </div>
        <div className="ins-row">
          <button aria-pressed={!cat} onClick={() => setCat(undefined)}>
            全部 {ops.length}
          </button>
          {counts.map(({ key, count }) => (
            <button
              key={key}
              disabled={!count}
              className={'ins-' + key}
              aria-pressed={cat === key}
              onClick={() => setCat(cat === key ? undefined : key)}
            >
              <i />
              {categories[key]} {count}
            </button>
          ))}
        </div>
      </div>
      <div className="ins-list">
        <div className="ins-list-title">
          <h3>{groups.length} 种工具</h3>
          <SearchBox label="搜索工具名称" value={query} onChange={setQuery} />
        </div>
        {groups.map((items) => (
          <ToolRow key={items[0].category + '/' + items[0].name} items={items} ctx={ctx} />
        ))}
        {!groups.length && <Empty>没有匹配的工具</Empty>}
      </div>
    </div>
  )
}
