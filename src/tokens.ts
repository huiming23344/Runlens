import { tokens, exactTokens } from '../plugins/runlens/skills/runlens-review/scripts/tokens.ts'
export { tokens, exactTokens }

export function tokenTitle(n?: number | null) {
  return n != null && Number.isFinite(n) ? exactTokens(n) + ' Token' : undefined
}

export function tokenLabel(n?: number) {
  return n != null && n >= 1000 ? tokens(n) + '（' + exactTokens(n) + '）' : tokens(n)
}
