// Standard API text rates, USD per million tokens. See docs/pricing.md for dates and exclusions.
// Add explicit snapshot IDs only when confirmed by a model card. Never strip suffixes at lookup.
type Row = [string, string, string, string, string, string?]
const rows: Row[] = [
  ['2025-04-14', 'gpt-4.1', '2', '0.5', '8'],
  ['2025-04-14', 'gpt-4.1-mini', '0.4', '0.1', '1.6'],
  ['2025-04-14', 'gpt-4.1-nano', '0.1', '0.025', '0.4'],
  ['2025-05-16', 'codex-mini-latest', '1.5', '0.375', '6'],
  ['2025-08-07', 'gpt-5', '1.25', '0.125', '10', '2025-08-07'],
  ['2025-08-07', 'gpt-5-mini', '0.25', '0.025', '2', '2025-08-07'],
  ['2025-08-07', 'gpt-5-nano', '0.05', '0.005', '0.4', '2025-08-07'],
  ['2025-09-23', 'gpt-5-codex', '1.25', '0.125', '10'],
  ['2025-11-13', 'gpt-5.1', '1.25', '0.125', '10', '2025-11-13'],
  ['2025-11-13', 'gpt-5.1-codex', '1.25', '0.125', '10'],
  ['2025-11-13', 'gpt-5.1-codex-mini', '0.25', '0.025', '2'],
  ['2025-12-04', 'gpt-5.1-codex-max', '1.25', '0.125', '10'],
  ['2025-12-11', 'gpt-5.2', '1.75', '0.175', '14', '2025-12-11'],
  ['2026-01-14', 'gpt-5.2-codex', '1.75', '0.175', '14'],
  ['2026-02-24', 'gpt-5.3-codex', '1.75', '0.175', '14'],
  ['2026-03-05', 'gpt-5.4', '2.5', '0.25', '15', '2026-03-05'],
  ['2026-03-17', 'gpt-5.4-mini', '0.75', '0.075', '4.5', '2026-03-17'],
  ['2026-03-17', 'gpt-5.4-nano', '0.2', '0.02', '1.25', '2026-03-17'],
  ['2026-04-24', 'gpt-5.5', '5', '0.5', '30', '2026-04-23'],
  ['2026-07-09', 'gpt-5.6-terra', '2', '0.2', '12'],
  ['2026-07-09', 'gpt-5.6-luna', '0.2', '0.02', '1.2'],
  ['2026-09-03', 'gpt-6-astra', '10', '1', '50'],
  ['2026-09-22', 'gpt-6-sol', '2', '0.2', '10'],
  ['2026-09-22', 'gpt-6-luna', '0.1', '0.01', '0.5'],
  ['2026-09-29', 'gpt-6.1-sol', '2', '0.1', '10'],
  ['2026-10-26', 'gpt-6.1-terra', '1', '0.05', '5'],
  ['2026-11-17', 'gpt-6.2-astra', '8', '0.4', '40'],
  ['2026-11-17', 'gpt-6.2-sol', '2', '0.1', '10'],
  ['2026-12-11', 'gpt-6.3-astra', '8', '0.4', '40'],
]

// Claude's two cache lifetimes have different write rates. A missing lifetime
// must not silently receive the lower price.
type ClaudeRow = [string, string, string, string, string, string, string, string?]
const claude: ClaudeRow[] = [
  ['2025-05-22', 'claude-sonnet-4-20250514', '3', '0.3', '3.75', '6', '15'],
  ['2025-05-22', 'claude-opus-4-20250514', '15', '1.5', '18.75', '30', '75'],
  ['2025-08-05', 'claude-opus-4-1-20250805', '15', '1.5', '18.75', '30', '75'],
  ['2025-09-29', 'claude-sonnet-4-5', '3', '0.3', '3.75', '6', '15', '20250929'],
  ['2025-10-15', 'claude-haiku-4-5', '1', '0.1', '1.25', '2', '5', '20251001'],
  ['2025-11-24', 'claude-opus-4-5', '5', '0.5', '6.25', '10', '25', '20251101'],
  ['2026-02-05', 'claude-opus-4-6', '5', '0.5', '6.25', '10', '25'],
  ['2026-02-17', 'claude-sonnet-4-6', '3', '0.3', '3.75', '6', '15'],
  ['2026-04-16', 'claude-opus-4-7', '5', '0.5', '6.25', '10', '25'],
  ['2026-05-28', 'claude-opus-4-8', '5', '0.5', '6.25', '10', '25'],
  ['2026-06-30', 'claude-sonnet-5', '2', '0.2', '2.5', '4', '10'],
  ['2026-07-24', 'claude-opus-5', '5', '0.5', '6.25', '10', '25'],
  ['2026-09-22', 'claude-opus-5-5', '4', '0.2', '5', '8', '20'],
  ['2026-09-28', 'claude-sonnet-5-5', '2', '0.2', '2.5', '4', '10'],
  ['2026-10-07', 'claude-sonnet-5-5', '2', '0.1', '2.5', '4', '10'],
]

export const referenceRates: import('./prices').Price[] = [
  ...rows.flatMap(([date, id, input, cached, output, snapshot]) => {
    const ids = snapshot ? [id, id + '-' + snapshot] : [id]
    return ids.map((model) => ({ model, effective: date + 'T00:00:00.000Z', input, cached, output }))
  }),
  ...claude.flatMap(([date, id, input, cached, write5m, write1h, output, snapshot]) => {
    const ids = snapshot ? [id, id + '-' + snapshot] : [id]
    return ids.map((model) => ({
      model,
      effective: date + 'T00:00:00.000Z',
      input,
      cached,
      write5m,
      write1h,
      output,
    }))
  }),
]
