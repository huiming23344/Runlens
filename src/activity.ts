import type { Status, Step } from './types'
export type Usage = { input?: number; output?: number; cached?: number; reasoning?: number }
export type ToolStat = {
  success: number
  retry?: string
  name: string
  category: Step['category']
  count: number
  inferred: number
  errors: number
  retries: number
  duration: number
  measured: number
  first: string
  failed?: string
}
export type FileStat = { ids: string[]; path: string; changes: number; last: string }
export type Activity = {
  updated: number
  projectId: string
  sessionId: string
  turnId: string
  project: string
  parentId?: string
  title: string
  prompt: string
  start: number
  end?: number
  status: Status
  model?: string
  tokens?: number
  usage?: Usage
  tools: ToolStat[]
  files: FileStat[]
}
export type OpenActivity = (
  row: Activity,
  stepId?: string,
  view?: 'flow' | 'files' | 'tools' | 'learn',
) => void
export type AnalysisProps = { rows: Activity[]; open: OpenActivity }
