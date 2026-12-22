import { atom, read } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Activity, FileMark, Plan, Uplink } from '../types'

// The floating assistant (Documents/claude/activity-assistant) reads one file per session:
//   ~/.claude/activity-assistant/sessions/<session id>.json
// It is rewritten when something changed, and every HEARTBEAT_MS so the assistant can tell
// a quiet session from one that is gone.
const TICK_MS = 1000
const HEARTBEAT_MS = 5000

const NO_ACTIVITY: Activity = { phase: 'idle', phaseSince: 0, turnStartedAt: 0, running: [], turnTouched: [], turnCommitted: 0 }
const NO_PLAN: Plan = { title: '', steps: [], isFinished: false, startedAt: 0 }
const NO_UPLINK: Uplink = { present: false, isOn: false }

// Shapes as the panel writes them; another shape reads as the empty value.
const activity = atom({ plugin: 'activity-panel', key: 'activity' } as const, NO_ACTIVITY, { shape: 'a1' })
const files = atom({ plugin: 'activity-panel', key: 'files' } as const, {} as Record<string, FileMark>, { shape: 'f1' })
const plan = atom({ plugin: 'activity-panel', key: 'plan' } as const, NO_PLAN, { shape: 'p1' })
const planTitle = atom({ plugin: 'activity-panel', key: 'planTitle' } as const, '')
const uplink = atom({ plugin: 'activity-panel', key: 'uplink' } as const, NO_UPLINK, { shape: 'u1' })

let timer: Timer | undefined
let isBusy = false
let isEnded = false
let path = ''
let seen = ''
let writtenAt = 0
/** A permission prompt is open: the tool it is for. */
let asking: { tool: string; since: number } | undefined

async function folder($: EngineInterface): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  return home === '' ? '' : `${home.replace(/\\/g, '/')}/.claude/activity-assistant/sessions`
}

async function snapshot($: EngineInterface, id: string) {
  const a = await read($, activity)
  const f = await read($, files)
  const up = await read($, uplink)
  const title = await read($, planTitle)
  const marks = Object.entries(f)
  return {
    v: 1,
    id,
    cwd: await $.session.cwd(),
    // An automated notice is no title; the assistant then shows the project's name.
    title: title.startsWith('<') ? '' : title,
    asking,
    activity: {
      phase: a.phase,
      phaseSince: a.phaseSince,
      turnStartedAt: a.turnStartedAt,
      turnEndedAt: a.turnEndedAt,
      endReason: a.endReason,
      turnCommitted: a.turnCommitted,
      running: a.running.map(r => ({ id: r.id, tool: r.tool, label: r.label, startedAt: r.startedAt, timeoutMs: r.timeoutMs, isAgent: r.agentId !== undefined })),
      background: (a.background ?? []).map(b => ({ type: b.type, label: b.label })),
    },
    plan: await read($, plan),
    uplink: { isOn: up.present && up.isOn, waitSince: up.waitSince, waitUntil: up.waitUntil },
    counts: {
      opened: marks.filter(([, m]) => m.edited === 0).length,
      edited: marks.filter(([, m]) => m.edited > 0).length,
      committed: marks.filter(([, m]) => m.isCommitted).length,
    },
    recent: marks
      .sort(([, x], [, y]) => y.lastAt - x.lastAt)
      .slice(0, 5)
      .map(([p, m]) => ({ path: p, kind: m.isCommitted ? 'committed' : m.edited > 0 ? 'edited' : 'opened' })),
  }
}

/** Never throws and never overlaps itself: watching must not disturb the session. */
async function tick($: EngineInterface): Promise<void> {
  if (isBusy || isEnded) return
  isBusy = true
  try {
    const dir = await folder($)
    if (dir === '') return
    const id = await $.session.id()
    const target = `${dir}/${id}.json`
    // After /clear the process goes on under a new id.
    if (path !== '' && path !== target) await $.fs.remove(path).catch(() => undefined)
    path = target
    const snap = await snapshot($, id)
    const body = JSON.stringify(snap)
    const t = await $.clock.now()
    if (body === seen && t - writtenAt < HEARTBEAT_MS) return
    await $.fs.write(target, JSON.stringify({ ...snap, updatedAt: t }))
    seen = body
    writtenAt = t
  } catch {
    // tried again on the next tick
  } finally {
    isBusy = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    isEnded = false
    timer?.cancel()
    timer = $.clock.every(TICK_MS, () => void tick($))
    await tick($)
    return r
  })

  on('classic.PermissionRequest', async ($, e, next) => {
    asking = { tool: e.tool_name, since: await $.clock.now() }
    void tick($)
    return next(e)
  }).catch(($, e, next) => next(e))

  // Runs once the call was allowed: the prompt is answered.
  on('tool.run', async ($, e, next) => {
    asking = undefined
    return next(e)
  }).catch(($, e, next) => next(e))

  // Covers a prompt answered with no.
  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    asking = undefined
    return r
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) asking = undefined
    return r
  })

  on('session.end', async ($, e, next) => {
    // A /clear goes on in this process; the next tick writes under the new id.
    if (e.reason !== 'clear') {
      isEnded = true
      timer?.cancel()
    }
    if (path !== '') await $.fs.remove(path).catch(() => undefined)
    path = ''
    seen = ''
    return next(e)
  })
}
