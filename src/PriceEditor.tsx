import { useRef, useState, type FormEvent } from 'react'
import { Download, Upload, Trash2, Pencil } from 'lucide-react'
import { emptyRates, modelLabel } from './budgetData'
import {
  localTime,
  localToIso,
  readPrices,
  writePrices,
  type Price,
  maxBytes,
  mergePrices,
  storageKey,
} from './prices'

export function loadPrices(demo: boolean) {
  try {
    const saved = localStorage.getItem(storageKey(demo))
    return saved === null ? [] : readPrices(saved)
  } catch {
    return undefined
  }
}
const stamp = (p: Price) => modelLabel(p) + ' · ' + localTime(new Date(p.effective)).replace('T', ' ')
const fields = [
  ['input', '普通输入'],
  ['cached', '缓存输入'],
  ['output', '输出'],
] as const
function report(error: unknown) {
  return error instanceof Error && error.name === 'Error' ? error.message : '请检查本机存储权限和可用空间。'
}

type Props = {
  models: string[]
  demo: boolean
  prices: Price[] | undefined
  setPrices: (p: Price[] | undefined) => void
}

export default function PriceEditor({ models, demo, prices, setPrices }: Props) {
  const initial = { tier: '', write: '', model: models.find(Boolean) ?? '', effective: '', ...emptyRates }
  const [draft, change] = useState(initial)
  const [editing, edit] = useState<Price>()
  const [incoming, preview] = useState<Price[]>()
  const [message, say] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const entries = prices ?? []
  function save(next: Price[], notice: string) {
    try {
      const current = loadPrices(demo)
      if (prices && (!current || writePrices(current) !== writePrices(prices))) {
        setPrices(current)
        edit(undefined)
        preview(undefined)
        say('其他页面修改了价格表，已重新读取，请核对后再操作。')
        return
      }
      if (next.length === 0) localStorage.removeItem(storageKey(demo))
      else localStorage.setItem(storageKey(demo), writePrices(next))
      setPrices(readPrices(writePrices(next)))
      edit(undefined)
      preview(undefined)
      change(initial)
      say(notice)
    } catch (error) {
      say(report(error))
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    try {
      if (draft.model === 'mixed') throw Error('请填写精确模型名，混合模型不能统一定价。')
      const effective = editing?.effective ?? localToIso(draft.effective)
      const { tier, write, ...base } = draft
      const value = { ...base, effective, ...(tier ? { tier } : {}), ...(write ? { write } : {}) }
      const next = [...entries.filter((p) => p !== editing), value]
      writePrices(next)
      save(next, '已保存 ' + stamp(value) + ' 的价格。')
    } catch (error) {
      say(report(error))
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([writePrices(entries)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = demo ? 'runlens-demo-prices.json' : 'runlens-prices.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function upload(file: File) {
    preview(undefined)
    say('')
    try {
      if (file.size > maxBytes) throw Error('价格表不能超过 256 KiB。')
      const next = readPrices(await file.text())
      const merged = mergePrices(entries, next)
      if (merged.length === entries.length) throw Error('没有可新增的价格版本。')
      preview(next)
    } catch (error) {
      say(report(error))
    }
  }
  const imported = incoming?.filter(
    (p) => !entries.some((v) => v.model === p.model && v.tier === p.tier && p.effective === v.effective),
  )
  return (
    <section>
      <div className="bud-head">
        <h3>本机价格表 · {entries.length} 个版本</h3>
        <div className="bud-actions">
          <button className="bud-clear" disabled={!entries.length} onClick={download}>
            <Download size={14} />
            导出价格表
          </button>
          <button className="bud-clear" disabled={!prices} onClick={() => picker.current?.click()}>
            <Upload size={14} />
            导入价格表
          </button>
          <input
            hidden
            ref={picker}
            aria-label="选择价格表文件"
            type="file"
            accept="application/json,.json"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              if (f) void upload(f)
            }}
          />
          <button
            className="bud-clear"
            disabled={!!prices && !entries.length}
            onClick={() => {
              if (confirm('清空当前模式的所有自定义历史价格？')) save([], '已清空本机价格表。')
            }}
          >
            清空价格表
          </button>
        </div>
      </div>
      <p>
        美元 / 百万
        Token。普通输入扣除缓存读取与写入，输出包含推理。不同写入时长统一使用手填单价。价格只保存在此浏览器，演示与本机记录分开。导出文件仅含自定义模型名、服务档位、生效时间、费率和格式信息。
      </p>
      {!prices ? (
        <p>本机价格表不可用或格式异常。请检查浏览器权限，或清空后重建。</p>
      ) : (
        <>
          <form className="bud-edit" onSubmit={submit}>
            <label>
              精确模型名
              <input
                autoComplete="off"
                maxLength={120}
                disabled={!!editing}
                list="bud-models"
                value={draft.model}
                onChange={(e) => change({ ...draft, model: e.target.value })}
              />
            </label>
            <datalist id="bud-models">
              {models.filter(Boolean).map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <label>
              生效时间
              <input
                type="datetime-local"
                disabled={!!editing}
                value={draft.effective}
                onChange={(e) => change({ ...draft, effective: e.target.value })}
              />
            </label>
            <label>
              服务档位
              <input
                maxLength={48}
                autoComplete="off"
                placeholder="标准"
                disabled={!!editing}
                value={draft.tier}
                onChange={(e) => change({ ...draft, tier: e.target.value })}
              />
            </label>
            {fields.map(([k, text]) => (
              <label key={k}>
                {text}
                <input
                  aria-label={'历史' + text + '单价'}
                  autoComplete="off"
                  inputMode="decimal"
                  placeholder="未填"
                  maxLength={16}
                  value={draft[k]}
                  onChange={(e) => change({ ...draft, [k]: e.target.value })}
                />
              </label>
            ))}
            <label>
              缓存写入
              <input
                aria-label="历史缓存写入单价"
                inputMode="decimal"
                autoComplete="off"
                placeholder="可选"
                maxLength={16}
                value={draft.write}
                onChange={(e) => change({ ...draft, write: e.target.value })}
              />
            </label>
            <button type="submit" className="bud-clear bud-cta">
              {editing ? '更新价格版本' : '保存价格版本'}
            </button>
          </form>
          {editing && (
            <button
              className="bud-clear"
              onClick={() => {
                edit(undefined)
                change(initial)
              }}
            >
              取消编辑
            </button>
          )}
          <small>
            标准档留空，其他档位须与日志精确匹配。用当前时区的本地时间填写，导入导出采用 UTC。可导入 Runlens
            JSON 价格表，最大 256 KiB，最多 500 条，冲突时整批取消。
          </small>
          {imported && incoming && (
            <div className="bud-preview">
              <b>待新增 {imported.length} 个版本</b>
              <div className="bud-versions">
                {imported.map((p) => (
                  <p key={stamp(p) + p.effective}>
                    {stamp(p)} · {p.input} / {p.cached} / {p.output}
                    {p.write && ' · 写入 ' + p.write}
                  </p>
                ))}
              </div>
              <div className="bud-actions">
                <button
                  className="bud-clear bud-cta"
                  onClick={() => {
                    try {
                      save(mergePrices(entries, incoming), '已导入 ' + imported.length + ' 个版本。')
                    } catch (error) {
                      say(report(error))
                    }
                  }}
                >
                  确认导入
                </button>
                <button className="bud-clear" onClick={() => preview(undefined)}>
                  取消导入
                </button>
              </div>
            </div>
          )}
          <div className="bud-versions">
            {entries.map((p) => (
              <div className="bud-version" key={modelLabel(p) + p.effective}>
                <div>
                  <b>{stamp(p)}</b>
                  <small>
                    输入 {p.input} · 缓存 {p.cached} · 输出 {p.output}
                    {p.write && ' · 写入 ' + p.write}
                  </small>
                </div>
                <button
                  className="bud-clear"
                  aria-label={'编辑 ' + stamp(p)}
                  onClick={() => {
                    edit(p)
                    change({ tier: '', write: '', ...p, effective: localTime(new Date(p.effective)) })
                    say('请修改上方价格后更新版本。')
                  }}
                >
                  <Pencil size={15} />
                </button>
                <button
                  className="bud-clear"
                  aria-label={'删除 ' + stamp(p)}
                  onClick={() => {
                    if (confirm('删除 ' + stamp(p) + ' 的价格？'))
                      save(
                        entries.filter((v) => v !== p),
                        '已删除价格版本。',
                      )
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      <div role="status">{message}</div>
    </section>
  )
}
