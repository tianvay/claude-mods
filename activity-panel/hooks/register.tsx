import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderNode, Timer } from 'claude-code'

import type { Activity, BgTask, DirEntry, FileMark, Phase, Plan, Running, SystemLoad, Uplink, UplinkEvent } from '../types'

import {
  arcReactor,
  extOf,
  fileChip,
  folderIcon,
  gauges,
  loadColor,
  onClock,
  pill,
  planSteps,
  rule,
  shimmerText,
  sweepBar,
  systemMonitor,
  thinBar,
} from './art'
import type { Art, ReactorMode } from './art'
import { NO_PLAN, PLAN_TOOL, WRAP_TOOL, finish, fromTaskCreate, fromTaskUpdate, fromTodos, fromUpdatePlan, shorten } from './plan'
import type { PlanInput } from './plan'
import { ARC } from './skins'
import { HISTORY, PROBE, advance, parseProbe, sparkline } from './system'
import type { CpuTimes } from './system'

const PANE = 'activity-panel'
const TITLE = 'Activity'
// One redraw a second is all the T+ clock needs; fewer redraws, fewer rebuilt images.
const TICK_MS = 1000
const MAX_TREE_ROWS = 400
const TOUCHED_PREVIEW = 5
const SLOW_MODEL_MS = 45_000
const SLOW_TOOL_MS = 30_000
const DEFAULT_SHELL_TIMEOUT_MS = 120_000

const EMPTY: Activity = {
  phase: 'idle',
  phaseSince: 0,
  turnStartedAt: 0,
  running: [],
  log: [],
  turnTouched: [],
  turnCommitted: 0,
}
const activity = atom({ plugin: 'activity-panel', key: 'activity' } as const, EMPTY, { shape: 'a1' })
const files = atom({ plugin: 'activity-panel', key: 'files' } as const, {} as Record<string, FileMark>, { shape: 'f1' })
const dirs = atom({ plugin: 'activity-panel', key: 'dirs' } as const, {} as Record<string, DirEntry[]>, { shape: 'd1' })
const expanded = atom({ plugin: 'activity-panel', key: 'expanded' } as const, { '': true } as Record<string, boolean>, { shape: 'e1' })
const now = atom({ plugin: 'activity-panel', key: 'now' } as const, 0)
const query = atom({ plugin: 'activity-panel', key: 'query' } as const, '')
const hidden = atom({ plugin: 'activity-panel', key: 'hidden' } as const, false)
const showAllTouched = atom({ plugin: 'activity-panel', key: 'showAllTouched' } as const, false)
const plan = atom({ plugin: 'activity-panel', key: 'plan' } as const, NO_PLAN, { shape: 'p1' })
const planTitle = atom({ plugin: 'activity-panel', key: 'planTitle' } as const, '')
const searchOpen = atom({ plugin: 'activity-panel', key: 'searchOpen' } as const, false)
const NO_UPLINK: Uplink = { present: false, isOn: false, events: [] }
const uplink = atom({ plugin: 'activity-panel', key: 'uplink' } as const, NO_UPLINK, { shape: 'u1' })
const system = atom({ plugin: 'activity-panel', key: 'system' } as const, null as SystemLoad | null, { shape: 's1' })

// Module variables start over on every reload; session.start sets them again.
let root = ''
let ticker: Timer | undefined

// ── Discord bridge (optional): its folder holds sessions_on/<id>, waiting/<id>.json and
// events/<id>.jsonl. No folder, no bridge: nothing about it is drawn. ──
const UPLINK_POLL_MS = 2000
/** The wait ring moves in steps of 1/120 of the wait, so its image changes rarely. */
const RELAY_STEPS = 120
const REPLY_FLASH_MS = 8000
const UPLINK_ROWS = 6
let bridgeDir = ''
let sessionId = ''
let uplinkTimer: Timer | undefined
let uplinkSeen = ''
let eventsMtime = -1
let eventsCache: UplinkEvent[] = []

async function findBridge($: $): Promise<string> {
  const set = await $.env.get('DISCORD_BRIDGE_DIR')
  if (set) return norm(set)
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  return home === '' ? '' : `${norm(home)}/Documents/claude/discord-bot`
}

async function readEvents($: $): Promise<UplinkEvent[]> {
  const path = `${bridgeDir}/events/${sessionId}.jsonl`
  const st = await $.fs.stat(path).catch(() => undefined)
  const mtime = st ? Number((st as { mtimeMs?: number }).mtimeMs ?? 0) : 0
  if (mtime === eventsMtime) return eventsCache
  eventsMtime = mtime
  if (!st) return (eventsCache = [])
  const text = await $.fs.read(path).catch(() => '')
  const list: UplinkEvent[] = []
  for (const line of String(text).split('\n')) {
    try {
      const v = JSON.parse(line) as UplinkEvent
      if (typeof v.at === 'number') list.push({ at: v.at, dir: v.dir, kind: String(v.kind), text: String(v.text ?? '') })
    } catch {
      // a half-written line: skipped
    }
  }
  return (eventsCache = list)
}

/** Reads the bridge's files; writes the atom only when something changed, so the pane redraws only then. */
async function pollUplink($: $) {
  if (bridgeDir === '' || sessionId === '') return
  let next: Uplink = NO_UPLINK
  if (await $.fs.exists(`${bridgeDir}/bridge.py`).catch(() => false)) {
    const isOn = await $.fs.exists(`${bridgeDir}/sessions_on/${sessionId}`).catch(() => false)
    let waitSince: number | undefined
    let waitUntil: number | undefined
    const raw = await $.fs.read(`${bridgeDir}/waiting/${sessionId}.json`).catch(() => '')
    if (raw !== '') {
      try {
        const w = JSON.parse(String(raw)) as { since?: number; until?: number }
        if (typeof w.since === 'number' && typeof w.until === 'number') {
          waitSince = w.since
          waitUntil = w.until
        }
      } catch {
        // being written: the next poll reads it
      }
    }
    next = { present: true, isOn, waitSince, waitUntil, events: await readEvents($) }
  }
  const seen = JSON.stringify(next)
  const t = await $.clock.now()
  if (seen !== uplinkSeen) {
    uplinkSeen = seen
    await update($, uplink, () => next)
  }
  // Between turns the ticker sleeps; while a reply is awaited or a reply just came in,
  // the wait read-outs and the flash still need the clock.
  const lastDown = [...next.events].reverse().find(x => x.dir === 'down')
  const isFlashing = lastDown !== undefined && Date.now() - lastDown.at < REPLY_FLASH_MS + UPLINK_POLL_MS
  if (!ticker && (next.waitUntil !== undefined || isFlashing)) await update($, now, () => t)
}

// The first-prompt question (a fixed rule of the person's): asked here as a click choice.
// It writes asked/<id> before the prompt goes on, so the bridge's own UserPromptSubmit
// hook, which runs inside next(e), stays silent; where this mod is not loaded that hook
// still asks by blocking the prompt.
const DISCORD_YES = 'Ja, einschalten'
const DISCORD_NO = 'Nein'
const DISCORD_QUESTION = 'Discord-Bridge für diese Sitzung einschalten?'
let isAskingDiscord = false

/** True when this session should be asked: bridge here, off, not yet asked, someone at the screen. */
async function shouldAskDiscord($: $): Promise<boolean> {
  if (bridgeDir === '' || sessionId === '') return false
  if ((await $.env.get('CLAUDE_CODE_SESSION_ATTENDED')) === '0') return false
  if (await $.fs.exists(`${bridgeDir}/disabled`).catch(() => false)) return false
  if (!(await $.fs.exists(`${bridgeDir}/bridge.py`).catch(() => false))) return false
  if (await $.fs.exists(`${bridgeDir}/asked/${sessionId}`).catch(() => false)) return false
  return !(await $.fs.exists(`${bridgeDir}/sessions_on/${sessionId}`).catch(() => false))
}

/** Asks, switches, and returns the note Claude reads beside the prompt. */
async function askDiscord($: $): Promise<string> {
  let answer = DISCORD_NO
  try {
    answer = (await $.ui.ask(DISCORD_QUESTION, { options: [DISCORD_YES, DISCORD_NO], header: 'Discord' })).trim()
  } catch {
    answer = DISCORD_NO // dismissed
  }
  const isYes = answer === DISCORD_YES || /^(ja|j|yes|y|an|ok|okay)\b/i.test(answer)
  await $.fs.write(`${bridgeDir}/asked/${sessionId}`, answer)
  if (isYes) {
    await $.fs.write(`${bridgeDir}/sessions_on/${sessionId}`, String(Date.now()))
    await safe(async () => {
      const path = `${bridgeDir}/events/${sessionId}.jsonl`
      const old = String(await $.fs.read(path).catch(() => ''))
      const line = JSON.stringify({ at: Date.now(), dir: 'info', kind: 'on', text: 'Bridge eingeschaltet' })
      await $.fs.write(path, (old === '' || old.endsWith('\n') ? old : old + '\n') + line + '\n')
    })
  }
  uplinkSeen = ''
  await safe(() => pollUplink($))
  $.ui.toast(isYes ? 'Discord-Bridge für diese Sitzung eingeschaltet.' : 'Discord-Bridge bleibt aus.')
  return isYes
    ? 'The Discord-bridge question was asked by the activity-panel mod and the user clicked yes: the bridge is ON for this session. Do not ask about it again. At turn end their Discord reply may come back as a Stop-hook message; ask questions as plain text at the end of the turn.'
    : 'The Discord-bridge question was asked by the activity-panel mod and the user chose no: the bridge stays OFF for this session. Do not ask about it again.'
}

function startUplink($: $) {
  if (uplinkTimer) return
  uplinkTimer = $.clock.every(UPLINK_POLL_MS, () => void safe(() => pollUplink($)))
}

// ── System load: one short shell run every two seconds, and only while the panel is on screen. ──
const SYSTEM_POLL_MS = 2000
let systemTimer: Timer | undefined
let cpuBefore: CpuTimes = []
let isProbing = false

async function pollSystem($: $) {
  if (isProbing) return
  isProbing = true
  try {
    if (!(await $.ui.panes()).some(p => p.id === PANE && p.isShown)) return
    const ran = await $.process.run(['sh', '-c', PROBE], { env: { LC_ALL: 'C' }, timeoutMs: 5000 })
    if (ran.exitCode !== 0) return stopSystem() // no /proc: not a Linux machine
    const sample = parseProbe(ran.stdout)
    const before = cpuBefore
    cpuBefore = sample.cpu
    await update($, system, old => advance(old, before, sample))
  } finally {
    isProbing = false
  }
}
function stopSystem() {
  systemTimer?.cancel()
  systemTimer = undefined
}
function startSystem($: $) {
  if (systemTimer) return
  systemTimer = $.clock.every(SYSTEM_POLL_MS, () => void safe(() => pollSystem($)))
}

/**
 * Each image's markup, tied to the clock once: the moment its content first showed.
 * While the content stays the same the markup stays byte for byte the same, so an
 * image the surface keeps keeps animating untouched; when the content changes (a new
 * colour, a step done) the new markup starts its animations where the clock says,
 * so the motion carries on instead of jumping back.
 */
const clocked = new Map<string, string>()
function clockedOnce(source: string, wallMs: number): string {
  const hit = clocked.get(source)
  if (hit !== undefined) return hit
  if (clocked.size > 200) clocked.clear()
  const out = onClock(source, wallMs)
  clocked.set(source, out)
  return out
}

type $ = EngineInterface

/** Bookkeeping never breaks the work it watches. */
async function safe(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch {
    // ignored on purpose
  }
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** Project-relative path when inside the project, else the absolute one. */
function rel(p: string): string {
  const n = norm(p)
  if (root === '') return n
  if (n.toLowerCase() === root.toLowerCase()) return ''
  if (n.toLowerCase().startsWith(root.toLowerCase() + '/')) return n.slice(root.length + 1)
  return n
}
const isInside = (r: string) => !/^([a-zA-Z]:)?\//.test(r)
const abs = (r: string) => (r === '' ? root : `${root}/${r}`)
const parentOf = (r: string) => (r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : '')
const baseOf = (r: string) => r.slice(r.lastIndexOf('/') + 1)

/** Keeps the middle out of a long text so both ends stay readable. */
function midShort(s: string, n: number): string {
  if (s.length <= n) return s
  const tail = Math.ceil((n - 1) * 0.6)
  return s.slice(0, n - 1 - tail) + '…' + s.slice(s.length - tail)
}

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}
const clockTime = (at: number) => new Date(at).toTimeString().slice(0, 8)
const short = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const pad2 = (n: number) => String(n).padStart(2, '0')
/** T+ clock: mm:ss, or h:mm:ss past an hour. */
function tPlus(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  return h > 0 ? `${h}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}` : `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`
}

type Described = {
  label: string
  path?: string
  verb?: NonNullable<Activity['current']>['verb']
  timeoutMs?: number
}

function describe(tool: string, a: Record<string, unknown>): Described {
  const str = (k: string) => (typeof a[k] === 'string' ? (a[k] as string) : undefined)
  const path = str('file_path') ?? str('notebook_path')
  switch (tool) {
    case 'Read':
      return { label: rel(path ?? ''), path, verb: 'reading' }
    case 'Edit':
    case 'NotebookEdit':
      return { label: rel(path ?? ''), path, verb: 'editing' }
    case 'Write':
      return { label: rel(path ?? ''), path, verb: 'writing' }
    case 'Grep':
    case 'Glob':
      return { label: `${str('pattern') ?? ''}${str('path') ? ' in ' + rel(str('path')!) : ''}` }
    case 'Bash':
    case 'PowerShell': {
      const bg = a.run_in_background === true
      const t = typeof a.timeout === 'number' ? (a.timeout as number) : DEFAULT_SHELL_TIMEOUT_MS
      return { label: (bg ? '[bg] ' : '') + short(str('command') ?? '', 80), timeoutMs: bg ? undefined : t }
    }
    case 'Agent':
      return { label: str('description') ?? str('subagent_type') ?? 'subagent' }
    case 'WebFetch':
      return { label: str('url') ?? '' }
    case 'WebSearch':
      return { label: str('query') ?? '' }
    default:
      return { label: short(str('description') ?? str('command') ?? str('query') ?? '', 60) }
  }
}

async function setPhase($: $, phase: Phase) {
  const t = await $.clock.now()
  await update($, activity, a => (a.phase === phase ? a : { ...a, phase, phaseSince: t }))
}

async function log($: $, text: string, kind: 'ok' | 'err' | 'info') {
  const at = await $.clock.now()
  await update($, activity, a => ({ ...a, log: [...a.log, { at, text, kind }].slice(-40) }))
}

async function listDir($: $, r: string) {
  const entries = await $.fs.list(abs(r))
  const list: DirEntry[] = entries
    .filter(x => x.kind !== 'other' || x.isLink)
    .map(x => ({ name: x.name, isDir: x.kind === 'dir' }))
    .sort((x, y) => (x.isDir === y.isDir ? x.name.localeCompare(y.name) : x.isDir ? -1 : 1))
  await update($, dirs, d => ({ ...d, [r]: list }))
}

/** Expands and lists every folder above a project file so it shows in the tree. */
async function reveal($: $, r: string, isNew: boolean) {
  if (root === '' || !isInside(r)) return
  const chain: string[] = ['']
  const parts = r.split('/').slice(0, -1)
  parts.forEach((_, i) => chain.push(parts.slice(0, i + 1).join('/')))
  const known = await read($, dirs)
  await update($, expanded, ex => {
    const opened = { ...ex }
    for (const d of chain) opened[d] = true
    return opened
  })
  for (const d of chain) {
    if (known[d] === undefined || (isNew && d === parentOf(r))) await safe(() => listDir($, d))
  }
}

/**
 * Follows the folder the session works in. The desktop app may start a session in a
 * placeholder folder and move it to the real project later; files are only tracked
 * inside the current folder, so a move starts the file view over.
 */
async function syncRoot($: $, cwd?: string) {
  const next = norm(cwd ?? (await $.session.cwd()))
  if (next === '' || next === root) return
  const hadRoot = root !== ''
  root = next
  if (hadRoot) {
    await update($, files, () => ({}))
    await update($, dirs, () => ({}))
    await update($, expanded, () => ({ '': true }))
    await update($, activity, a => ({ ...a, current: undefined, turnTouched: [] }))
  }
  await safe(() => listDir($, ''))
}

function startTicker($: $) {
  if (ticker) return
  ticker = $.clock.every(TICK_MS, () => {
    void safe(async () => {
      const t = await $.clock.now()
      await update($, now, () => t)
    })
  })
}
function stopTicker() {
  ticker?.cancel()
  ticker = undefined
}

/** Opens the pane unless it is already on screen or the person closed it. */
async function show($: $) {
  if (await read($, hidden)) return
  const mine = (await $.ui.panes()).find(p => p.id === PANE)
  if (mine?.isShown) return
  await $.ui.open({ id: PANE, title: TITLE })
}

/** Applies one mirrored task-list change; a failure never touches the tool call. */
async function mirror($: $, fn: (p: Plan, title: string, t: number) => Plan) {
  await safe(async () => {
    const title = (await read($, planTitle)) || 'Plan'
    const t = await $.clock.now()
    await update($, plan, p => fn(p, title, t))
  })
}

const COMMIT_RE = /\bgit\b[^\n|;&]*\bcommit\b/
const COMMIT_OUT_RE = /\[([^\s\]]+)(?: \(root-commit\))? ([0-9a-f]{7,40})\]/

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    // A reload runs this again; the folder may have moved since the session began.
    const known = (await read($, dirs))[''] !== undefined
    root = norm(e.cwd)
    await safe(() => syncRoot($))
    await safe(() => $.command.register({ name: 'activity', description: 'Open the activity panel' }))
    if (!known) await safe(() => listDir($, ''))
    await safe(async () => {
      bridgeDir = await findBridge($)
      sessionId = await $.session.id()
      uplinkSeen = ''
      eventsMtime = -1
      await pollUplink($)
      startUplink($)
    })
    startSystem($)
    // If a reload landed mid-turn, keep the clock running for the drawing.
    await safe(async () => {
      if ((await read($, activity)).phase !== 'idle') startTicker($)
    })
    // Opened unasked, the pane only shows in a wide window; the hooks below
    // open it again from the person's own input, which shows at any width.
    void safe(() => show($))
    return r
  })

  // A prompt the person sends is "asked": a pane opened from it is placed at any width.
  // It also names the next plan, and a finished plan leaves.
  on('prompt.submit', async ($, e, next) => {
    await safe(() => show($))
    await safe(async () => {
      await update($, planTitle, () => shorten(e.text, 56))
      if ((await read($, plan)).isFinished) await update($, plan, () => NO_PLAN)
    })
    // The Discord question, once per session, on the person's own first prompt.
    const from = e.origin?.kind
    const isTyped = from === undefined || from === 'composer' || from === 'bridge' || from === 'sdk'
    if (isTyped && e.command === undefined && !e.isMeta && !isAskingDiscord) {
      let note: string | undefined
      isAskingDiscord = true
      try {
        if (await shouldAskDiscord($)) note = await askDiscord($)
      } catch {
        // the bridge's own hook asks instead
      } finally {
        isAskingDiscord = false
      }
      if (note !== undefined) return next({ ...e, context: [...(e.context ?? []), note] })
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Tells Claude the panel follows its task list.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const listTool = [PLAN_TOOL, 'TodoWrite', 'TaskCreate'].find(t => e.tools.includes(t))
    if (!listTool) return composed
    const text = `The activity panel beside the chat shows your task list (${listTool}) as a progress ring. Keep a task list for every task with 3 or more steps and move it as each step finishes, so the person can follow along.`
    return { sections: [...composed.sections, { id: 'activity-panel:plan', text, scope: 'session' as const }] }
  }).catch(($, e, next) => next(e))

  // The desktop app may attach after the session started.
  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    await safe(() => show($))
    return r
  })

  // Closed by hand: stay closed until the command opens it.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await safe(() => update($, hidden, () => true))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'activity' }, async $ => {
    await update($, hidden, () => false)
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    return { text: 'Activity panel opened.' }
  })

  on('classic.CwdChanged', async ($, e, next) => {
    const r = await next(e)
    await safe(() => syncRoot($, e.new_cwd))
    return r
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    await safe(() => syncRoot($))
    await safe(async () => {
      const t = await $.clock.now()
      await update($, now, () => t)
      await update($, activity, (a): Activity => ({
        ...a,
        phase: 'waiting',
        phaseSince: t,
        turnStartedAt: t,
        current: undefined,
        turnTouched: [],
        turnCommitted: 0,
        lastCommit: undefined,
        endReason: undefined,
        turnEndedAt: undefined,
        background: [],
      }))
      startTicker($)
    })
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    await safe(() => setPhase($, 'waiting'))
    const stream = next(e)
    let last: Phase | '' = ''
    for await (const c of stream) {
      const k: Phase | '' =
        c.kind === 'thinking' ? 'thinking' : c.kind === 'text' || c.kind === 'tool' || c.kind === 'input' ? 'writing' : ''
      if (k !== '' && k !== last) {
        last = k
        void safe(() => setPhase($, k))
      }
      yield c
    }
    return await stream.result
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId !== undefined) return r
    await safe(async () => {
      const t = await $.clock.now()
      await update($, activity, (a): Activity => ({
        ...a,
        phase: 'idle',
        phaseSince: t,
        current: undefined,
        endReason: e.reason,
        turnEndedAt: t,
      }))
      await update($, now, () => t)
      const label = e.reason === 'answer' ? 'Turn finished' : `Turn ended: ${e.reason}`
      await log($, label, e.reason === 'answer' ? 'info' : 'err')
    })
    stopTicker()
    return r
  })

  // The Stop event carries the background work still in flight, so the panel can
  // tell "done" from "paused until a background task wakes Claude again".
  on('classic.Stop', async ($, e, next) => {
    const r = await next(e)
    if (e.agent_id !== undefined) return r
    await safe(async () => {
      const list: BgTask[] = (e.background_tasks ?? []).map(b => ({
        id: b.id,
        type: b.type,
        label: short(b.command ?? b.description ?? b.name ?? b.agent_type ?? b.type, 120),
      }))
      await update($, activity, a => ({ ...a, background: list }))
    })
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const args = e as unknown as Record<string, unknown>
    const d = describe(e.tool, args)
    // Only files inside the session's folder are tracked; scratch files and other folders are not.
    const relPath = d.path ? rel(d.path) : undefined
    const path = relPath !== undefined && relPath !== '' && isInside(relPath) ? relPath : undefined
    let startedAt = 0
    let isNew = false

    await safe(async () => {
      startedAt = await $.clock.now()
      if (e.tool === 'Write' && d.path) isNew = !(await $.fs.exists(d.path).catch(() => true))
      const run: Running = {
        id: e.tool_use_id,
        tool: e.tool,
        label: d.label,
        startedAt,
        timeoutMs: d.timeoutMs,
        agentId: e.agentId,
        path,
        verb: d.verb,
      }
      await update($, activity, a => ({
        ...a,
        phase: e.agentId === undefined ? 'tool' : a.phase,
        phaseSince: e.agentId === undefined ? startedAt : a.phaseSince,
        running: [...a.running.filter(x => x.id !== run.id), run],
        current: path !== undefined && d.verb ? { path, verb: d.verb } : a.current,
      }))
      if (path !== undefined) await reveal($, path, isNew)
    })

    const ran = await next(e)

    // Claude's own task list feeds the plan ring (main agent only). The time so far goes
    // to the step that was active before the list moves on.
    if (e.agentId === undefined && ran.deny === undefined && ran.isError !== true) {
      if (e.tool === PLAN_TOOL) await mirror($, (p, title, t) => fromUpdatePlan(p, args as PlanInput, title, t))
      else if (e.tool === WRAP_TOOL) await mirror($, (p, _title, t) => finish(p, t))
      else if (e.tool === 'TodoWrite') {
        const todos = Array.isArray(args.todos) ? (args.todos as { content?: unknown; status?: unknown }[]) : []
        await mirror($, (p, title, t) => fromTodos(p, todos, title, t))
      } else if (e.tool === 'TaskCreate') {
        const result = ran.result as { task?: { id?: unknown; subject?: unknown } } | undefined
        const key = result?.task?.id
        const subject = result?.task?.subject ?? args.subject
        if (key !== undefined && typeof subject === 'string') await mirror($, (p, title, t) => fromTaskCreate(p, String(key), subject, title, t))
      } else if (e.tool === 'TaskUpdate') {
        await mirror($, (p, _title, t) => fromTaskUpdate(p, String(args.taskId), args.status, args.subject, t))
      }
    }

    await safe(async () => {
      const t = await $.clock.now()
      const failed = ran.deny !== undefined || ran.isError === true
      const isFileWrite = e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit'

      if (path !== undefined && !failed) {
        await update($, files, f => {
          const old: FileMark = f[path] ?? { read: 0, edited: 0, isCreated: false, isCommitted: false, lastAt: 0 }
          const mark: FileMark = {
            ...old,
            read: old.read + (e.tool === 'Read' ? 1 : 0),
            edited: old.edited + (isFileWrite ? 1 : 0),
            isCreated: old.isCreated || isNew,
            isCommitted: isFileWrite ? false : old.isCommitted,
            lastAt: t,
          }
          return { ...f, [path]: mark }
        })
      }

      let commitNote = ''
      const command = typeof args.command === 'string' ? (args.command as string) : ''
      if ((e.tool === 'Bash' || e.tool === 'PowerShell') && !failed && COMMIT_RE.test(command)) {
        const out = typeof ran.text === 'string' ? ran.text : ''
        const hit = COMMIT_OUT_RE.exec(out)
        const m = hit ? { branch: hit[1] ?? '', hash: (hit[2] ?? '').slice(0, 7) } : undefined
        let count = 0
        await update($, files, f => {
          const marked: Record<string, FileMark> = {}
          count = 0
          for (const [k, v] of Object.entries(f)) {
            const becomes = v.edited > 0 && !v.isCommitted
            if (becomes) count++
            marked[k] = becomes ? { ...v, isCommitted: true } : v
          }
          return marked
        })
        commitNote = ` — committed ${count} file${count === 1 ? '' : 's'}${m ? ` (${m.hash})` : ''}`
        await update($, activity, a => ({
          ...a,
          turnCommitted: a.turnCommitted + count,
          lastCommit: m ?? a.lastCommit,
        }))
      }

      await update($, activity, a => {
        const running = a.running.filter(x => x.id !== e.tool_use_id)
        const touched =
          path !== undefined && !failed && !a.turnTouched.includes(path) ? [...a.turnTouched, path] : a.turnTouched
        const mainBusy = running.some(x => x.agentId === undefined)
        return {
          ...a,
          running,
          turnTouched: touched,
          phase: e.agentId === undefined && !mainBusy && a.phase === 'tool' ? 'waiting' : a.phase,
          phaseSince: e.agentId === undefined && !mainBusy && a.phase === 'tool' ? t : a.phaseSince,
        }
      })

      if (d.path !== undefined && path === undefined) return
      const who = e.agentId !== undefined ? '[agent] ' : ''
      const why = ran.deny !== undefined ? ' — denied' : ran.isError === true ? ' — error' : ''
      await log($, `${who}${e.tool} ${short(d.label, 70)} (${fmt(t - startedAt)})${why}${commitNote}`, failed ? 'err' : 'ok')
    })

    return ran
  }).catch(($, e, next) => next(e)) // never block a tool over a panel bug

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    // The table answers 'in' for tags its surface cannot draw, so decide by surface.
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
    const Input = (e.surface === 'desktop' || e.surface === 'vscode') && 'Input' in els ? els.Input : undefined
    const a = await read($, activity)
    const f = await read($, files)
    const ds = await read($, dirs)
    const ex = await read($, expanded)
    const q = (await read($, query)).trim().toLowerCase()
    const allTouched = await read($, showAllTouched)
    const pl = await read($, plan)
    const look = ARC
    const P = look.palette
    const G = look.glyphs
    const t = Math.max(await read($, now), a.phaseSince)
    const frame = Math.floor(t / TICK_MS)
    const cols = e.props.bodyColumns
    const widthPx = Math.max(180, Math.min(620, cols * 7.4))

    // Markup changes only when an image's content does (see clockedOnce). The real clock, not `t`:
    // `t` stands still between turns. A live image is drawn in its own frame, which a surface can
    // leave running between redraws.
    const wall = Date.now()
    const art = (s: Art, alt: string, isLive = false) =>
      Svg ? (
        <Svg
          source={clockedOnce(s.source, wall)}
          alt={alt}
          width={s.width}
          height={s.height}
          isInteractive={isLive || s.source.includes('repeatCount="indefinite"') || undefined}
        />
      ) : null

    // ── text meters, for every surface ──
    const textMeter = (fraction: number, cells: number, color: string) => {
      const n = Math.max(0, Math.min(cells, Math.round(fraction * cells)))
      return (
        <Box flexDirection="row">
          <Text color={color} mono>{'▰'.repeat(n)}</Text>
          <Text color={P.dim} mono>{'▱'.repeat(cells - n)}</Text>
        </Box>
      )
    }
    const scanMeter = (tick: number, cells: number, color: string) => {
      const span = 4
      const at = tick % (cells + span)
      const lo = Math.max(0, at - span)
      const hi = Math.min(cells, at)
      return (
        <Box flexDirection="row">
          <Text color={P.deep} mono>{'▰'.repeat(lo)}</Text>
          <Text color={color} mono bold>{'▰'.repeat(hi - lo)}</Text>
          <Text color={P.dim} mono>{'▱'.repeat(cells - hi)}</Text>
        </Box>
      )
    }

    // ── what is going on ────────────────────────────────────────
    const mainRun = a.running.filter(x => x.agentId === undefined)
    const phaseAge = t - a.phaseSince
    const lastRun = mainRun[mainRun.length - 1]
    const runAge = lastRun ? t - lastRun.startedAt : 0
    const runHung = lastRun
      ? lastRun.timeoutMs !== undefined
        ? runAge > lastRun.timeoutMs * 0.75
        : runAge > 5 * 60_000
      : false

    let mode: ReactorMode = 'idle'
    let tone: string = P.grey
    let kicker = 'IDLE'
    let word = 'IDLE'
    let title = 'Waiting for you'
    let meta = 'Nothing running. Send a message to get going.'
    let subtitle = ''
    let warn = ''
    const summaryPills: [string, string][] = []

    const bg = a.background ?? []
    if (a.phase === 'idle') {
      const touched = a.turnTouched.map(p => [p, f[p]] as const).filter(([, m]) => m !== undefined)
      const edited = touched.filter(([, m]) => m!.edited > 0)
      const created = touched.filter(([, m]) => m!.isCreated)
      const uncommitted = edited.filter(([, m]) => !m!.isCommitted)
      const opened = touched.length - edited.length
      if (a.endReason !== undefined) {
        const n = (k: number) => `${k} file${k === 1 ? '' : 's'}`
        mode = a.endReason === 'answer' ? 'done' : a.endReason === 'aborted' ? 'stopped' : 'fault'
        tone = a.endReason === 'answer' ? P.ok : a.endReason === 'aborted' ? P.warn : P.bad
        kicker = a.endReason === 'answer' ? 'DONE' : a.endReason === 'aborted' ? 'STOPPED' : a.endReason.toUpperCase()
        word = a.endReason === 'answer' ? 'DONE' : a.endReason === 'aborted' ? 'STOP' : 'ERR'
        title =
          a.turnCommitted > 0
            ? `Claude committed ${n(a.turnCommitted)}`
            : edited.length > 0
              ? `Claude edited ${n(edited.length)}`
              : opened > 0
                ? `Claude read ${n(opened)}`
                : 'Claude answered'
        const bits: string[] = [`took ${fmt((a.turnEndedAt ?? t) - a.turnStartedAt)}`]
        if (a.lastCommit) bits.unshift(`${a.lastCommit.hash} on ${a.lastCommit.branch}`)
        meta = bits.join(' · ')
        if (a.endReason === 'answer' && bg.length > 0) {
          mode = 'waiting'
          tone = P.wait
          kicker = 'WAITING · BACKGROUND'
          word = 'BG'
          title = `Waiting on ${bg.length} background task${bg.length === 1 ? '' : 's'}`
          meta = `Claude continues by itself when ${bg.length === 1 ? 'it finishes' : 'they finish'} · ${meta}`
        }
        if (opened > 0) summaryPills.push([`${opened} opened`, P.read])
        if (edited.length > 0) summaryPills.push([`${edited.length} edited`, P.warn])
        if (created.length > 0) summaryPills.push([`${created.length} new`, P.accent])
        if (a.turnCommitted > 0) summaryPills.push([`${a.turnCommitted} committed`, P.ok])
        if (uncommitted.length > 0) summaryPills.push([`${uncommitted.length} not committed`, P.bad])
        else if (edited.length > 0) summaryPills.push(['working tree clean', P.ok])
      }
    } else {
      let sub = ''
      meta = `turn running ${fmt(t - a.turnStartedAt)}`
      if (a.phase === 'waiting') {
        mode = 'waiting'
        tone = P.wait
        sub = 'WAITING'
        word = 'WAIT'
        title = 'Waiting on the model'
        meta = `${fmt(phaseAge)} so far · ${meta}`
        if (phaseAge > SLOW_MODEL_MS) warn = 'The API is slow to answer. This is not a hung command.'
      } else if (a.phase === 'thinking') {
        mode = 'working'
        tone = P.think
        sub = 'THINKING'
        word = 'THINK'
        title = 'Thinking'
        meta = `${fmt(phaseAge)} · ${meta}`
      } else if (a.phase === 'writing') {
        mode = 'working'
        tone = P.accent
        sub = 'WRITING'
        word = 'WRITE'
        title = 'Writing'
        meta = `${fmt(phaseAge)} · ${meta}`
      } else {
        mode = runHung ? 'fault' : runAge > SLOW_TOOL_MS ? 'slow' : 'working'
        tone = runHung ? P.bad : runAge > SLOW_TOOL_MS ? P.warn : P.accent
        sub = runHung ? 'MAYBE STUCK' : runAge > SLOW_TOOL_MS ? 'SLOW' : 'TOOL'
        word = lastRun ? lastRun.tool.slice(0, 5).toUpperCase() : 'TOOL'
        title = lastRun ? `Running ${lastRun.tool}` : 'Running a tool'
        meta = `${fmt(runAge)} · ${meta}`
        if (runHung) warn = 'No result for a long time. The command may be hung.'
      }
      kicker = `WORKING · ${sub}`
      if (a.current) subtitle = a.current.path
    }

    // ── Discord uplink: a reply awaited after the turn turns the hero into relay mode ──
    const up = await read($, uplink)
    const lastDown = [...up.events].reverse().find(x => x.dir === 'down')
    const isReplyFlash = up.present && lastDown !== undefined && wall - lastDown.at < REPLY_FLASH_MS
    const isRelay =
      up.present && up.isOn && a.phase === 'idle' && up.waitSince !== undefined && up.waitUntil !== undefined && up.waitUntil > wall
    let relayLeft = 1
    if (isRelay) {
      const total = Math.max(1, up.waitUntil! - up.waitSince!)
      const leftMs = Math.max(0, up.waitUntil! - wall)
      relayLeft = Math.ceil((leftMs / total) * RELAY_STEPS) / RELAY_STEPS
      mode = 'relay'
      tone = P.read
      kicker = 'UPLINK · AWAITING REPLY'
      title = 'Waiting for your reply'
      meta = `on Discord · ${fmt(wall - up.waitSince!)} so far · ${fmt(leftMs)} left`
      warn = ''
    }

    // ── the plan ────────────────────────────────────────────────
    const hasPlan = pl.steps.length > 0
    const planDone = pl.steps.filter(s => s.status === 'done').length
    const planPct = hasPlan ? Math.round((planDone / pl.steps.length) * 100) : 0
    const activeStep = pl.steps.find(s => s.status === 'active')
    const failedStep = pl.steps.find(s => s.status === 'failed')
    const ringMode: ReactorMode = hasPlan && pl.isFinished ? 'done' : hasPlan && a.phase === 'idle' && mode === 'done' ? 'idle' : mode
    const reactor = isRelay
      ? arcReactor(P, { steps: [], mode: 'relay', center: 'RX', sub: 'DISCORD', color: tone, left: relayLeft })
      : arcReactor(P, {
          steps: hasPlan ? pl.steps.map(s => s.status) : [],
          mode: failedStep ? 'fault' : ringMode,
          center: hasPlan ? `${planPct}%` : word,
          sub: hasPlan ? `${pad2(planDone)}/${pad2(pl.steps.length)}` : a.phase === 'idle' ? (a.endReason ? 'TURN' : 'STANDBY') : 'LIVE',
          color: tone,
        })
    // the active step takes the phase colour too, as the ring does
    const live = a.phase === 'idle' ? P.live : tone
    const stepColor = (s: Plan['steps'][number]) =>
      s.status === 'failed' ? P.bad : s.status === 'active' ? live : s.status === 'done' ? (pl.isFinished ? P.ok : P.deep) : P.dim
    const stepGlyph = (s: Plan['steps'][number]) => G[s.status]

    // ── running commands ────────────────────────────────────────
    const runRows = a.running.map(r => {
      const age = t - r.startedAt
      const limit = r.timeoutMs
      const fraction = limit !== undefined ? age / limit : 0
      const hung = limit !== undefined ? fraction > 0.75 : age > 5 * 60_000
      const slow = age > SLOW_TOOL_MS
      const color = hung ? P.bad : slow ? P.warn : P.live
      const note = hung ? 'no result yet: may be hung' : slow ? 'still running' : ''
      const bar = Svg
        ? limit !== undefined
          ? art(thinBar(P, widthPx - 40, fraction, color), `${Math.round(fraction * 100)}% of the timeout used`)
          : art(sweepBar(P, widthPx - 40, color), 'running')
        : limit !== undefined
          ? textMeter(fraction, 24, color)
          : scanMeter(frame, 24, color)
      return (
        <Box flexDirection="column" marginTop={1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text color={color} mono bold>
              {hung ? `${G.failed} ` : '◉ '}
              {r.agentId !== undefined ? 'SUBAGENT // ' : ''}
              {r.tool.toUpperCase()}
              {note !== '' ? `  » ${note}` : ''}
            </Text>
            <Text color={color} mono tabular>
              T+{tPlus(age)}
              {limit !== undefined ? ` / ${tPlus(limit)}` : ''}
            </Text>
          </Box>
          {r.label !== '' && (
            <Text mono color={P.deep} size="footnote">
              {short(r.label, Math.max(20, cols - 4))}
            </Text>
          )}
          {bar}
        </Box>
      )
    })

    // ── files ───────────────────────────────────────────────────
    const active: Record<string, string> = {}
    if (a.phase !== 'idle') {
      if (a.current) active[a.current.path] = a.current.verb
      for (const r of a.running) if (r.path !== undefined && r.verb) active[r.path] = r.verb
    }
    const isReadVerb = (verb: string) => verb === 'reading' || verb === 'searching'

    const textShimmer = (name: string, color: string) => {
      const span = 3
      const pos = (frame % (name.length + span * 2)) - span
      const lo = Math.max(0, pos)
      const hi = Math.max(0, Math.min(name.length, pos + span))
      return (
        <Box>
          <Text color={color} mono bold>{name.slice(0, lo)}</Text>
          <Text color={P.accentHi} mono bold>{name.slice(lo, hi)}</Text>
          <Text color={color} mono bold>{name.slice(hi)}</Text>
        </Box>
      )
    }

    type State = { label: string; hex: string; pulse?: boolean; solid?: boolean }
    const stateOf = (path: string): State | undefined => {
      const verb = active[path]
      if (verb !== undefined)
        return isReadVerb(verb) ? { label: verb, hex: P.read, pulse: true } : { label: verb, hex: P.live, pulse: true }
      const m = f[path]
      if (!m) return undefined
      if (m.isCommitted) return { label: 'committed', hex: P.ok, solid: true }
      if (m.isCreated) return { label: 'new', hex: P.accent }
      if (m.edited > 0) return { label: m.edited > 1 ? `edited ×${m.edited}` : 'edited', hex: P.warn }
      return { label: 'opened', hex: P.read }
    }

    const fileRow = (path: string, label: string, depth: number, hint?: string) => {
      const st = stateOf(path)
      const verb = active[path]
      const name =
        verb !== undefined
          ? Svg
            ? art(shimmerText(label, isReadVerb(verb) ? P.read : P.live, isReadVerb(verb) ? P.readHi : P.accentHi), label)
            : textShimmer(label, st?.hex ?? P.live)
          : (
              <Text color={st?.hex} mono weight={st ? 'semibold' : 'regular'} dimColor={!st}>
                {label}
              </Text>
            )
      const ext = extOf(label)
      return (
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1} paddingLeft={depth * 2}>
            {Svg ? (
              art(fileChip(label), ext === '' ? 'file' : ext)
            ) : (
              <Text color={st?.hex ?? P.grey} mono>
                {st?.pulse ? G.active : st ? G.done : G.pending}
              </Text>
            )}
            {name}
            {hint !== undefined && hint !== '' && (
              <Text color={P.deep} mono size="caption">
                {midShort(hint, Math.max(12, cols - 26 - label.length))}
              </Text>
            )}
          </Box>
          {st &&
            (Svg ? (
              art(pill(st.label, st.hex, { pulse: st.pulse, solid: st.solid }), st.label)
            ) : (
              <Text color={st.hex} mono bold={st.pulse === true || st.solid === true}>
                {st.pulse || st.solid ? ` ${st.label} ` : st.label}
              </Text>
            ))}
        </Box>
      )
    }

    // Files being worked on now come first, then newest; reversed first so a later file wins a tie.
    const touchedAll = Object.entries(f)
      .reverse()
      .sort((x, y) => Number(y[0] in active) - Number(x[0] in active) || y[1].lastAt - x[1].lastAt)
    const counts = { opened: 0, edited: 0, committed: 0 }
    for (const [, m] of touchedAll) {
      if (m.isCommitted) counts.committed++
      else if (m.edited > 0) counts.edited++
      else counts.opened++
    }

    const section = (label: string, right?: string, actions?: RenderNode) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" marginTop={1}>
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text size="caption" mono bold color={P.accent}>
            ◢
          </Text>
          <Text size="caption" mono bold>
            {label}
          </Text>
          {right !== undefined && right !== '' && (
            <Text size="caption" mono color={P.deep} tabular>
              // {right}
            </Text>
          )}
        </Box>
        {actions}
      </Box>
    )

    // ── tree ────────────────────────────────────────────────────
    const touchedUnder = (dir: string) => {
      const prefix = dir === '' ? '' : dir + '/'
      let changed = 0
      let opened = 0
      let allCommitted = true
      let isActive = false
      for (const [k, v] of touchedAll) {
        if (!isInside(k) || !k.startsWith(prefix)) continue
        if (v.edited > 0) {
          changed++
          if (!v.isCommitted) allCommitted = false
        } else opened++
      }
      for (const k of Object.keys(active)) if (k.startsWith(prefix)) isActive = true
      return { changed, opened, allCommitted, isActive }
    }

    const toggle = async (dir: string) => {
      const isOpen = (await read($, expanded))[dir] === true
      if (!isOpen && (await read($, dirs))[dir] === undefined) await safe(() => listDir($, dir))
      await update($, expanded, x => ({ ...x, [dir]: !isOpen }))
    }

    const treeRows: RenderNode[] = []
    const walk = (dir: string, depth: number) => {
      const list = ds[dir]
      if (!list) return
      for (const entry of list) {
        if (treeRows.length >= MAX_TREE_ROWS) return
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (entry.isDir) {
          const u = touchedUnder(path)
          // Only folders that hold something Claude touched.
          if (u.changed + u.opened === 0 && !u.isActive) continue
          const isOpen = ex[path] === true
          const folderColor = u.isActive ? P.live : u.changed > 0 ? (u.allCommitted ? P.ok : P.warn) : u.opened > 0 ? P.read : P.deep
          treeRows.push(
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Box flexDirection="row" alignItems="center" gap={1} paddingLeft={depth * 2}>
                {Svg && art(folderIcon(isOpen, folderColor), isOpen ? 'open folder' : 'folder')}
                <Button key={'dir:' + path} plain onPress={() => toggle(path)}>
                  {Svg ? '' : isOpen ? '▾ ' : '▸ '}
                  {entry.name}
                </Button>
              </Box>
              {u.changed > 0
                ? Svg
                  ? art(pill(`${u.changed} changed`, u.allCommitted ? P.ok : P.warn), `${u.changed} changed`)
                  : <Text color={u.allCommitted ? P.ok : P.warn} mono>{u.changed} changed</Text>
                : u.opened > 0
                  ? Svg
                    ? art(pill(`${u.opened} opened`, P.read), `${u.opened} opened`)
                    : <Text color={P.read} mono>{u.opened} opened</Text>
                  : null}
            </Box>,
          )
          if (isOpen) walk(path, depth + 1)
        } else if (f[path] !== undefined || path in active) {
          // Only files Claude touched.
          treeRows.push(fileRow(path, entry.name, depth))
        }
      }
    }

    // A search replaces the tree with the matching files Claude touched.
    let matches: string[] = []
    if (q !== '') {
      matches = touchedAll.map(([k]) => k).filter(p => p.toLowerCase().includes(q)).sort().slice(0, 60)
    } else walk('', 0)

    const refresh = async () => {
      const opened = await read($, expanded)
      for (const d of Object.keys(opened)) if (opened[d]) await safe(() => listDir($, d))
    }
    const collapse = () => update($, expanded, () => ({ '': true }))

    const logRows = [...a.log].reverse().slice(0, 12)
    const turnMs = a.turnStartedAt > 0 ? (a.phase === 'idle' ? (a.turnEndedAt ?? t) : t) - a.turnStartedAt : 0
    const meterCells = Math.max(16, Math.min(48, cols - 4))

    // ── plan steps as a list under the ring ──
    const planList = hasPlan ? (
      <Box flexDirection="column" marginTop={1}>
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text size="caption" mono color={P.deep} wrap="truncate-end">
            PLAN // {pl.title}
          </Text>
          {!Svg && (
            <Text size="caption" mono color={pl.isFinished ? P.ok : P.accent} tabular>
              {pad2(planDone)}/{pad2(pl.steps.length)} · {planPct}%
            </Text>
          )}
        </Box>
        {!Svg && textMeter(planDone / pl.steps.length, meterCells, pl.isFinished ? P.ok : P.accent)}
        {Svg
          ? art(
              planSteps(P, pl.steps, widthPx - 30, pl.isFinished, live),
              pl.steps.map((s, i) => `${i + 1} ${s.title} (${s.status})`).join(' · '),
            )
          : pl.steps.map((s, i) => (
              <Box key={`step-${i}`} flexDirection="row" gap={1}>
                <Text color={stepColor(s)} mono>
                  {stepGlyph(s)}
                </Text>
                <Text
                  mono
                  color={s.status === 'pending' ? P.deep : stepColor(s)}
                  bold={s.status === 'active'}
                  dimColor={s.status === 'pending'}
                  wrap="truncate-end"
                >
                  {s.status === 'active' ? s.title.toUpperCase() : s.title}
                </Text>
              </Box>
            ))}
      </Box>
    ) : null

    // ── the command strip at the foot of the hero: what runs now, or a quiet line ──
    const turnFiles = a.turnTouched.length
    const idleStrip =
      a.running.length === 0 ? (
        <Box flexDirection="column" marginTop={Svg ? 0 : 1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text mono color={P.deep}>
              ◉ NO COMMAND RUNNING
            </Text>
            <Text mono color={P.deep} tabular>
              {pad2(turnFiles)} FILES · {pad2(a.turnCommitted)} COMMITS
            </Text>
          </Box>
          {Svg
            ? art(thinBar(P, widthPx - 40, a.phase === 'idle' && a.endReason !== undefined ? 1 : 0, tone), 'no command running')
            : textMeter(a.phase === 'idle' && a.endReason !== undefined ? 1 : 0, meterCells, tone)}
        </Box>
      ) : null

    // ── Discord uplink: the switch in the hero's header, and its traffic ──
    const toggleUplink = async () => {
      if (bridgeDir === '' || sessionId === '') return
      const marker = `${bridgeDir}/sessions_on/${sessionId}`
      await safe(async () => {
        if ((await read($, uplink)).isOn) {
          await $.fs.remove(marker)
          // stops a reply wait still running for this session
          await $.fs.remove(`${bridgeDir}/active/${sessionId}`).catch(() => undefined)
        } else await $.fs.write(marker, '')
      })
      await safe(() => pollUplink($))
    }
    const uplinkState: [string, string, string] | undefined = !up.present
      ? undefined
      : isReplyFlash
        ? ['◆', 'REPLY IN', P.ok]
        : isRelay
          ? ['◈', 'DISCORD · WAITING', P.read]
          : up.isOn
            ? ['◆', 'DISCORD', P.read]
            : ['◇', 'DISCORD OFF', P.grey]
    const uplinkPill = uplinkState ? (
      <Button key="uplink-toggle" plain label={up.isOn ? 'Turn the Discord bridge off' : 'Turn the Discord bridge on'} onPress={toggleUplink}>
        <Text color={uplinkState[2]} mono bold={up.isOn}>
          {uplinkState[0]} {uplinkState[1]}
        </Text>
      </Button>
    ) : null

    const upEvents = up.events
    const ups = upEvents.filter(x => x.dir === 'up')
    const downs = upEvents.filter(x => x.dir === 'down')
    // the time from each reply's last message before it to the reply
    const replyTimes = downs
      .map(d => {
        const before = [...ups].reverse().find(u => u.at < d.at)
        return before ? d.at - before.at : undefined
      })
      .filter((x): x is number => x !== undefined)
    const avgReply = replyTimes.length > 0 ? replyTimes.reduce((s, x) => s + x, 0) / replyTimes.length : undefined
    const eventLabel = (x: UplinkEvent) =>
      x.kind === 'turn'
        ? 'Turn sent'
        : x.kind === 'notify'
          ? 'Needs you in the app'
          : x.kind === 'reply'
            ? `“${x.text}”`
            : x.kind === 'timeout'
              ? 'Wait ran out'
              : x.kind === 'on'
                ? 'Bridge on'
                : x.kind === 'off'
                  ? 'Bridge off'
                  : x.text
    const eventMark = (x: UplinkEvent): [string, string] =>
      x.dir === 'down' ? ['↓', P.ok] : x.kind === 'notify' ? ['↑', P.warn] : x.dir === 'up' ? ['↑', P.read] : ['·', P.deep]
    const uplinkBlock =
      up.present && (up.isOn || upEvents.length > 0) ? (
        <Box flexDirection="column" gap={0}>
          {section(
            'UPLINK',
            `${ups.length} ↑ · ${downs.length} ↓${avgReply !== undefined ? ` · avg reply ${fmt(avgReply)}` : ''}`,
          )}
          {upEvents.length === 0 ? (
            <Text size="footnote" mono color={P.deep}>
              {G.pending} Nothing sent yet. The first message goes out when this turn ends.
            </Text>
          ) : (
            [...upEvents]
              .reverse()
              .slice(0, UPLINK_ROWS)
              .map(x => {
                const [arrow, hex] = eventMark(x)
                return (
                  <Box flexDirection="row" gap={1}>
                    <Text size="footnote" mono color={P.deep} tabular>
                      {clockTime(x.at).slice(0, 5)}
                    </Text>
                    <Text size="footnote" mono bold color={hex}>
                      {arrow}
                    </Text>
                    <Text size="footnote" mono color={x.dir === 'down' ? P.accentHi : P.muted} wrap="truncate-end">
                      {short(eventLabel(x), Math.max(16, cols - 12))}
                    </Text>
                  </Box>
                )
              })
          )}
        </Box>
      ) : null

    // ── the machine: CPU, GPU, memory ──
    const sys = await read($, system)
    const textLoad = (name: string, load: number, info: string, history: number[]) => (
      <Box flexDirection="row" gap={1}>
        <Text mono bold color={P.muted}>{name}</Text>
        <Text mono bold color={loadColor(P, load)} tabular>{String(load).padStart(3)}%</Text>
        <Text mono color={loadColor(P, load)}>{sparkline(history, Math.max(8, Math.min(HISTORY, cols - 34)))}</Text>
        <Text mono color={P.deep} wrap="truncate-end">{info}</Text>
      </Box>
    )
    const gb = (used?: number, total?: number) => (used !== undefined && total !== undefined ? `${used.toFixed(1)}/${total.toFixed(0)} GB` : '')
    const systemBlock = (() => {
      if (sys === null) return null
      const g = sys.gpu
      const heat = (c?: number) => (c === undefined ? '' : `${c}°C`)
      if (!Svg)
        return (
          <Box flexDirection="column">
            {section('SYSTEM')}
            {textLoad('CPU', sys.cpu.load, heat(sys.cpu.temp), sys.cpu.history)}
            {g && textLoad('GPU', g.load, [heat(g.temp), gb(g.memUsed, g.memTotal)].filter(x => x !== '').join(' '), g.history)}
            {sys.memUsed !== undefined && <Text mono color={P.deep}>RAM {gb(sys.memUsed, sys.memTotal)}</Text>}
          </Box>
        )
      // Not through art(): nothing in it moves, and a new image every two seconds would crowd its cache.
      const s = systemMonitor(P, sys, widthPx, HISTORY)
      const alt = `CPU ${sys.cpu.load}%${g ? `, GPU ${g.load}%` : ''}${sys.memUsed !== undefined ? `, RAM ${gb(sys.memUsed, sys.memTotal)}` : ''}`
      return (
        <Box flexDirection="column" gap={1}>
          {section('SYSTEM')}
          <Svg source={s.source} alt={alt} width={s.width} height={s.height} />
        </Box>
      )
    })()

    // ── the hero: A · arc reactor; `foot` is the read-outs and the log, inside the same frame ──
    const heroOf = (foot: RenderNode) => (
      <Box flexDirection="column" borderStyle="round" borderColor={tone} paddingX={1} paddingY={Svg ? 1 : 0}>
        <Box flexDirection="row" justifyContent="space-between" gap={2}>
          <Box flexDirection="row" gap={1} flexShrink={1}>
            <Text color={tone} mono bold>
              {G.frame}
            </Text>
            <Text color={tone} mono bold>
              {kicker}
            </Text>
          </Box>
          <Box flexDirection="row" gap={2} alignItems="center">
            {uplinkPill}
            {turnMs > 0 && (
              <Text color={P.deep} mono tabular>
                T+{tPlus(turnMs)}
              </Text>
            )}
          </Box>
        </Box>
        <Box flexDirection="row" alignItems="center" gap={2} marginTop={Svg ? 1 : 0}>
          {Svg && art(reactor, kicker, true)}
          <Box flexDirection="column" flexShrink={1}>
            <Text size="title" weight="bold">
              {title}
            </Text>
            <Text size="footnote" mono color={P.deep} tabular>
              {meta}
            </Text>
            {hasPlan && activeStep && (
              <Text size="footnote" mono bold color={live}>
                {G.active} {activeStep.title.toUpperCase()}
              </Text>
            )}
          </Box>
        </Box>
        {!Svg && !hasPlan && a.phase !== 'idle' && scanMeter(frame, meterCells, tone)}
        {planList}
        {subtitle !== '' && a.current && (
          <Box flexDirection="row" alignItems="center" gap={1} marginTop={1}>
            <Text size="footnote" mono bold color={tone}>
              ◉ {a.current.verb.toUpperCase()}
            </Text>
            <Text size="footnote" mono weight="semibold">
              {short(baseOf(subtitle), Math.max(12, cols - 24))}
            </Text>
            {parentOf(subtitle) !== '' && (
              <Text size="footnote" mono color={P.deep}>
                in {midShort(parentOf(subtitle), Math.max(10, cols - 30 - baseOf(subtitle).length))}
              </Text>
            )}
          </Box>
        )}
        {warn !== '' && (
          <Box marginTop={1}>
            <Text color={mode === 'fault' ? P.bad : P.warn} mono weight="semibold">
              » {warn}
            </Text>
          </Box>
        )}
        {summaryPills.length > 0 && (
          <Box flexDirection="row" flexWrap="wrap" gap={1} marginTop={1}>
            {summaryPills.map(([label, hex]) => (Svg ? art(pill(label, hex), label) : <Text color={hex} mono>{G.done} {label}</Text>))}
          </Box>
        )}
        {Svg && <Box marginTop={1}>{art(rule(P, widthPx - 30, tone), '')}</Box>}
        {runRows}
        {idleStrip}
        {a.phase === 'idle' && bg.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            {bg.map(b => (
              <Box flexDirection="column">
                <Text color={P.accent} mono bold>
                  {G.active} {b.type.toUpperCase()} // still running
                </Text>
                <Text mono color={P.deep} size="footnote">
                  {short(b.label, Math.max(20, cols - 4))}
                </Text>
              </Box>
            ))}
          </Box>
        )}
        {foot}
      </Box>
    )

    // ── read-outs ──
    const readouts = Svg ? (
      art(
        gauges(
          P,
          [
            { value: pad2(counts.opened), label: 'opened', color: P.read, isZero: counts.opened === 0 },
            { value: pad2(counts.edited), label: 'edited', color: P.warn, isZero: counts.edited === 0 },
            { value: pad2(counts.committed), label: 'committed', color: P.ok, isZero: counts.committed === 0 },
          ],
          widthPx - 30,
        ),
        `${counts.opened} opened, ${counts.edited} edited, ${counts.committed} committed`,
      )
    ) : (
      <Box flexDirection="row" gap={2}>
        <Text mono color={counts.opened ? P.read : P.deep}>{pad2(counts.opened)} OPENED</Text>
        <Text mono color={counts.edited ? P.warn : P.deep}>{pad2(counts.edited)} EDITED</Text>
        <Text mono color={counts.committed ? P.ok : P.deep}>{pad2(counts.committed)} COMMITTED</Text>
      </Box>
    )

    const isSearching = (await read($, searchOpen)) || q !== ''
    const emptyNote = (text: string) => (
      <Box borderStyle="round" borderColor={P.dim} paddingX={1}>
        <Text mono color={P.deep}>
          {G.pending} {text}
        </Text>
      </Box>
    )

    // the newest lines, compact, under the read-outs as in the design: time dim, the rest muted
    const logBlock =
      logRows.length === 0 ? null : (
        <Box flexDirection="column">
          {logRows.slice(0, 4).map(l => (
            <Box flexDirection="row" gap={1}>
              <Text size="footnote" mono color={P.deep} tabular>
                {clockTime(l.at).slice(0, 5)}
              </Text>
              <Text size="footnote" mono color={l.kind === 'err' ? P.bad : P.muted} wrap="truncate-end">
                {short(l.text, Math.max(16, cols - 10))}
              </Text>
            </Box>
          ))}
        </Box>
      )

    const heroArc = heroOf(
      <Box flexDirection="column" gap={1} marginTop={1}>
        {readouts}
        {logBlock}
      </Box>,
    )

    return (
      <Box flexDirection="column" gap={1}>
        {heroArc}

        {systemBlock}

        {uplinkBlock}

        {/* all files */}
        <Box flexDirection="column" gap={Svg ? 1 : 0}>
          {section(
            'FILES',
            midShort(baseOf(root) || root, 28),
            <Box flexDirection="row" gap={1}>
              {Input && (
                <Button key="find-toggle" plain dimColor={!isSearching} onPress={() => update($, searchOpen, v => !v)}>
                  ⌕
                </Button>
              )}
              <Button key="refresh" plain dimColor onPress={refresh}>
                ↻
              </Button>
              <Button key="collapse" plain dimColor onPress={collapse}>
                ⊟
              </Button>
            </Box>,
          )}
          {Input && isSearching && (
            <Input key="find" placeholder="Find a touched file" onInput={v => update($, query, () => v)} onSubmit={v => update($, query, () => v)} />
          )}
          {q !== '' ? (
            <Box flexDirection="column" gap={Svg ? 1 : 0}>
              <Box flexDirection="row" justifyContent="space-between" alignItems="center">
                <Text dimColor size="caption">
                  {matches.length === 0 ? `No touched file matches “${q}”.` : `${matches.length} match${matches.length === 1 ? '' : 'es'}`}
                </Text>
                <Button key="clear" dimColor onPress={() => update($, query, () => '')}>
                  Clear
                </Button>
              </Box>
              {matches.map(p => fileRow(p, baseOf(p), 0, parentOf(p)))}
            </Box>
          ) : (
            <Box flexDirection="column" gap={Svg ? 1 : 0}>
              {ds[''] === undefined && emptyNote('LISTING THE PROJECT…')}
              {ds[''] !== undefined && treeRows.length === 0 && emptyNote(`No files touched in ${baseOf(root) || root} yet.`)}
              {treeRows}
              {treeRows.length >= MAX_TREE_ROWS && (
                <Text dimColor size="footnote">
                  Tree cut at {MAX_TREE_ROWS} rows. Collapse some folders.
                </Text>
              )}
            </Box>
          )}
        </Box>

        {/* touched: the newest few, one line each, so the tree above stays in view */}
        {touchedAll.length > 0 && (
          <Box flexDirection="column" gap={Svg ? 1 : 0}>
            {section('RECENTLY TOUCHED', `${touchedAll.length} file${touchedAll.length === 1 ? '' : 's'}`)}
            {(allTouched ? touchedAll : touchedAll.slice(0, TOUCHED_PREVIEW)).map(([p]) => fileRow(p, baseOf(p), 0, parentOf(p)))}
            {touchedAll.length > TOUCHED_PREVIEW && (
              <Box flexDirection="row">
                <Button key="touched-toggle" dimColor onPress={() => update($, showAllTouched, v => !v)}>
                  {allTouched ? 'Show fewer' : `Show all ${touchedAll.length}`}
                </Button>
              </Box>
            )}
          </Box>
        )}

      </Box>
    )
  })
}
