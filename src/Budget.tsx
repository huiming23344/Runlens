import { tokens, tokenTitle } from './tokens'
import { useMemo, useState } from 'react'
import { ArrowUpRight, ChartNoAxesColumn, ReceiptText, RotateCcw, Wallet } from 'lucide-react'
import type { AnalysisProps } from './activity'
import {
  budgetProgress,
  dollars,
  emptyRates,
  expenses,
  micros,
  modelLabel,
  reasons,
  type Rates,
} from './budgetData'
import { historicalQuotes, compareCoverage, windowCost, localTime } from './prices'
import { referenceRates } from './referenceRates'
import PriceEditor, { loadPrices } from './PriceEditor'
import './budget.css'

// Keep only explicitly entered prices while switching analysis views.
// A reload resets only the current trial rates and budget caps.
const blank = () => ({ book: new Map<string, Rates>(), cap: '', day: '', week: '' })
const memory = { demo: blank(), live: blank() }
const sourceName = { logged: '日志金额', custom: '历史价格', reference: '内置参考' }
const fields = [
  ['input', '普通输入'],
  ['cached', '缓存输入'],
  ['output', '输出'],
] as const

function MoneyInput({
  label,
  value,
  onChange,
  budget = false,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  budget?: boolean
}) {
  const invalid = !!value && (micros(value) === undefined || (budget && micros(value) === 0n))
  return (
    <span className="bud-input">
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        aria-invalid={invalid}
        placeholder={budget ? '可选' : '未填'}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
      {invalid && <small>{budget ? '须为正数' : '须为非负数'}，小数点前最多 9 位，小数最多 6 位</small>}
    </span>
  )
}

export default function Budget({ demo, ...props }: AnalysisProps & { demo: boolean }) {
  return <Calculator key={demo ? 'demo' : 'live'} {...props} demo={demo} />
}

function Calculator({ rows, open, demo }: AnalysisProps & { demo: boolean }) {
  const which = demo ? 'demo' : 'live'
  const [historical, mode] = useState(true)
  const [prices, setPrices] = useState(() => loadPrices(demo))
  const [scope, span] = useState<'cap' | 'day' | 'week'>('cap')
  const [settings, set] = useState(memory[which])
  const { book } = settings
  const cap = settings[scope]
  const update = (next: typeof settings) => {
    memory[which] = next
    set(next)
  }
  const trial = useMemo(() => expenses(rows, book), [rows, book])
  const writeModels = useMemo(() => new Set(rows.filter((r) => r.usage?.cacheWrite).map(modelLabel)), [rows])
  const stats = useMemo(
    () => (historical ? expenses(rows, historicalQuotes(prices ?? [], referenceRates)) : trial),
    [historical, prices, rows, trial],
  )
  const current =
    scope === 'cap'
      ? { total: stats.total, known: stats.known, count: rows.length }
      : windowCost(stats.entries, scope === 'day' ? 1 : 7, Date.now())
  const progress = budgetProgress(cap, current.total)
  const labels = { cap: '筛选范围预算', day: '今日预算', week: '近 7 天预算' }
  const shared = useMemo(
    () => compareCoverage(stats.entries, new Map(trial.entries.map((e) => [e.row, e.cost]))),
    [stats, trial],
  )
  const modelRanks = useMemo(
    () => stats.groups.slice().sort((a, b) => Number((b.total ?? -1n) - (a.total ?? -1n))),
    [stats],
  )
  const [sort, rank] = useState('tokens')
  const [limit, show] = useState(8)
  const ranked = useMemo(
    () =>
      stats.entries
        .slice()
        .sort((a, b) =>
          sort === 'cost'
            ? Number((b.cost ?? -1n) - (a.cost ?? -1n))
            : (b.row.tokens ?? -1) - (a.row.tokens ?? -1),
        ),
    [stats, sort],
  )
  return (
    <div className="bud">
      <div className="bud-modes">
        <button aria-pressed={historical} onClick={() => mode(true)}>
          历史价格
        </button>
        <button aria-pressed={!historical} onClick={() => mode(false)}>
          手填试算
        </button>
      </div>
      <div className="bud-summary">
        <section>
          <h3>
            <ReceiptText size={17} />
            {historical ? '历史成本与覆盖率' : '已覆盖轮次的估算'}
          </h3>
          <strong>{dollars(stats.total)}</strong>
          <p>
            已估算 {stats.known} / {rows.length} 轮
            {historical && rows.length ? '（' + ((stats.known / rows.length) * 100).toFixed(1) + '%）' : ''}
            。金额仅供参考，实际账单可能不同。
          </p>
          {historical && (
            <p>
              {(Object.keys(sourceName) as (keyof typeof sourceName)[])
                .map((k) => sourceName[k] + ' ' + stats.entries.filter((e) => e.source === k).length + ' 轮')
                .join(' · ')}
            </p>
          )}
          {stats.excluded.size > 0 && (
            <div className="bud-pills">
              {[...stats.excluded].map(([reason, num]) => (
                <span key={reason}>
                  {reasons[reason]} {num}
                </span>
              ))}
            </div>
          )}
        </section>
        <section>
          <div className="bud-head">
            <h3>
              <Wallet size={17} />
              <select
                aria-label="预算周期"
                value={scope}
                onChange={(e) => span(e.target.value as typeof scope)}
              >
                {Object.entries(labels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </h3>
            <label>
              USD{' '}
              <MoneyInput
                label={labels[scope] + '（美元）'}
                budget
                value={cap}
                onChange={(cap) => update({ ...settings, [scope]: cap })}
              />
            </label>
          </div>
          <p>
            筛选内已覆盖 {current.known} / {current.count} 轮 · {dollars(current.total)}
            {scope !== 'cap' ? '，按本地开始日计算' : ''}
          </p>
          <div className="bud-track">
            <div
              style={{
                width: Math.min(100, (progress?.ratio ?? 0) * 100) + '%',
                background: progress?.over ? '#c24938' : undefined,
              }}
            />
          </div>
          <p aria-live="polite">
            {progress ? (
              <>
                已占 {(progress.ratio * 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}% ·{' '}
                {progress.over ? '已超出' : '与预算相差'} {dollars(progress.gap)}
                {current.known < current.count ? '。未包含无法估算的轮次。' : ''}
              </>
            ) : historical ? (
              '填写预算即可查看已覆盖金额的占比。'
            ) : (
              '填写模型单价和预算，查看当前所选任务的预算使用情况。'
            )}
          </p>
        </section>
      </div>
      {historical ? (
        <>
          <section>
            <h3>相同任务的金额对比</h3>
            <p>
              优先使用完整的日志金额。否则按任务开始时已生效的精确模型和档位价格估算，先查本机版本，再查内置参考。部分日志金额不叠加，未知模型不套用其他价格。未注明档位时按标准档处理，其他档位（含
              auto）需单独定价。
            </p>
            <div className="bud-pills">
              <span>共同覆盖 {shared.known} 轮</span>
              <span>历史 {dollars(shared.actual)}</span>
              <span>手填 {dollars(shared.trial)}</span>
              <span>
                历史减手填{' '}
                {shared.delta === undefined
                  ? '未知'
                  : shared.delta < 0n
                    ? '−' + dollars(-shared.delta)
                    : dollars(shared.delta)}
              </span>
            </div>
            {!shared.known && <small>请在「手填试算」填写同一模型的费率，比较双方都有金额的轮次。</small>}
            {referenceRates.length > 0 && (
              <details>
                <summary>内置参考价 · {referenceRates.length} 个版本</summary>
                <p>
                  标准档文本参考价格，按发布日期 00:00 UTC 估算。
                  <a href="https://developers.openai.com/api/docs/pricing" rel="noreferrer" target="_blank">
                    OpenAI 价格
                  </a>{' '}
                  ·{' '}
                  <a href="https://developers.openai.com/api/docs/changelog" rel="noreferrer" target="_blank">
                    OpenAI 更新记录
                  </a>{' '}
                  ·{' '}
                  <a
                    href="https://platform.claude.com/docs/en/about-claude/pricing"
                    rel="noreferrer"
                    target="_blank"
                  >
                    Claude 价格
                  </a>
                  ·{' '}
                  <a
                    href="https://platform.claude.com/docs/en/release-notes/api"
                    rel="noreferrer"
                    target="_blank"
                  >
                    Claude 更新记录
                  </a>
                </p>
                <div className="bud-versions">
                  {referenceRates.map((p) => (
                    <p key={p.model + p.effective}>
                      {p.model} · {p.effective} · 输入 {p.input} / 缓存 {p.cached} / 输出 {p.output}
                      {p.write5m && p.write1h && (
                        <>
                          {' '}
                          / 5 分钟写入 {p.write5m} / 1 小时写入 {p.write1h}
                        </>
                      )}{' '}
                      美元 / 百万 Token
                    </p>
                  ))}
                </div>
              </details>
            )}
          </section>
          <PriceEditor
            prices={prices}
            setPrices={setPrices}
            models={[...new Set(rows.map((r) => r.model ?? '').filter((name) => name !== 'mixed'))]}
            demo={demo}
          />
          <section>
            <h3>模型金额排行</h3>
            <div className="bud-versions">
              {modelRanks.map((g) => (
                <div key={g.name} className="bud-version">
                  <b>{g.name || '未知模型'}</b>
                  <span>
                    {g.known} / {g.count} 轮
                  </span>
                  <b>{dollars(g.total)}</b>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        <section>
          <div className="bud-head">
            <h3>模型单价 · 美元 / 百万 Token</h3>
            <button
              className="bud-clear"
              disabled={!book.size && !settings.cap && !settings.day && !settings.week}
              onClick={() => update(blank())}
            >
              <RotateCcw size={14} />
              清空全部设置
            </button>
          </div>
          <p>
            按模型和服务档位填写。普通输入扣除缓存读取、写入，输出包含推理。不同写入时长统一使用手填单价。免费项请填
            0。手填价格与预算在刷新时清空。清空全部设置仅清除试算和预算，不影响持久保存的历史价格。
          </p>
          <div className="bud-grid bud-labels" aria-hidden>
            {' '}
            <span>模型</span>
            {fields.map(([key, text]) => (
              <span key={key}>{text}</span>
            ))}
            <span>估算小计</span>
          </div>
          {stats.groups.map(({ name, total, count, known }) => (
            <div className="bud-grid bud-model" key={name}>
              <div>
                <b>{name || '模型未知'}</b>
                <small>
                  已估算 {known} / {count} 轮
                </small>
              </div>
              {name && name !== 'mixed' ? (
                fields.map(([key, text]) => (
                  <div className="bud-inputs" key={key}>
                    <label>
                      <span>{text}</span>
                      <MoneyInput
                        label={name + ' ' + text + '单价'}
                        value={book.get(name)?.[key] ?? ''}
                        onChange={(value) => {
                          const next = new Map(book)
                          next.set(name, { ...(book.get(name) ?? emptyRates), [key]: value })
                          update({ ...settings, book: next })
                        }}
                      />
                    </label>
                    {key === 'cached' && writeModels.has(name) && (
                      <label className="bud-write">
                        缓存写入
                        <MoneyInput
                          label={name + ' 缓存写入单价'}
                          value={book.get(name)?.write ?? ''}
                          onChange={(value) => {
                            const next = new Map(book)
                            next.set(name, { ...(book.get(name) ?? emptyRates), write: value })
                            update({ ...settings, book: next })
                          }}
                        />
                      </label>
                    )}
                  </div>
                ))
              ) : (
                <div className="bud-excluded">{name === 'mixed' ? '混合模型缺少分项' : '无法匹配单价'}</div>
              )}
              <b>{dollars(total)}</b>
            </div>
          ))}
          {!rows.length && <p>当前筛选没有任务，请调整范围。</p>}
        </section>
      )}
      {!!rows.length && (
        <section>
          <div className="bud-head">
            <h3>
              <ChartNoAxesColumn size={17} />
              任务排行
            </h3>
            <select
              aria-label="任务排行依据"
              value={sort}
              onChange={(e) => {
                rank(e.target.value)
                show(8)
              }}
            >
              <option value="tokens">按 Token 用量</option>
              <option value="cost">按估算金额</option>
            </select>
          </div>
          <p>选择任务查看该轮回放。用量或单价缺失时，保留未知状态。</p>
          {ranked.slice(0, limit).map(({ row, cost, reason, source, effective }) => (
            <button
              className="bud-item"
              key={JSON.stringify([row.sessionId, row.turnId])}
              onClick={() => open(row)}
            >
              <span>
                <b>{row.prompt || row.title || '未记录任务描述'}</b>
                <small>
                  {row.project} · {modelLabel(row) || '模型未知'} ·{' '}
                  {row.start ? new Date(row.start).toLocaleDateString('zh-CN') : '时间未知'}
                </small>
              </span>
              <span title={tokenTitle(row.tokens)}>{tokens(row.tokens)} Token</span>
              <span>
                {reason ? reasons[reason] : dollars(cost)}
                {source && (
                  <small>
                    {sourceName[source]}
                    {effective && ' · ' + localTime(new Date(effective)).replace('T', ' ')}
                  </small>
                )}
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))}
          {ranked.length > limit && (
            <button className="bud-clear" onClick={() => show(limit + 20)}>
              显示更多任务
            </button>
          )}
        </section>
      )}
    </div>
  )
}
