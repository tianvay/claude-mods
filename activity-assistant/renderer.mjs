import { arcReactor, onClock } from './vendor/art.js'
import { ARC } from './vendor/skins.js'
import { chime } from './sound.mjs'
import { calling, choose, describe, fmt, needKey, news, soundDue, toolName } from './view.mjs'

const P = ARC.palette
const BUBBLE_MS = 8000
const DRAG_PX = 5
const REMIND_MS = 30_000
const NOTHING = {
  state: 'idle', title: 'Keine Sitzung', meta: 'Hier erscheint Claude, sobald eine Sitzung läuft.', name: '', tone: P.grey,
  reactor: { steps: [], mode: 'idle', center: 'BEREIT', sub: 'STANDBY', color: P.grey },
}

const $ = id => document.getElementById(id)
const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

let sessions = []
let picked
let open // the session the open panel shows; it stays put while others call
const seen = new Set() // needs the person has looked at: they no longer call
let isCallBubble = false
let nudged = '' // the need last nudged for
let nudgedAt = 0
let sound = { heard: [], at: 0 }
let audio
let view = 'orb'
let press // where the mouse went down on the reactor
let isDragging = false
let known // undefined until the first look, so nothing is announced at start
let bubbleTimer
let settings = {}
let reactorKey = ''
const drawn = new Map()

function setView(next) {
  clearTimeout(bubbleTimer)
  view = next
  assistant.setView(next)
}

// ── drawing ──

/** Replaces the children only when what they show changed, so clicks and scrolling survive the clock. */
function fill(node, key, build) {
  if (drawn.get(node) === key) return
  drawn.set(node, key)
  node.replaceChildren(...build())
}

function drawReactor(v) {
  const key = JSON.stringify(v.reactor)
  if (key === reactorKey) return
  reactorKey = key
  // The markup is the panel's own art; its texts are escaped there.
  $('reactor').innerHTML = onClock(arcReactor(P, v.reactor).source, Date.now())
}

function body(s, now) {
  const out = []
  const running = s.activity.running
  if (running.length > 0) {
    const box = el('div')
    box.append(el('h2', '', 'Läuft gerade'))
    for (const r of running) {
      const row = el('div', 'row')
      row.append(el('span', '', (r.isAgent ? 'Agent: ' : '') + toolName(r.tool)), el('span', 'grow mono', r.label), el('span', 'side', fmt(now - r.startedAt)))
      box.append(row)
      if (r.timeoutMs) {
        const bar = el('div', 'bar')
        const level = el('i')
        level.style.width = `${Math.min(100, Math.round(((now - r.startedAt) / r.timeoutMs) * 100))}%`
        bar.append(level)
        box.append(bar)
      }
    }
    out.push(box)
  }
  if (s.plan.steps.length > 0) {
    const box = el('div')
    box.append(el('h2', '', 'Plan'))
    for (const step of s.plan.steps) {
      const row = el('div', `row step ${step.status}`)
      row.append(el('span', '', ARC.glyphs[step.status]), el('span', 'grow', step.title))
      box.append(row)
    }
    out.push(box)
  }
  if (s.recent.length > 0) {
    const box = el('div')
    box.append(el('h2', '', `Dateien: ${s.counts.opened} gelesen, ${s.counts.edited} bearbeitet, ${s.counts.committed} committet`))
    for (const f of s.recent) {
      const row = el('div', 'row')
      const name = el('span', 'grow mono', f.path.split('/').pop())
      name.title = f.path
      name.style.color = f.kind === 'committed' ? P.ok : f.kind === 'edited' ? P.warn : P.read
      row.append(name)
      box.append(row)
    }
    out.push(box)
  }
  if (out.length === 0) out.push(el('p', 'empty', 'Noch kein Plan und keine Dateien in dieser Sitzung.'))
  return out
}

/** Opens the panel on a session; what it was calling for counts as seen. */
function openPanel(id) {
  const now = Date.now()
  const s = sessions.find(x => x.id === id) ?? choose(sessions, now, P, picked, seen)
  open = s?.id
  if (s) {
    const v = describe(s, now, P)
    if (v.state === 'needs') seen.add(needKey(v))
  }
  setView('panel')
  draw()
}

function nudge() {
  const orb = $('orb')
  orb.classList.remove('hop')
  void orb.offsetWidth // restarts the animation
  orb.classList.add('hop')
}

function showBubble(v, text, isCall) {
  isCallBubble = isCall
  $('bubble').style.setProperty('--tone', v.tone)
  $('bubble-title').textContent = v.title
  $('bubble-text').textContent = text
  $('bubble').onclick = () => openPanel(v.id)
  if (view !== 'bubble') setView('bubble')
}

async function playChime() {
  audio ??= new AudioContext()
  await audio.resume()
  chime(audio)
  // An open audio device costs a little all the time: let it rest between sounds.
  setTimeout(() => void audio.suspend(), 4000)
}

/** While someone calls: the bubble stands until it is clicked or the need is over, with a nudge now and then. */
function call(calls, now) {
  const due = soundDue(sound, calls, now)
  sound = due.memory
  if (due.isDue && settings.sound !== false) void playChime()
  const first = calls[0]
  const alert = $('p-alert')
  alert.hidden = !first
  if (!first) {
    nudged = ''
    if (isCallBubble && view === 'bubble') setView('orb')
    isCallBubble = false
    return
  }
  const more = calls.length > 1 ? ` (und ${calls.length - 1} weitere)` : ''
  alert.style.setProperty('--call', first.tone)
  alert.textContent = `${first.name}: ${first.title}${more}`
  alert.onclick = () => openPanel(first.id)
  if (isDragging) return
  if (needKey(first) !== nudged || now - nudgedAt >= REMIND_MS) {
    nudged = needKey(first)
    nudgedAt = now
    nudge()
  }
  if (view !== 'panel' && settings.bubbles !== false) {
    clearTimeout(bubbleTimer)
    showBubble(first, first.name + more, true)
  }
}

function draw() {
  const now = Date.now()
  const front = choose(sessions, now, P, picked, seen)
  const v = front ? describe(front, now, P) : NOTHING
  const all = sessions.map(s => describe(s, now, P))
  const calls = calling(sessions, now, P, seen)
  call(calls, now)

  document.body.style.setProperty('--tone', v.tone)
  document.body.classList.toggle('needs', calls.length > 0)
  drawReactor(v)
  fill($('dots'), JSON.stringify(all.map(x => x.tone)), () =>
    all.length < 2 ? [] : all.slice(0, 7).map(x => {
      const dot = el('i')
      dot.style.background = x.tone
      return dot
    }))

  if (view !== 'panel') return
  const shown = sessions.find(s => s.id === open) ?? front
  const p = shown ? describe(shown, now, P) : NOTHING
  $('panel').style.setProperty('--tone', p.tone)
  $('p-title').textContent = p.title
  $('p-meta').textContent = p.meta
  $('p-name').textContent = shown ? (p.name === p.project ? p.project : `${p.project}: ${p.name}`) : ''
  const second = shown?.activity.running.length ? Math.floor(now / 1000) : 0
  fill($('p-body'), JSON.stringify([shown?.id, shown?.activity.running, shown?.plan, shown?.recent, shown?.counts, second]), () => (shown ? body(shown, now) : []))
  fill($('p-sessions'), JSON.stringify([picked, all.map(x => [x.id, x.name, x.title, x.tone])]), () =>
    all.length < 2 ? [] : all.map(x => {
      const button = el('button')
      button.setAttribute('aria-pressed', String(x.id === picked))
      button.title = x.id === picked ? 'Klick: wieder automatisch wählen' : 'Klick: diese Sitzung festhalten'
      const row = el('div', 'row')
      const dot = el('span', 'dot')
      dot.style.background = x.tone
      row.append(dot, el('span', 'grow', x.name), el('span', 'side', x.title))
      button.append(row)
      button.onclick = () => {
        picked = picked === x.id ? undefined : x.id
        openPanel(x.id)
      }
      return button
    }))
}

function announce() {
  const { out, after } = news(known ?? new Map(), sessions, Date.now(), P)
  const isFirst = known === undefined
  known = after
  if (isFirst || out.length === 0 || view === 'panel' || isCallBubble || settings.bubbles === false) return
  const v = out[0]
  clearTimeout(bubbleTimer)
  showBubble(v, v.name, false)
  bubbleTimer = setTimeout(() => setView('orb'), BUBBLE_MS)
}

// ── from the main process ──

assistant.onSessions(next => {
  sessions = next
  if (!sessions.some(s => s.id === picked)) picked = undefined
  announce()
  draw()
})
assistant.onLayout(({ view: placed, side, grow }) => {
  view = placed
  Object.assign(document.body.dataset, { view: placed, side, grow })
  draw()
})
assistant.onSettings(next => {
  settings = next
})
assistant.onChime(() => void playChime())
setInterval(draw, 1000)

// ── mouse: a click opens the panel, a drag moves the reactor ──

const orb = $('orb')
const togglePanel = () => (view === 'panel' ? setView('orb') : openPanel())

orb.addEventListener('pointerdown', e => {
  if (e.button !== 0) return
  press = { x: e.screenX, y: e.screenY }
  orb.setPointerCapture(e.pointerId)
})
orb.addEventListener('pointermove', e => {
  if (!press || isDragging || Math.hypot(e.screenX - press.x, e.screenY - press.y) < DRAG_PX) return
  isDragging = true
  clearTimeout(bubbleTimer)
  assistant.dragStart()
})
function release(isClick) {
  if (!press) return
  press = undefined
  if (isDragging) assistant.dragEnd()
  else if (isClick) togglePanel()
  isDragging = false
}
orb.addEventListener('pointerup', () => release(true))
orb.addEventListener('pointercancel', () => release(false))
orb.addEventListener('lostpointercapture', () => release(false))
orb.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') togglePanel()
})
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') setView('orb')
})
window.addEventListener('contextmenu', e => {
  e.preventDefault()
  assistant.openMenu()
})

// The window is a rectangle; clicks beside the drawn parts go to the program underneath.
let isPassing = false
window.addEventListener('mousemove', e => {
  const isOver = press !== undefined || document.elementFromPoint(e.clientX, e.clientY)?.closest('.solid') != null
  if (isOver === !isPassing) return
  isPassing = !isOver
  assistant.setPassThrough(isPassing)
})
