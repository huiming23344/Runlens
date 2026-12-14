import type { ReportTarget } from '../plugins/runlens/skills/runlens-review/scripts/links'
import React, { useState, useMemo } from 'react'
import * as Tabs from '@radix-ui/react-tabs'
import {
  RotateCcw,
  Download,
  Bookmark,
  CalendarDays,
  Bot,
  Cpu,
  Folder,
  ListFilter,
  ChevronDown,
  ChartColumn,
  Split,
  Coins,
  FileCode2,
  Layers,
  BookOpen,
  Radio,
  Tags,
} from 'lucide-react'
import type { AnalysisProps } from './activity'
import { sourceName } from './sources'
import type { SourceStatus } from './types'
import type { useLabels } from './Labels'
import { initial, filterActivity } from './filters'
import { favoriteKey } from './favorites'
import Overview from './Overview'
import Patterns from './Patterns'
import Compare from './Compare'
import Monitor from './Monitor'
import Budget from './Budget'
import SavedFilters from './SavedFilters'
import { dailyCsv } from './daily'
import './analysis.css'

const sections = [
  ['overview', '概览', ChartColumn],
  ['tools', '工具', Layers],
  ['files', '文件', FileCode2],
  ['compare', '对比', Split],
  ['learn', '复盘', BookOpen],
  ['monitor', '实时', Radio],
  ['budget', '预算', Coins],
] as const
type Section = (typeof sections)[number][0]

export default function Analysis({
  rows: all,
  target,
  open,
  favorites,
  demo,
  library,
  manageLabels,
  sourceStatus,
}: AnalysisProps & {
  target?: ReportTarget
  favorites: string[]
  demo: boolean
  library: ReturnType<typeof useLabels>
  manageLabels: () => void
  sourceStatus?: SourceStatus[]
}) {
  const [presets, manage] = useState(false)
  const [today, setDay] = useState(() => new Date().toDateString())
  React.useEffect(() => {
    const timer = setInterval(() => setDay(new Date().toDateString()), 30000)
    return () => clearInterval(timer)
  }, [])
  const [section, view] = useState<Section>(target?.view ?? 'overview')
  const [filters, update] = useState(() => ({
    ...initial,
    source: target && target.agent !== 'all' ? target.agent : '',
    period: target && target.days !== 'all' ? target.days : '',
  }))
  const set = (name: keyof typeof initial, value: string) => update((f) => ({ ...f, [name]: value }))
  const projects = useMemo(() => {
    const map = new Map(all.map((row) => [row.projectId, row.project]))
    const names = new Map<string, number>()
    for (const name of map.values()) names.set(name, (names.get(name) ?? 0) + 1)
    return [...map]
      .map(([id, name]) => [id, names.get(name)! > 1 ? name + ' · ' + id.slice(0, 6) : name])
      .sort((a, b) => a[1].localeCompare(b[1]))
  }, [all])
  const sources = useMemo(() => Array.from(new Set(all.map((row) => row.source || 'codex'))).sort(), [all])
  const models = useMemo(() => Array.from(new Set(all.map((row) => row.model || '未知模型'))).sort(), [all])
  const rows = useMemo(() => {
    if (filters.condition !== 'starred') return filterActivity(all, filters, Date.now(), library.ids)
    const saved = new Set(favorites)
    return filterActivity(
      all.filter((r) => saved.has(favoriteKey(r.sessionId, r.turnId))),
      { ...filters, condition: '' },
      Date.now(),
      library.ids,
    )
  }, [all, filters, favorites, today, library])
  function select(name: keyof typeof initial, title: string, Icon: typeof Bot, children: React.ReactNode) {
    return (
      <label className="an-select">
        <Icon size={15} />
        <select aria-label={title} value={filters[name]} onChange={(e) => set(name, e.target.value)}>
          {children}
        </select>
        <ChevronDown size={14} />
      </label>
    )
  }
  function download() {
    const file = URL.createObjectURL(new Blob([dailyCsv(rows)], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = file
    anchor.download = 'runlens-daily.csv'
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(file), 1000)
  }
  const props = { rows, open }
  return (
    <section className="an">
      <div className="an-heading">
        <h1>多维分析</h1>
        <span aria-live="polite">
          {new Set(rows.map((row) => row.sessionId)).size.toLocaleString()} 个会话 ·{' '}
          {rows.length.toLocaleString()} 轮任务
        </span>
        <div className="an-actions">
          <button className="outline" aria-expanded={presets} onClick={() => manage(!presets)}>
            <Bookmark size={15} />
            筛选方案
          </button>
          <button
            className="outline"
            onClick={download}
            disabled={!rows.length}
            title="按上方筛选结果导出，仅含本地日期与汇总数字"
          >
            <Download size={15} />
            导出每日 CSV
          </button>
          <button className="an-reset" aria-label="重置分析筛选" onClick={() => update(initial)}>
            <RotateCcw size={14} />
            重置
          </button>
        </div>
      </div>
      <div className="an-filters">
        {select(
          'source',
          '分析来源',
          Layers,
          <>
            <option value="">全部来源</option>
            {filters.source && !sources.includes(filters.source) && (
              <option value={filters.source}>{sourceName(filters.source)}（暂无记录）</option>
            )}
            {sources.map((source) => (
              <option key={source} value={source}>
                {sourceName(source)}
              </option>
            ))}
          </>,
        )}
        {select(
          'project',
          '分析项目',
          Folder,
          <>
            <option value="">全部项目</option>
            {filters.project && !projects.some(([key]) => key === filters.project) && (
              <option value={filters.project}>项目暂无记录</option>
            )}
            {projects.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </>,
        )}
        {select(
          'period',
          '分析时间',
          CalendarDays,
          <>
            <option value="">全部时间</option>
            <option value="1">今天</option>
            <option value="7">近 7 天</option>
            <option value="30">近 30 天</option>
            <option value="90">近 90 天</option>
            <option value="custom">自定义日期</option>
          </>,
        )}
        {select(
          'model',
          '分析模型',
          Cpu,
          <>
            <option value="">全部模型</option>
            {filters.model && !models.includes(filters.model) && (
              <option value={filters.model}>{filters.model}（暂无记录）</option>
            )}
            {models.map((model) => (
              <option key={model}>{model}</option>
            ))}
          </>,
        )}
        {select(
          'role',
          '分析角色',
          Bot,
          <>
            <option value="">全部角色</option>
            <option value="main">主会话</option>
            <option value="child">子代理</option>
          </>,
        )}
        {select(
          'condition',
          '分析条件',
          ListFilter,
          <>
            <option value="">全部任务</option>
            <option value="starred">我的收藏</option>
            <option value="errors">工具失败</option>
            <option value="retry">疑似重试</option>
            <option value="external">MCP 或网页</option>
            <option value="changes">改动文件</option>
            <option value="success">任务完成</option>
            <option value="error">任务失败</option>
            <option value="aborted">任务中止</option>
            <option value="running">未见结束</option>
            <option value="unknown">状态未知</option>
          </>,
        )}
        <div className="an-tags">
          {select(
            'label',
            '分析标签',
            Tags,
            <>
              <option value="">全部标签</option>
              {filters.label && !library.items.some((item) => item.id === filters.label) && (
                <option value={filters.label}>标签已删除</option>
              )}
              {library.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </>,
          )}
          <button aria-label="管理标签库" title="管理标签库" onClick={manageLabels}>
            <Tags size={16} />
          </button>
        </div>
      </div>
      {filters.period === 'custom' && (
        <div className="an-range">
          <label>
            开始日
            <input
              type="date"
              value={filters.from}
              max={filters.to}
              onChange={(e) => set('from', e.target.value)}
            />
          </label>
          <label>
            结束日
            <input
              type="date"
              value={filters.to}
              min={filters.from}
              onChange={(e) => set('to', e.target.value)}
            />
          </label>
        </div>
      )}
      {presets && (
        <SavedFilters
          key={String(demo)}
          filters={filters}
          apply={update}
          demo={demo}
          dismiss={() => manage(false)}
        />
      )}
      <Tabs.Root value={section} onValueChange={(v) => view(v as Section)}>
        <Tabs.List aria-label="分析维度" className="an-sections">
          {sections.map(([id, label, Icon]) => (
            <Tabs.Trigger key={id} value={id}>
              <Icon size={16} />
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value={section}>
          {section === 'monitor' ? (
            <Monitor key={JSON.stringify(filters)} {...props} sourceStatus={sourceStatus} />
          ) : !rows.length ? (
            <div className="an-empty">
              <ListFilter size={24} />
              <h2>
                {filters.period === 'custom' && filters.to && filters.from > filters.to
                  ? '开始日期晚于结束日期'
                  : filters.condition === 'starred' && !favorites.length
                    ? '在任务回放点击星标，即可收藏本轮任务'
                    : all.length
                      ? '没有符合条件的任务'
                      : '暂无可分析的任务'}
              </h2>
              {!!all.length && (
                <button className="outline" onClick={() => update(initial)}>
                  清空全部条件
                </button>
              )}
            </div>
          ) : section === 'overview' ? (
            <Overview key={JSON.stringify(filters)} {...props} />
          ) : section === 'compare' ? (
            <Compare {...props} />
          ) : section === 'budget' ? (
            <Budget {...props} demo={demo} />
          ) : (
            <Patterns view={section} key={section} {...props} />
          )}
        </Tabs.Content>
      </Tabs.Root>
      <footer className="an-foot">
        按本地时间的任务开始日筛选，统计包含所选范围内的独立轮次。主会话与子代理分别计入，时间可能重叠。侧栏只筛选会话列表。每日
        CSV 只导出上方筛选范围的日期与汇总数字，不跟随图内选择或暂停快照。
      </footer>
    </section>
  )
}
