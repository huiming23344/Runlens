const count = (n) => Number.isSafeInteger(n) && n >= 0

// Assign whole turns to their end time. A rolling wall-clock interval and
// the sum of the recorded request durations have different denominators.
function windowStats(rows, now, minutes) {
  const seconds = minutes * 60
  let turns = 0,
    known = 0,
    measured = 0,
    inferred = 0,
    inferredOutput = 0,
    inferredMs = 0,
    total = 0,
    output = 0,
    duration = 0
  for (const row of rows) {
    if (!Number.isFinite(row.end) || row.end <= now - seconds * 1000 || row.end > now) continue
    turns++
    if (count(row.tokens)) {
      known++
      total += row.tokens
    }
    if (count(row.measuredOutput) && Number.isFinite(row.outputMs) && row.outputMs > 0) {
      measured++
      output += row.measuredOutput
      duration += row.outputMs
    }
    // A turn can contain distinct measured and inferred requests. Keep the
    // request sets and their durations separate, including in the denominators.
    if (count(row.inferredOutput) && Number.isFinite(row.inferredMs) && row.inferredMs > 0) {
      inferred++
      inferredOutput += row.inferredOutput
      inferredMs += row.inferredMs
    }
  }
  return {
    minutes,
    turns,
    known,
    measured,
    inferred,
    inferredOutput: inferred ? inferredOutput : null,
    inferredMs: inferred ? inferredMs : null,
    inferredRate: inferred ? (inferredOutput * 1000) / inferredMs : null,
    tokens: known ? total : null,
    throughput: known ? total / seconds : null,
    measuredOutput: measured ? output : null,
    outputMs: measured ? duration : null,
    outputRate: measured ? (output * 1000) / duration : null,
  }
}

export function createDiagnostics() {
  let previous = process.cpuUsage()
  let started = performance.now()
  let cpuPercent = null,
    sampleMs = null
  // activity(false) reuses the exact Buffer while the SQLite version is stable.
  // Cache only numerical fields, dropping references to private labels.
  let version
  let samples = []
  return function diagnostics({ files, indexed, ready, demo, activity }) {
    const body = activity(false)
    if (version?.deref() !== body) {
      samples = JSON.parse(body).rows.map(
        ({ end, tokens, measuredOutput, outputMs, inferredOutput, inferredMs }) => ({
          end,
          tokens,
          measuredOutput,
          outputMs,
          inferredOutput,
          inferredMs,
        }),
      )
      version = new WeakRef(body)
    }
    const now = Date.now()
    const elapsed = performance.now() - started
    // Keep the same sample for simultaneous browser tabs.
    if (elapsed >= 500) {
      const cpu = process.cpuUsage()
      const micros = cpu.user - previous.user + cpu.system - previous.system
      sampleMs = Math.round(elapsed)
      cpuPercent = micros / (elapsed * 10)
      previous = cpu
      started += elapsed
    }
    return {
      now,
      demo: Boolean(demo),
      ready: Boolean(ready),
      files: count(files) ? files : null,
      indexed: count(indexed) ? indexed : null,
      rssBytes: process.memoryUsage.rss(),
      cpuPercent,
      sampleMs,
      windows: [1, 5, 15, 30].map((minutes) => windowStats(samples, now, minutes)),
    }
  }
}
