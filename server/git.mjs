import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, opendir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const oid = /^[0-9a-f]{40}$/
const limit = 40

async function directory(path) {
  if (!(await lstat(path)).isDirectory()) throw Error()
  return path
}

// Only a regular repository is supported. Do not follow .git files, symlinks,
// worktree pointers, object alternates or the repository's own config.
async function smallFile(path, maxBytes = 2048) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxBytes) throw Error()
    const data = Buffer.alloc(info.size)
    await file.read(data)
    return data.toString('utf8').trim()
  } finally {
    await file.close()
  }
}

async function readHead(git) {
  const head = await smallFile(join(git, 'HEAD'))
  if (oid.test(head)) return head
  const ref = head.match(/^ref: (refs\/heads\/[^\\:\x00-\x20]+)$/)?.[1]
  if (!ref || ref.split('/').some((part) => !part || part.startsWith('.'))) throw Error()
  let dir = git
  const parts = ref.split('/')
  if (parts.length > 32) throw Error()
  try {
    for (const part of parts.slice(0, -1)) dir = await directory(join(dir, part))
    const hash = await smallFile(join(dir, parts.at(-1)))
    if (!oid.test(hash)) throw Error()
    return hash
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  try {
    const packed = await smallFile(join(git, 'packed-refs'), 1024 * 1024)
    for (const entry of packed.split('\n')) {
      const [hash, name] = entry.split(' ')
      if (name === ref && oid.test(hash)) return hash
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
}

async function verifyObjects(objects) {
  let count = 0
  const until = Date.now() + 1500
  async function check(dir, depth) {
    if (depth > 4) throw Error()
    for await (const entry of await opendir(dir)) {
      if (++count > 100000 || Date.now() > until) throw Error('limit')
      if (!entry.isFile() && !entry.isDirectory()) throw Error()
      if (/^(?:http-)?alternates$/i.test(entry.name)) throw Error()
      if (entry.isDirectory()) await check(join(dir, entry.name), depth + 1)
    }
  }
  await check(await directory(objects), 0)
}

function relativeName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 256 &&
    !isAbsolute(name) &&
    !/[\x00-\x1f\x7f\\:@]/.test(name) &&
    name.split('/').every((part) => part && part !== '.' && part !== '..')
  )
}

function parseLog(text, from, to) {
  // Each commit starts with a NUL marker. The first path has a Git separator newline.
  const commits = []
  let truncated = false
  const fields = text.split('\0')
  for (let i = 0; i < fields.length - 1;) {
    if (fields[i++] !== '') throw Error()
    const hash = fields[i++]
    const time = Number(fields[i++])
    if (!oid.test(hash) || !Number.isSafeInteger(time)) throw Error()
    const files = []
    let first = true
    while (fields[i]) {
      const name = first ? fields[i].replace(/^\n/, '') : fields[i]
      first = false
      if (relativeName(name) && files.length < 80) files.push(name)
      else truncated = true
      i++
    }
    if (time < from || time > to) continue
    if (commits.length === limit) {
      truncated = true
      break
    }
    commits.push({ hash: hash.slice(0, 12), time: time * 1000, files })
  }
  return { commits, truncated }
}

async function history(root, from, to) {
  const git = await directory(join(root, '.git'))
  const head = await readHead(git)
  if (!head) return { commits: [], truncated: false }
  const objects = join(git, 'objects')
  await verifyObjects(objects)
  // A private, temporary bare repository exposes only the selected object store.
  // No log-supplied path, branch name, option or command reaches the executable.
  const sandbox = await mkdtemp(join(tmpdir(), 'runlens-head-'))
  try {
    await mkdir(join(sandbox, 'refs'))
    await writeFile(join(sandbox, 'HEAD'), head + '\n')
    const args = [
      '--bare',
      '--git-dir=' + sandbox,
      '--no-pager',
      '--no-replace-objects',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'protocol.allow=never',
      'log',
      '--format=%x00%H%x00%ct',
      '--name-only',
      '-z',
      '--no-color',
      '--no-show-signature',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--no-notes',
      '--max-count=' + (limit + 1),
      '--since-as-filter=@' + from,
      '--until=@' + to,
      head,
      '--',
    ]
    const { stdout } = await run('git', args, {
      cwd: sandbox,
      timeout: 3000,
      maxBuffer: 1024 * 1024,
      killSignal: 'SIGKILL',
      env: {
        PATH: (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter),
        HOME: sandbox,
        LC_ALL: 'C',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_ATTR_NOSYSTEM: '1',
        GIT_OBJECT_DIRECTORY: objects,
        GIT_NO_LAZY_FETCH: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: '',
        GIT_OPTIONAL_LOCKS: '0',
      },
    })
    return parseLog(stdout, from, to)
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
}

export async function gitWindow({ root, demo = false, session, turnId }) {
  const empty = (state) => ({ state, demo, commits: [], truncated: false })
  const turn = session?.turns?.find((t) => t.id === turnId)
  if (
    !turn ||
    !Number.isSafeInteger(turn.start) ||
    !Number.isSafeInteger(turn.end) ||
    turn.start <= 0 ||
    turn.end < turn.start ||
    turn.end > 8640000000000000
  )
    return empty('unknown')
  const from = Math.floor(turn.start / 1000),
    to = Math.floor(turn.end / 1000)
  let result
  if (demo) {
    if (session.id !== 'cart' || turn.id !== 'fix') return empty('empty')
    result = {
      truncated: false,
      commits: [
        {
          hash: '7e52ab410ce1',
          time: to * 1000,
          files: ['src/cart.ts', 'tests/cart.test.ts', 'docs/checkout.md'],
        },
      ],
    }
  } else {
    if (!root) return empty('unconfigured')
    if (!session.projectId) return empty('unverified')
    try {
      // The parser hashes the original cwd. Compare only the supplied root and
      // its canonical spelling, never a directory selected by the log itself.
      const configured = resolve(root)
      const canonical = await realpath(await directory(configured))
      if (
        ![configured, canonical].some(
          (path) => createHash('sha256').update(path).digest('hex').slice(0, 12) === session.projectId,
        )
      )
        return empty('mismatch')
      result = await history(canonical, from, to)
    } catch (err) {
      return empty(
        err.message === 'limit' || err.killed || err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
          ? 'limited'
          : 'unsupported',
      )
    }
  }
  const paths = new Set(
    (turn.steps ?? [])
      .filter((s) => !s.inferred && s.status === 'success')
      .flatMap((s) => (s.changes ?? []).map((c) => c.path)),
  )
  for (const commit of result.commits) commit.matches = commit.files.filter((path) => paths.has(path))
  return { state: result.commits.length ? 'ok' : 'empty', demo, ...result }
}
