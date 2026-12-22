// Turns a session file (written by the activity-beacon mod) into what the assistant shows.
// Pure functions, used by the window and the tests.

const SLOW_MODEL_MS = 45_000
const SLOW_TOOL_MS = 30_000
const HUNG_MS = 5 * 60_000

export function fmt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

export const projectOf = cwd => String(cwd ?? '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || 'Claude'

const pad2 = n => String(n).padStart(2, '0')

/** True while the tool waits on a person rather than on a machine. */
const isQuestion = r => r.tool === 'AskUserQuestion' || r.tool === 'ExitPlanMode'

export function describe(s, now, P) {
  const a = s.activity
  const main = a.running.filter(r => !r.isAgent)
  const last = main[main.length - 1]
  const question = main.find(isQuestion)
  const phaseAge = now - a.phaseSince
  const turnAge = now - a.turnStartedAt
  let v

  if (s.asking || question) {
    const since = s.asking ? s.asking.since : question.startedAt
    v = {
      state: 'needs', since, mode: 'slow', tone: P.warn, word: 'DU', sub: 'GEFRAGT',
      title: s.asking ? 'Braucht deine Erlaubnis' : 'Hat eine Frage an dich',
      meta: `${s.asking ? s.asking.tool + ' · ' : ''}wartet seit ${fmt(now - since)}`,
    }
  } else if (a.phase === 'waiting') {
    v = {
      state: 'busy', mode: 'waiting', tone: P.wait, word: 'WAIT', sub: 'MODELL',
      title: 'Wartet auf das Modell',
      meta: phaseAge > SLOW_MODEL_MS ? `${fmt(phaseAge)} · die API ist gerade langsam` : `${fmt(phaseAge)} · Runde ${fmt(turnAge)}`,
    }
  } else if (a.phase === 'thinking') {
    v = { state: 'busy', mode: 'working', tone: P.think, word: 'DENKT', sub: 'LIVE', title: 'Denkt nach', meta: `${fmt(phaseAge)} · Runde ${fmt(turnAge)}` }
  } else if (a.phase === 'writing') {
    v = { state: 'busy', mode: 'working', tone: P.accent, word: 'TEXT', sub: 'LIVE', title: 'Schreibt', meta: `${fmt(phaseAge)} · Runde ${fmt(turnAge)}` }
  } else if (a.phase === 'tool') {
    const age = last ? now - last.startedAt : 0
    const isHung = last ? (last.timeoutMs ? age > last.timeoutMs * 0.75 : age > HUNG_MS) : false
    const isSlow = age > SLOW_TOOL_MS
    v = {
      state: 'busy', mode: isHung ? 'fault' : isSlow ? 'slow' : 'working', tone: isHung ? P.bad : isSlow ? P.warn : P.accent,
      word: toolName(last?.tool).slice(0, 5).toUpperCase(), sub: 'TOOL',
      title: `Führt ${toolName(last?.tool)} aus`,
      meta: isHung ? `${fmt(age)} · hängt vielleicht` : `${fmt(age)} · Runde ${fmt(turnAge)}`,
    }
  } else if (s.uplink?.isOn && s.uplink.waitUntil > now) {
    v = {
      state: 'done', mode: 'relay', tone: P.read, word: 'RX', sub: 'DISCORD', title: 'Wartet auf deine Antwort',
      meta: `über Discord · noch ${fmt(s.uplink.waitUntil - now)}`,
      left: Math.ceil(((s.uplink.waitUntil - now) / Math.max(1, s.uplink.waitUntil - s.uplink.waitSince)) * 120) / 120,
    }
  } else if (a.endReason === 'answer' && a.background.length > 0) {
    const n = a.background.length
    v = { state: 'busy', mode: 'waiting', tone: P.wait, word: 'BG', sub: 'WARTET', title: `Wartet auf ${n} Hintergrundaufgabe${n === 1 ? '' : 'n'}`, meta: 'macht danach selbst weiter' }
  } else if (a.endReason === 'answer') {
    v = { state: 'done', mode: 'done', tone: P.ok, word: 'FERTIG', sub: 'RUNDE', title: 'Fertig', meta: `vor ${fmt(now - a.turnEndedAt)} · dauerte ${fmt(a.turnEndedAt - a.turnStartedAt)}` }
  } else if (a.endReason === 'aborted') {
    v = { state: 'idle', mode: 'stopped', tone: P.warn, word: 'STOPP', sub: 'RUNDE', title: 'Angehalten', meta: `vor ${fmt(now - a.turnEndedAt)}` }
  } else if (a.endReason) {
    v = { state: 'needs', since: a.turnEndedAt, mode: 'fault', tone: P.bad, word: 'FEHLER', sub: 'RUNDE', title: 'Mit Fehler beendet', meta: `vor ${fmt(now - a.turnEndedAt)}` }
  } else {
    v = { state: 'idle', mode: 'idle', tone: P.grey, word: 'BEREIT', sub: 'STANDBY', title: 'Bereit', meta: 'Noch nichts gestartet' }
  }

  const steps = s.plan.steps
  const done = steps.filter(x => x.status === 'done').length
  const showsPlan = steps.length > 0 && v.mode !== 'relay' && !(v.state === 'needs')
  const reactor = {
    steps: showsPlan ? steps.map(x => x.status) : [],
    mode: showsPlan && s.plan.isFinished && v.state === 'done' ? 'done' : showsPlan && v.mode === 'done' ? 'idle' : v.mode,
    center: showsPlan ? `${Math.round((done / steps.length) * 100)}%` : v.word,
    sub: showsPlan ? `${pad2(done)}/${pad2(steps.length)}` : v.sub,
    color: v.tone,
    left: v.left,
  }
  return { ...v, id: s.id, name: s.title || projectOf(s.cwd), project: projectOf(s.cwd), reactor }
}

/** mcp__server__tool_name reads as tool_name. */
export function toolName(tool) {
  if (!tool) return 'Tool'
  return tool.startsWith('mcp__') ? tool.split('__').pop() : tool
}

const RANK = { needs: 0, busy: 1, done: 2, idle: 3 }
const lastChange = s => Math.max(s.activity.phaseSince, s.activity.turnEndedAt ?? 0)

/** Names one need: a new question in the same session is a new need. */
export const needKey = v => `${v.id}|${v.title}|${v.since}`

/** Everyone waiting on the person and not yet looked at, longest wait first. */
export function calling(sessions, now, P, seen = new Set()) {
  return sessions
    .map(s => describe(s, now, P))
    .filter(v => v.state === 'needs' && !seen.has(needKey(v)))
    .sort((x, y) => x.since - y.since)
}

const SOUND_AFTER_MS = 1500 // a prompt that settles by itself at once stays silent
const SOUND_GAP_MS = 5000 // two sessions calling together sound once
export const SOUND_REPEAT_MS = 120_000

/**
 * Whether the call sound is due: for each new need, then every two minutes while any is
 * unanswered. `memory` is what the last look returned.
 */
export function soundDue(memory, calls, now) {
  const keys = calls.filter(v => now - v.since >= SOUND_AFTER_MS).map(needKey)
  const isNew = keys.some(k => !memory.heard.includes(k)) && now - memory.at >= SOUND_GAP_MS
  const isDue = isNew || (keys.length > 0 && now - memory.at >= SOUND_REPEAT_MS)
  return { isDue, memory: { heard: keys, at: isDue ? now : memory.at } }
}

/**
 * The session the reactor shows: whoever calls for the person (even over a picked one, which
 * returns afterwards), else the picked one, else the busiest latest.
 */
export function choose(sessions, now, P, pickedId, seen) {
  const first = calling(sessions, now, P, seen)[0]
  if (first) return sessions.find(s => s.id === first.id)
  const picked = sessions.find(s => s.id === pickedId)
  if (picked) return picked
  return [...sessions].sort((x, y) => RANK[describe(x, now, P).state] - RANK[describe(y, now, P).state] || lastChange(y) - lastChange(x))[0]
}

/**
 * What to announce between two looks at the sessions: a turn that ended with an answer.
 * A session seen for the first time is quiet. Needs are not news: they call until seen.
 */
export function news(before, sessions, now, P) {
  const out = []
  const after = new Map()
  for (const s of sessions) {
    const v = describe(s, now, P)
    const key = `${v.state}|${v.state === 'done' ? s.activity.turnEndedAt : v.title}`
    after.set(s.id, key)
    const old = before.get(s.id)
    if (old !== undefined && old !== key && v.state === 'done') out.push(v)
  }
  return { out, after }
}
