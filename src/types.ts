export type Status = 'success' | 'error' | 'running' | 'unknown' | 'aborted'
export type Change = { path: string; diff?: string; kind?: string }
export type Step = {
  id: string
  name: string
  title: string
  category: 'command' | 'file' | 'mcp' | 'web' | 'agent' | 'message' | 'other'
  start: number
  end?: number
  status: Status
  input?: string
  output?: string
  changes?: Change[]
  agentId?: string
  retryOf?: string
  inferred?: boolean
  line?: number
  group?: string
}
export type Turn = {
  id: string
  prompt: string
  answer?: string
  start: number
  end?: number
  status: Status
  tokens?: number
  usage?: import('./activity').Usage
  steps: Step[]
  model?: string
}
export type Summary = {
  id: string
  project: string
  projectId?: string
  title: string
  start: number
  updated: number
  status: Status
  parentId?: string
  turnCount?: number
  revision?: string
}
export type Session = Summary & { turns: Turn[]; warnings?: string[] }
