import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Pencil, Plus, Tag, Trash2, Upload } from 'lucide-react'
import {
  deleteLabel,
  emptyLibrary,
  maxBytes,
  mergeLabels,
  packageLabels,
  readLabels,
  setLabel,
  taskHash,
  toggleLabel,
  type LibraryData,
} from './labelData'
import './labels.css'

function load(demo: boolean) {
  const key = demo ? 'runlens.demo.labels' : 'runlens.labels'
  let data = emptyLibrary(),
    temporary = false
  try {
    const text = localStorage.getItem(key)
    if (text) data = readLabels(text, demo, true)
  } catch {
    temporary = true
  }
  return { data, demo, key, temporary }
}

export function useLabels(demo: boolean) {
  const [saved, save] = useState(() => load(demo))
  const snapshot = saved.demo === demo ? saved : load(demo)
  if (saved.demo !== demo) save(snapshot)
  const { data, key, temporary } = snapshot
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) save(load(demo))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [demo, key])
  const hash = useMemo(() => {
    const memo = new Map<string, string>()
    return (sessionId: string, turnId: string) => {
      const key = JSON.stringify([sessionId, turnId])
      let value = memo.get(key)
      if (!value) {
        value = taskHash(sessionId, turnId)
        if (memo.size < 30000) memo.set(key, value)
      }
      return value
    }
  }, [demo])
  return useMemo(
    () => ({
      ...snapshot,
      items: data.items,
      ids: (sessionId: string, turnId: string) =>
        data.items.length ? (data.links[hash(sessionId, turnId)] ?? []) : [],
      update(next: LibraryData) {
        let lost = temporary
        try {
          if (!lost) {
            if (next.items.length) localStorage.setItem(key, packageLabels(next, demo, true))
            else localStorage.removeItem(key)
          }
        } catch {
          lost = true
        }
        save({ ...snapshot, data: next, temporary: lost })
      },
    }),
    [snapshot, data, hash, key, demo, temporary],
  )
}

type Props = { library: ReturnType<typeof useLabels>; sessionId?: string; turnId?: string }

export default function Labels({ library, sessionId, turnId }: Props) {
  const { data, demo, items, update, temporary } = library
  const task = sessionId && turnId ? taskHash(sessionId, turnId) : undefined
  const selected = task ? (data.links[task] ?? []) : []
  const [draft, setDraft] = useState('')
  const [editing, edit] = useState('')
  const [name, rename] = useState('')
  const [deleting, confirm] = useState('')
  const [pending, preview] = useState<LibraryData>()
  const [error, warn] = useState('')
  const [message, tell] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const counts = useMemo(() => {
    const totals = new Map<string, number>()
    for (const row of Object.values(data.links))
      for (const id of row) totals.set(id, (totals.get(id) ?? 0) + 1)
    return totals
  }, [data])
  function failure(e: unknown) {
    warn(e instanceof Error ? e.message : '无法读取文件。')
    tell('')
  }
  function change(fn: () => LibraryData, ok: string) {
    try {
      update(fn())
      warn('')
      tell(ok)
      confirm('')
      edit('')
      return true
    } catch (e) {
      failure(e)
      return false
    }
  }
  function download() {
    try {
      const link = document.createElement('a')
      const file = new Blob([packageLabels(data, demo)], { type: 'application/json' })
      link.href = URL.createObjectURL(file)
      link.download = demo ? 'runlens-demo-labels.json' : 'runlens-labels.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    } catch (e) {
      failure(e)
    }
  }
  async function prepare(file: File) {
    preview(undefined)
    warn('')
    tell('')
    try {
      if (file.size > maxBytes) throw Error('请选择小于 2 MB 的标签文件。')
      preview(readLabels(await file.text(), demo))
    } catch (e) {
      failure(e)
    }
  }
  return (
    <section className="rl-labels">
      <h3>
        {task ? '本轮标签' : '标签库'}{' '}
        <small>
          {task ? '已选 ' + selected.length + ' / ' : ''}
          {items.length} 个
        </small>
      </h3>
      <p>
        {task ? '勾选多个标签，新建时直接添加到本轮。' : '在单轮回放中可以为任务添加多个标签。'}
        标签保存在当前浏览器，{demo ? '当前使用独立演示库。' : '不会写入原始会话。'}
      </p>
      {temporary && <p role="alert">无法读写标签库，操作仅在当前页面有效。请导出备份。</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (
            change(
              () => setLabel(data, draft, undefined, task),
              task ? '已创建标签并添加到本轮。' : '已创建标签。',
            )
          )
            setDraft('')
        }}
      >
        <input
          aria-label="新标签名称"
          placeholder="例如，值得复用"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={40}
        />
        <button className="rl-primary" disabled={!draft.trim()}>
          <Plus size={15} />
          创建标签
        </button>
      </form>
      <div role="status">{error || message}</div>
      {items.map(({ id, name: label }) => (
        <div className="rl-label" key={id}>
          {editing === id ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                change(() => setLabel(data, name, id), '已更新全部关联任务的标签名称。')
              }}
            >
              <input
                autoFocus
                aria-label="修改标签名称"
                value={name}
                maxLength={40}
                onChange={(e) => rename(e.target.value)}
              />
              <button disabled={!name.trim()}>保存</button>
              <button type="button" onClick={() => edit('')}>
                取消
              </button>
            </form>
          ) : (
            <>
              <label>
                {task ? (
                  <input
                    type="checkbox"
                    aria-label={label}
                    checked={selected.includes(id)}
                    onChange={() => change(() => toggleLabel(data, task, id), '本轮标签已更新。')}
                  />
                ) : (
                  <Tag size={16} />
                )}
                <span>{label}</span>
              </label>
              <small>{counts.get(id) ?? 0} 轮</small>
              <button
                aria-label={'重命名 ' + label}
                title="重命名"
                onClick={() => {
                  edit(id)
                  rename(label)
                  confirm('')
                }}
              >
                <Pencil size={15} />
              </button>
              <button
                aria-label={'删除 ' + label}
                title="删除"
                onClick={() => {
                  confirm(id)
                  edit('')
                }}
              >
                <Trash2 size={15} />
              </button>
            </>
          )}
          {deleting === id && (
            <div className="rl-confirm">
              将从全部任务中移除这个标签。
              <button onClick={() => change(() => deleteLabel(data, id), '已删除标签。')}>确认删除</button>
              <button onClick={() => confirm('')}>取消</button>
            </div>
          )}
        </div>
      ))}
      <h3>备份和迁移</h3>
      <p>
        JSON 含标签名称和任务的 SHA-256 摘要，不含日志正文或原始会话与任务
        ID。标签可能泄露敏感信息，摘要也可关联到相同记录。请仅在可信设备间传递。
      </p>
      <div className="rl-actions">
        <button onClick={download} disabled={!items.length}>
          <Download size={15} />
          导出标签
        </button>
        <button onClick={() => input.current?.click()}>
          <Upload size={15} />
          导入标签
        </button>
        <input
          hidden
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-label="导入标签文件"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void prepare(file)
            e.target.value = ''
          }}
        />
      </div>
      {pending && (
        <div className="rl-confirm">
          文件含 {pending.items.length} 个标签、{Object.keys(pending.links).length}{' '}
          轮关联。同名标签会合并，保留已有分配。
          <button
            onClick={() => {
              if (change(() => mergeLabels(data, pending), '已合并标签。')) preview(undefined)
            }}
          >
            合并导入
          </button>
          <button onClick={() => preview(undefined)}>取消</button>
        </div>
      )}
    </section>
  )
}
