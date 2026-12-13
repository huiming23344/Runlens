import { useMemo, useState } from 'react'
import { ArrowUpRight, ChartNoAxesColumn, ReceiptText, RotateCcw, Wallet } from 'lucide-react'
import type { AnalysisProps } from './activity'
import { budgetProgress, dollars, emptyRates, expenses, micros, reasons, type Rates } from './budgetData'
import './budget.css'

// Keep only explicitly entered prices while switching analysis views.
// A tab reload starts with an empty budget and rate book.
let memory = { book: new Map<string, Rates>(), cap: '' }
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

export default function Budget({ rows, open }: AnalysisProps) {
  const [{ book, cap }, set] = useState(memory)
  const update = (next: typeof memory) => {
    memory = next
    set(next)
  }
  const stats = useMemo(() => expenses(rows, book), [rows, book])
  const progress = budgetProgress(cap, stats.total)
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
      <div className="bud-summary">
        <section>
          <h3>
            <ReceiptText size={17} />
            已覆盖轮次的估算
          </h3>
          <strong>{dollars(stats.total)}</strong>
          <p>
            已估算 {stats.known} / {rows.length} 轮。金额按所填费率计算，实际账单可能不同。
          </p>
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
              筛选范围预算
            </h3>
            <label>
              USD{' '}
              <MoneyInput
                label="筛选范围预算（美元）"
                budget
                value={cap}
                onChange={(cap) => update({ cap, book })}
              />
            </label>
          </div>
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
                {stats.known < rows.length ? '。未包含无法估算的轮次。' : ''}
              </>
            ) : (
              '填写模型单价和预算，查看当前所选任务的预算使用情况。'
            )}
          </p>
        </section>
      </div>
      <section>
        <div className="bud-head">
          <h3>模型单价 · 美元 / 百万 Token</h3>
          <button
            className="bud-clear"
            disabled={!book.size && !cap}
            onClick={() => update({ cap: '', book: new Map() })}
          >
            <RotateCcw size={14} />
            清空全部设置
          </button>
        </div>
        <p>
          按使用的服务填写。普通输入已扣除缓存，输出包含推理。免费项请填 0。设置只在当前页面生效，刷新即清空。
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
            {name ? (
              fields.map(([key, text]) => (
                <label key={key}>
                  <span>{text}</span>
                  <MoneyInput
                    label={name + ' ' + text + '单价'}
                    value={book.get(name)?.[key] ?? ''}
                    onChange={(value) => {
                      const next = new Map(book)
                      next.set(name, { ...(book.get(name) ?? emptyRates), [key]: value })
                      update({ cap, book: next })
                    }}
                  />
                </label>
              ))
            ) : (
              <div className="bud-excluded">无法匹配单价</div>
            )}
            <b>{dollars(total)}</b>
          </div>
        ))}
        {!rows.length && <p>当前筛选没有任务，请调整范围。</p>}
      </section>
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
          {ranked.slice(0, limit).map(({ row, cost, reason }) => (
            <button
              className="bud-item"
              key={JSON.stringify([row.sessionId, row.turnId])}
              onClick={() => open(row)}
            >
              <span>
                <b>{row.prompt || row.title || '未记录任务描述'}</b>
                <small>
                  {row.project} · {row.model || '模型未知'} ·{' '}
                  {row.start ? new Date(row.start).toLocaleDateString('zh-CN') : '时间未知'}
                </small>
              </span>
              <span>{row.tokens?.toLocaleString('en-US') ?? '未知'} Token</span>
              <span>{reason ? reasons[reason] : dollars(cost)}</span>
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
