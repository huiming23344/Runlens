import { tokens, tokenLabel, tokenTitle } from './tokens'
import { useMemo, useState, useRef, type RefObject, type ReactNode } from 'react'
import { ArrowDown, ChevronRight, ArrowUpRight, Clock3, Coins, Layers3, Wrench, X } from 'lucide-react'
import type { Activity, AnalysisProps } from './activity'
import {
  amount,
  errors,
  intervals,
  sum,
  tokenFields,
  sourceGroups,
  weekdays,
  type Metric,
} from './overviewData'
import { sourceName } from './sources'
import { duration } from './insightData'
import './overview.css'

const metrics = { turns: '任务轮次', tokens: 'Token', errors: '工具失败' }
const dimensions = { project: '项目', model: '模型', role: '角色', source: '来源' }

type Dimension = keyof typeof dimensions
type Group = { key: string; name: string; tasks: Activity[] }
const numeric = new Intl.NumberFormat('zh-CN')
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const format = (n?: number) => (n === undefined ? '未知' : numeric.format(n))
const short = (n?: number) => (n !== undefined && n >= 10000 ? compact.format(n) : format(n))
const when = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const elapsed = (row: Activity) =>
  row.start && row.end !== undefined && row.end >= row.start ? row.end - row.start : undefined
function totals(rows: Activity[]) {
  const times = rows
    .map(elapsed)
    .filter((t) => t !== undefined)
    .sort((a, b) => a - b)
  const mid = Math.floor(times.length / 2)
  const median = times.length ? (times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2 : undefined
  let calls = 0,
    failed = 0,
    inferred = 0
  for (const row of rows)
    for (const tool of row.tools) {
      calls += tool.count
      failed += tool.errors
      inferred += tool.inferred
    }
  return {
    sessions: new Set(rows.map((r) => r.sessionId)).size,
    timed: times.length,
    median,
    calls,
    failed,
    inferred,
    tokens: sum(rows, (row) => row.tokens),
  }
}

function rank(rows: Activity[], metric: Metric, dimension: Dimension) {
  const groups = new Map<string, Group>()
  const names = new Set<string>()
  const duplicates = new Set<string>()
  for (const row of rows) {
    const name =
      dimension === 'role'
        ? row.parentId
          ? '子代理'
          : '主会话'
        : dimension === 'source'
          ? sourceName(row.source)
          : row[dimension] || '未知'
    const key =
      dimension === 'project' ? row.projectId || name : dimension === 'source' ? row.source || 'codex' : name
    let group = groups.get(key)
    if (!group) {
      if (names.has(name)) duplicates.add(name)
      names.add(name)
      group = { key, name, tasks: [] }
      groups.set(key, group)
    }
    group.tasks.push(row)
  }
  return [...groups.values()]
    .map((g) => ({
      ...g,
      name: duplicates.has(g.name) ? g.name + ' · ' + g.key.slice(0, 6) : g.name,
      value: amount(g.tasks, metric),
      coverage: g.tasks.filter((r) => r.tokens !== undefined).length,
    }))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || b.tasks.length - a.tasks.length)
}
function Switch<T extends string>({
  options,
  value,
  change,
  title,
}: {
  options: Record<T, string>
  value: T
  change: (key: T) => void
  title: string
}) {
  return (
    <div className="ov-switch" role="group" aria-label={title}>
      {(Object.keys(options) as T[]).map((key) => (
        <button key={key} aria-pressed={value === key} onClick={() => change(key)}>
          {options[key]}
        </button>
      ))}
    </div>
  )
}
function Tokens({
  rows,
  scope,
  target,
}: {
  rows: Activity[]
  scope: string
  target: RefObject<HTMLElement | null>
}) {
  const fields = tokenFields(rows)
  return (
    <section className="ov-card ov-usage" ref={target} tabIndex={-1} aria-label="Token 构成">
      <div className="ov-head">
        <h3>Token 构成</h3>
        <span className="ov-scope">
          {scope} · {format(rows.length)} 轮
        </span>
        <small>输入含缓存读取与写入，输出含推理。各项仅统计已知轮次。K 千 · M 百万 · B 十亿 · T 万亿。</small>
      </div>
      <div className="ov-fields">
        {fields.map((f) => (
          <div key={f.key} data-token={f.key}>
            <span>{f.label}</span>
            <b title={tokenTitle(f.value)}>{tokens(f.value)}</b>
            <small>
              {f.count} / {rows.length} 轮已知
            </small>
          </div>
        ))}
      </div>
    </section>
  )
}
function SourceRow({
  item,
  active,
  onSelect,
  model = false,
  jump,
}: {
  item: ReturnType<typeof sourceGroups>[number]
  active: boolean
  onSelect: () => void
  model?: boolean
  jump?: ReactNode
}) {
  const label = model ? item.key : sourceName(item.key)
  const n = item.tasks.length
  const rate = tokens(item.rate)
  return (
    <>
      <button
        className={'ov-source-row' + (model ? ' ov-model-row' : '')}
        data-source={model ? undefined : item.key}
        aria-pressed={active}
        onClick={onSelect}
      >
        <span title={label}>
          <ChevronRight size={15} />
          <b className={model ? undefined : 'source-name'} data-source={model ? undefined : item.key}>
            {label}
          </b>
        </span>
        <span data-title="任务轮次">{format(n)}</span>
        <span data-title="Token" title={tokenTitle(item.usage.value)}>
          {tokens(item.usage.value)}
          <small>
            {format(item.usage.count)} / {format(n)} 轮已知
          </small>
        </span>
        <span data-title="工具失败" className={item.failures ? 'ov-errors' : ''}>
          {format(item.failures)}
        </span>
        <span data-title="子代理轮次">{format(item.children)}</span>
        <span data-title="文件改动">{format(item.changes)}</span>
        <span
          data-title="输出 Token/s"
          title={'已知输出 ' + tokenLabel(item.output) + ' Token，合计请求耗时 ' + format(item.ms) + ' ms'}
        >
          {rate}
          <small>
            {format(item.measured)} / {format(n)} 轮可测
          </small>
        </span>
      </button>
      {jump}
    </>
  )
}

function SourceDetail({
  rows,
  open,
  range,
}: {
  rows: Activity[]
  open: AnalysisProps['open']
  range: string[]
}) {
  const target = useRef<HTMLElement>(null)
  const [selected, choose] = useState('')
  const [model, pick] = useState('')
  const groups = useMemo(() => sourceGroups(rows), [rows])
  const chosen = groups.find((g) => g.key === selected)
  const models = useMemo(() => (chosen ? sourceGroups(chosen.tasks, true) : []), [chosen])
  const current = models.find((m) => m.key === model)
  const details = current?.tasks ?? chosen?.tasks ?? rows
  const scope =
    [...new Set([...range, chosen && sourceName(chosen.key), current?.key].filter(Boolean))].join(' · ') ||
    '当前筛选'
  const jump = (
    <button
      className="ov-jump"
      onClick={() => {
        target.current?.focus({ preventScroll: true })
        target.current?.scrollIntoView({ block: 'start' })
      }}
    >
      查看这 {format(details.length)} 轮 <ArrowDown size={14} />
    </button>
  )
  return (
    <>
      <section className="ov-card ov-sources">
        <div className="ov-head">
          <h3>来源对比</h3>
          <small>点选来源展开模型，联动下方用量和任务明细</small>
        </div>
        <div className="ov-source-row ov-source-head">
          <span>来源 · 模型</span>
          <span>任务轮次</span>
          <span>Token</span>
          <span>工具失败</span>
          <span>子代理轮次</span>
          <span>文件改动</span>
          <span>输出 Token/s</span>
        </div>
        {groups.map((item) => (
          <div key={item.key}>
            <SourceRow
              item={item}
              active={chosen === item}
              jump={chosen === item && !current && jump}
              onSelect={() => {
                choose(chosen === item ? '' : item.key)
                pick('')
              }}
            />
            {chosen === item && (
              <div className="ov-models">
                {models.map((m) => (
                  <SourceRow
                    model
                    key={m.key}
                    item={m}
                    active={current === m}
                    jump={current === m && jump}
                    onSelect={() => pick(current === m ? '' : m.key)}
                  />
                ))}
              </div>
            )}
          </div>
        ))}
        <small>
          输出速率按已知输出 Token
          总数除以对应请求总秒数计算，含等待时间。仅统计有明确耗时的请求，不能据此比较模型生成速度。
        </small>
      </section>
      <Tokens rows={details} scope={scope} target={target} />
      <section className="ov-card ov-list">
        {chosen && (
          <button
            className="ov-clear"
            onClick={() => {
              choose('')
              pick('')
            }}
          >
            清除来源筛选 · {sourceName(chosen.key)}
            {current ? ' · ' + current.key : ''}
            <X size={14} />
          </button>
        )}
        <Evidence rows={details} open={open} />
      </section>
    </>
  )
}
function Evidence({ rows, open }: AnalysisProps) {
  const [order, setOrder] = useState<'recent' | 'tokens' | 'errors' | 'time'>('recent')
  const [limit, setLimit] = useState(12)
  const sorted = useMemo(() => {
    const score = (row: Activity) =>
      order === 'recent'
        ? row.start
        : order === 'tokens'
          ? (row.tokens ?? -1)
          : order === 'errors'
            ? errors(row)
            : (elapsed(row) ?? -1)
    return rows.slice().sort((a, b) => score(b) - score(a) || b.start - a.start)
  }, [rows, order])
  return (
    <>
      <div className="ov-head">
        <h3>任务明细 · {format(rows.length)} 轮</h3>
        <select
          aria-label="任务明细排序"
          value={order}
          onChange={(e) => {
            setOrder(e.target.value as typeof order)
            setLimit(12)
          }}
        >
          <option value="recent">最近开始</option>
          <option value="tokens">Token 最多</option>
          <option value="errors">失败最多</option>
          <option value="time">耗时最长</option>
        </select>
      </div>
      <div className="ov-grid ov-header">
        <span>任务</span>
        <span>项目 · 模型</span>
        <span>耗时</span>
        <span>Token</span>
        <span>工具失败</span>
      </div>
      {sorted.slice(0, limit).map((row) => (
        <button
          key={JSON.stringify([row.sessionId, row.turnId])}
          className="ov-grid ov-task"
          onClick={() => open(row)}
        >
          <span>
            <b>{row.prompt || row.title || '未记录任务描述'}</b>
            <small>
              {row.start && Number.isFinite(new Date(row.start).getTime())
                ? when.format(row.start)
                : '时间未知'}{' '}
              ·{' '}
              <b className="source-name" data-source={row.source || 'codex'}>
                {sourceName(row.source)}
              </b>{' '}
              · {row.parentId ? '子代理' : '主会话'}
            </small>
          </span>
          <span title={row.project + ' · ' + (row.model || '未知模型')}>
            {row.project} · {row.model || '未知模型'}
          </span>
          <span>{duration(elapsed(row))}</span>
          <span title={tokenTitle(row.tokens)}>{tokens(row.tokens)}</span>
          <span className={errors(row) ? 'ov-errors' : ''}>{errors(row)} 次</span>
          <ArrowUpRight size={15} />
        </button>
      ))}
      {limit < rows.length && (
        <button className="ov-more" onClick={() => setLimit(limit + 20)}>
          继续显示 · 还有 {rows.length - limit} 轮
        </button>
      )}
    </>
  )
}
export default function Overview({ rows, open }: AnalysisProps) {
  const [heat, setHeat] = useState(false)
  const [metric, setMetric] = useState<Metric>('turns')
  const [dimension, setDimension] = useState<Dimension>('project')
  const [selectedDay, pickDay] = useState('')
  const [selectedGroup, pickGroup] = useState('')
  const [hover, inspect] = useState('')
  const metricLabel = metric === 'tokens' ? tokenLabel : format
  const stats = useMemo(() => totals(rows), [rows])
  const { bins, step, missing } = useMemo(() => intervals(rows, metric, heat), [rows, metric, heat])
  const max = Math.max(1, ...bins.map((bin) => bin.total ?? 0))
  const day = bins.find((bin) => bin.key === selectedDay)
  const active = bins.find((bin) => bin.key === hover) ?? day
  const ranking = useMemo(() => rank(day?.tasks ?? rows, metric, dimension), [day, rows, metric, dimension])
  const group = ranking.find((item) => item.key === selectedGroup)
  const evidence = group?.tasks ?? day?.tasks ?? rows
  if (!rows.length) return <div className="ov-card">当前范围没有任务记录，请调整筛选条件。</div>
  return (
    <div className="ov-root">
      <div className="ov-cards">
        {(
          [
            [Layers3, '任务轮次', format(rows.length), format(stats.sessions) + ' 个会话'],
            [
              Coins,
              'Token 用量',
              tokens(stats.tokens.value),
              stats.tokens.count + ' / ' + rows.length + ' 轮已知',
            ],
            [Clock3, '单轮耗时中位数', duration(stats.median), stats.timed + ' / ' + rows.length + ' 轮已知'],
            [
              Wrench,
              '已记录工具操作',
              format(stats.calls),
              format(stats.failed) +
                ' 次失败' +
                (stats.inferred ? ' · 另有 ' + stats.inferred + ' 次推断' : ''),
            ],
          ] as const
        ).map(([Icon, label, value, hint]) => (
          <div key={label} className="ov-card">
            <span>
              <Icon size={16} />
              {label}
            </span>
            <b title={label === 'Token 用量' ? tokenTitle(stats.tokens.value) : undefined}>{value}</b>
            <small className={label === '已记录工具操作' && stats.failed ? 'ov-alert' : undefined}>
              {hint}
            </small>
          </div>
        ))}
      </div>
      <div className="ov-charts" data-metric={metric}>
        <section className="ov-card">
          <div className="ov-head">
            <div className="ov-mode">
              <h3>活动趋势</h3>
              <button
                aria-pressed={heat}
                onClick={() => {
                  setHeat(!heat)
                  pickDay('')
                  pickGroup('')
                  inspect('')
                }}
              >
                热力图
              </button>
            </div>
            <Switch title="趋势与分布指标" value={metric} options={metrics} change={setMetric} />
          </div>
          {heat ? (
            <div className="ov-heat-key">
              <small>
                本地时间 · 按周几和开始小时合并{missing ? ' · 未计 ' + missing + ' 轮时间未知' : ''}
              </small>
              <span>
                低 <i />
                <i />
                <i />
                <i /> 高
              </span>
            </div>
          ) : (
            <div className="ov-legend">
              <span>主会话</span>
              <span>子代理</span>
              <small>
                按开始时间 · {step > 1 ? '每 ' + step + ' 天' : '每天'}
                {missing ? ' · 未计 ' + missing + ' 轮时间未知' : ''}
              </small>
            </div>
          )}
          {!bins.length || missing === rows.length ? (
            <p>没有可用的任务开始时间</p>
          ) : (
            <>
              {heat ? (
                <div>
                  <div className="ov-heat" role="group" aria-label="一周各小时活动热力图">
                    <span />
                    {bins.slice(0, 24).map((bin, i) => (
                      <span key={bin.key}>{i % 3 === 0 ? String(i).padStart(2, '0') : ''}</span>
                    ))}
                    {weekdays.map((weekday, d) => (
                      <div className="ov-week" key={weekday}>
                        <span>{weekday}</span>
                        {bins.slice(d * 24, d * 24 + 24).map((bin) => {
                          const label =
                            bin.name +
                            ' · ' +
                            (bin.tasks.length
                              ? metrics[metric] +
                                ' ' +
                                metricLabel(bin.total) +
                                ' · ' +
                                bin.tasks.length +
                                ' 轮' +
                                (metric === 'tokens' ? '，其中 ' + bin.coverage + ' 轮已知' : '')
                              : '无记录')
                          return (
                            <button
                              key={bin.key}
                              title={label}
                              aria-label={label}
                              aria-pressed={day === bin}
                              disabled={!bin.tasks.length}
                              data-heat={bin.total ? Math.ceil((4 * bin.total) / max) : 0}
                              onClick={() => {
                                pickDay(day === bin ? '' : bin.key)
                                pickGroup('')
                              }}
                              onMouseEnter={() => inspect(bin.key)}
                              onMouseLeave={() => inspect('')}
                              onFocus={() => inspect(bin.key)}
                              onBlur={() => inspect('')}
                            >
                              {bin.tasks.length > 0 && !bin.total
                                ? bin.total === undefined
                                  ? '?'
                                  : '0'
                                : null}
                            </button>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                  {metric === 'tokens' && <small>仅统计已知用量，? 表示该时段用量未知。</small>}
                </div>
              ) : (
                <div className="ov-plot">
                  <div className="ov-axis">
                    <span title={metric === 'tokens' ? tokenTitle(max) : undefined}>
                      {metric === 'tokens' ? tokens(max) : short(max)}
                    </span>
                    <span>0</span>
                  </div>
                  <div className="ov-bars">
                    {bins.map((bin) => {
                      const label =
                        bin.name +
                        ' · ' +
                        metrics[metric] +
                        ' ' +
                        (bin.tasks.length
                          ? metricLabel(bin.total) +
                            ' · 主会话 ' +
                            metricLabel(bin.main) +
                            ' · 子代理 ' +
                            metricLabel(bin.child)
                          : '无记录') +
                        (metric === 'tokens' ? ' · ' + bin.coverage + '/' + bin.tasks.length + ' 轮已知' : '')
                      return (
                        <button
                          key={bin.key}
                          aria-pressed={day === bin}
                          title={label}
                          aria-label={label}
                          disabled={!bin.tasks.length}
                          onClick={() => {
                            pickDay(day === bin ? '' : bin.key)
                            pickGroup('')
                          }}
                          onMouseEnter={() => inspect(bin.key)}
                          onMouseLeave={() => inspect('')}
                          onFocus={() => inspect(bin.key)}
                          onBlur={() => inspect('')}
                        >
                          {bin.tasks.length > 0 &&
                            (bin.total === undefined ? (
                              <small>?</small>
                            ) : bin.total === 0 ? (
                              <small>0</small>
                            ) : (
                              <i style={{ height: (100 * bin.total) / max + '%' }}>
                                <i style={{ height: (100 * (bin.child ?? 0)) / bin.total + '%' }} />
                              </i>
                            ))}
                        </button>
                      )
                    })}
                  </div>
                  <div className="ov-dates">
                    <span>{bins[0].name.slice(0, 10)}</span>
                    {bins.length > 1 && <span>{bins.at(-1)!.name.slice(-10)}</span>}
                  </div>
                </div>
              )}
              <div className="ov-detail">
                {active ? (
                  <span>
                    {active.name} · {metrics[metric]}{' '}
                    {metric === 'tokens' ? tokens(active.total) : format(active.total)}
                    {metric === 'tokens'
                      ? '（' + active.coverage + '/' + active.tasks.length + ' 轮已知）'
                      : ''}
                  </span>
                ) : heat ? (
                  '点击方格查看对应时段的任务。'
                ) : (
                  '点击时间柱查看该时段的分布与任务。'
                )}
              </div>
            </>
          )}
        </section>
        <section className="ov-card">
          <div className="ov-head">
            <h3>{metrics[metric]}分布</h3>
            <Switch
              title="分布维度"
              value={dimension}
              options={dimensions}
              change={(key) => {
                setDimension(key)
                pickGroup('')
              }}
            />
          </div>
          <div className="ov-ranks">
            {ranking.map((g) => (
              <button
                key={g.key}
                data-source={dimension === 'source' ? g.key : undefined}
                data-role={dimension === 'role' ? (g.tasks[0].parentId ? 'child' : 'main') : undefined}
                aria-pressed={group === g}
                onClick={() => pickGroup(group === g ? '' : g.key)}
              >
                <span title={g.name}>{g.name}</span>
                <b title={metric === 'tokens' ? tokenTitle(g.value) : undefined}>
                  {metric === 'tokens' && g.coverage < g.tasks.length && (
                    <small>
                      {g.coverage}/{g.tasks.length} 轮已知 ·{' '}
                    </small>
                  )}
                  {metric === 'tokens' ? tokens(g.value) : format(g.value)}
                </b>
                <i>
                  <i style={{ width: (100 * (g.value ?? 0)) / Math.max(1, ranking[0].value ?? 0) + '%' }} />
                </i>
              </button>
            ))}
          </div>
          <small aria-live="polite">
            {day?.name ?? '全部筛选结果'} · {group ? group.tasks.length + ' 轮匹配' : '点击分组筛选任务'}
          </small>
        </section>
      </div>
      {(group || day) && (
        <button
          className="ov-clear"
          onClick={() => {
            pickDay('')
            pickGroup('')
          }}
        >
          清除明细筛选 · {[day?.name, group?.name].filter(Boolean).join(' · ')} <X size={14} />
        </button>
      )}
      <SourceDetail
        key={JSON.stringify([day?.key, dimension, group?.key])}
        rows={evidence}
        open={open}
        range={[day?.name ?? '', group?.name ?? '']}
      />
    </div>
  )
}
