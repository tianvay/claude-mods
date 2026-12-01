// Claude's own task list, mirrored into the panel (taken over from the progress-bars mod).
// Pure functions: each takes the stored plan and a tool call's input and returns the new plan.

import type { Plan, Step, StepStatus } from '../types'

export const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
export const WRAP_TOOL = 'mcp__ccd_turn__wrap_up'
const MAX_STEPS = 12
const TITLE_MAX = 48

export const NO_PLAN: Plan = { title: '', steps: [], isFinished: false, startedAt: 0 }

export const shorten = (text: string, max: number) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

const activate = (steps: Step[], index: number): Step[] =>
  steps.map((s, i) => {
    if (i === index) return { ...s, status: 'active' }
    if (s.status === 'active') return { ...s, status: i < index ? 'done' : 'pending' }
    return s
  })

const mark = (steps: Step[], index: number, status: StepStatus): Step[] =>
  steps.map((s, i) => (i === index ? { ...s, status } : s))

const advance = (steps: Step[]): Step[] => {
  const cur = steps.findIndex(s => s.status === 'active')
  let out = cur >= 0 ? mark(steps, cur, 'done') : steps
  const open = out.findIndex(s => s.status === 'pending' || s.status === 'failed')
  if (open >= 0) out = activate(out, open)
  return out
}

export const allDone = (steps: Step[]) => steps.length > 0 && steps.every(s => s.status === 'done')

const fromTaskStatus = (status: unknown): StepStatus =>
  status === 'completed' ? 'done' : status === 'in_progress' ? 'active' : 'pending'

/** The open plan, or a fresh one when there is none or the last one finished. */
function open(plan: Plan, title: string, now: number): Plan {
  if (plan.steps.length > 0 && !plan.isFinished) return plan
  return { title, steps: [], isFinished: false, startedAt: now }
}

const withSteps = (plan: Plan, steps: Step[]): Plan => ({ ...plan, steps: steps.slice(0, MAX_STEPS) })

/** Finishes a plan whose steps are all done. */
function settle(plan: Plan, now: number): Plan {
  if (plan.steps.length === 0) return NO_PLAN
  return allDone(plan.steps) && !plan.isFinished ? { ...plan, isFinished: true, finishedAt: now } : plan
}

export function finish(plan: Plan, now: number): Plan {
  if (plan.steps.length === 0 || plan.isFinished) return plan
  return { ...plan, steps: plan.steps.map(s => (s.status === 'failed' ? s : { ...s, status: 'done' as const })), isFinished: true, finishedAt: now }
}

type PlanItem = { content?: unknown; status?: unknown }
export type PlanInput = { items?: PlanItem[]; advance?: boolean; done?: number[]; start?: number }

/** The desktop app's update_plan. */
export function fromUpdatePlan(plan: Plan, input: PlanInput, title: string, now: number): Plan {
  let p = open(plan, title, now)
  if (Array.isArray(input.items) && input.items.length > 0) {
    if (p.steps.length === 0) p = { ...p, title, startedAt: now }
    p = withSteps(p, input.items.map(it => ({ title: shorten(String(it.content ?? ''), TITLE_MAX), status: fromTaskStatus(it.status) })))
  }
  for (const n of Array.isArray(input.done) ? input.done : []) {
    if (n >= 1 && n <= p.steps.length) p = withSteps(p, mark(p.steps, n - 1, 'done'))
  }
  if (input.advance === true) p = withSteps(p, advance(p.steps))
  if (typeof input.start === 'number' && input.start >= 1 && input.start <= p.steps.length) {
    p = withSteps(p, activate(p.steps, input.start - 1))
  }
  if (p.steps.length === 0) return plan
  return settle(p, now)
}

type Todo = { content?: unknown; status?: unknown }

/** Claude Code's TodoWrite. */
export function fromTodos(plan: Plan, todos: Todo[], title: string, now: number): Plan {
  if (todos.length === 0) return NO_PLAN
  let p = open(plan, title, now)
  if (p.steps.length === 0) p = { ...p, title, startedAt: now }
  p = withSteps(p, todos.map(t => ({ title: shorten(String(t.content ?? ''), TITLE_MAX), status: fromTaskStatus(t.status) })))
  return settle(p, now)
}

/** Claude Code's TaskCreate. */
export function fromTaskCreate(plan: Plan, key: string, subject: string, title: string, now: number): Plan {
  let p = open(plan, title, now)
  if (p.steps.length === 0) p = { ...p, title, startedAt: now }
  return withSteps(p, [...p.steps, { title: shorten(subject, TITLE_MAX), status: 'pending', key }])
}

/** Claude Code's TaskUpdate. */
export function fromTaskUpdate(plan: Plan, key: string, status: unknown, subject: unknown, now: number): Plan {
  if (plan.steps.length === 0 || plan.isFinished) return plan
  const i = plan.steps.findIndex(s => s.key === key)
  if (i < 0) return plan
  let steps = [...plan.steps]
  if (status === 'deleted') steps.splice(i, 1)
  else {
    if (typeof subject === 'string' && subject.trim()) steps = steps.map((s, j) => (j === i ? { ...s, title: shorten(subject, TITLE_MAX) } : s))
    if (status === 'in_progress') steps = activate(steps, i)
    else if (status === 'completed') steps = mark(steps, i, 'done')
    else if (status === 'pending') steps = mark(steps, i, 'pending')
  }
  return settle(withSteps(plan, steps), now)
}
