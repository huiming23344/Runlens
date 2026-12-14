import { useMemo, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  ChartNoAxesColumn,
  ChevronDown,
  CircleAlert,
  Copy,
  FileClock,
  Globe,
  Lightbulb,
  RefreshCcw,
  Search,
  Timer,
  Wrench,
} from 'lucide-react'
import { duration, categories } from './insightData'
import { groupActivity, failureRate, findings, type ToolGroup, type FileGroup } from './patternData'
import type { Activity, AnalysisProps, OpenActivity } from './activity'
import './patterns.css'

type Props = AnalysisProps & { view: 'tools' | 'files' | 'learn' }
type Groups = ReturnType<typeof groupActivity>
const date = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const stamp = (n: number) => (n ? date.format(n) : '日期未知')
const total = <T,>(items: T[], value: (item: T) => number) => items.reduce((n, i) => n + value(i), 0)
const entryKey = (row: Activity) => JSON.stringify([row.sessionId, row.turnId])

export default function Patterns({ rows, view, open }: Props) {
  const groups = useMemo(() => groupActivity(rows), [rows])
  return (
    <div className="pt-root">
      {view === 'tools' ? (
        <ToolList items={groups.tools} open={open} />
      ) : view === 'files' ? (
        <FileList items={groups.files} open={open} />
      ) : (
        <Lessons groups={groups} rows={rows} open={open} />
      )}
    </div>
  )
}

function SearchField({
  label,
  query,
  change,
}: {
  label: string
  query: string
  change: (q: string) => void
}) {
  return (
    <label className="pt-search">
      <Search size={15} />
      <input
        aria-label={label}
        type="search"
        placeholder={label}
        value={query}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}
function List<T>({
  items,
  render,
  limit = 15,
}: {
  items: T[]
  render: (item: T) => ReactNode
  limit?: number
}) {
  const [max, setMax] = useState(limit)
  if (!items.length) return <p className="pt-empty">没有匹配的记录，试试其他筛选条件。</p>
  return (
    <>
      {items.slice(0, max).map(render)}
      {max < items.length && (
        <button className="pt-more" onClick={() => setMax(max + limit)}>
          再看 {Math.min(limit, items.length - max)} 项 <ChevronDown size={14} />
        </button>
      )}
    </>
  )
}
function RowTitle({ row }: { row: Activity }) {
  const title = row.prompt || row.title || '未记录任务描述'
  return (
    <div className="pt-title">
      <small>
        {stamp(row.start)} · {row.project}
        {row.parentId ? ' · 子代理' : ''}
      </small>
      <strong title={title}>{title}</strong>
    </div>
  )
}
function Counters({ labels }: { labels: [string, number][] }) {
  return (
    <div className="pt-counters">
      {labels.map(([label, n]) => (
        <div key={label}>
          <small>{label}</small>
          <strong>{n.toLocaleString('zh-CN')}</strong>
        </div>
      ))}
    </div>
  )
}

const ordering = { count: '操作次数', errors: '失败次数', retries: '疑似重试', duration: '累计耗时' }
function ToolList({ items, open }: { items: ToolGroup[]; open: OpenActivity }) {
  const [query, search] = useState('')
  const [kind, setKind] = useState('')
  const [sort, order] = useState<keyof typeof ordering>('count')
  const matches = items
    .filter(
      (t) => (!kind || t.category === kind) && t.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b[sort] - a[sort])
  const max = matches[0]?.[sort]
  return (
    <>
      <Counters
        labels={[
          ['已记录操作', total(matches, (t) => t.count)],
          ['失败', total(matches, (t) => t.errors)],
          ['疑似重试', total(matches, (t) => t.retries)],
          ['另有推断', total(matches, (t) => t.inferred)],
        ]}
      />
      <section className="pt-panel">
        <h3>
          <Wrench size={18} />
          哪些工具经常用，哪些出错多？
        </h3>
        <p>失败率只计算结果明确的成功和失败。累计耗时可能重叠。MCP 与网页操作无法证明实际网络请求次数。</p>
        <div className="pt-controls">
          <SearchField label="按工具名称搜索" query={query} change={search} />
          <select aria-label="筛选工具类型" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">全部类型</option>
            {Object.entries(categories).map(([k, v]) => (
              <option key={k} value={k}>
                {v} ·{' '}
                {total(
                  items.filter((t) => t.category === k),
                  (t) => t.count,
                )}
              </option>
            ))}
          </select>
          <select
            aria-label="工具排名依据"
            value={sort}
            onChange={(e) => order(e.target.value as keyof typeof ordering)}
          >
            {Object.entries(ordering).map(([k, v]) => (
              <option key={k} value={k}>
                按{v}
              </option>
            ))}
          </select>
        </div>
        <List
          items={matches}
          render={(t) => <ToolRow key={t.key} tool={t} open={open} width={max ? (t[sort] * 100) / max : 0} />}
        />
      </section>
    </>
  )
}

function ToolRow({ tool: t, open, width }: { tool: ToolGroup; open: OpenActivity; width: number }) {
  const [expanded, expand] = useState(false)
  const [which, filter] = useState('all')
  const entries = t.entries.filter(
    ({ stat }) => which === 'all' || (which === 'error' ? stat.errors : stat.retries),
  )
  const label = t.category === 'message' ? '消息' : categories[t.category]
  return (
    <details className="pt-detail" data-category={t.category} onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>
        <div className="pt-head">
          <strong>{t.name}</strong>
          <small>
            {label} · {t.entries.length} 轮
          </small>
          <i>
            <b style={{ width: width + '%' }} />
          </i>
        </div>
        <div className="pt-counts">
          <div>
            <small>操作 / 推断</small>
            {t.count} / {t.inferred}
          </div>
          <div className={t.errors ? 'pt-error' : ''}>
            <small>失败 / 失败率</small>
            {t.errors} / {failureRate(t)}
          </div>
          <div>
            <small>疑似重试</small>
            {t.retries}
          </div>
          <div>
            <small>累计 · {t.measured} 次实测</small>
            {duration(t.measured ? t.duration : undefined)}
          </div>
        </div>
        <ChevronDown size={16} />
      </summary>
      {expanded && (
        <div className="pt-body">
          <p>
            结果明确 {t.success + t.errors} 次，其中成功 {t.success} 次，失败 {t.errors} 次。另有{' '}
            {t.count - t.success - t.errors} 次操作未计入失败率。
          </p>
          <div className="pt-filters">
            {Object.entries({ all: '全部轮次', error: '有失败', retry: '有疑似重试' }).map(([v, text]) => (
              <button key={v} aria-pressed={which === v} onClick={() => filter(v)}>
                {text}
              </button>
            ))}
          </div>
          <List
            items={entries}
            limit={6}
            render={({ row, stat }) => (
              <div className="pt-entry" key={entryKey(row)}>
                <RowTitle row={row} />
                <div className="pt-actions">
                  <button onClick={() => open(row, stat.first)}>
                    {stat.count ? '首项操作' : '推断来源'}
                    <ArrowUpRight size={13} />
                  </button>
                  {stat.failed && (
                    <button onClick={() => open(row, stat.failed)}>
                      首个失败
                      <ArrowUpRight size={13} />
                    </button>
                  )}
                  {stat.retry && (
                    <button onClick={() => open(row, stat.retry)}>
                      疑似重试
                      <ArrowUpRight size={13} />
                    </button>
                  )}
                </div>
              </div>
            )}
          />
        </div>
      )}
    </details>
  )
}
function FileList({ items, open }: { items: FileGroup[]; open: OpenActivity }) {
  const [query, search] = useState('')
  const [mode, setMode] = useState('')
  const files = items.filter(
    (f) =>
      (!mode || (mode === 'sessions' ? f.sessions.size > 1 : f.changes > 1)) &&
      (f.project + ' ' + f.path).toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <Counters
        labels={[
          ['涉及文件', files.length],
          ['成功改动', total(files, (f) => f.changes)],
          ['多次修改', files.filter((f) => f.changes > 1).length],
          ['跨会话文件', files.filter((f) => f.sessions.size > 1).length],
        ]}
      />
      <section className="pt-panel">
        <h3>
          <FileClock size={18} />
          哪些文件在反复修改？
        </h3>
        <p>按项目和路径归类，统计成功的文件操作。同一步的同一文件只算一次。命令直接写入可能没有记录。</p>
        <div className="pt-controls">
          <SearchField label="搜索项目或文件路径" query={query} change={search} />
          <select aria-label="筛选文件历史" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="">全部文件</option>
            <option value="repeat">多次修改</option>
            <option value="sessions">跨会话修改</option>
          </select>
        </div>
        <List
          items={files}
          render={(f) => (
            <FileRow key={f.key} file={f} open={open} width={(100 * f.changes) / files[0].changes} />
          )}
        />
      </section>
    </>
  )
}
function FileRow({ file: f, open, width }: { file: FileGroup; open: OpenActivity; width: number }) {
  const [expanded, expand] = useState(false)
  return (
    <details className="pt-detail" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>
        <div className="pt-head">
          <strong>{f.path}</strong>
          <small>{f.project}</small>
          <i>
            <b style={{ width: width + '%', background: '#119984' }} />
          </i>
        </div>
        <div className="pt-counts pt-file">
          <div>
            <small>成功改动</small>
            {f.changes} 次
          </div>
          <div>
            <small>会话 / 轮次</small>
            {f.sessions.size} / {f.entries.length}
          </div>
          <div>
            <small>最近一轮</small>
            {stamp(f.entries[0].row.start)}
          </div>
        </div>
        <ChevronDown size={16} />
      </summary>
      {expanded && (
        <div className="pt-body">
          <p>按轮次开始时间从新到旧排列。点击轮内编号查看该次步骤和已记录的 Diff。</p>
          <List
            items={f.entries}
            limit={6}
            render={({ row, stat }) => (
              <div key={entryKey(row)} className="pt-entry">
                <RowTitle row={row} />
                <div className="pt-actions">
                  <List
                    items={stat.ids.map((id, i) => ({ id, i }))}
                    limit={6}
                    render={({ id, i }) => (
                      <button key={id} onClick={() => open(row, id)}>
                        第 {i + 1} 次<ArrowUpRight size={13} />
                      </button>
                    )}
                  />
                </div>
              </div>
            )}
          />
        </div>
      )}
    </details>
  )
}
const icons = {
  failure: CircleAlert,
  edits: FileClock,
  wait: Timer,
  services: Globe,
  delegation: RefreshCcw,
  review: Lightbulb,
}
function Lessons({ groups, rows, open }: { groups: Groups; rows: Activity[]; open: OpenActivity }) {
  const cards = useMemo(() => findings(rows, groups), [rows, groups])
  return (
    <section className="pt-panel">
      <h3>
        <ChartNoAxesColumn size={18} />从 {rows.length.toLocaleString()} 轮任务中学习
      </h3>
      <p>以下观察来自当前筛选范围的本地统计。点开代表性证据核对细节，再挑选适合下一次任务的提问方式。</p>
      {cards.map((card) => {
        const Icon = icons[card.kind]
        return (
          <article className="pt-card" key={card.kind}>
            <span className={'pt-icon pt-' + card.kind}>
              <Icon size={18} />
            </span>
            <div>
              <h3>{card.title}</h3>
              <p>{card.fact}</p>
              <div className="pt-proofs">
                {card.evidence.map(({ row, id, label }, i) => (
                  <button key={i} onClick={() => open(row, id)} title={row.prompt || row.title}>
                    <span>
                      {label} · {row.prompt || row.title || stamp(row.start)}
                    </span>
                    <ArrowUpRight size={13} />
                  </button>
                ))}
              </div>
              <Prompt text={card.suggestion} />
            </div>
          </article>
        )
      })}
    </section>
  )
}
function Prompt({ text }: { text: string }) {
  const [state, show] = useState('复制建议')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      show('已复制')
    } catch {
      show('请手动复制')
    }
    setTimeout(() => show('复制建议'), 2000)
  }
  return (
    <div className="pt-prompt">
      <div>
        <strong>下次可以这样说</strong>
        {text}
      </div>
      <button aria-live="polite" onClick={copy}>
        <Copy size={13} />
        {state}
      </button>
    </div>
  )
}
