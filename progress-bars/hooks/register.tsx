import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Bar, Frame, Step, StepStatus } from '../types'

// A HUD-style progress bar above the prompt. It is always on while the mod is loaded:
// it follows Claude's own task list (the desktop app's plan, TodoWrite, or TaskCreate/TaskUpdate)
// by itself, and Claude can also drive it through one local tool.
// No network, no processes, no files, no sounds, and no tool call is ever blocked.

const TOOL_NAME = 'progress'
const TOOL = 'mcp__progress-bars__progress'
const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
const WRAP_TOOL = 'mcp__ccd_turn__wrap_up'
const PLAN_ID = 'plan'
const WIDTH = 40
const TICK_MS = 300

// HUD palette: readable on dark and light backgrounds
const CYAN = '#00C8F0'
const DEEP = '#2A6F86'
const OK = '#00C48C'
const BAD = '#FF4D6D'

const bars = atom({ plugin: 'progress-bars', key: 'bars' } as const, [] as Bar[])
const frame = atom({ plugin: 'progress-bars', key: 'frame' } as const, { tick: 0, now: 0 } as Frame)
const prompt = atom({ plugin: 'progress-bars', key: 'prompt' } as const, '')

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
  'Shows a live HUD progress bar above the user\'s prompt. The bar already follows your task list (update_plan, TodoWrite or TaskCreate/TaskUpdate) by itself, so do not call this tool for a plan you keep there.',
  'Use it only when you have no task-list tool, for any task with 3 or more steps.',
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

const mark = (steps: Step[], index: number, status: StepStatus): Step[] =>
  steps.map((s, i) => (i === index ? { ...s, status } : s))

const firstOpen = (steps: Step[]) => steps.findIndex(s => s.status === 'pending' || s.status === 'failed')

const advance = (steps: Step[]): Step[] => {
  const cur = steps.findIndex(s => s.status === 'active')
  let out = cur >= 0 ? mark(steps, cur, 'done') : steps
  const open = firstOpen(out)
  if (open >= 0) out = activate(out, open)
  return out
}

const allDone = (steps: Step[]) => steps.length > 0 && steps.every(s => s.status === 'done')

const shorten = (text: string, max: number) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

// applies one progress-tool call to the stored bars; returns the new list and the text the model reads
function apply(list: Bar[], input: Input, now: number): { list: Bar[]; text: string; isError?: boolean } {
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
    const startedAt = prev && !prev.isFinished ? prev.startedAt ?? now : now
    bar = { id, title: String(input.title ?? prev?.title ?? id), steps, isFinished: false, startedAt }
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
  if (input.next) bar.steps = advance(bar.steps)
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
  if (input.finish) bar.steps = bar.steps.map(s => (s.status === 'failed' ? s : { ...s, status: 'done' }))
  if (input.finish || allDone(bar.steps)) bar = finishBar(bar, now)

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

const finishBar = (bar: Bar, now: number): Bar =>
  bar.isFinished ? bar : { ...bar, isFinished: true, finishedAt: now }

// ---- mirroring Claude's own task list ----

type PlanItem = { content?: unknown; status?: unknown }
type PlanInput = { items?: PlanItem[]; advance?: boolean; done?: number[]; start?: number }
type Todo = { content?: unknown; status?: unknown }

const fromTaskStatus = (status: unknown): StepStatus =>
  status === 'completed' ? 'done' : status === 'in_progress' ? 'active' : 'pending'

// the plan bar, created fresh when there is none or the last one finished
const planBar = (list: Bar[], title: string, now: number): Bar => {
  const prev = list.find(b => b.id === PLAN_ID)
  if (prev && !prev.isFinished) return prev
  return { id: PLAN_ID, title, steps: [], isFinished: false, startedAt: now }
}

const putPlan = (list: Bar[], bar: Bar, now: number): Bar[] => {
  const settled = allDone(bar.steps) ? finishBar(bar, now) : bar
  return list.some(b => b.id === PLAN_ID) ? list.map(b => (b.id === PLAN_ID ? settled : b)) : [...list, settled]
}

const withSteps = (bar: Bar, steps: Step[]): Bar => ({ ...bar, steps: steps.slice(0, 12) })

function mirrorPlan(list: Bar[], input: PlanInput, title: string, now: number): Bar[] {
  let bar = planBar(list, title, now)
  if (Array.isArray(input.items) && input.items.length > 0) {
    if (bar.steps.length === 0) bar = { ...bar, title, startedAt: now }
    bar = withSteps(bar, input.items.map(it => ({ title: shorten(String(it.content ?? ''), 48), status: fromTaskStatus(it.status) })))
  }
  for (const n of input.done ?? []) {
    if (n >= 1 && n <= bar.steps.length) bar = withSteps(bar, mark(bar.steps, n - 1, 'done'))
  }
  if (input.advance) bar = withSteps(bar, advance(bar.steps))
  if (typeof input.start === 'number' && input.start >= 1 && input.start <= bar.steps.length) {
    bar = withSteps(bar, activate(bar.steps, input.start - 1))
  }
  if (bar.steps.length === 0) return list
  return putPlan(list, bar, now)
}

function mirrorTodos(list: Bar[], todos: Todo[], title: string, now: number): Bar[] {
  if (todos.length === 0) return list.filter(b => b.id !== PLAN_ID)
  let bar = planBar(list, title, now)
  if (bar.steps.length === 0) bar = { ...bar, title, startedAt: now }
  bar = withSteps(bar, todos.map(t => ({ title: shorten(String(t.content ?? ''), 48), status: fromTaskStatus(t.status) })))
  return putPlan(list, bar, now)
}

function mirrorTaskCreate(list: Bar[], key: string, subject: string, title: string, now: number): Bar[] {
  let bar = planBar(list, title, now)
  if (bar.steps.length === 0) bar = { ...bar, title, startedAt: now }
  bar = withSteps(bar, [...bar.steps, { title: shorten(subject, 48), status: 'pending', key }])
  return putPlan(list, bar, now)
}

function mirrorTaskUpdate(list: Bar[], key: string, status: unknown, subject: unknown, now: number): Bar[] {
  const prev = list.find(b => b.id === PLAN_ID)
  if (!prev || prev.isFinished) return list
  const i = prev.steps.findIndex(s => s.key === key)
  if (i < 0) return list
  let steps = [...prev.steps]
  if (status === 'deleted') steps.splice(i, 1)
  else {
    if (typeof subject === 'string' && subject.trim()) steps = steps.map((s, j) => (j === i ? { ...s, title: shorten(subject, 48) } : s))
    if (status === 'in_progress') steps = activate(steps, i)
    else if (status === 'completed') steps = mark(steps, i, 'done')
    else if (status === 'pending') steps = mark(steps, i, 'pending')
  }
  return putPlan(list, withSteps(prev, steps), now)
}

// ---- drawing ----

const pad2 = (n: number) => String(n).padStart(2, '0')
const clockText = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  return h > 0 ? `${h}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}` : `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`
}

// the meter's parts: done segments, the active step's span with a moving scanner, the rest
const meter = (bar: Bar, tick: number, isMoving: boolean) => {
  const total = bar.steps.length
  const done = bar.steps.filter(s => s.status === 'done').length
  const filled = total === 0 ? 0 : Math.round((done / total) * WIDTH)
  const hasActive = !bar.isFinished && bar.steps.some(s => s.status === 'active')
  const span = hasActive && total > 0 ? Math.max(1, Math.min(WIDTH - filled, Math.round(WIDTH / total))) : 0
  const at = isMoving && span > 0 ? tick % span : -1
  return {
    filled: '▰'.repeat(filled),
    before: at >= 0 ? '▰'.repeat(at) : '▰'.repeat(span),
    scanner: at >= 0 ? '▰' : '',
    after: at >= 0 ? '▰'.repeat(span - at - 1) : '',
    empty: '▱'.repeat(Math.max(0, WIDTH - filled - span)),
  }
}

const STEP_MARK: Record<StepStatus, string> = { done: '◆', active: '◈', pending: '◇', failed: '✖' }

// the timer is the module's own: a reload starts it again from session.start
let ticker: Timer | undefined

function stopTicker() {
  ticker?.cancel()
  ticker = undefined
}

// the scanner and the T+ clock run while a bar is open
async function syncTicker($: EngineInterface) {
  const list = await read($, bars)
  const isOpen = list.some(b => !b.isFinished)
  if (!isOpen) {
    stopTicker()
    await update($, frame, f => ({ ...f, now: Date.now() }))
    return
  }
  if (ticker) return
  ticker = $.clock.every(TICK_MS, () => {
    update($, frame, f => ({ tick: (f.tick + 1) % 1_000_000, now: Date.now() })).catch(() => {})
  })
}

// writes the bars after a mirrored task-list call; a failure here never touches the call itself
async function mirror($: EngineInterface, fn: (list: Bar[], title: string, now: number) => Bar[]) {
  try {
    const title = (await read($, prompt)) || 'Plan'
    const now = Date.now()
    await update($, bars, list => fn(list, title, now))
    await syncTicker($)
  } catch {}
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({ name: TOOL_NAME, description: DESCRIPTION, inputSchema: SCHEMA, isDeferred: false })
    await $.command.register({ name: 'progress-clear', description: 'Remove all progress bars' })
    try {
      await syncTicker($)
    } catch {}
    return next(e)
  })

  // tells Claude the bar is on and follows its task list
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const listTool = [PLAN_TOOL, 'TodoWrite', 'TaskCreate'].find(t => e.tools.includes(t))
    const text = listTool
      ? `The progress-bars mod is on: a HUD progress bar above the person's prompt follows your task list (${listTool}) by itself. Keep a task list for every task with 3 or more steps and move it as you go, so the bar moves too. Do not also call the \`progress\` tool for the same plan.`
      : 'The progress-bars mod is on: for every task with 3 or more steps, create a bar with the `progress` tool before the first step and move it as each step finishes, so the person can follow along.'
    return { sections: [...composed.sections, { id: 'progress-bars:auto', text, scope: 'session' as const }] }
  })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    const input = e as unknown as Input
    let text = ''
    let isError = false
    try {
      const now = Date.now()
      await update($, bars, list => {
        const r = apply(list, input, now)
        text = r.text
        isError = r.isError === true
        return r.list
      })
      await syncTicker($)
    } catch (err) {
      return { deny: `progress: ${err instanceof Error ? err.message : String(err)}` }
    }
    return isError ? { deny: text } : { result: text }
  }).catch(() => ({ deny: 'progress: the bar could not be updated' }))

  // the desktop app's task list
  on('tool.call', { tool: PLAN_TOOL }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId && ran.deny === undefined && ran.isError !== true) {
      await mirror($, (list, title, now) => mirrorPlan(list, e as unknown as PlanInput, title, now))
    }
    return ran
  }).catch(($, e, next) => next(e))

  // the desktop app's wrap-up closes the turn's plan
  on('tool.call', { tool: WRAP_TOOL }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId && ran.deny === undefined) {
      await mirror($, (list, _title, now) =>
        list.map(b =>
          b.id === PLAN_ID && !b.isFinished
            ? finishBar({ ...b, steps: b.steps.map(s => (s.status === 'failed' ? s : { ...s, status: 'done' as const })) }, now)
            : b,
        ),
      )
    }
    return ran
  }).catch(($, e, next) => next(e))

  // Claude Code's TodoWrite list
  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId && ran.deny === undefined && ran.isError !== true) {
      const todos = Array.isArray(e.todos) ? (e.todos as Todo[]) : []
      await mirror($, (list, title, now) => mirrorTodos(list, todos, title, now))
    }
    return ran
  }).catch(($, e, next) => next(e))

  // Claude Code's TaskCreate / TaskUpdate list
  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId && ran.deny === undefined && ran.isError !== true) {
      const result = ran.result as { task?: { id?: unknown; subject?: unknown } } | undefined
      const key = result?.task?.id
      const subject = result?.task?.subject ?? e.subject
      if (key !== undefined && typeof subject === 'string') {
        await mirror($, (list, title, now) => mirrorTaskCreate(list, String(key), subject, title, now))
      }
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId && ran.deny === undefined && ran.isError !== true) {
      await mirror($, (list, _title, now) => mirrorTaskUpdate(list, String(e.taskId), e.status, e.subject, now))
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'progress-clear' }, async $ => {
    await update($, bars, () => [])
    stopTicker()
    return { text: 'Progress bars cleared.' }
  })

  // finished bars leave when the person sends their next message; the prompt names the next plan
  on('prompt.submit', async ($, e, next) => {
    try {
      await update($, prompt, () => shorten(e.text, 56))
      const list = await read($, bars)
      if (list.some(b => b.isFinished)) await update($, bars, all => all.filter(b => !b.isFinished))
    } catch {}
    return next(e)
  }).catch(($, e, next) => next(e))

  // no animation while Claude waits for the person
  on('turn.complete', async ($, e, next) => {
    stopTicker()
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, bars)
    if (e.props.hasSurvey || list.length === 0) return next(e)
    const f = await read($, frame)
    const { Box, Button, Text } = $.ui.resolve(e)
    const isMoving = e.props.isWorking

    return (
      <Box flexDirection="column">
        {list.map(bar => {
          const total = bar.steps.length
          const done = bar.steps.filter(s => s.status === 'done').length
          const failed = bar.steps.find(s => s.status === 'failed')
          const active = bar.steps.find(s => s.status === 'active')
          const accent = failed ? BAD : bar.isFinished ? OK : CYAN
          const pct = total === 0 ? 0 : Math.round((done / total) * 100)
          const elapsed = bar.startedAt ? (bar.finishedAt ?? Math.max(f.now, bar.startedAt)) - bar.startedAt : 0
          const status = failed ? 'FAULT' : bar.isFinished ? 'COMPLETE' : isMoving ? 'ACTIVE' : 'STANDBY'
          const m = meter(bar, f.tick, isMoving)
          const close = (
            <Button key={`close-${bar.id}`} label="✕" onPress={() => update($, bars, all => all.filter(b => b.id !== bar.id))} />
          )

          if (e.props.isCollapsed) {
            return (
              <Box key={bar.id} flexDirection="row" gap={1}>
                <Text color={accent} mono bold>◢ {String(pct).padStart(3, '0')}%</Text>
                <Text weight="bold" wrap="truncate-end">{bar.title}</Text>
                <Text color={accent} mono>{active ? `◈ ${active.title.toUpperCase()}` : status}</Text>
                {close}
              </Box>
            )
          }

          return (
            <Box key={bar.id} flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1}>
              <Box flexDirection="row" justifyContent="space-between" gap={2}>
                <Box flexDirection="row" gap={1} flexShrink={1}>
                  <Text color={accent} mono bold>◢◤</Text>
                  <Text weight="bold" wrap="truncate-end">{bar.title}</Text>
                  <Text color={DEEP} mono>// {status}</Text>
                </Box>
                <Box flexDirection="row" gap={2}>
                  <Text color={DEEP} mono tabular>T+{clockText(elapsed)}</Text>
                  <Text color={accent} mono tabular>{pad2(done)}/{pad2(total)}</Text>
                  <Text color={accent} mono tabular bold>{String(pct).padStart(3, '0')}%</Text>
                  {close}
                </Box>
              </Box>
              <Box flexDirection="row">
                <Text color={accent} mono>{m.filled}</Text>
                <Text color={DEEP} mono>{m.before}</Text>
                <Text color={accent} mono bold>{m.scanner}</Text>
                <Text color={DEEP} mono>{m.after}</Text>
                <Text color={DEEP} dimColor mono>{m.empty}</Text>
              </Box>
              <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
                {bar.steps.map((s, i) => (
                  <Text
                    key={`${bar.id}-${i}`}
                    mono
                    color={s.status === 'failed' ? BAD : s.status === 'active' ? CYAN : s.status === 'done' ? DEEP : undefined}
                    bold={s.status === 'active'}
                    dimColor={s.status === 'pending'}
                  >
                    {STEP_MARK[s.status]} {s.status === 'active' ? s.title.toUpperCase() : s.title}
                  </Text>
                ))}
                {bar.note ? <Text color={failed ? BAD : DEEP} mono>» {bar.note}</Text> : null}
              </Box>
            </Box>
          )
        })}
      </Box>
    )
  })
}
