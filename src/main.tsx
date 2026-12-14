import { reportTarget } from '../plugins/runlens/skills/runlens-review/scripts/links'
import { tokens, tokenTitle, exactTokens } from './tokens'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as Tabs from '@radix-ui/react-tabs'
import {
  Activity,
  BookOpen,
  Bot,
  ChartNoAxesGantt,
  ChevronRight,
  ChevronsUpDown,
  Clock3,
  Coins,
  FileCode2,
  Folder,
  Layers,
  MessageSquare,
  PanelLeft,
  Search,
  ShieldCheck,
  Waypoints,
  X,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChartColumn,
  Star,
  CalendarDays,
  CheckCircle2,
  Info,
  GitCommitHorizontal,
  Tags,
} from 'lucide-react'
import Labels, { useLabels } from './Labels'
import { sourceName } from './sources'
import GitEvidence from './GitEvidence'
import type { SourceStatus, Summary, Session, Turn, Step } from './types'
import Waterfall from './Waterfall'
import Insights from './Insights'
import { histories } from './insightData'
import { span } from './timeline'
import type { Activity as Task, OpenActivity } from './activity'
import Analysis from './Analysis'
import { useFavorites, favoriteKey } from './favorites'
import './main.css'

type List = {
  sessions: Summary[]
  projects: string[]
  sources?: string[]
  sourceStatus?: SourceStatus[]
  total: number
  indexed: number
  files: number
  demo: boolean
}
const status = { success: '已完成', running: '进行中', error: '失败', unknown: '未知', aborted: '已中止' }
const views = [
  ['flow', '执行瀑布', ChartNoAxesGantt],
  ['files', '文件变更', FileCode2],
  ['tools', '工具统计', Waypoints],
  ['learn', '学习复盘', BookOpen],
] as const
type View = (typeof views)[number][0]
const date = (t: number) =>
  t
    ? new Date(t).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
    : '时间未知'
const short = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 90)
function useData<T>(url: string, rev: number | string): { data?: T; error?: boolean } {
  const [result, set] = useState<{ url: string; data?: T; error?: boolean }>()
  // Query changes supersede the previous request. Live updates for the same
  // query are coalesced behind any in-flight request so slow searches can finish.
  const refresh = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    let timer: number | undefined,
      pending = false,
      running = false
    function schedule() {
      if (running) {
        pending = true
        return
      }
      if (timer !== undefined) return
      const wait = url.includes('scope=body') ? 250 : url === '/api/activity' ? 300 : 80
      timer = window.setTimeout(async () => {
        timer = undefined
        running = true
        try {
          const r = await fetch(url, { signal: controller.signal })
          if (!r.ok) throw Error()
          const data = await r.json()
          if (!controller.signal.aborted) set({ url, data })
        } catch {
          if (!controller.signal.aborted) set({ url, error: true })
        } finally {
          running = false
          if (pending && !controller.signal.aborted) {
            pending = false
            schedule()
          }
        }
      }, wait)
    }
    refresh.current = schedule
    schedule()
    return () => {
      refresh.current = null
      clearTimeout(timer)
      controller.abort()
    }
  }, [url])
  useEffect(() => {
    refresh.current?.()
  }, [rev])
  return result?.url === url ? result : {}
}
function Sheet({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  React.useLayoutEffect(() => {
    const trigger = document.activeElement
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      dialog.close()
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="sheet">
        <header>
          <strong>{title}</strong>
          <button aria-label="关闭" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
function Evidence({
  step,
  go,
  select,
}: {
  step: Step
  go: (id: string) => void
  select: (id: string) => void
}) {
  return (
    <>
      <h2>{step.title}</h2>
      <code>{step.name}</code>
      <p>
        {status[step.status]} · {date(step.start)} ·{' '}
        {step.inferred
          ? '推断操作，独立耗时未知'
          : step.end != null
            ? span(step.end - step.start)
            : '耗时未知'}
      </p>
      <p>
        {step.line ? '日志第 ' + step.line + ' 行' : '无行号'} {step.inferred ? ' · 推断操作' : ''}
      </p>
      {step.group && <p>所属调用组 {step.group}</p>}
      {step.retryOf && (
        <button className="outline" onClick={() => select(step.retryOf!)}>
          查看疑似重试前的步骤 <ArrowUpRight size={16} />
        </button>
      )}
      {step.agentId && (
        <button className="outline" onClick={() => go(step.agentId!)}>
          打开子会话 <ArrowUpRight size={16} />
        </button>
      )}
      <h3>调用参数</h3>
      <pre>{step.input ?? '未记录'}</pre>
      <h3>执行结果</h3>
      <pre>{step.output ?? '未记录'}</pre>
      {step.changes?.map((c, i) => (
        <div key={i}>
          <h3>{c.path}</h3>
          <pre>{c.diff || '无补丁记录'}</pre>
        </div>
      ))}
    </>
  )
}
function Metrics({ turn, now, onUsage }: { turn: Turn; now: number; onUsage: () => void }) {
  const end = turn.end ?? (turn.status === 'running' ? now : null)
  const files = histories(turn.steps)
  const failed = turn.steps.filter((s) => s.status === 'error').length
  return (
    <div className="metrics">
      {(
        [
          [
            Clock3,
            '执行耗时',
            end != null && turn.start ? span(Math.max(0, end - turn.start)) : '未知',
            turn.status === 'running' ? '截至现在' : '本轮',
          ],
          [Coins, 'Token 用量', tokens(turn.tokens), ''],
          [Layers, '执行步骤', turn.steps.length, failed ? failed + ' 次失败' : ''],
          [
            FileCode2,
            '改动文件',
            files.filter((f) => f.successes).length,
            files.reduce((n, f) => n + f.successes, 0) + ' 次变更',
          ],
        ] as const
      ).map(([Icon, label, value, hint]) => (
        <div key={label}>
          <span>
            <Icon size={16} />
            {label}
          </span>
          {label === 'Token 用量' ? (
            <button
              className="usage-button"
              title={tokenTitle(turn.tokens)}
              aria-label="查看本轮 Token 明细"
              onClick={onUsage}
            >
              <b>{value}</b>
              <Info size={15} />
            </button>
          ) : (
            <b>{value}</b>
          )}
          <small>{hint}</small>
        </div>
      ))}
    </div>
  )
}
const target = reportTarget(new URLSearchParams(location.search))
function App() {
  const [id, setId] = useState(''),
    [tid, setTid] = useState(''),
    [q, search] = useState(''),
    [source, chooseSource] = useState<string>(target && target.agent !== 'all' ? target.agent : ''),
    [project, filter] = useState(''),
    [page, paginate] = useState(0)
  const [rev, refresh] = useState(0),
    [online, connect] = useState(false),
    [now, tick] = useState(Date.now)
  const [view, show] = useState<View>('flow'),
    [sid, select] = useState(''),
    [info, explain] = useState(false),
    [chat, read] = useState(false)
  const [analyzing, analyze] = useState(!!target)
  const [visited, visit] = useState(!!target)
  const [git, showGit] = useState(false)
  const [editor, editLabels] = useState<'task' | 'library' | null>(null)
  const [usage, showUsage] = useState(false)
  const scroll = useRef(0)
  const origin = useRef<HTMLElement | null>(null)
  const [revision, advance] = useState(rev)
  const activity = useData<{ rows: Task[] }>(visited ? '/api/activity' : '', revision)
  useEffect(() => {
    if (analyzing) advance(rev)
  }, [analyzing, rev])
  const [body, includeBody] = useState(false)
  const [bodyMatch, matchAll] = useState(false)
  const [nav, toggle] = useState(() => innerWidth > 860)
  useEffect(() => {
    const small = matchMedia('(max-width:860px)')
    const resize = () => {
      if (small.matches) toggle(false)
    }
    small.addEventListener('change', resize)
    return () => small.removeEventListener('change', resize)
  }, [])
  const input = useRef<HTMLInputElement>(null)
  const list = useData<List>(
    '/api/sessions?' +
      new URLSearchParams({
        q,
        source,
        project,
        scope: body && q.trim() ? 'body' : 'summary',
        limit: '60',
        offset: String(page * 60),
      }),
    rev,
  )
  const data = list.data
  const [mode, setDemo] = useState<boolean>()
  const demo = mode ?? true
  useEffect(() => {
    if (data) setDemo(data.demo)
  }, [data])
  const stars = useFavorites(demo)
  const library = useLabels(demo)
  const sources = new Set(data?.sources ?? data?.sessions.map((s) => s.source || 'codex'))
  if (source) sources.add(source)
  const children = useData<List>(
    id ? '/api/sessions?limit=500&parent=' + encodeURIComponent(id) : '',
    rev,
  ).data
  const [family, tree] = useState(false)
  const [match, locate] = useState('')
  const result = useData<Session>(
    id ? '/api/session/' + encodeURIComponent(id) : '',
    data?.sessions.find((s) => s.id === id)?.revision ?? rev,
  )
  const session = result.data
  const turns = session?.turns ?? []
  const hits = React.useMemo(() => {
    const found = new Map<string, Step[]>()
    if (match)
      for (const turn of turns) {
        const includes = (s?: string) => s?.toLowerCase().includes(match)
        const steps = turn.steps.filter(
          (s) =>
            includes(s.name) ||
            includes(s.title) ||
            s.changes?.some((c) => includes(c.path)) ||
            (bodyMatch &&
              (includes(s.input) || includes(s.output) || s.changes?.some((c) => includes(c.diff)))),
        )
        if (steps.length || includes(turn.prompt) || includes(turn.answer)) found.set(turn.id, steps)
      }
    return found
  }, [turns, match, bodyMatch])
  const turn = turns.find((t) => t.id === tid) ?? turns.findLast((t) => hits.has(t.id)) ?? turns.at(-1)
  const labelIds = turn ? library.ids(id, turn.id) : []
  const labelNames = library.items.filter((item) => labelIds.includes(item.id)).map((item) => item.name)
  const currentKey = favoriteKey(id, turn?.id ?? '')
  const stale = turn?.status === 'running' && session && Date.now() - session.updated > 1800000
  const displayTurn = React.useMemo(
    () =>
      stale && turn
        ? {
            ...turn,
            status: 'unknown' as const,
            steps: turn.steps.map((s) => (s.status === 'running' ? { ...s, status: 'unknown' as const } : s)),
          }
        : turn,
    [turn, stale],
  )
  // Preserve the selected round while inspecting evidence, even when SSE adds a new round.
  function inspect(id: string) {
    if (turn) setTid(turn.id)
    select(id)
  }
  const step = displayTurn?.steps.find((s) => s.id === sid)
  const close = () => {
    select('')
    explain(false)
    read(false)
    tree(false)
    showUsage(false)
    showGit(false)
    editLabels(null)
  }
  const inspectActivity: OpenActivity = (row, stepId, view) => {
    scroll.current = window.scrollY
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    go(row.sessionId)
    setTid(row.turnId)
    show(view ?? 'flow')
    if (stepId) select(stepId)
  }
  function changeScreen(next: boolean) {
    close()
    if (next) visit(true)
    analyze(next)
    if (innerWidth <= 860) toggle(false)
    requestAnimationFrame(() => {
      window.scrollTo(0, next ? scroll.current : 0)
      if (next && origin.current?.isConnected) origin.current.focus({ preventScroll: true })
    })
  }
  const parents = useRef(new Map<string, { id: string; turnId: string; view: View }>())
  const goChild = (child: string) => {
    if (turn) parents.current.set(child, { id, turnId: turn.id, view })
    go(child)
  }
  const goParent = (parentId: string) => {
    const previous = parents.current.get(id)
    go(parentId)
    if (previous?.id === parentId) {
      setTid(previous.turnId)
      show(previous.view)
    }
  }
  function go(next: string, query = '') {
    analyze(false)
    close()
    locate(query.trim().toLowerCase())
    matchAll(body)
    setId(next)
    setTid('')
    show('flow')
    if (innerWidth <= 860) toggle(false)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    if (!id && data?.sessions.length) setId((data.sessions.find((s) => s.turnCount) ?? data.sessions[0]).id)
  }, [data, id])
  useEffect(() => {
    const events = new EventSource('/api/events')
    events.onmessage = () => refresh((x) => x + 1)
    events.onopen = () => {
      connect(true)
      refresh((x) => x + 1)
    }
    events.onerror = () => connect(false)
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        toggle(true)
        requestAnimationFrame(() => input.current?.focus())
      }
      if (e.key === 'Escape' && innerWidth <= 860) toggle(false)
    }
    window.addEventListener('keydown', keys)
    return () => {
      events.close()
      window.removeEventListener('keydown', keys)
    }
  }, [])
  useEffect(() => {
    if (turn?.status !== 'running') return
    tick(Date.now())
    const t = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [turn?.status])
  if (target && mode !== undefined && (target.mode === 'demo') !== mode)
    return (
      <p role="alert" className="blank">
        服务模式已更改，请重新核对 Runlens 端口。
      </p>
    )
  const outsidePage = !analyzing && !!session && data && !data.sessions.some((s) => s.id === id)
  const sidebar = (
    <aside>
      <div className="brand">
        <img width="32" alt="" src="/logo.svg" />
        Runlens
        <button onClick={() => toggle(false)} aria-label="收起侧栏">
          <PanelLeft size={17} />
        </button>
      </div>
      <div className="scope-heading">
        仅筛选会话列表
        {(q || source || project) && (
          <button
            onClick={() => {
              search('')
              chooseSource('')
              filter('')
              paginate(0)
            }}
          >
            清空条件
          </button>
        )}
      </div>
      <label className="field">
        <Search size={17} />
        <input
          aria-label="搜索会话"
          ref={input}
          placeholder="搜索会话或文件"
          value={q}
          onChange={(e) => {
            search(e.target.value)
            paginate(0)
          }}
        />
        {q ? (
          <button
            aria-label="清空搜索"
            onClick={() => {
              search('')
              paginate(0)
            }}
          >
            <X size={14} />
          </button>
        ) : (
          <kbd>⌘ K</kbd>
        )}
      </label>
      <label className="field">
        <Layers size={16} />
        <select
          aria-label="会话来源"
          value={source}
          onChange={(e) => {
            chooseSource(e.target.value)
            paginate(0)
          }}
        >
          <option value="">全部来源</option>
          {[...sources].map((key) => (
            <option key={key} value={key}>
              {sourceName(key)}
            </option>
          ))}
        </select>
        <ChevronsUpDown size={15} />
      </label>
      <label className="field">
        <Folder size={16} />
        <select
          aria-label="选择项目"
          value={project}
          onChange={(e) => {
            filter(e.target.value)
            paginate(0)
          }}
        >
          <option value="">全部项目</option>
          {(data?.projects ?? (project ? [project] : [])).map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <ChevronsUpDown size={15} />
      </label>
      <label className="scope">
        <input
          type="checkbox"
          checked={body}
          onChange={(e) => {
            includeBody(e.target.checked)
            paginate(0)
          }}
        />
        搜索参数、结果和 Diff
      </label>
      <div className="caption">
        会话记录 <span>{data?.total}</span>
      </div>
      {outsidePage && (
        <p className="list-notice" role="status">
          <Info size={14} />
          当前回放不在本页会话中
        </p>
      )}
      <nav>
        {data?.sessions.map((s) => (
          <button key={s.id} aria-current={!analyzing && id === s.id} onClick={() => go(s.id, q)}>
            <strong>
              {s.parentId ? <Bot size={15} /> : <MessageSquare size={14} />}
              <span>{s.turnCount === 0 ? '暂无任务 · ' + s.title : s.title || '未命名会话'}</span>
            </strong>
            <small>
              <span title={s.project}>
                <b className="source-name" data-source={s.source || 'codex'}>
                  {sourceName(s.source)}
                </b>{' '}
                · {s.project}
              </span>
              {date(s.updated)}
            </small>
          </button>
        ))}
        {!data && !list.error && q ? (
          <p>搜索中…</p>
        ) : list.error ? (
          <p>读取失败，请检查本地服务</p>
        ) : data?.total === 0 ? (
          <p>{data.indexed ? '没有匹配的会话' : '暂无记录'}</p>
        ) : null}
      </nav>
      {(page > 0 || (data?.total ?? 0) > 60) && (
        <div className="pages">
          <button disabled={!page} onClick={() => paginate(page - 1)} aria-label="上一页">
            <ArrowLeft size={16} />
          </button>
          {page + 1}
          <button
            disabled={(page + 1) * 60 >= (data?.total ?? 0)}
            onClick={() => paginate(page + 1)}
            aria-label="下一页"
          >
            <ArrowRight size={16} />
          </button>
        </div>
      )}
      <button className="privacy" onClick={() => explain(true)}>
        <ShieldCheck size={18} />
        {demo ? '合成数据演示' : '仅本机 · 只读'}
        <Info size={15} />
      </button>
    </aside>
  )
  return (
    <div className="layout">
      {nav && (
        <>
          <button className="scrim" aria-label="返回任务" onClick={() => toggle(false)} />
          {sidebar}
        </>
      )}
      <main>
        <header className="bar">
          {!nav && (
            <button aria-label="展开侧栏" onClick={() => toggle(true)}>
              <PanelLeft size={18} />
            </button>
          )}
          <div className="switcher">
            <button aria-pressed={!analyzing} onClick={() => changeScreen(false)}>
              <ChartNoAxesGantt size={16} />
              任务回放
            </button>
            <button disabled={mode === undefined} aria-pressed={analyzing} onClick={() => changeScreen(true)}>
              <ChartColumn size={16} />
              多维分析
            </button>
          </div>
          {!analyzing && (
            <div className="crumb">
              <ChevronRight size={14} />
              <Folder size={15} />
              <span>{session?.project || 'Runlens'}</span>
            </div>
          )}
          <button onClick={() => explain(true)} className={'live ' + (online ? '' : 'offline')}>
            <Activity size={15} />
            {!online
              ? '重新连接中'
              : demo
                ? '演示模式'
                : data && data.indexed < data.files
                  ? '索引 ' + data.indexed + '/' + data.files
                  : '实时同步'}
          </button>
        </header>
        <div className="content" hidden={!analyzing}>
          {activity.data && mode !== undefined ? (
            <Analysis
              target={target}
              rows={activity.data.rows}
              open={inspectActivity}
              favorites={stars.favorites}
              demo={demo}
              library={library}
              manageLabels={() => editLabels('library')}
              sourceStatus={data?.sourceStatus}
            />
          ) : activity.error ? (
            <div className="blank">
              无法读取分析摘要。
              <button className="outline" onClick={() => refresh((x) => x + 1)}>
                重新加载
              </button>
            </div>
          ) : (
            <div className="blank">正在汇总任务…</div>
          )}
        </div>
        {!analyzing && (
          <div className="content">
            {session?.parentId && (
              <button className="outline" onClick={() => goParent(session.parentId!)}>
                <ArrowLeft size={15} />
                返回主会话
              </button>
            )}
            {session?.warnings?.length ? (
              <details>
                <summary>有 {session.warnings.length} 条解析提示</summary>
                {session.warnings.map((w, i) => (
                  <p key={i}>{w}</p>
                ))}
              </details>
            ) : null}
            {turn ? (
              <React.Fragment key={session!.id}>
                <div className="meta">
                  <span className={'badge ' + displayTurn!.status}>
                    {displayTurn!.status === 'success' ? <CheckCircle2 size={14} /> : <Activity size={14} />}
                    {stale ? '久未更新' : status[turn.status]}
                  </span>
                  <span className="replay-date">
                    <CalendarDays size={14} />
                    {date(turn.start)}
                  </span>
                  <span className="model" title={turn.model}>
                    <b className="source-name" data-source={session?.source || 'codex'}>
                      {sourceName(session?.source)}
                    </b>
                    {turn.model && <span> · {turn.model === 'mixed' ? '混合模型' : turn.model}</span>}
                  </span>
                  <button
                    className="task-tags"
                    title={labelNames.join('、') || '管理任务标签'}
                    aria-label="管理任务标签"
                    onClick={() => {
                      setTid(turn.id)
                      editLabels('task')
                    }}
                  >
                    <Tags size={16} />
                    {labelNames.length > 0 && <span>{labelNames.join('、')}</span>}
                  </button>
                  <button
                    className="star"
                    title="可在多维分析筛选收藏任务"
                    aria-pressed={stars.favorites.includes(currentKey)}
                    aria-label="收藏本轮任务"
                    onClick={() => stars.toggle(currentKey)}
                  >
                    <Star size={17} fill={stars.favorites.includes(currentKey) ? 'currentColor' : 'none'} />
                  </button>
                  <label className="turn">
                    第 {turns.indexOf(turn) + 1} / {turns.length} 轮 <ChevronsUpDown size={14} />
                    <select
                      aria-label="切换任务轮次"
                      value={turn.id}
                      onChange={(e) => {
                        setTid(e.target.value)
                        close()
                      }}
                    >
                      {turns.map((t, i) => (
                        <option key={t.id} value={t.id}>
                          第 {i + 1} 轮 · {hits.has(t.id) ? '命中 · ' : ''}
                          {short(t.prompt)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {match && hits.size > 0 && (
                  <div className="match">
                    <Search size={15} />
                    <span>匹配 {hits.size} 轮</span>
                    {hits.get(turn.id)?.length ? (
                      <select value="" aria-label="查看匹配的步骤" onChange={(e) => inspect(e.target.value)}>
                        <option value="" disabled>
                          本轮匹配 {hits.get(turn.id)!.length} 个步骤
                        </option>
                        {hits.get(turn.id)!.map((s) => (
                          <option key={s.id} value={s.id}>
                            {short(s.title || s.name)}
                          </option>
                        ))}
                      </select>
                    ) : hits.has(turn.id) ? (
                      <button
                        onClick={() => {
                          setTid(turn.id)
                          read(true)
                        }}
                      >
                        查看命中对话
                      </button>
                    ) : null}
                    <button
                      aria-label="退出命中导航"
                      onClick={() => {
                        setTid(turn.id)
                        locate('')
                      }}
                    >
                      <X size={15} />
                    </button>
                  </div>
                )}
                {turn !== turns.at(-1) && (
                  <button
                    className="follow"
                    onClick={() => {
                      setTid('')
                      locate('')
                      show('flow')
                    }}
                  >
                    前往最新一轮 <ArrowRight size={14} />
                  </button>
                )}
                <div className="heading">
                  <h1>{short(turn.prompt) || '未记录任务描述'}</h1>
                  <div className="actions">
                    <button
                      className="outline"
                      onClick={() => {
                        setTid(turn.id)
                        showGit(true)
                      }}
                    >
                      <GitCommitHorizontal size={16} />
                      Git 证据
                    </button>
                    {!!children?.total && (
                      <button className="outline" onClick={() => tree(true)}>
                        <Bot size={16} />
                        子代理 {children.total}
                      </button>
                    )}
                    <button
                      className="outline"
                      onClick={() => {
                        setTid(turn.id)
                        read(true)
                      }}
                    >
                      <MessageSquare size={15} />
                      查看对话
                    </button>
                  </div>
                </div>
                <Metrics
                  turn={displayTurn!}
                  now={now}
                  onUsage={() => {
                    setTid(turn.id)
                    showUsage(true)
                  }}
                />
                <Tabs.Root
                  key={turn.id}
                  value={view}
                  onValueChange={(v) => {
                    setTid(turn.id)
                    show(v as View)
                  }}
                >
                  <Tabs.List aria-label="分析视角" className="tabs">
                    {views.map(([v, label, Icon]) => (
                      <Tabs.Trigger key={v} value={v}>
                        <Icon size={17} />
                        {label}
                      </Tabs.Trigger>
                    ))}
                  </Tabs.List>
                  <Tabs.Content value={view} className="panel">
                    {view === 'flow' ? (
                      <Waterfall
                        turn={displayTurn!}
                        now={now}
                        selected={sid}
                        onSelect={inspect}
                        onAgent={goChild}
                      />
                    ) : (
                      <Insights turn={turn} view={view} onSelect={inspect} onAgent={goChild} />
                    )}
                  </Tabs.Content>
                </Tabs.Root>
              </React.Fragment>
            ) : (
              <div className="blank">
                <img src="/logo.svg" width="42" alt="" />
                <h2>
                  {result.error
                    ? '未找到会话，可能尚未完成索引'
                    : session
                      ? '这条记录没有可回放的任务'
                      : data?.total === 0
                        ? '暂未找到会话'
                        : '正在读取本地索引…'}
                </h2>
                <button
                  className="outline"
                  onClick={() => {
                    toggle(true)
                    refresh((x) => x + 1)
                  }}
                >
                  返回会话列表
                </button>
              </div>
            )}
          </div>
        )}
      </main>
      {step && (
        <Sheet title="步骤详情" close={close}>
          <Evidence step={step} go={goChild} select={select} />
        </Sheet>
      )}
      {git && turn && session && (
        <Sheet title="Git 证据" close={close}>
          <GitEvidence
            session={session}
            turn={turn}
            inspect={(stepId) => {
              showGit(false)
              inspect(stepId)
            }}
          />
        </Sheet>
      )}
      {editor && (
        <Sheet title={editor === 'task' ? '管理任务标签' : '标签库'} close={close}>
          <Labels
            library={library}
            sessionId={editor === 'task' ? session?.id : undefined}
            turnId={editor === 'task' ? turn?.id : undefined}
          />
        </Sheet>
      )}
      {usage && turn && (
        <Sheet title="本轮 Token 明细" close={close}>
          <h2>{turn.model === 'mixed' ? '混合模型' : turn.model || '未知模型'}</h2>
          <p>
            {sourceName(session?.source)} · {date(turn.start)}
            {turn.tier && ' · 服务档位 ' + turn.tier}
          </p>
          <dl className="usage-list">
            {(
              [
                ['总用量', turn.tokens],
                ['输入', turn.usage?.input],
                ['其中缓存命中', turn.usage?.cached],
                ['其中缓存写入', turn.usage?.cacheWrite],
                ...(turn.usage?.cacheWrite5m != null || turn.usage?.cacheWrite1h != null
                  ? ([
                      ['写入 · 5 分钟', turn.usage?.cacheWrite5m],
                      ['写入 · 1 小时', turn.usage?.cacheWrite1h],
                    ] as const)
                  : []),
                ['输出', turn.usage?.output],
                ['其中推理', turn.usage?.reasoning],
              ] as const
            ).map(([name, count]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  {tokens(count)}
                  {count != null && count >= 1000 && <small>{exactTokens(count)}</small>}
                </dd>
              </div>
            ))}
          </dl>
          <p>K 表示千，M 表示百万，B 表示十亿，T 表示万亿。小字为精确值。</p>
          <p>缓存命中与写入属于输入，推理属于输出。日志未提供可靠记录的字段显示为未知，子代理单独统计。</p>
          {turn.costUsd != null && (
            <p>
              日志费用{turn.costPartial ? '（仅部分记录）' : ''} · ${turn.costUsd}
            </p>
          )}
          {turn.measuredOutput != null && turn.outputMs != null && (
            <p>
              请求记录 · 输出{' '}
              <span title={tokenTitle(turn.measuredOutput)}>{tokens(turn.measuredOutput)}</span> Token /{' '}
              {turn.outputMs.toLocaleString()} ms，包含请求等待。
            </p>
          )}
          {turn.inferredOutput != null && turn.inferredMs != null && (
            <p>
              推断区间 · 输出{' '}
              <span title={tokenTitle(turn.inferredOutput)}>{tokens(turn.inferredOutput)}</span> Token /{' '}
              {turn.inferredMs.toLocaleString()} ms，从用户输入或工具返回至用量记录估算，可能包含其他等待。
            </p>
          )}
        </Sheet>
      )}
      {chat && turn && (
        <Sheet title="本轮对话" close={close}>
          <h3>你的任务</h3>
          <pre>{turn.prompt || '未记录任务描述'}</pre>
          <h3>Agent 回复</h3>
          <pre>{turn.answer || '暂无最终回复'}</pre>
        </Sheet>
      )}
      {family && (
        <Sheet title="本会话的子代理" close={close}>
          <p>根据日志中的父会话 ID 关联，覆盖全部轮次。子会话用量单独展示。</p>
          {children?.sessions.map((child) => (
            <button className="child" key={child.id} onClick={() => goChild(child.id)}>
              <strong>{child.title}</strong>
              <br />
              {date(child.start)} · {status[child.status]}
            </button>
          ))}
        </Sheet>
      )}
      {info && (
        <Sheet title="数据与隐私" close={close}>
          <h2>{demo ? '合成演示' : '本机只读索引'}</h2>
          <p>
            {demo
              ? '这里的任务、文件和参数全部虚构。使用 npm start 可查看本机记录。'
              : '默认读取 ~/.codex/sessions，其他来源与 Git 仓库需手动配置。索引缓存包含会话内容，默认保存在 ~/.cache/runlens。请勿公开缓存、截图或转发端口。'}
          </p>
          <p>
            已索引 {data?.indexed}{' '}
            个文件。检索覆盖项目、任务、回复、步骤标题、工具名和变更路径。选择扩展搜索后还会检索解析保留的工具参数、结果和
            Diff；截断内容及未解析行不在范围内。
          </p>
          <h3>本机收藏</h3>
          <p>
            点击星标，在多维分析的任务条件中选择「我的收藏」。仅将会话和轮次标识保存在本浏览器，不保存正文。
            {stars.temporary ? '存储不可用，当前改动只在本页生效。' : ''}
          </p>
          <button
            className="outline"
            disabled={!stars.favorites.length}
            onClick={() => {
              if (confirm('清空当前模式的所有收藏？')) stars.clear()
            }}
          >
            清空收藏（{stars.favorites.length}）
          </button>
          <h3>标签与定价</h3>
          <p>
            标签、筛选方案和手动费率保存在本机浏览器，演示和真实模式分开。标签和费率可手动导出，请先检查名称是否含敏感内容。
          </p>
          <h3>如何阅读</h3>
          <p>
            从左到右看时间。点选步骤查看参数和结果，切换到学习复盘追溯建议。超过 30
            分钟未更新的进行中任务记为「久未更新」，无法判断进程是否还在运行。Token
            反映模型用量，工具操作数量无法说明实际网络请求数。
          </p>
        </Sheet>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
