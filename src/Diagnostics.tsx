import { tokens, tokenTitle } from './tokens'
import { useEffect, useState } from 'react'
import type { SourceStatus } from './types'
import { sourceName } from './sources'
import { Cpu, Database, MemoryStick, Timer, Zap, TimerReset } from 'lucide-react'

type Report = {
  sourceStatus?: SourceStatus[]
  now: number
  demo: boolean
  ready: boolean
  files: number | null
  indexed: number | null
  rssBytes: number
  cpuPercent: number | null
  sampleMs: number | null
  windows: {
    minutes: number
    turns: number
    known: number
    measured: number
    tokens: number | null
    throughput: number | null
    measuredOutput: number | null
    outputMs: number | null
    outputRate: number | null
    inferred: number
    inferredOutput: number | null
    inferredMs: number | null
    inferredRate: number | null
  }[]
}
const n = (value: number | null) =>
  value === null ? '未知' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
function rate(value: number | null) {
  if (value === null) return '未知'
  return tokens(value) + ' Token/s'
}
const sample = (amount: number | null, ms: number | null) =>
  ms === null ? (
    ''
  ) : (
    <>
      {' '}
      · <span title={tokenTitle(amount)}>{tokens(amount)} Token</span> /{' '}
      {ms < 1000 ? n(ms) + ' ms' : n(ms / 1000) + ' 秒'}
    </>
  )
const messages = {
  loading: '扫描中',
  ready: '已就绪',
  empty: '无文件',
  partial: '部分索引',
  error: '扫描失败',
}
export default function Diagnostics({
  paused,
  visible,
  sourceStatus,
}: {
  paused: boolean
  visible: boolean
  sourceStatus?: SourceStatus[]
}) {
  const [report, setReport] = useState<Report>()
  const [minutes, choose] = useState(5)
  const [failed, error] = useState(false)
  useEffect(() => {
    if (paused || !visible) return
    const controller = new AbortController()
    let timer: number
    async function poll() {
      try {
        const response = await fetch('/api/diagnostics', { signal: controller.signal })
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (controller.signal.aborted) return
        setReport(data)
        error(false)
      } catch {
        if (controller.signal.aborted) return
        error(true)
      }
      timer = window.setTimeout(poll, 3000)
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [visible, paused])
  const channels = report?.sourceStatus ?? sourceStatus
  const w = report?.windows.find((s) => s.minutes === minutes)
  return (
    <section className="mon-diagnostics" aria-label="Runlens 服务诊断">
      <div className="mon-dtop">
        <strong>Runlens 服务 · 全部来源{report?.demo ? '（演示）' : ''}</strong>
        <span>
          {paused ? '已暂停' : failed ? '连接中断，将自动重试' : '每 3 秒刷新'}
          {report && ' · ' + new Date(report.now).toLocaleTimeString('zh-CN')}
        </span>
      </div>
      {!report ? (
        <p>
          {paused ? '请恢复更新以读取诊断信息。' : failed ? '暂时无法读取诊断信息。' : '正在读取诊断信息…'}
        </p>
      ) : (
        <>
          <div className="mon-sys">
            <div>
              <span>
                <Cpu size={15} />
                进程 CPU
              </span>
              <b>{report.cpuPercent === null ? '采样中' : n(report.cpuPercent) + '%'}</b>
              <small>
                {report.sampleMs !== null
                  ? '过去 ' + n(report.sampleMs / 1000) + ' 秒均值'
                  : '等待下一次采样'}{' '}
                · 单核 100%
              </small>
            </div>
            <div>
              <span>
                <MemoryStick size={15} />
                常驻内存 RSS
              </span>
              <b>{n(report.rssBytes / 1048576)} MiB</b>
              <small>包含索引工作线程</small>
            </div>
            <div>
              <span>
                <Database size={15} />
                文件索引
              </span>
              <b>
                {n(report.indexed)} / {n(report.files)}
              </b>
              <small>{report.ready ? '索引已就绪' : '索引尚未就绪，结果可能不完整'}</small>
            </div>
          </div>
          {!!channels?.length && (
            <div>
              <strong>数据源扫描状态</strong>
              <ul className="mon-sources">
                {channels.map(({ source, files, indexed, state }) => (
                  <li key={source}>
                    <span className="source-name" data-source={source}>
                      {sourceName(source)}
                    </span>
                    <span className={'mon-source-' + state}>{messages[state]}</span>
                    <small>
                      {n(indexed)} / {n(files)} 个文件
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mon-range" role="group" aria-label="统计区间">
            {report.windows.map((s) => (
              <button key={s.minutes} aria-pressed={s.minutes === minutes} onClick={() => choose(s.minutes)}>
                {s.minutes} 分钟
              </button>
            ))}
          </div>
          {w && (
            <div className="mon-sys mon-rates">
              <div>
                <span>
                  <Zap size={15} />
                  区间吞吐
                </span>
                <b>{rate(w.throughput)}</b>
                <small>
                  {w.known} / {w.turns} 轮用量已知
                  {w.tokens !== null && (
                    <span title={tokenTitle(w.tokens)}> · 共 {tokens(w.tokens)} Token</span>
                  )}
                </small>
              </div>
              <div>
                <span>
                  <Timer size={15} />
                  请求输出速率
                </span>
                <b>{rate(w.outputRate)}</b>
                <small>
                  {w.measured} / {w.turns} 轮有实录
                  {sample(w.measuredOutput, w.outputMs)}
                </small>
              </div>
              <div>
                <span>
                  <TimerReset size={15} />
                  推断输出速率
                </span>
                <b>{rate(w.inferredRate)}</b>
                <small>
                  {w.inferred} / {w.turns} 轮有推断
                  {sample(w.inferredOutput, w.inferredMs)}
                </small>
              </div>
            </div>
          )}
          <p>
            覆盖全部项目，不受上方筛选影响。按结束时间归入最近 {minutes} 分钟。区间吞吐用已知总 Token
            除以整个区间秒数。请求输出速率只用有耗时记录的输出 Token
            除以对应请求的累计秒数。推断区间从最近一次用户输入或工具返回到 Codex
            记录用量为止，单独统计。同一轮可有两类请求。两种速率都可能包含等待，并行时间可能重叠。没有样本时显示未知。
          </p>
        </>
      )}
    </section>
  )
}
