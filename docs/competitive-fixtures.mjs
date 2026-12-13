// In a new directory, emit three synthetic Codex rollouts without running their commands.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = process.argv[2]
if (!root) throw new Error('Pass an empty sessions directory')
const first = join(root, '2026', '01', '01')
await mkdir(first, { recursive: true })
execFileSync(process.execPath, [fileURLToPath(new URL('./compare.mjs', import.meta.url)), '--fixture-only'], {
  cwd: first,
})
for (const [n, day, project, model, input, output] of [
  [2, 2, 'orchard', 'demo-small', 200, 40],
  [3, 3, 'bakery', 'demo-large', 400, 80],
]) {
  const date = '2026-01-0' + day
  const id = '00000000-0000-4000-8000-00000000000' + n
  const prompt = project === 'orchard' ? 'Check the pear counter' : 'Check the bread counter'
  const rows = []
  function row(type, payload) {
    rows.push({
      timestamp: new Date(Date.parse(date + 'T00:00:00Z') + rows.length * 1000).toISOString(),
      type,
      payload,
    })
  }
  const event = (type, data = {}) => row('event_msg', { type, turn_id: 't' + n, ...data })
  row('session_meta', { id, cwd: project, source: 'cli', model, timestamp: date + 'T00:00:00Z' })
  event('task_started')
  row('turn_context', { turn_id: 't' + n, cwd: project, model })
  event('user_message', { message: prompt })
  row('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] })
  row('response_item', {
    type: 'function_call',
    name: 'exec_command',
    call_id: 'check' + n,
    arguments: '{"cmd":"npm test"}',
  })
  row('response_item', {
    type: 'function_call_output',
    call_id: 'check' + n,
    output: 'Process exited with code 0\nOutput:\nPassed',
  })
  const usage = {
    input_tokens: input,
    output_tokens: output,
    total_tokens: input + output,
    cached_input_tokens: input / 2,
    reasoning_output_tokens: output / 4,
  }
  event('token_count', { info: { last_token_usage: usage, total_token_usage: usage } })
  event('agent_message', { message: 'All tests passed.' })
  row('response_item', {
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text: 'All tests passed.' }],
  })
  event('task_complete', { last_agent_message: 'All tests passed.' })
  const dir = join(root, ...date.split('-'))
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'rollout-' + date + 'T00-00-00-' + id + '.jsonl'),
    rows.map((x) => JSON.stringify(x)).join('\n') + '\n',
    { flag: 'wx' },
  )
}
