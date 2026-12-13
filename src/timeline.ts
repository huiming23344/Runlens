import type { Step, Turn } from './types'

export function finish(step: Step, now: number): number | undefined {
  if (step.end !== undefined && step.end >= step.start) return step.end
  if (step.status === 'running' && now >= step.start) return now
}

export function extent(turn: Turn, now: number) {
  let start = turn.start
  let end = turn.end ?? (turn.status === 'running' ? now : turn.start)
  for (const step of turn.steps) {
    start = Math.min(start, step.start)
    end = Math.max(end, finish(step, now) ?? step.start)
  }
  return { start, duration: Math.max(0, end - start) }
}

// Count overlap of observed, non-empty intervals [start, end). An inferred
// expansion of an exec script does not prove its children ran concurrently.
export function concurrency(steps: Step[], now: number) {
  const edges: [number, number][] = []
  for (const step of steps) {
    if (step.inferred || step.category === 'message') continue
    const end = finish(step, now)
    if (end !== undefined && end > step.start) edges.push([step.start, 1], [end, -1])
  }
  edges.sort(([a, x], [b, y]) => a - b || x - y)
  let count = 0
  let peak = 0
  for (const [, delta] of edges) {
    count += delta
    peak = Math.max(count, peak)
  }
  return peak
}

export function elapsed(ms: number) {
  const sec = Math.floor(ms / 1000)
  const h = Math.floor(sec / 3600)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (h ? h + ':' : '') + pad(Math.floor(sec / 60) % 60) + ':' + pad(sec % 60)
}

export function span(ms: number) {
  if (ms < 1000) return Math.round(ms) + 'ms'
  if (ms < 60000) return +(ms / 1000).toFixed(1) + 's'
  return elapsed(ms)
}
