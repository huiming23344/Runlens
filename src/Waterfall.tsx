import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  CircleSlash,
  FilePenLine,
  Globe,
  Layers,
  ListFilter,
  LoaderCircle,
  MessageSquareText,
  Pause,
  Play,
  Plug,
  RefreshCcw,
  Terminal,
  Wrench,
} from 'lucide-react'
import type { Step, Turn } from './types'
import { concurrency, elapsed, extent, finish, span } from './timeline'
import './waterfall.css'

type Props = {
  turn: Turn
  selected?: string
  onSelect: (id: string) => void
  onAgent: (id: string) => void
  now: number
}

const kinds = {
  command: [Terminal, '命令'],
  file: [FilePenLine, '文件修改', '文件'],
  mcp: [Plug, 'MCP'],
  web: [Globe, '网络工具', '网页'],
  agent: [Bot, '代理'],
  message: [MessageSquareText, '消息'],
  other: [Wrench, '其他'],
} as const
const statuses = {
  success: [Check, '成功'],
  error: [CircleAlert, '失败'],
  running: [LoaderCircle, '执行中'],
  aborted: [CircleSlash, '已中止'],
  unknown: [CircleHelp, '状态未知'],
} as const
const speeds = [0.5, 1, 2, 5, 10, 30, 60, 120, 600]
const rowHeight = 49
const windowSize = 24

export default function Waterfall(props: Props) {
  return <Player key={props.turn.id + ':' + props.turn.start} {...props} />
}

function Player({ turn, now, selected, onSelect, onAgent }: Props) {
  const [filter, setFilter] = useState('all')
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState<number | null>(null)
  const { start, duration } = useMemo(() => extent(turn, now), [turn, now])
  const [speed, setSpeed] = useState(() => speeds.find((n) => n >= 1 && duration / n < 60000) ?? 600)
  const position = Math.min(time ?? 0, duration)
  const replay = time !== null && position < duration
  const peak = useMemo(() => concurrency(turn.steps, now), [turn.steps, now])
  const list = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(0)
  const rows = useMemo(
    () => [...turn.steps].sort((a, b) => a.start - b.start).map((step, index) => ({ step, index })),
    [turn.steps],
  )
  const options = useMemo(() => {
    const counts: Record<string, number> = { all: rows.length, error: 0, retry: 0 }
    for (const { step } of rows) {
      counts[step.category] = (counts[step.category] || 0) + 1
      if (step.status === 'error') counts.error++
      if (step.retryOf) counts.retry++
    }
    return Object.entries({
      all: '全部步骤',
      error: '失败',
      retry: '疑似重试',
      ...Object.fromEntries(Object.entries(kinds).map(([key, [, name]]) => [key, name])),
    }).map(([value, name]) => ({ value, name, count: counts[value] || 0 }))
  }, [rows])
  const filtered = useMemo(
    () =>
      rows.filter(
        ({ step }) =>
          filter === 'all' ||
          step.category === filter ||
          (filter === 'error' && step.status === 'error') ||
          (filter === 'retry' && step.retryOf),
      ),
    [filter, rows],
  )
  const virtual = filtered.length > 40
  const first = virtual
    ? Math.max(0, Math.min(filtered.length - windowSize, Math.floor(top / rowHeight) - 5))
    : 0
  const visible = virtual ? filtered.slice(first, first + windowSize) : filtered

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const timer = window.setInterval(() => {
      const next = performance.now()
      const delta = (next - last) * speed
      last = next
      setTime((t) => (t ?? 0) + delta)
    }, 50)
    return () => window.clearInterval(timer)
  }, [playing, speed])

  useEffect(() => {
    if (playing && position >= duration) {
      setPlaying(false)
      setTime(turn.status === 'running' ? null : duration)
    }
  }, [playing, duration, position, turn.status])

  // Bound the DOM for large transcripts. Follow the latest started row when
  // the user seeks or plays, without scrolling the whole page.
  useEffect(() => {
    const node = list.current
    if (!virtual || !node || time === null) return
    let lo = 0,
      hi = filtered.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (filtered[mid].step.start <= start + time) lo = mid + 1
      else hi = mid
    }
    const y = Math.max(0, lo - 1) * rowHeight
    if (y < node.scrollTop || y + rowHeight > node.scrollTop + node.clientHeight) {
      node.scrollTop = Math.max(0, y - rowHeight * 3)
    }
  }, [filtered, virtual, time, start])

  function toggle() {
    if (!playing) setTime(replay ? position : 0)
    setPlaying(!playing)
  }

  if (!rows.length) return <div className="wf-empty">这一轮没有记录执行步骤</div>
  const progress = (100 * position) / (duration || 1) + '%'
  const clock = duration < 1000 ? span : elapsed
  return (
    <section className="wf" aria-label="执行瀑布图" style={{ '--wf-position': progress } as CSSProperties}>
      <div className="wf-toolbar">
        <button
          className="wf-play"
          onClick={toggle}
          disabled={!duration}
          aria-label={playing ? '暂停回放' : '播放回放'}
          title={playing ? '暂停回放' : '播放回放'}
        >
          {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
        </button>
        <label className="wf-select wf-speed">
          <select aria-label="回放速度" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
            {speeds.map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </label>
        <input
          type="range"
          className="wf-range"
          aria-label="回放进度"
          min={0}
          max={duration}
          step={1}
          value={Math.round(position)}
          disabled={!duration}
          aria-valuetext={span(position)}
          onChange={(e) => {
            setPlaying(false)
            setTime(+e.target.value)
          }}
        />
        <span className="wf-time">
          {clock(position)} <span>/ {clock(duration)}</span>
        </span>
        <label className="wf-select wf-filter">
          <ListFilter size={15} />
          <select
            aria-label="筛选步骤"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setTop(0)
              if (list.current) list.current.scrollTop = 0
            }}
          >
            {options.map(({ value, name, count }) => (
              <option key={value} value={value} disabled={!count}>
                {name} ({count})
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </label>
      </div>
      <div className="wf-grid wf-head">
        <div className="wf-heading">
          执行步骤
          {peak > 1 && (
            <span title="同一时刻有记录的操作区间最多重叠多少个，排除推断步骤和消息。">
              <Layers size={13} />
              峰值并发 {peak}
            </span>
          )}
        </div>
        <div className={'wf-axis' + (duration >= 3600000 ? ' wf-hours' : '')}>
          {(duration >= 4 ? [0, 25, 50, 75, 100] : duration ? [0, 100] : [0]).map((percent) => (
            <span key={percent} style={{ left: percent + '%' }}>
              {(duration >= 60000 ? elapsed : span)((duration * percent) / 100)}
            </span>
          ))}
        </div>
        <span className="wf-duration">耗时 / 状态</span>
      </div>
      <div
        className={'wf-list' + (virtual ? ' wf-virtual' : '')}
        ref={list}
        onScroll={(e) => {
          if (virtual) setTop(e.currentTarget.scrollTop)
        }}
      >
        <div style={virtual ? { height: filtered.length * rowHeight } : undefined}>
          <div style={virtual ? { transform: 'translateY(' + first * rowHeight + 'px)' } : undefined}>
            {visible.map(({ step, index }) => {
              const [Icon, kind, shortKind = kind] = kinds[step.category]
              const [Status, status] = statuses[step.status]
              const stop = finish(step, now)
              const length = stop === undefined ? undefined : stop - step.start
              const offset = step.start - start
              const left = (100 * offset) / (duration || 1)
              const future = replay && position < offset
              const active = replay && !future && length !== undefined && position < offset + length
              const title = step.title || step.name || kind
              const durationText = length === undefined ? '—' : (step.inferred ? '≈' : '') + span(length)
              const detail = [
                kind,
                title,
                status,
                '开始 ' + span(offset),
                '耗时 ' + durationText,
                step.inferred && '推断步骤，时间可能来自外层调用',
                step.retryOf && '疑似重试',
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <div
                  key={step.id}
                  className={
                    'wf-row wf-' +
                    step.category +
                    ' wf-' +
                    step.status +
                    (selected === step.id ? ' wf-selected' : '') +
                    (future ? ' wf-future' : active ? ' wf-active' : '')
                  }
                >
                  <button
                    type="button"
                    title={detail}
                    aria-label={detail}
                    className="wf-grid wf-open"
                    onClick={() => {
                      setPlaying(false)
                      onSelect(step.id)
                    }}
                  >
                    <span className="wf-main">
                      <span className="wf-number">{String(index + 1).padStart(2, '0')}</span>
                      <span className="wf-icon">
                        <Icon size={15} />
                        <span>{shortKind}</span>
                      </span>
                      <span className="wf-title">{title}</span>
                      {step.retryOf && (
                        <span className="wf-retry">
                          <RefreshCcw size={12} />
                          <span>疑似重试</span>
                        </span>
                      )}
                      {step.inferred && <span className="wf-note">推断</span>}
                      {step.agentId && <span className="wf-reserve" />}
                    </span>
                    <span className="wf-track">
                      <span
                        className={
                          'wf-bar' + (!length ? ' wf-dot' : '') + (step.inferred ? ' wf-estimate' : '')
                        }
                        style={{
                          left: 'min(' + left + '%, 100% - 5px)',
                          width: (100 * (length || 0)) / (duration || 1) + '%',
                        }}
                      />
                      {replay && <span className="wf-cursor" />}
                    </span>
                    <span className="wf-duration">
                      {!future && !active && step.status === 'error' && (
                        <span className="wf-failed">{status}</span>
                      )}
                      {future ? '·' : active ? span(position - offset) : durationText}
                      {!future &&
                        (active ? <LoaderCircle className="wf-spin" size={14} /> : <Status size={14} />)}
                    </span>
                  </button>
                  {step.agentId && (
                    <button
                      title="打开子代理会话"
                      aria-label={'打开子代理会话 ' + title}
                      className="wf-agent-link"
                      onClick={() => {
                        setPlaying(false)
                        onAgent(step.agentId!)
                      }}
                    >
                      <ArrowUpRight size={15} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {!filtered.length && <div className="wf-empty">没有匹配的步骤</div>}
    </section>
  )
}
