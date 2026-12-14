import { tokens, tokenTitle } from './tokens'
import { useEffect, useMemo, useState, useRef } from 'react'
import {
  Activity as Pulse,
  ArrowUpRight,
  Stethoscope,
  Bot,
  CircleCheck,
  Clock3,
  List,
  Pause,
  Play,
} from 'lucide-react'
import type { AnalysisProps, Activity } from './activity'
import type { SourceStatus } from './types'
import { sourceName } from './sources'
import { signals, since, type Phase, type Signal } from './monitorData'
import { span } from './timeline'
import Diagnostics from './Diagnostics'
import './monitor.css'

const filters = [
  ['all', '全部', List],
  ['active', '进行中', Pulse],
  ['stale', '久未更新', Clock3],
  ['ended', '近期结束', CircleCheck],
] as const
const outcome = {
  success: '已完成',
  error: '失败',
  aborted: '已中止',
  unknown: '状态未知',
  running: '进行中',
}
const batch = 12

function MonitorRow({ signal, now, open }: { signal: Signal; now: number; open: AnalysisProps['open'] }) {
  const { row, phase, duration, at } = signal
  const calls = row.tools.reduce((n, t) => n + t.count, 0)
  const errors = row.tools.reduce((n, t) => n + t.errors, 0)
  const title = row.prompt || row.title || '未记录任务描述'
  return (
    <button className="mon-row" onClick={() => open(row)}>
      <span className={'mon-status mon-' + (phase === 'ended' ? row.status : phase)}>
        {phase === 'stale' ? '久未更新' : outcome[row.status]}
      </span>
      <span className="mon-task">
        <strong title={title}>{title}</strong>
        <span>
          {row.parentId && (
            <>
              <Bot size={14} />
              子代理 ·{' '}
            </>
          )}
          <b className="source-name" data-source={row.source || 'codex'}>
            {sourceName(row.source)}
          </b>{' '}
          · {row.project} · {row.model || '模型未知'}
        </span>
      </span>
      <span className="mon-detail">
        <span>
          {calls.toLocaleString()} 次操作 {errors > 0 && <em>{errors} 次失败</em>}
        </span>
        <span title={tokenTitle(row.tokens)}>Token {tokens(row.tokens)}</span>
      </span>
      <span className="mon-time">
        <span>
          {duration === undefined ? '耗时未知' : (phase === 'active' ? '已用 ' : '耗时 ') + span(duration)}
        </span>
        <span title={new Date(at).toLocaleString('zh-CN')}>
          {since(at, now)}
          {phase === 'ended' ? '结束' : '更新'}
        </span>
      </span>
      <ArrowUpRight size={16} aria-hidden="true" />
    </button>
  )
}

export default function Monitor({
  rows,
  open,
  sourceStatus,
}: AnalysisProps & { sourceStatus?: SourceStatus[] }) {
  const panel = useRef<HTMLElement>(null)
  const [expanded, expand] = useState(false)
  const [visible, show] = useState(false)
  useEffect(() => {
    const node = panel.current!
    function check() {
      show(!document.hidden && !node.closest('[hidden]'))
    }
    const observer = new MutationObserver(check)
    for (let el: HTMLElement | null = node; el; el = el.parentElement) {
      observer.observe(el, { attributeFilter: ['hidden'] })
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  const [filter, select] = useState<'all' | Phase>('all')
  const [clock, tick] = useState(Date.now)
  const [snapshot, freeze] = useState<{ rows: Activity[]; time: number; sourceStatus?: SourceStatus[] }>()
  const [limit, more] = useState(batch)
  const now = snapshot?.time ?? clock
  const source = snapshot?.rows ?? rows
  useEffect(() => {
    if (snapshot || !visible) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [snapshot, visible])
  const list = useMemo(() => signals(source, now), [source, now])
  const matches = filter === 'all' ? list : list.filter((s) => s.phase === filter)
  const sessions = new Set(matches.map((s) => s.row.sessionId)).size
  return (
    <section ref={panel} className="mon-card" aria-label="会话动态">
      <div className="mon-head">
        <div>
          <h3>会话动态</h3>
          <div role="status">
            {snapshot
              ? '已暂停 · ' + new Date(snapshot.time).toLocaleTimeString('zh-CN') + ' 快照'
              : '随日志更新'}{' '}
            · {sessions} 个会话，{matches.length} 轮任务
          </div>
        </div>
        <div className="mon-actions">
          <button className="mon-control" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            <Stethoscope size={15} />
            服务诊断
          </button>
          <button
            className="mon-control"
            onClick={() => freeze(snapshot ? undefined : { rows, time: clock, sourceStatus })}
          >
            {snapshot ? (
              <>
                <Play size={14} />
                恢复更新
              </>
            ) : (
              <>
                <Pause size={14} />
                暂停更新
              </>
            )}
          </button>
        </div>
      </div>
      {expanded && (
        <Diagnostics
          paused={!!snapshot}
          visible={visible}
          sourceStatus={snapshot ? snapshot.sourceStatus : sourceStatus}
        />
      )}
      <div className="mon-filters" role="group" aria-label="按活动状态筛选">
        {filters.map(([value, title, Icon]) => (
          <button
            key={value}
            aria-pressed={filter === value}
            onClick={() => {
              select(value)
              more(batch)
            }}
          >
            <Icon size={15} />
            {title} <b>{value === 'all' ? list.length : list.filter((s) => s.phase === value).length}</b>
          </button>
        ))}
      </div>
      {matches.slice(0, limit).map((signal) => (
        <MonitorRow
          key={JSON.stringify([signal.row.sessionId, signal.row.turnId])}
          signal={signal}
          now={now}
          open={open}
        />
      ))}
      {!matches.length && <p className="mon-empty">当前筛选范围内没有符合条件的动态</p>}
      {matches.length > limit && (
        <button className="mon-more" onClick={() => more(limit + batch)}>
          查看更多（还剩 {matches.length - limit} 轮）
        </button>
      )}
      <p className="mon-foot">
        这里只显示标为进行中或最近 24 小时内结束的任务。进行中的会话超过 30
        分钟没有更新时，耗时显示未知。日志不能证明进程仍在运行。操作数不含推断。暂停只固定当前视图，打开回放会读取最新记录。
      </p>
    </section>
  )
}
