import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { gitWindow } from '../server/git.mjs'

const start = 1760000000000
const turn = {
  id: 'fix',
  start,
  end: start + 60000,
  steps: [
    { status: 'success', changes: [{ path: 'src/cart.ts' }, { path: '../ignored' }] },
    { status: 'success', inferred: true, changes: [{ path: 'notes.md' }] },
    { status: 'error', changes: [{ path: 'notes.md' }] },
  ],
}
const session = { id: 'cart', project: '../ignored', turns: [turn] }
const idFor = (path) => createHash('sha256').update(path).digest('hex').slice(0, 12)
const query = (root, options = {}) =>
  gitWindow({ root, session: { ...session, projectId: root && idFor(root) }, turnId: 'fix', ...options })

async function repo(t) {
  const dir = await mkdtemp(join(tmpdir(), 'runlens-fixture-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'project')
  await mkdir(root)
  function git(time, ...args) {
    const when = new Date(time).toISOString()
    return execFileSync(
      'git',
      [
        '-c',
        'user.name=FictionalUser',
        '-c',
        'user.email=fake@example.invalid',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_AUTHOR_DATE: when,
          GIT_COMMITTER_DATE: when,
        },
      },
    )
  }
  git(start, 'init', '-q')
  function commit(at) {
    git(at, 'add', '.')
    git(at, 'commit', '-qm', 'Not for display', '--allow-empty')
    return git(at, 'rev-parse', 'HEAD').trim().slice(0, 12)
  }
  return { root, git, commit, dir }
}

test('demo is synthetic and missing configuration or invalid time windows do not read Git', async () => {
  assert.equal((await query(undefined)).state, 'unconfigured')
  for (const end of [undefined, NaN, start - 1, 'HEAD']) {
    assert.equal((await query('invalid', { session: { turns: [{ ...turn, end }] } })).state, 'unknown')
  }
  const data = await query('invalid', { demo: true })
  assert.equal(data.demo, true)
  assert.equal(data.state, 'ok')
  assert.deepEqual(data.commits[0].matches, ['src/cart.ts'])
})

test('Git timestamps include both endpoints, paths link only to verified changes and identity stays local', async (t) => {
  const { root, commit, git } = await repo(t)
  assert.equal((await query(root)).state, 'empty')
  commit(start - 1000)
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src', 'cart.ts'), 'hello')
  await writeFile(join(root, 'notes.md'), 'extra')
  await writeFile(join(root, 'private@example.invalid'), 'extra')
  const first = commit(start)
  const empty = commit(start + 20000)
  await writeFile(join(root, 'src', 'cart.ts'), 'world')
  const last = commit(turn.end)
  commit(turn.end + 1000)
  git(start, 'pack-refs', '--all')
  await writeFile(join(root, '.git', 'config'), 'invalid repo config is ignored')
  const head = await readFile(join(root, '.git', 'HEAD'))
  const result = await query(root)
  assert.equal(result.state, 'ok')
  assert.equal(result.truncated, true)
  assert.deepEqual(
    result.commits.map((c) => c.hash),
    [last, empty, first],
  )
  assert.deepEqual(result.commits[1].files, [])
  assert.deepEqual(result.commits[2].matches, ['src/cart.ts'])
  assert.deepEqual(result.commits[2].files, ['notes.md', 'src/cart.ts'])
  assert.doesNotMatch(JSON.stringify(result), /FictionalUser|example.invalid|Not for display|ignored/)
  assert.ok(!JSON.stringify(result).includes(root))
  assert.deepEqual(await readFile(join(root, '.git', 'HEAD')), head)
  assert.equal((await query(join(root, 'src'))).state, 'unsupported')
})

test('links and object alternates cannot select a different repository', async (t) => {
  const { root, commit, dir } = await repo(t)
  commit(start)
  const elsewhere = join(dir, 'other')
  await mkdir(elsewhere)
  await symlink(join(root, '.git'), join(elsewhere, '.git'))
  assert.equal((await query(elsewhere)).state, 'unsupported')
  const alternate = join(root, '.git', 'objects', 'info', 'alternates')
  await writeFile(alternate, 'another-object-dir')
  assert.equal((await query(root)).state, 'unsupported')
  await rm(alternate)
  await symlink(elsewhere, join(root, '.git', 'objects', 'link'))
  assert.equal((await query(root)).state, 'unsupported')
})

test('Git evidence requires matching cwd even if two projects share a name and timestamp', async (t) => {
  const a = await repo(t)
  const b = await repo(t)
  const hash = a.commit(start)
  const unrelated = await query(a.root, {
    session: { ...session, project: 'project', projectId: idFor(b.root) },
  })
  assert.equal(unrelated.state, 'mismatch')
  assert.deepEqual(unrelated.commits, [])
  assert.equal((await query(a.root, { session })).state, 'unverified')
  assert.equal(
    (await query(a.root + '/', { session: { ...session, projectId: idFor(a.root) } })).commits[0].hash,
    hash,
  )
})
