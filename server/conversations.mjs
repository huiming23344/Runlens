import { createHash } from 'node:crypto'
import { basename, dirname, isAbsolute, relative } from 'node:path'

const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)
const count = (value) => Number.isSafeInteger(value) && value >= 0
const bounded = (text, max = 24000) =>
  text.length > max ? text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '') + '\n… [内容已截断]' : text
const compact = (text) => bounded(text.replace(/\s+/g, ' ').trim(), 125)
function key(value) {
  if (typeof value !== 'string' || !value) return
  return /^[a-z0-9_.-]{1,200}$/i.test(value) ? value : digest(value)
}
function fileName(file, cwd) {
  if (!isAbsolute(file)) return bounded(file, 1024)
  const local = cwd && relative(cwd, file)
  return local && !local.startsWith('..') ? bounded(local, 1024) : basename(file)
}

function classify(name) {
  if (/^mcp[._-]/i.test(name)) return 'mcp'
  if (/^(bash|powershell|run_shell_command|shell|exec_command)$/i.test(name)) return 'command'
  if (/^(web|google_search|fetch_url|search_web|browser)/i.test(name)) return 'web'
  if (/^(Task|Agent|TaskOutput|TaskStop|subagent|spawn_agent|delegate_to_agent)$/i.test(name)) return 'agent'
  if (
    /^(write|edit|multiedit|write_file|edit_file|replace|notebookedit|delete_file|apply_patch)$/i.test(name)
  )
    return 'file'
  return 'other'
}

// A partial replacement is a hunk, not the whole file. A Write alone cannot
// tell us if the target is new. Prefer the patch in the tool result when present.
function editHunk(edit) {
  const before = edit?.old_string ?? edit?.oldString
  const after = edit?.new_string ?? edit?.newString
  if (typeof before !== 'string' || typeof after !== 'string') return
  const mark = (v, sign) => (v ? bounded(v).replace(/\n$/, '').replace(/^/gm, sign) : '')
  return bounded(['@@', mark(before, '-'), mark(after, '+')].filter(Boolean).join('\n'))
}
function changeSet(args, path) {
  if (!path) return
  const edits = Array.isArray(args.edits) ? args.edits.slice(0, 100) : [args]
  const diff = edits.map(editHunk).filter(Boolean).join('\n')
  return [{ path, kind: 'update', diff: diff ? bounded(diff) : undefined }]
}
function patchFromResult(result) {
  if (typeof result?.diff === 'string') return bounded(result.diff)
  if (typeof result?.fileDiff === 'string') return bounded(result.fileDiff)
  if (!Array.isArray(result?.structuredPatch)) return
  const hunks = []
  let length = 0
  for (const h of result.structuredPatch) {
    if (!Array.isArray(h?.lines)) continue
    const header = [h.oldStart, h.oldLines, h.newStart, h.newLines].every(count)
      ? '@@ -' + h.oldStart + ',' + h.oldLines + ' +' + h.newStart + ',' + h.newLines + ' @@'
      : '@@'
    const text = header + '\n' + h.lines.slice(0, 24001).join('\n')
    hunks.push(text)
    if ((length += text.length) > 24000) break
  }
  if (hunks.length) return bounded(hunks.join('\n'))
}

function usageFor(raw) {
  // The creation breakdown contains the same writes as the top-level counter.
  // Neither is part of Anthropic's ordinary input_tokens.
  const cached = raw.cache_read_input_tokens
  const writes = raw.cache_creation
  const cacheWrite5m = writes?.ephemeral_5m_input_tokens
  const cacheWrite1h = writes?.ephemeral_1h_input_tokens
  const splitKnown = count(cacheWrite5m) && count(cacheWrite1h)
  const cacheWrite = raw.cache_creation_input_tokens ?? (splitKnown ? cacheWrite5m + cacheWrite1h : undefined)
  const incomplete = writes != null && cacheWrite == null && (cacheWrite1h != null || cacheWrite5m != null)
  const input =
    !incomplete && [raw.input_tokens, cached ?? 0, cacheWrite ?? 0].every(count)
      ? raw.input_tokens + (cached ?? 0) + (cacheWrite ?? 0)
      : undefined
  const output = raw.output_tokens
  const total = raw.total_tokens ?? input + output
  if (count(raw.total_tokens) && count(input) && count(output) && input + output !== total) return { total }
  const values = { input, output, total, cached, cacheWrite }
  if (count(cacheWrite) && (!splitKnown || cacheWrite5m + cacheWrite1h === cacheWrite)) {
    if (count(cacheWrite5m) && cacheWrite5m <= cacheWrite) values.cacheWrite5m = cacheWrite5m
    if (count(cacheWrite1h) && cacheWrite1h <= cacheWrite) values.cacheWrite1h = cacheWrite1h
  }
  if (!(cached <= input)) delete values.cached
  if (!(cacheWrite <= input)) delete values.cacheWrite
  return Object.fromEntries(Object.entries(values).filter(([, value]) => count(value)))
}

// One response can be rewritten as generation proceeds. Replace each snapshot
// in O(1) and keep a field only when every response supplies it.
const metrics = ['input', 'output', 'cached', 'cacheWrite', 'cacheWrite5m', 'cacheWrite1h']
function account(turn) {
  const sums = {},
    coverage = {}
  let size = 0,
    priced = 0
  return (response, next, cost) => {
    const before = response.usage
    if (!before) size++
    for (const metric of ['total', ...metrics]) {
      sums[metric] = (sums[metric] ?? 0) + (next[metric] ?? 0) - (before?.[metric] ?? 0)
      coverage[metric] =
        (coverage[metric] ?? 0) + Number(count(next[metric])) - Number(count(before?.[metric]))
    }
    if (Number.isFinite(cost) && cost >= 0) {
      if (response.cost == null) priced++
      turn.costUsd = (turn.costUsd ?? 0) - (response.cost ?? 0) + cost
      response.cost = cost
    }
    if (priced && priced < size) turn.costPartial = true
    else delete turn.costPartial
    // A revised usage snapshot can change the token numerator but cannot
    // extend the already closed request interval.
    if (response.measured && count(next.output)) {
      turn[response.measured] += next.output - response.counted
      response.counted = next.output
    }
    response.usage = next
    turn.tokens = coverage.total === size ? sums.total : undefined
    const details = {}
    for (const metric of metrics) if (coverage[metric] === size) details[metric] = sums[metric]
    turn.usage = Object.keys(details).length ? details : undefined
  }
}

export function createClaudeParser(file) {
  const source = 'claude'
  const stem = basename(file).replace(/\.jsonl(?:\.zst)?$/, '')
  const childFile = basename(dirname(file)) === 'subagents' && stem.startsWith('agent-')
  const rootId = childFile && key(basename(dirname(dirname(file))))
  const fileAgent = stem.startsWith('agent-') ? key(stem.slice(6)) : undefined
  const seenRows = new Set(),
    calls = new Map(),
    responses = new Map(),
    warnings = new Set()
  let line = 0,
    session = null,
    turn,
    cwd,
    title,
    now,
    request,
    record,
    lastText,
    pending,
    boundary,
    transcriptId
  const failures = new Map()
  const prefixed = (id) => source + ':' + key(id)
  const child = (parent, id) => parent + ':agent:' + key(id)
  function display(value) {
    if (value == null) return ''
    if (Array.isArray(value) && value.every((v) => v?.type === 'text' || v?.type === 'image'))
      value = value.map((v) => (v.type === 'image' ? '[图片]' : v.text)).join('\n')
    const clean = (k, v) => {
      if (typeof v !== 'string') return v
      if (v.startsWith('data:image/')) return '[图片]'
      if (/^(?:file_?path|absolute_path|path|cwd)$/i.test(k)) return fileName(v, cwd)
      if (cwd && isAbsolute(cwd) && cwd.length > 1) v = v.replaceAll(cwd + '/', '').replaceAll(cwd, '.')
      return bounded(v)
    }
    return bounded(typeof value === 'string' ? clean('', value) : JSON.stringify(value, clean, 2))
  }
  function identify(row) {
    cwd ||= typeof row.cwd === 'string' ? row.cwd : undefined
    const sessionId = key(row.sessionId ?? row.session?.id)
    const agent = fileAgent ?? key(row.agentId)
    const parentId = key(row.parentSessionId ?? row.session?.parentId)
    const root = rootId || sessionId || key(stem)
    if (!session) {
      const sub = agent && (childFile || row.isSidechain)
      const parent = rootId || parentId || (sub && root)
      session = {
        source,
        id: sub ? child(prefixed(parent), agent) : prefixed(root),
        parentId: parent ? prefixed(parent) : undefined,
        project: '未知项目',
        title: title || '未命名会话',
        start: now,
        updated: now,
        status: 'unknown',
        turns: [],
      }
    }
    if (cwd && !session.projectId) {
      session.project = basename(cwd) || '未知项目'
      session.projectId = digest(cwd)
    }
    session.updated = Math.max(now, session.updated)
  }
  function status(value) {
    if (value !== 'running' && pending) {
      turn.answer = pending
      pending = undefined
    }
    turn.status = session.status = value
    turn.end = value === 'running' ? undefined : now || undefined
    if (value !== 'running')
      for (const step of turn.steps) {
        if (step.status === 'running') step.status = value === 'aborted' ? 'aborted' : 'unknown'
      }
  }
  function begin(row, prompt) {
    if (turn?.status === 'running') status('unknown')
    turn = {
      id: key(row.promptId) || key(row.uuid) || 'turn-' + line,
      prompt,
      start: now,
      steps: [],
      status: 'running',
    }
    session.turns.push(turn)
    session.status = 'running'
    if (!title && session.turns.length === 1 && prompt) session.title = compact(prompt)
    request = lastText = pending = undefined
    boundary = prompt ? now : undefined
    failures.clear()
    record = account(turn)
  }
  function tool(call, index) {
    const id = key(call.id) || 'call-' + line + '-' + index
    if (calls.has(id)) return
    const name = typeof call.name === 'string' ? bounded(call.name, 255) : 'tool'
    const category = classify(name)
    const args = call.input ?? {}
    const path = args.file_path ?? args.filePath ?? args.path ?? args.absolute_path ?? args.notebook_path
    const local = typeof path === 'string' ? fileName(path, cwd) : undefined
    const input = display(args)
    const label = args.command || local || args.description || args.query || name
    const step = {
      id,
      name,
      category,
      input,
      title: compact(display(label)),
      line,
      start: now,
      status: 'running',
    }
    if (category === 'file') {
      step.changes = changeSet(args, local)
      if (step.changes?.[0]?.diff) step.changes[0].diff = display(step.changes[0].diff)
    }
    const signature = input.includes('[内容已截断]') ? undefined : name + '\0' + input
    if (signature && failures.has(signature)) step.retryOf = failures.get(signature)
    turn.steps.push(step)
    calls.set(id, { step, turn, signature })
  }
  function result(raw, meta) {
    const id = key(raw.tool_use_id ?? raw.id)
    const entry = calls.get(id)
    if (!entry) {
      warnings.add('部分工具结果缺少对应调用。')
      return
    }
    const { step, signature } = entry
    if (entry.finished) return
    entry.finished = true
    const response = raw.response ?? raw.content
    const detail = meta ?? response
    const code = detail?.exitCode ?? detail?.exit_code ?? response?.exit_code
    const failed =
      raw.is_error ||
      response?.is_error ||
      response?.isError ||
      response?.error ||
      response?.type?.endsWith?.('_error') ||
      detail?.isError ||
      detail?.success === false ||
      (code != null && Number(code) !== 0)
    step.status = detail?.interrupted ? 'aborted' : failed ? 'error' : 'success'
    if (now && step.start && now >= step.start) step.end = now
    step.output = display(response ?? detail)
    if (step.category === 'agent') {
      const agent = key(
        detail?.agentId ??
          detail?.subagentId ??
          response?.agentId ??
          step.output.match(/\bagentId:\s*([\w-]+)/)?.[1],
      )
      if (agent) step.agentId = child(session.id, agent)
      else if (detail?.sessionId && prefixed(detail.sessionId) !== session.id)
        step.agentId = prefixed(detail.sessionId)
    }
    if (step.changes?.length) {
      const change = step.changes[0]
      const patch = patchFromResult(detail)
      if (patch) change.diff = display(patch)
      else if (!change.diff && typeof detail?.originalFile === 'string' && typeof detail.content === 'string')
        change.diff = display(editHunk({ oldString: detail.originalFile, newString: detail.content }))
      if (detail?.type === 'create') {
        change.kind = 'add'
        if (!change.diff && typeof detail.content === 'string')
          change.diff = display(bounded(detail.content).replace(/\n$/, '').replace(/^/gm, '+'))
      }
    }
    if (entry.turn === turn && signature) {
      if (failed) failures.set(signature, id)
      else if (step.status === 'success') failures.delete(signature)
    }
  }

  function system(row) {
    if (row.type === 'api-request') {
      request = { start: now, requestId: row.requestId }
      return
    }
    if (!turn) return
    if (row.subtype === 'turn_result' || row.subtype === 'turn_duration') {
      const end = row.systemPayload ?? row
      const failed = end.isError || end.error || end.success === false || end.status === 'error'
      if (failed || turn.status === 'running' || turn.status === 'success')
        status(failed ? 'error' : 'success')
      request = undefined
      return
    }
  }
  function consume(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return
    // The parent log can mirror a child's transcript. Keep accounting local to
    // the file that owns the sidechain, and ignore copied parent entries.
    if (row.isSidechain && !fileAgent) return
    if (fileAgent && row.agentId && key(row.agentId) !== fileAgent) return
    if (childFile && row.isSidechain === false && !row.agentId) return
    if (transcriptId && row.sessionId && key(row.sessionId) !== transcriptId) return
    now = Number.isFinite(row.timestamp) ? row.timestamp : Date.parse(row.timestamp) || 0
    if (row.type === 'progress') {
      // A progress row may include an entire nested assistant message.
      // Link the child without ingesting its prompt or billing it twice.
      const step = calls.get(key(row.parentToolUseID ?? row.parentToolUseId))?.step
      const agent = key(row.data?.agentId)
      if (agent && step?.category === 'agent') step.agentId = child(session.id, agent)
      return
    }
    if (row.uuid) {
      if (seenRows.has(row.uuid)) return
      seenRows.add(row.uuid)
    }
    if (row.type === 'custom-title' && typeof row.customTitle === 'string') {
      title = compact(display(row.customTitle))
      if (session) session.title = title
      return
    }
    if (row.type === 'system' || row.type === 'api-request') {
      if (session) session.updated = Math.max(now, session.updated)
      system(row)
      return
    }
    if (!['user', 'assistant'].includes(row.type) || row.isMeta) return
    const msg = row.message ?? {}
    if (!now && !key(row.sessionId)) return
    if (msg.role && msg.role !== row.type) return
    const body = msg.content
    const parts = typeof body === 'string' ? [{ type: 'text', text: body }] : Array.isArray(body) ? body : []
    const usage = msg.usage
    if (
      !parts.some(
        (p) =>
          typeof p?.text === 'string' ||
          [
            'tool_use',
            'tool_result',
            'image',
            'server_tool_use',
            'web_search_tool_result',
            'thinking',
          ].includes(p?.type),
      ) &&
      !(
        row.type === 'assistant' &&
        usage &&
        (count(usage.input_tokens) || count(usage.output_tokens) || count(usage.total_tokens))
      )
    )
      return
    transcriptId ||= key(row.sessionId)
    identify(row)
    const text = display(
      parts
        .filter((p) => typeof p?.text === 'string' && !p.thought && (!p.type || p.type === 'text'))
        .map((p) => p.text)
        .join('\n'),
    ).trim()
    const results = parts.filter((p) => p?.type === 'tool_result' || p?.type === 'web_search_tool_result')
    if (row.type === 'user' && !results.length) {
      if (/^\[Request interrupted by user/.test(text)) {
        if (turn) status('aborted')
        return
      }
      begin(row, text)
      return
    }
    if (!turn) {
      const initial = request
      begin(row, '')
      request = initial
    }
    if (row.type !== 'assistant') {
      for (const part of results) result(part, row.toolUseResult)
      request = undefined
      if (results.length && turn.status === 'running') boundary = now
      return
    }
    const id = key(msg.id ?? row.requestId ?? row.uuid) || 'message-' + line
    let response = responses.get(id)
    if (response && response.turn !== turn) return
    if (!response) {
      response = { turn, request, boundary }
      boundary = undefined
      responses.set(id, response)
      request = undefined
    }
    const model = msg.model ?? row.model
    if (typeof model === 'string' && model && model !== '<synthetic>') {
      if (turn.model && turn.model !== model) {
        turn.model = 'mixed'
        warnings.add('同一轮包含多个模型，不能按单一模型价格估算。')
      } else turn.model = bounded(model, 200)
    }
    const tier = msg.service_tier ?? msg.usage?.service_tier
    if (typeof tier === 'string' && /^[a-z0-9._-]{1,48}$/i.test(tier))
      turn.tier = turn.tier && turn.tier !== tier ? 'mixed' : tier
    const cost = key(msg.id) ? row.costUSD : undefined
    const callsHere = parts.filter((p) => p?.type === 'tool_use' || p?.type === 'server_tool_use')
    const freshCall = callsHere.some((p) => !calls.has(key(p.id)))
    if (response.final && !freshCall && !response.implicit) {
      if (response.usage && Number.isFinite(cost))
        record(response, usage ? usageFor(usage) : response.usage, cost)
      for (const part of results) result(part, row.toolUseResult)
      return
    }
    if (model !== '<synthetic>') record(response, usage ? usageFor(usage) : (response.usage ?? {}), cost)
    callsHere.forEach((p, i) => tool(p, i))
    for (const part of results) result(part, row.toolUseResult)
    const stop = msg.stop_reason
    const final = Boolean(stop) || !('stop_reason' in msg)
    const timing = response.request
    const output = response.usage?.output
    if (final && !response.measured && count(output) && !row.isApiErrorMessage && stop !== 'error') {
      const matches = !timing?.requestId || !row.requestId || timing.requestId === row.requestId
      const direct = stop && timing?.start && matches
      const start = direct ? timing.start : !timing && (text || callsHere.length) && response.boundary
      const ms = start && now - start
      if (Number.isFinite(ms) && ms > 0 && ms <= 900000) {
        const timeKey = direct ? 'outputMs' : 'inferredMs'
        const tokenKey = direct ? 'measuredOutput' : 'inferredOutput'
        response.measured = tokenKey
        response.counted = output
        turn[timeKey] = (turn[timeKey] ?? 0) + ms
        turn[tokenKey] = (turn[tokenKey] ?? 0) + output
      }
    }
    response.final = final
    response.implicit = !('stop_reason' in msg)
    if (row.isApiErrorMessage || stop === 'error') {
      pending = undefined
      if (text) turn.answer = text
      status('error')
    } else if ((callsHere.length && stop !== 'end_turn') || stop === 'tool_use' || !final) {
      status('running')
      if (!final && !callsHere.length) {
        if (text) pending = text
        return
      }
      const note = text || pending
      if (note && note !== lastText) {
        lastText = note
        turn.steps.push({
          id: 'msg-' + line,
          name: 'commentary',
          title: compact(note),
          output: note,
          category: 'message',
          line,
          start: now,
          end: now,
          status: 'success',
        })
      }
      pending = undefined
    } else if (text || stop) {
      if (text) pending = undefined
      if (text) turn.answer = text
      status(stop === 'max_tokens' ? 'aborted' : 'success')
    }
  }
  return {
    feed(raw) {
      line++
      if (!raw) return
      try {
        consume(typeof raw === 'string' ? JSON.parse(raw) : raw)
      } catch {
        // Lost lines might have contained a tool wait or a new request.
        request = boundary = undefined
        warnings.add('部分日志行不完整或格式异常，已跳过。')
      }
    },
    get session() {
      if (!session?.turns.length) return null
      if (warnings.size) session.warnings = [...warnings]
      return session
    },
  }
}
