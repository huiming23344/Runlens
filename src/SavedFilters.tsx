import { useState, type FormEvent } from 'react'
import { Bookmark, Check, Trash2, X } from 'lucide-react'
import { initial, type Filters } from './filters'

type Preset = { name: string; filters: Filters }
const valid = (entry: Preset) =>
  entry &&
  typeof entry.name === 'string' &&
  entry.name.length > 0 &&
  entry.name.length <= 40 &&
  entry.filters &&
  Object.keys(initial).every((key) => typeof entry.filters[key as keyof Filters] === 'string')
function load(storageKey: string): Preset[] {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
  if (!Array.isArray(saved)) throw new Error('Invalid saved filters')
  // Schemes from 0.2 had no source or label restriction.
  const entries = saved.map((entry) => ({ ...entry, filters: { source: '', label: '', ...entry?.filters } }))
  if (!entries.every(valid)) throw new Error('Invalid saved filters')
  return entries
}

export default function SavedFilters({
  filters,
  apply,
  demo,
  dismiss,
}: {
  filters: Filters
  apply: (filters: Filters) => void
  demo: boolean
  dismiss: () => void
}) {
  const key = demo ? 'runlens.demo.filters' : 'runlens.filters'
  const [saved, set] = useState<Preset[] | undefined>(() => {
    try {
      return load(key)
    } catch {
      return undefined
    }
  })
  const [name, rename] = useState('')
  const [feedback, say] = useState('')
  const change = (update: (entries: Preset[]) => Preset[] | undefined) => {
    try {
      const entries = update(load(key))
      if (!entries) return false
      if (entries.length) localStorage.setItem(key, JSON.stringify(entries))
      else localStorage.removeItem(key)
      set(entries)
      return true
    } catch {
      say('无法保存，请检查本机浏览器的存储设置。')
      return false
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const title = name.trim()
    if (!title) return
    if (filters.period === 'custom' && filters.to && filters.from > filters.to) {
      say('请先检查日期范围。')
      return
    }
    const ok = change((entries) => {
      if (entries.some((item) => item.name === title)) {
        say('已有同名方案，请换一个名称。')
        return
      }
      return [{ name: title, filters }, ...entries]
    })
    if (ok) {
      say('已保存「' + title + '」。')
      rename('')
    }
  }
  return (
    <section className="preset" aria-label="管理筛选方案">
      <div className="preset-head">
        <strong>筛选方案</strong>
        <button onClick={dismiss} aria-label="关闭筛选方案">
          <X size={17} />
        </button>
      </div>
      <p>仅在本浏览器保存名称和上方筛选条件。相对日期在使用时重新计算，不保存日志正文、费率或图内选择。</p>
      {saved ? (
        <>
          <form onSubmit={submit}>
            <input
              type="text"
              maxLength={40}
              placeholder="为当前筛选命名"
              autoComplete="off"
              aria-label="方案名称"
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
            <button className="outline" disabled={!name.trim()} type="submit">
              <Bookmark size={15} />
              保存当前筛选
            </button>
          </form>
          <div role="status">{feedback}</div>
          <div className="preset-list">
            {saved.map((item) => (
              <div className="preset-item" key={item.name}>
                <button
                  aria-label={'应用方案 ' + item.name}
                  title={item.name}
                  onClick={() => {
                    apply(item.filters)
                    say('已应用「' + item.name + '」。')
                  }}
                >
                  {JSON.stringify(filters) === JSON.stringify(item.filters) && <Check size={14} />}
                  <span>{item.name}</span>
                </button>
                <button
                  aria-label={'删除方案 ' + item.name}
                  onClick={() => {
                    if (
                      confirm('删除筛选方案「' + item.name + '」？') &&
                      change((entries) => entries.filter((x) => x.name !== item.name))
                    )
                      say('已删除方案。')
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p>本机存储不可用或保存内容异常。可继续手动筛选。</p>
      )}
    </section>
  )
}
