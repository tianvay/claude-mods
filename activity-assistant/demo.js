// Made-up sessions for `npm run demo`: one works through a plan, asks for permission and finishes,
// over and over; one stays done; one is stuck on a long command.
const start = Date.now()

const base = (id, cwd, title) => ({
  v: 1, id, cwd, title,
  activity: { phase: 'idle', phaseSince: start, turnStartedAt: start - 60_000, running: [], background: [], turnCommitted: 0 },
  plan: { title, steps: [], isFinished: false, startedAt: start },
  uplink: { isOn: false },
  counts: { opened: 0, edited: 0, committed: 0 },
  recent: [],
})

const STEPS = ['Code ansehen', 'Fehler nachstellen', 'Fix einbauen', 'Tests laufen lassen', 'Zusammenfassen']

function sessions(now) {
  const lap = 40_000
  const at = (now - start) % lap
  const lapStart = now - at
  const step = Math.min(STEPS.length, Math.floor(at / 6000))
  const phaseSince = lapStart + step * 6000

  const work = base('demo-1', 'C:/demo/webshop', 'Warenkorb rechnet falsch')
  work.plan.steps = STEPS.map((title, i) => ({ title, status: i < step ? 'done' : i === step ? 'active' : 'pending' }))
  work.counts = { opened: 4, edited: 2, committed: 0 }
  work.recent = [{ path: 'src/cart/total.ts', kind: 'edited' }, { path: 'src/cart/tax.ts', kind: 'edited' }, { path: 'README.md', kind: 'opened' }]
  Object.assign(work.activity, { phase: ['thinking', 'tool', 'writing', 'tool', 'writing'][step] ?? 'idle', phaseSince, turnStartedAt: lapStart })
  if (work.activity.phase === 'tool') work.activity.running = [{ id: 'r', tool: 'Bash', label: 'npm test -- cart', startedAt: phaseSince, timeoutMs: 120_000 }]
  if (step === 3) work.asking = { tool: 'Bash', since: phaseSince }
  if (step >= STEPS.length) {
    work.plan.isFinished = true
    Object.assign(work.activity, { endReason: 'answer', turnEndedAt: phaseSince })
  }

  const done = base('demo-2', 'C:/demo/lebenslauf', 'Lebenslauf als PDF')
  Object.assign(done.activity, { endReason: 'answer', turnEndedAt: start - 5000 })

  const slow = base('demo-3', 'C:/demo/spiel', 'Level exportieren')
  Object.assign(slow.activity, { phase: 'tool', phaseSince: start - 100_000, turnStartedAt: start - 130_000 })
  slow.activity.running = [{ id: 'x', tool: 'PowerShell', label: 'godot --headless --export-release', startedAt: start - 100_000, timeoutMs: 600_000 }]
  return [work, done, slow]
}

module.exports = { sessions }
