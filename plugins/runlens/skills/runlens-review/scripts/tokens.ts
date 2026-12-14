// Shared by the dashboard and the self-contained Codex skill. Keep raw values
// for arithmetic, sorting, JSON, CSV and the exact-value affordances.
const units = ['', 'K', 'M', 'B', 'T']
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false })
const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export function tokens(n?: number | null): string {
  if (n == null || !Number.isFinite(n)) return '未知'
  if (!n) return '0'
  let value = Math.abs(n)
  if (value < 0.01) return n < 0 ? '>−0.01' : '<0.01'
  let scale = 0
  // Round once, including at 999.995K and 999.995M. Avoid "1000K".
  while (scale < units.length - 1 && value >= 999.995) {
    scale++
    value = Math.abs(n) / 1000 ** scale
  }
  return (n < 0 ? '−' : '') + decimal.format(value) + units[scale]
}

export function exactTokens(n?: number | null): string {
  if (n == null || !Number.isFinite(n)) return '未知'
  return grouped.format(n).replace('-', '−')
}
