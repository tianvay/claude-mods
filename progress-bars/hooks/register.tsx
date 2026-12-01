import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Bar, Step } from '../types'

// Live plan progress bars above the prompt. Claude moves them through one local tool.
// No network, no processes, no files, no sounds, and no tool call is ever blocked.


const TOOL_NAME = 'progress'
const WIDTH = 24

const bars = atom({ plugin: 'progress-bars', key: 'bars' } as const, [] as Bar[])

type Input = {
  id?: string
  title?: string
  steps?: string[]
  next?: boolean
  done?: string[]
  active?: string
  failed?: string
  note?: string
  finish?: boolean
}

const DESCRIPTION = [
  'Shows a live progress bar above the user\'s prompt for multi-step work. Use it for tasks with 3 or more steps; skip it for quick ones.',
  'Create: {id, title, steps:["Step one", ...]} with 3-8 short step titles (at most 4 words, in the user\'s language). The first step becomes active.',
  'Move: {id, next:true} when the active step is done (the next one becomes active).',
  'Or: {id, done:["A"], active:"B"}; {id, failed:"B", note:"why"} on an error; {id, finish:true} when all work is done.',
  'Sending steps again under the same id replaces the plan, keeping steps already done by title.',
  'The result states done/total and the active step, so there is no need to check the bar.',
].join('\n')

const SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Bar id; reuse it for every update of this task' },
    title: { type: 'string', description: 'Bar title, on create' },
    steps: { type: 'array', items: { type: 'string' }, description: 'Step titles in order, on create or to replace the plan' },
    next: { type: 'boolean', description: 'Active step done, next one active' },
    done: { type: 'array', items: { type: 'string' }, description: 'Step titles to mark done' },
    active: { type: 'string', description: 'Step title to make active' },
    failed: { type: 'string', description: 'Step title that failed' },
    note: { type: 'string', description: 'Short note shown on the bar' },
    finish: { type: 'boolean', description: 'All work done: fill the bar' },
  },
  required: ['id'],
}

const activate = (steps: Step[], index: number): Step[] =>
  steps.map((s, i) => {
    if (i === index) return { ...s, status: 'active' }
    if (s.status === 'active') return { ...s, status: i < index ? 'done' : 'pending' }
    return s
  })

const mark = (steps: Step[], index: number, status: Step['status']): Step[] =>
  steps.map((s, i) => (i === index ? { ...s, status } : s))

const firstOpen = (steps: Step[]) => steps.findIndex(s => s.status === 'pending' || s.status === 'failed')

// applies one call to the stored bars; returns the new list and the text the model reads
function apply(list: Bar[], input: Input): { list: Bar[]; text: string; isError?: boolean } {
  const id = String(input.id ?? '').trim()
  if (!id) return { list, text: 'progress: id is required', isError: true }
  const prev = list.find(b => b.id === id)

  let bar: Bar
  if (input.steps && input.steps.length > 0) {
    const titles = input.steps.map(t => String(t).trim()).filter(Boolean).slice(0, 12)
    const wasDone = new Set(prev && !prev.isFinished ? prev.steps.filter(s => s.status === 'done').map(s => s.title) : [])
    let steps: Step[] = titles.map(title => ({ title, status: wasDone.has(title) ? 'done' : 'pending' }))
    const open = firstOpen(steps)
    if (open >= 0) steps = activate(steps, open)
    bar = { id, title: String(input.title ?? prev?.title ?? id), steps, isFinished: false }
  } else if (prev) {
    bar = { ...prev, steps: [...prev.steps] }
    if (input.title) bar.title = input.title
  } else {
    return { list, text: `progress: no bar "${id}" yet; create it with title and steps`, isError: true }
  }

  const find = (title: string) => bar.steps.findIndex(s => s.title.toLowerCase() === title.trim().toLowerCase())
  const missing: string[] = []

  for (const title of input.done ?? []) {
    const i = find(title)
    if (i < 0) missing.push(title)
    else bar.steps = mark(bar.steps, i, 'done')
  }
  if (input.next) {
    const cur = bar.steps.findIndex(s => s.status === 'active')
    if (cur >= 0) bar.steps = mark(bar.steps, cur, 'done')
    const open = firstOpen(bar.steps)
    if (open >= 0) bar.steps = activate(bar.steps, open)
  }
  if (input.active) {
    const i = find(input.active)
    if (i < 0) missing.push(input.active)
    else bar.steps = activate(bar.steps, i)
  }
  if (input.failed) {
    const i = find(input.failed)
    if (i < 0) missing.push(input.failed)
    else bar.steps = mark(bar.steps, i, 'failed')
  }
  if (input.note !== undefined) bar.note = input.note || undefined
  if (input.finish) {
    bar.steps = bar.steps.map(s => (s.status === 'failed' ? s : { ...s, status: 'done' }))
    bar.isFinished = true
  } else if (bar.steps.length > 0 && bar.steps.every(s => s.status === 'done')) {
    bar.isFinished = true
  }

  if (missing.length > 0) {
    return {
      list,
      text: `progress: no step titled ${missing.map(m => `"${m}"`).join(', ')} on "${id}". Steps: ${bar.steps.map(s => s.title).join(' | ')}`,
      isError: true,
    }
  }

  const next = prev ? list.map(b => (b.id === id ? bar : b)) : [...list, bar]
  const done = bar.steps.filter(s => s.status === 'done').length
  const active = bar.steps.find(s => s.status === 'active')
  const failed = bar.steps.find(s => s.status === 'failed')
  const state = [bar.isFinished ? 'finished' : active ? `active: ${active.title}` : 'open', failed ? `failed: ${failed.title}` : '']
    .filter(Boolean)
    .join(', ')
  return { list: next, text: `${id}: ${done}/${bar.steps.length}, ${state}` }
}

const meter = (done: number, total: number) => {
  const filled = total === 0 ? 0 : Math.round((done / total) * WIDTH)
  return { filled: '█'.repeat(filled), empty: '░'.repeat(WIDTH - filled) }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({ name: TOOL_NAME, description: DESCRIPTION, inputSchema: SCHEMA, isDeferred: false })
    await $.command.register({ name: 'progress-clear', description: 'Remove all progress bars' })
    return next(e)
  })

  on('tool.run', { tool: 'mcp__progress-bars__progress' }, async ($, e) => {
    const input = e as unknown as Input
    let text = ''
    let isError = false
    try {
      await update($, bars, list => {
        const r = apply(list, input)
        text = r.text
        isError = r.isError === true
        return r.list
      })
    } catch (err) {
      return { deny: `progress: ${err instanceof Error ? err.message : String(err)}` }
    }
    return isError ? { deny: text } : { result: text }
  })

  on('command.run', { command: 'progress-clear' }, async $ => {
    await update($, bars, () => [])
    return { text: 'Progress bars cleared.' }
  })

  // finished bars leave when the person sends their next message
  on('prompt.submit', async ($, e, next) => {
    try {
      const list = await read($, bars)
      if (list.some(b => b.isFinished)) await update($, bars, all => all.filter(b => !b.isFinished))
    } catch {}
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, bars)
    if (e.props.hasSurvey || list.length === 0) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {list.map(bar => {
          const total = bar.steps.length
          const done = bar.steps.filter(s => s.status === 'done').length
          const failed = bar.steps.find(s => s.status === 'failed')
          const active = bar.steps.find(s => s.status === 'active')
          const m = meter(done, total)
          const color = failed ? 'error' : bar.isFinished ? 'success' : 'claude'
          const label = failed ? `✗ ${failed.title}` : bar.isFinished ? '✓ done' : active ? `▸ ${active.title}` : ''
          return (
            <Box key={bar.id} flexDirection="row" gap={1}>
              <Text weight="bold">{bar.title}</Text>
              <Text color={color}>{m.filled}</Text>
              <Text dimColor>{m.empty}</Text>
              <Text>
                {done}/{total}
              </Text>
              <Text color={failed ? 'error' : undefined} dimColor={!failed}>
                {label}
                {bar.note ? ` · ${bar.note}` : ''}
              </Text>
              <Button key={`close-${bar.id}`} label="✕" onPress={() => update($, bars, all => all.filter(b => b.id !== bar.id))} />
            </Box>
          )
        })}
      </Box>
    )
  })
}
