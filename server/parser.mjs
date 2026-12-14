import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { basename, isAbsolute, relative } from 'node:path'

const clip = (v, n = 24000) => (v.length > n ? v.slice(0, n) + '\n… [内容已截断]' : v)
const compact = (s) => clip(s.replace(/\s+/g, ' ').trim(), 125)
function format(v) {
  if (v == null) return ''
  if (typeof v === 'string') return clip(v)
  if (Array.isArray(v) && v.every((x) => typeof x?.text === 'string' || /image/.test(x?.type))) {
    return clip(v.map((x) => x.text ?? '[图片]').join('\n'))
  }
  return clip(
    JSON.stringify(v, (_, x) => (typeof x === 'string' && x.startsWith('data:image/') ? '[图片]' : x), 2),
  )
}
function decoded(v) {
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}
function stamp(v) {
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v
  return Date.parse(v) || 0
}
function duration(v) {
  if (Number.isFinite(v)) return v
  if (Number.isFinite(v?.secs)) return Math.round(v.secs * 1000 + (v.nanos || 0) / 1e6)
}
function outcome(item, fallback = 'success') {
  if (/abort|interrupt|cancel/i.test(item.status)) return 'aborted'
  if (
    /fail|error|declin|reject/i.test(item.status) ||
    item.success === false ||
    item.result?.isError ||
    item.result?.is_error ||
    item.result?.Err ||
    item.error ||
    (item.exit_code != null && Number(item.exit_code) !== 0)
  )
    return 'error'
  if (/running|in_?progress/i.test(item.status)) return 'running'
  return fallback
}
function category(name) {
  if (/^mcp[_.]|^mcp$/i.test(name)) return 'mcp'
  if (/^(exec_command|shell|shell_command|local_shell|write_stdin|command)$/.test(name)) return 'command'
  if (/^(apply_patch|file_change|write_file|edit_file)$/.test(name)) return 'file'
  if (/^web[._]|^web$|^browser[._]/.test(name)) return 'web'
  if (/agent|^collab/.test(name)) return 'agent'
  return 'other'
}
function describe(name, args) {
  const input = format(args)
  const cmd = args?.cmd ?? args?.command
  const title = compact(
    Array.isArray(cmd)
      ? cmd.join(' ')
      : typeof cmd === 'string'
        ? cmd
        : name.replace(/^mcp__/, '').replaceAll('__', ' · '),
  )
  return { name, category: category(name), title, input }
}
function changesFromPatch(patch) {
  if (typeof patch !== 'string') return []
  const changes = []
  for (const m of patch.matchAll(
    /^\*\*\* (Add|Delete|Update) File: (.+)\r?\n([\s\S]*?)(?=^\*\*\* (?:Add File|Delete File|Update File|End Patch)|$(?![\s\S]))/gm,
  )) {
    changes.push({ kind: m[1].toLowerCase(), path: m[2].trim(), diff: clip(m[3]) || undefined })
  }
  return changes
}
function changesFromItem(changes, cwd) {
  return Object.entries(changes || {}).map(([key, change]) => {
    const kind = String(change.kind?.type ?? change.kind ?? change.type ?? 'update').toLowerCase()
    let path = String(change.path ?? key)
    if (cwd && isAbsolute(path)) path = relative(cwd, path) || path
    let diff = change.unified_diff ?? change.unifiedDiff ?? change.diff
    if (!diff && typeof change.content === 'string' && /^(add|delete)$/.test(kind)) {
      diff = clip(change.content)
        .replace(/\n$/, '')
        .replace(/^/gm, kind === 'add' ? '+' : '-')
    }
    return { path, kind, diff: format(diff) || undefined }
  })
}

// Only a fallback for old logs without completed items. Never run the user's JS.
// Skip strings and comments, and preserve each literal arguments expression.
function operations(script) {
  const lex =
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\/|\btools\.(\w+)\s*\(|[()]/g
  const ops = []
  let level = 0,
    name,
    start
  for (const match of script.matchAll(lex)) {
    if (match[1] && level === 0) {
      name = match[1]
      start = match.index + match[0].length
      level = 1
    } else if (level && match[0].endsWith('(')) level++
    else if (level && match[0] === ')' && --level === 0) {
      ops.push(describe(name, decoded(script.slice(start, match.index).trim())))
    }
    if (ops.length >= 200) break
  }
  return ops
}

const tokenKeys = ['total', 'input', 'output', 'cached', 'reasoning']
const validCount = (n) => Number.isSafeInteger(n) && n >= 0
function consistentCounts(counts, warn) {
  if (!validCount(counts.total)) return
  if (
    validCount(counts.input) &&
    validCount(counts.output) &&
    counts.input + counts.output !== counts.total
  ) {
    warn?.('部分 Token 总量和输入、输出之和不一致，已保留日志总量，省略冲突明细。')
    return { total: counts.total }
  }
  if (counts.cached > counts.input || counts.cached > counts.total) delete counts.cached
  if (counts.reasoning > counts.output || counts.reasoning > counts.total) delete counts.reasoning
  if (counts.input > counts.total) delete counts.input
  if (counts.output > counts.total) delete counts.output
  return counts
}
function tokenCounts(source, warn) {
  if (!source) return
  const counts = {
    total: source.total_tokens,
    input: source.input_tokens,
    output: source.output_tokens,
    cached: source.cached_input_tokens ?? source.input_tokens_details?.cached_tokens,
    reasoning: source.reasoning_output_tokens ?? source.output_tokens_details?.reasoning_tokens,
  }
  for (const key of tokenKeys) if (!validCount(counts[key])) delete counts[key]
  // Cached and reasoning tokens are subsets. Never add them to the request total.
  if (source.total_tokens == null && validCount(counts.input + counts.output))
    counts.total = counts.input + counts.output
  return consistentCounts(counts, warn)
}

function combineCounts(a, b, sign = 1) {
  if (!a || !a.total) return b
  if (!b.total) return a
  const result = {}
  for (const key of tokenKeys) {
    // A missing field in one response makes the sum for that field unknown.
    const value = b[key] + sign * a[key]
    if (validCount(value)) result[key] = value
  }
  return consistentCounts(result)
}

function tokenTracker(warn) {
  const states = new WeakMap()
  let previous,
    inherited = false
  function record(target, payload, structured, late = false) {
    const cumulative = tokenCounts(
      structured ? payload.thread_token_usage : payload.info?.total_token_usage,
      target && warn,
    )
    const snapshot = structured && tokenCounts(payload.turn_token_usage, target && warn)
    const request = tokenCounts(
      structured ? payload.usage : payload.info?.last_token_usage,
      !snapshot && !cumulative && target ? warn : undefined,
    )
    if (!target) {
      // A fork may continue the parent's cumulative counter or start over.
      if (cumulative) {
        previous = cumulative
        inherited = true
      }
      return
    }
    if (!states.has(target))
      states.set(target, { responses: new Set(), baseline: inherited ? undefined : previous })
    const state = states.get(target)
    const before = previous
    if (structured) {
      if (!request && !snapshot) return
      if (payload.response_id && state.responses.has(payload.response_id) && !snapshot) return
      if (payload.response_id) state.responses.add(payload.response_id)
      // A snapshot already includes the request on this record. A later
      // response can still be incremental, but a late older snapshot cannot
      // roll the turn back.
      if (snapshot) {
        if (state.modern?.total > snapshot.total) return
        state.modern = snapshot
      } else state.modern = combineCounts(state.modern, request)
    } else if (!state.modern && !late) {
      let delta = request
      if (cumulative) {
        const fresh =
          !before || cumulative.total < before.total || (inherited && request?.total === cumulative.total)
        delta = fresh ? cumulative : combineCounts(before, cumulative, -1)
      }
      if (delta && (delta.total || !before || request?.total === 0))
        state.legacy = combineCounts(state.legacy, delta)
    }
    const counts = state.modern ?? state.legacy
    if (cumulative && (!late || !before || cumulative.total > before.total)) {
      previous = cumulative
      inherited = false
      // A modern thread snapshot is paired with an exact turn value. Restore
      // the turn start to cover later requests missing a thread snapshot.
      if (structured && counts && cumulative.total >= counts.total) {
        state.baseline = cumulative.total === counts.total ? undefined : combineCounts(counts, cumulative, -1)
        state.legacyCounter = undefined
      } else if (state.modern && combineCounts(state.baseline, state.modern)?.total === cumulative.total)
        state.legacyCounter = undefined
      else state.legacyCounter = cumulative
    } else if (!late && counts) {
      // New and legacy formats often report the same request. Derive the
      // thread total from the turn start once, never from both events.
      const estimate = combineCounts(state.baseline, counts)
      if (!state.legacyCounter || !state.modern || state.legacyCounter.total === estimate?.total) {
        previous = estimate
        if (state.modern) state.legacyCounter = undefined
      }
      inherited = false
    }
    if (!counts) return
    const { total, ...details } = counts
    target.tokens = total
    if (Object.keys(details).length) target.usage = details
    else delete target.usage
  }
  return record
}

// Request measurements and transcript boundaries have different meanings.
// Neither reading a task duration nor subtracting tool durations can recover
// model generation time. Only request-scoped facts contribute to outputMs.
function responseMetrics() {
  const states = new WeakMap()
  const pending = new Map()
  const tierOf = (value) =>
    typeof value === 'string' && /^[a-z0-9_-]{1,48}$/i.test(value) ? value : undefined
  const mergeTier = (a, b) => (a && b && a !== b ? 'mixed' : a || b)
  let sessionTier, nextTier
  function publish(turn, state, row, sign) {
    if (validCount(row.output) && (row.ms || row.interval)) {
      const [tokens, time] = row.ms ? ['measuredOutput', 'outputMs'] : ['inferredOutput', 'inferredMs']
      turn[tokens] = (turn[tokens] ?? 0) + sign * row.output
      turn[time] = (turn[time] ?? 0) + sign * (row.ms ?? row.interval)
      if (!turn[time]) {
        delete turn[tokens]
        delete turn[time]
      }
    }
    if (row.cost != null) {
      turn.costUsd = (turn.costUsd ?? 0) + sign * row.cost
      state.priced += sign
    }
  }
  return (turn, log) => {
    const p = log.payload ?? {}
    if (p.guardian) return
    const tier = tierOf(p.service_tier ?? p.usage_metadata?.service_tier ?? p.usage?.service_tier)
    if (log.type === 'session_meta') {
      sessionTier = tier
      return
    }
    if (!turn) {
      if (tier && log.type === 'turn_context') {
        if (p.turn_id) pending.set(p.turn_id, tier)
        else nextTier = tier
      }
      return
    }
    if (!states.has(turn)) {
      const context = pending.get(turn.id) ?? nextTier
      pending.delete(turn.id)
      nextTier = undefined
      states.set(turn, { rows: new Map(), starts: new Map(), priced: 0, tier: context })
    }
    const state = states.get(turn)
    state.tier = mergeTier(state.tier, tier)
    if (state.tier || sessionTier) turn.tier = state.tier || sessionTier
    const at = stamp(log.timestamp ?? p.timestamp)
    const type = log.type === 'event_msg' ? (p.item?.type ?? p.type) : log.type
    const rawId = p.response_id ?? p.request_id
    const id = typeof rawId === 'string' && rawId.length ? rawId : undefined
    if (['task_complete', 'task_failed', 'turn_aborted'].includes(type)) {
      state.boundary = undefined
      state.starts.clear()
      return
    }
    if (['request_started', 'response_started', 'raw_response_started'].includes(type) && id && at) {
      state.starts.set(id, p.started_at_ms ?? at)
      return
    }
    const item = log.type === 'response_item'
    const input =
      type === 'user_message' ||
      type === 'UserMessage' ||
      (item && ((p.type === 'message' && p.role === 'user') || /_call_output$/.test(p.type)))
    if (input) {
      state.boundary = at && turn.status === 'running' ? { start: at } : undefined
      return
    }
    if (
      state.boundary &&
      at >= state.boundary.start &&
      (['AgentMessage', 'agent_message', 'agent_reasoning', 'Reasoning'].includes(type) ||
        (item &&
          ((p.type === 'message' && p.role === 'assistant') ||
            p.type === 'reasoning' ||
            /_call$/.test(p.type))))
    )
      state.boundary.content = at
    const legacy = type === 'token_count' && p.info
    const modern = type === 'token_usage_record'
    const completion = ['raw_response_completed', 'response_completed', 'request_completed'].includes(type)
    if (!legacy && !modern && !completion) return
    if (completion && !id) return
    const usage = legacy ? p.info.last_token_usage : (p.usage ?? p.token_usage)
    const output = usage?.output_tokens
    const cumulative = legacy && p.info.total_token_usage?.total_tokens
    if (legacy) {
      if (state.modern || (validCount(cumulative) && state.cumulative === cumulative)) return
      state.cumulative = cumulative
    }
    if (modern) state.modern = true
    if (!usage && !(completion && id)) {
      state.boundary = undefined
      return
    }
    // A legacy counter can precede the matching structured record. Reuse
    // that observation, including its boundary, instead of charging twice.
    let row = id && state.rows.get(id)
    if (!row && !legacy && !state.boundary && state.lastLegacy && state.lastLegacy.output === output) {
      row = state.lastLegacy
      state.rows.delete(row.id)
      row.id = id ?? row.id
      state.rows.set(row.id, row)
    }
    if (!legacy) state.lastLegacy = undefined
    if (!row) {
      row = { id: id ?? Symbol() }
      state.rows.set(row.id, row)
      const boundary = state.boundary
      const elapsed = boundary && at - boundary.start
      if (boundary?.content && at >= boundary.content && elapsed > 0 && elapsed <= 900000)
        row.interval = elapsed
      state.boundary = undefined
    } else publish(turn, state, row, -1)
    if (legacy) state.lastLegacy = row
    if (validCount(output) && (usage.total_tokens == null || tokenCounts(usage)?.output === output))
      row.output ??= output
    if (!legacy) {
      const start = p.started_at_ms ?? p.request_started_at_ms ?? state.starts.get(id)
      const stop = p.completed_at_ms ?? (completion ? at : undefined)
      const ms =
        p.request_duration_ms ??
        p.usage_metadata?.request_duration_ms ??
        p.duration_ms ??
        (validCount(start) && validCount(stop) ? stop - start : undefined)
      if (Number.isFinite(ms) && ms > 0 && ms <= 900000) row.ms ??= ms
      if (id && (completion || row.ms)) state.starts.delete(id)
    }
    // Never treat a session total, pricing table or credit balance as a charge.
    const cost = usage?.cost_usd ?? (!legacy ? (p.cost_usd ?? p.usage_metadata?.cost_usd) : undefined)
    if (Number.isFinite(cost) && cost >= 0 && (id || validCount(cumulative))) row.cost ??= cost
    publish(turn, state, row, 1)
    if (state.priced && state.priced < state.rows.size) turn.costPartial = true
    else delete turn.costPartial
  }
}

export function createParser() {
  let session = null,
    cwd,
    agentPath,
    turn,
    line = 0,
    skip = 0,
    malformed = 0
  let now, model, defaultModel, explicit, lastMessage
  const usingDefaultModel = new WeakSet()
  const modelName = (value) => (typeof value === 'string' ? value.trim() || undefined : undefined)
  const calls = new Map(),
    wrappers = new Map(),
    failures = new Map()
  const turnsById = new Map()
  const completedIds = new Set()
  const warn = (message) => {
    const list = (session.warnings ??= [])
    if (!list.includes(message)) list.push(message)
  }
  const trackTokens = tokenTracker(warn)
  const metrics = responseMetrics()
  function begin(id, start = now, isExplicit = false) {
    if (turn && turn.id === id) {
      explicit ||= isExplicit
      return
    }
    if (turn?.status === 'running') {
      turn.status = 'unknown'
      for (const s of turn.steps) if (s.status === 'running') s.status = 'unknown'
    }
    turn = {
      id: id || 'turn-' + line,
      start,
      status: 'running',
      prompt: '',
      steps: [],
      model: model ?? defaultModel,
    }
    if (!model) usingDefaultModel.add(turn)
    session.turns.push(turn)
    turnsById.set(turn.id, turn)
    session.status = 'running'
    calls.clear()
    wrappers.clear()
    failures.clear()
    completedIds.clear()
    explicit = isExplicit
    lastMessage = undefined
  }
  function add(step) {
    turn.steps.push(step)
    calls.set(step.id, step)
    return step
  }
  function retry(step) {
    if (!step.input || step.category === 'message' || step.input.endsWith('[内容已截断]')) return
    const key = step.name + '\0' + step.input
    const previous = failures.get(key)
    if (previous && previous.id !== step.id && (previous.end ?? previous.start) <= step.start) {
      step.retryOf = previous.id
      if (step.status === 'success') failures.delete(key)
    }
    if (step.status === 'error') failures.set(key, step)
  }
  function finish(p) {
    const id = p.call_id ?? p.id
    const step = calls.get(id)
    const wrapper = wrappers.get(id)
    if (wrapper) {
      wrapper.closed = now
      if (wrapper.children || wrapper.inferred) return
    }
    if (!step) return
    if ((step.end != null || completedIds.has(id)) && !wrapper) {
      const result = decoded(p.output)
      if (step.category === 'agent') {
        step.agentId ??= result?.agent_id ?? result?.agent_thread_id
        step.output = format(result) || step.output
      } else step.output ||= format(result)
      return
    }
    const result = decoded(p.output)
    const output = format(result)
    const code =
      result?.exit_code ??
      result?.metadata?.exit_code ??
      output.match(/^(?:Process exited with code|exit[_ ]code[:=" ]+)\s*(-?\d+)\b/im)?.[1]
    const failed = code != null ? Number(code) !== 0 : /^(?:Error:|failed\b|工具调用失败)/i.test(output)
    step.status = outcome(
      result && typeof result === 'object' ? result : {},
      failed ? 'error' : /^aborted\b/.test(output) ? 'aborted' : 'success',
    )
    step.end = now
    step.output = output
    if (step.category === 'agent') step.agentId ??= result?.agent_id ?? result?.agent_thread_id
    if (wrapper) {
      const ops = operations(step.input)
      if (ops.length) {
        turn.steps.splice(turn.steps.indexOf(step), 1)
        wrapper.inferred = ops.map((op, idx) => {
          const child = add({
            ...op,
            id: id + '/' + idx,
            line: step.line,
            group: id,
            inferred: true,
            start: step.start,
            end: now,
            status: ops.length === 1 ? step.status : 'unknown',
            output:
              ops.length === 1 ? output : idx === 0 ? '[整组输出，无法分配到单次操作]\n' + output : undefined,
          })
          if (op.name === 'apply_patch') child.changes = changesFromPatch(op.input)
          return child
        })
        return
      }
    }
    retry(step)
  }
  function completed(item, p, running = false) {
    const id = item.id ?? item.call_id ?? p.call_id ?? 'item-' + line
    const kind = String(item.type).replaceAll('_', '').toLowerCase()
    let detail
    switch (kind) {
      case 'commandexecution': {
        const command = item.command ?? item.cmd ?? ''
        const cmd =
          Array.isArray(command) && /^-[a-z]*c$/.test(command[1]) ? command.slice(2).join(' ') : command
        detail = {
          ...describe('exec_command', { cmd, cwd: item.cwd }),
          output: format(item.aggregated_output ?? item.aggregatedOutput ?? item.output),
        }
        if (item.exit_code != null) detail.output += '\n[退出码 ' + item.exit_code + ']'
        break
      }
      case 'filechange': {
        const changes = changesFromItem(item.changes, cwd)
        detail = {
          ...describe(
            'apply_patch',
            changes.map((x) => x.path),
          ),
          changes,
          title: compact(changes.map((x) => x.path).join(', ')) || '文件变更',
          output: [item.stdout, item.stderr].filter(Boolean).map(format).join('\n'),
        }
        break
      }
      case 'mcptoolcall':
        detail = {
          ...describe('mcp__' + item.server + '__' + item.tool, decoded(item.arguments)),
          output: format(item.result ?? item.error),
        }
        break
      case 'extension':
      case 'websearch':
      case 'websearchcall':
        detail = {
          ...describe(item.kind ?? 'web.search', item.action ?? item.query),
          output: format(item.results),
        }
        break
      case 'imageview':
        detail = describe('view_image', item.path)
        break
      case 'dynamictoolcall':
        detail = {
          ...describe([item.namespace, item.tool].filter(Boolean).join('__'), item.arguments),
          output: format(item.content_items),
        }
        break
      case 'subagentactivity':
      case 'collabtoolcall':
      case 'collabagenttoolcall':
        detail = {
          ...describe(
            calls.get(id)?.name ?? item.tool ?? 'agent_' + item.kind,
            item.prompt ?? item.agent_path,
          ),
          category: 'agent',
          agentId: item.agent_thread_id ?? item.receiver_thread_ids?.[0],
          output: format(item.agents_states ?? item.kind),
        }
        break
      default:
        return
    }
    let step = calls.get(id)
    let group = step?.group
    // A yielded exec can report children after its output, even while another
    // wrapper is active. Match the original start interval, never just the last call.
    const started = p.started_at_ms ?? item.started_at_ms
    let outer = wrappers.get(item.parent_call_id ?? p.parent_call_id ?? id)
    if (!outer && !step && !['agent', 'message'].includes(detail.category)) {
      for (const w of wrappers.values()) {
        if (
          w.step.start <= (started ?? now) &&
          (w.closed == null || (started != null && started <= w.closed))
        )
          outer = w
      }
    }
    if (outer) {
      if (!outer.children++) {
        const stale = new Set(outer.inferred ?? [outer.step])
        turn.steps = turn.steps.filter((s) => !stale.has(s))
        for (const s of stale) calls.delete(s.id)
      }
      group = outer.step.id
      if (step === outer.step) step = null
    }
    const end = p.completed_at_ms ?? item.completed_at_ms ?? now
    const ms = duration(item.duration_ms ?? item.duration ?? p.duration_ms)
    const knownStart = started ?? (ms != null ? end - ms : step?.start)
    const start = knownStart ?? end
    if (!step) step = add({ id, start, line })
    if (running && completedIds.has(id)) return
    if (step.input) detail.input = step.input
    if (!detail.output) detail.output = step.output
    if (step.title && detail.category === 'command' && !item.command && !item.cmd) detail.title = step.title
    if (step.changes && !detail.changes?.length) detail.changes = step.changes
    const duplicate = completedIds.has(id)
    if (!running) completedIds.add(id)
    Object.assign(step, detail, {
      start,
      end: running || knownStart == null ? undefined : duplicate ? step.end : end,
      group,
      line,
      status: running ? 'running' : outcome(item, step.status === 'error' ? 'error' : 'success'),
    })
    if (!running) retry(step)
  }
  function consume(log) {
    const p = log.payload ?? {}
    const structured = log.type === 'token_usage_record'
    const legacy = log.type === 'event_msg' && p.type === 'token_count' && p.info
    if (skip) {
      if ((log.ordinal ?? line - 2) < skip) {
        if (structured || legacy) trackTokens(null, p, structured)
        return
      }
      skip = 0
    }
    now = stamp(log.timestamp ?? p.timestamp)
    if (log.type === 'session_meta') {
      if (session || !p.id || typeof p.id !== 'string') return
      cwd = typeof p.cwd === 'string' ? p.cwd : undefined
      defaultModel = modelName(p.model)
      metrics(null, log)
      agentPath = p.agent_path
      const parentId = p.parent_thread_id ?? p.source?.subagent?.thread_spawn?.parent_thread_id
      // Forked histories can include an entire parent transcript (even its metadata).
      if (parentId) skip = Number(p.subagent_history_start_ordinal) || 0
      session = {
        id: p.id,
        parentId,
        project: cwd ? basename(cwd) : '未知项目',
        projectId: cwd ? createHash('sha256').update(cwd).digest('hex').slice(0, 12) : undefined,
        title: p.agent_nickname || '未命名会话',
        start: stamp(p.timestamp) || now,
        updated: now,
        status: 'unknown',
        turns: [],
      }
      return
    }
    if (!session) return
    now ||= session.updated
    session.updated = Math.max(now, session.updated)
    if (log.type === 'turn_context') {
      metrics(p.turn_id ? turnsById.get(p.turn_id) : turn?.status === 'running' ? turn : undefined, log)
      const contextModel = modelName(p.model)
      if (contextModel) {
        model = contextModel
        if (turn && turn.status === 'running') {
          turn.model = model
          usingDefaultModel.delete(turn)
        }
      }
      return
    }
    const event = log.type === 'event_msg',
      response = log.type === 'response_item'
    const item = p.type === 'item_completed' || p.type === 'item_started' ? p.item : undefined
    const type = item?.type ?? p.type
    if (event && type === 'task_started') {
      begin(p.turn_id, p.started_at_ms ?? (stamp(p.started_at) || now), true)
      metrics(turn, log)
      return
    }
    const assignment =
      response &&
      type === 'agent_message' &&
      session.parentId &&
      (agentPath ? p.recipient === agentPath : p.author === '/root')
    if (
      assignment ||
      (event && (type === 'user_message' || type === 'UserMessage')) ||
      (response && type === 'message' && p.role === 'user')
    ) {
      const text = format(item?.content ?? p.message ?? p.content).trim()
      if (
        !text ||
        /^(?:# AGENTS\.md instructions|<environment_context>|<turn_aborted>|<user_instructions>|<subagent_notification>)/.test(
          text,
        )
      )
        return
      if (!turn || turn.status !== 'running' || (turn.prompt && turn.prompt !== text && !explicit))
        begin(p.turn_id)
      metrics(turn, log)
      if (!turn.prompt) {
        turn.prompt = text
        if (session.turns.length === 1) session.title = compact(text)
      } else if (turn.prompt !== text && !turn.prompt.endsWith('\n' + text))
        turn.prompt = clip(turn.prompt + '\n' + text)
      return
    }
    if (!turn && (item || (response && /^(?:function_call|custom_tool_call|web_search_call)$/.test(type))))
      begin(p.turn_id)
    const owner = p.turn_id ? (turnsById.get(p.turn_id) ?? (explicit ? undefined : turn)) : turn
    if (owner) metrics(owner, log)
    if (structured || legacy) {
      const target = owner
      if (structured && usingDefaultModel.has(target) && modelName(p.model)) {
        target.model = modelName(p.model)
        usingDefaultModel.delete(target)
      }
      if (!turn || target) trackTokens(target, p, structured, target !== turn)
      return
    }
    if (!turn) return
    if (event && /^(task_complete|turn_aborted|task_failed)$/.test(type)) {
      const target = p.turn_id && explicit ? session.turns.findLast((t) => t.id === p.turn_id) : turn
      if (!target) return
      target.status = type === 'turn_aborted' ? 'aborted' : type === 'task_failed' ? 'error' : 'success'
      if (target === turn) session.status = target.status
      target.end = p.completed_at_ms ?? (Number.isFinite(p.duration_ms) ? target.start + p.duration_ms : now)
      session.updated = Math.max(session.updated, target.end)
      if (p.last_agent_message) target.answer = format(p.last_agent_message)
      for (const s of target.steps)
        if (s.status === 'running') s.status = target.status === 'aborted' ? 'aborted' : 'unknown'
      return
    }
    if (
      (event && (type === 'AgentMessage' || type === 'agent_message')) ||
      (response && type === 'message' && p.role === 'assistant')
    ) {
      const text = format(item?.content ?? p.message ?? p.content)
      if (!text || lastMessage === text) return
      lastMessage = text
      if ((item ?? p).phase === 'commentary') {
        add({
          id: item?.id ?? p.id ?? 'msg-' + line,
          line,
          name: 'commentary',
          category: 'message',
          title: compact(text),
          output: text,
          status: 'success',
          start: p.started_at_ms ?? now,
          end: p.completed_at_ms ?? now,
        })
      } else turn.answer = text
      return
    }
    if (item) {
      completed(item, p, p.type === 'item_started')
      return
    }
    if (response && (type === 'function_call' || type === 'custom_tool_call')) {
      const id = p.call_id ?? p.id ?? 'call-' + line
      if (calls.has(id)) return
      const name = String(p.name || 'tool')
      const args = decoded(p.arguments ?? p.input)
      const step = add({ id, line, ...describe(name, args), start: now, status: 'running' })
      if (name === 'exec') wrappers.set(id, { step, children: 0 })
      if (name === 'apply_patch') {
        step.changes = changesFromPatch(args?.patch ?? args)
        step.title = compact(step.changes.map((x) => x.path).join(', ')) || name
      }
      return
    }
    if (response && (type === 'function_call_output' || type === 'custom_tool_call_output')) finish(p)
    else if (response && type === 'web_search_call') completed(p, p)
    else if (event && /^(exec_command|patch_apply|mcp_tool_call)_(begin|end)$/.test(type)) {
      const kind = type.startsWith('exec')
        ? 'CommandExecution'
        : type.startsWith('patch')
          ? 'FileChange'
          : 'McpToolCall'
      completed({ ...p, ...p.invocation, type: kind }, p, type.endsWith('_begin'))
    }
  }
  return {
    feed(raw) {
      line++
      if (!raw) return
      try {
        consume(typeof raw === 'string' ? JSON.parse(raw) : raw)
      } catch {
        malformed++
      }
    },
    get session() {
      if (session && malformed) warn('部分日志行不完整或格式异常，已跳过。')
      return session
    },
  }
}

export async function parseLines(lines) {
  const parser = createParser()
  for await (const line of lines) parser.feed(line)
  return parser.session
}
export async function parseSession(path) {
  return parseLines(createInterface({ input: createReadStream(path), crlfDelay: Infinity }))
}
