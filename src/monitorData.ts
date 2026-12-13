import type { Activity } from './activity.ts'

const minute = 60_000
export const staleAfter = 30 * minute
export const recentlyEnded = 24 * 60 * minute

export type Phase = 'active' | 'stale' | 'ended'
export type Signal = { row: Activity; at: number; phase: Phase; duration?: number }

export function signals(rows: Activity[], now: number): Signal[] {
  const result: Signal[] = []
  for (const row of rows) {
    const running = row.status === 'running'
    const at = running ? row.updated : row.end
    if (at === undefined || !Number.isFinite(at) || at <= 0 || at > now) continue
    if (!running && (row.status === 'unknown' || now - at > recentlyEnded)) continue
    const phase: Phase = running ? (now - at > staleAfter ? 'stale' : 'active') : 'ended'
    // Missing completion is not permission to keep a stale timer running.
    const stop = running ? now : at
    const duration = phase !== 'stale' && row.start > 0 && row.start <= stop ? stop - row.start : undefined
    result.push({ row, at, phase, duration })
  }
  const rank = { active: 0, stale: 1, ended: 2 }
  return result.sort((a, b) => rank[a.phase] - rank[b.phase] || b.at - a.at)
}

export function since(at: number, now: number) {
  const age = now - at
  if (age < minute) return '刚刚'
  if (age < 60 * minute) return Math.floor(age / minute) + ' 分钟前'
  if (age < 1440 * minute) return Math.floor(age / (60 * minute)) + ' 小时前'
  return Math.floor(age / (1440 * minute)) + ' 天前'
}
