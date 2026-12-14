// Shared by Codex, the first document request and the browser. Never accept
// a URL, a directory, a search query, or a session identifier from a report.
const modes = ['demo', 'local'] as const
const agents = ['codex', 'claude', 'all'] as const
const periods = ['1', '7', '30', 'all'] as const
const views = ['overview', 'tools', 'budget'] as const

export function reportTarget(params: URLSearchParams) {
  if (params.size !== 4) return
  const mode = modes.find((x) => x === params.get('mode'))
  const agent = agents.find((x) => x === params.get('agent'))
  const days = periods.find((x) => x === params.get('days'))
  const view = views.find((x) => x === params.get('view'))
  if (mode && agent && days && view) return { mode, agent, days, view }
}

export type ReportTarget = NonNullable<ReturnType<typeof reportTarget>>
