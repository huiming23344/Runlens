// A stable per-task fingerprint for portable local labels. This is a lookup key,
// not encryption. Use synchronous SHA-256 to keep task filters pure in render.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
])
const ror = (v: number, n: number) => (v >>> n) | (v << (32 - n))
const encoder = new TextEncoder()
export function taskHash(sessionId: string, turnId: string) {
  const bytes = encoder.encode(JSON.stringify([sessionId, turnId]))
  const data = new Uint8Array(64 * Math.ceil((bytes.length + 9) / 64))
  const view = new DataView(data.buffer)
  data.set(bytes)
  data[bytes.length] = 128
  view.setBigUint64(data.length - 8, 8n * BigInt(bytes.length))
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const words = new Uint32Array(64)
  for (let start = 0; start < data.length; start += 64) {
    let [a, b, c, d, e, f, g, h] = state
    for (let i = 0; i < 64; i++) {
      if (i < 16) words[i] = view.getUint32(start + i * 4)
      else {
        const x = words[i - 15],
          y = words[i - 2]
        words[i] =
          words[i - 16] +
          (ror(x, 7) ^ ror(x, 18) ^ (x >>> 3)) +
          words[i - 7] +
          (ror(y, 17) ^ ror(y, 19) ^ (y >>> 10))
      }
      const t = h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + words[i]
      const u = (ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))
      h = g
      g = f
      f = e
      e = (d + t) >>> 0
      d = c
      c = b
      b = a
      a = (t + u) >>> 0
    }
    ;[a, b, c, d, e, f, g, h].forEach((v, i) => (state[i] += v))
  }
  return [...state].map((v) => v.toString(16).padStart(8, '0')).join('')
}

export type Label = { id: string; name: string }
export type LibraryData = { items: Label[]; links: Record<string, string[]> }
export const emptyLibrary = (): LibraryData => ({ items: [], links: {} })
export const maxBytes = 2 * 1024 * 1024
const maxLabels = 100
const fold = (text: string) => text.normalize('NFKC').toLowerCase()
function clean(value: string) {
  const text = value.trim().normalize('NFC')
  if (!text || text.length > 40 || /[\u0000-\u001f\u007f]/.test(text))
    throw Error('标签名需为 1 至 40 个字符，不能包含换行。')
  return text
}
function checkLimit(data: LibraryData) {
  if (data.items.length > maxLabels) throw Error('标签库最多保存 100 个标签。')
  if (encoder.encode(JSON.stringify(data)).length > maxBytes)
    throw Error('标签库容量超过 2 MB，请减少标签或分配记录。')
  return data
}
export function setLabel(data: LibraryData, name: string, id?: string, task?: string): LibraryData {
  const text = clean(name)
  if (data.items.some((x) => x.id !== id && fold(x.name) === fold(text)))
    throw Error('标签已存在，请换个名称。')
  if (id)
    return checkLimit({ ...data, items: data.items.map((x) => (x.id === id ? { ...x, name: text } : x)) })
  const item = { name: text, id: crypto.randomUUID() }
  const next = { ...data, items: [...data.items, item] }
  return task ? toggleLabel(next, task, item.id) : checkLimit(next)
}
export function toggleLabel(data: LibraryData, task: string, id: string): LibraryData {
  if (!data.items.some((x) => x.id === id)) return data
  const links = { ...data.links }
  const prev = links[task] ?? []
  links[task] = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
  if (!links[task].length) delete links[task]
  return checkLimit({ ...data, links })
}
export function deleteLabel(data: LibraryData, id: string): LibraryData {
  const links: LibraryData['links'] = {}
  for (const [hash, ids] of Object.entries(data.links)) {
    const kept = ids.filter((x) => x !== id)
    if (kept.length) links[hash] = kept
  }
  return { items: data.items.filter((x) => x.id !== id), links }
}

// The export contains only user-supplied names, task hashes and positional
// indices. Locally generated label IDs are only preserved in localStorage.
export function packageLabels(data: LibraryData, demo: boolean, local = false) {
  const positions = new Map(data.items.map((item, i) => [item.id, i]))
  const text = JSON.stringify({
    format: 'runlens.labels.v1',
    demo,
    names: data.items.map((x) => x.name),
    keys: local ? data.items.map((x) => x.id) : undefined,
    tasks: Object.fromEntries(
      Object.entries(data.links).map(([hash, ids]) => [hash, ids.map((id) => positions.get(id))]),
    ),
  })
  if (encoder.encode(text).length > maxBytes) throw Error('标签库容量超过 2 MB。')
  return text
}

export function readLabels(text: string, demo: boolean, local = false): LibraryData {
  const fail = () => {
    throw Error('文件格式无效，请使用 Runlens 的标签 JSON。')
  }
  if (encoder.encode(text).length > maxBytes) throw Error('请选择小于 2 MB 的标签文件。')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return fail()
  }
  if (parsed?.format !== 'runlens.labels.v1' || typeof parsed.demo !== 'boolean') return fail()
  if (parsed.demo !== demo) throw Error('演示标签与本机标签独立保存，请在对应模式下导入。')
  const { names, keys, tasks } = parsed
  if (
    !Array.isArray(names) ||
    names.length > maxLabels ||
    !tasks ||
    typeof tasks !== 'object' ||
    Array.isArray(tasks)
  )
    return fail()
  if (local && (!Array.isArray(keys) || keys.length !== names.length || new Set(keys).size !== keys.length))
    return fail()
  const items = names.map((name, i) => {
    if (typeof name !== 'string') return fail()
    const id = local ? keys[i] : crypto.randomUUID()
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return fail()
    return { name: clean(name), id }
  })
  if (new Set(items.map((x) => fold(x.name))).size !== items.length) return fail()
  const links: LibraryData['links'] = {}
  for (const [hash, row] of Object.entries(tasks)) {
    if (
      !/^[0-9a-f]{64}$/.test(hash) ||
      !Array.isArray(row) ||
      !row.length ||
      row.length > items.length ||
      row.some((i) => !Number.isInteger(i) || !items[i])
    )
      return fail()
    links[hash] = [...new Set(row.map((i) => items[i].id))]
  }
  return checkLimit({ items, links })
}
export function mergeLabels(current: LibraryData, imported: LibraryData) {
  const items = [...current.items]
  const ids = new Map<string, string>()
  for (const item of imported.items) {
    const match = items.find((x) => fold(x.name) === fold(item.name))
    if (!match) items.push(item)
    ids.set(item.id, match?.id ?? item.id)
  }
  const links = { ...current.links }
  for (const [hash, row] of Object.entries(imported.links)) {
    links[hash] = [...new Set([...(links[hash] ?? []), ...row.map((id) => ids.get(id)!)])]
  }
  return checkLimit({ items, links })
}
