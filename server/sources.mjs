import { lstat, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createClaudeParser } from './conversations.mjs'

// Only the process owner selects roots. Never accept a browser parameter or a
// project path found in an untrusted transcript as a directory to scan.
export function sourcePaths(root, { claude } = {}) {
  const paths = {}
  if (root) paths.codex = resolve(root)
  if (claude) paths.claude = resolve(claude)
  if (!paths.codex && !paths.claude) throw Error('请指定至少一个本机数据源')
  if (paths.codex && paths.codex === paths.claude) throw Error('两个来源不能指向同一目录')
  return paths
}

export function lineParser(source, file, codex) {
  return source === 'claude' ? createClaudeParser(file) : codex()
}

export async function inputs(source, root) {
  const results = []
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name)
      if (entry.isDirectory()) await walk(file)
      if (!entry.isFile() || !/\.jsonl(?:\.zst)?$/.test(entry.name)) continue
      const stat = await lstat(file)
      if (!stat.isFile()) continue
      const stamp = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
      // Preserve existing Codex cache keys. Other sources have their own namespace.
      const key = source === 'codex' ? file : 'claude:' + file
      results.push({ file, key, source, stamp, stat })
    }
  }
  if (!(await lstat(root)).isDirectory()) throw Error('请指定普通目录')
  await walk(root)
  return results
}
