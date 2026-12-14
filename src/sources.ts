// Unmarked sessions predate the multi-source index and were parsed as Codex.
export function sourceName(key?: string) {
  if (!key || key === 'codex') return 'Codex'
  if (key === 'claude') return 'Claude Code'
  return key
}
