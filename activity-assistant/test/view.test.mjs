import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import { ARC } from '../vendor/skins.js'
import { calling, choose, describe, needKey, news, soundDue } from '../view.mjs'

const { ORB, SIZES, keepInside, place } = createRequire(import.meta.url)('../layout.js')
const P = ARC.palette
const T = 1_762_700_000_000

const session = (id, activity = {}, rest = {}) => ({
  v: 1, id, cwd: 'C:\\proj\\shop', title: '',
  activity: { phase: 'idle', phaseSince: T, turnStartedAt: T, running: [], background: [], turnCommitted: 0, ...activity },
  plan: { title: '', steps: [], isFinished: false, startedAt: 0 },
  uplink: { isOn: false }, counts: { opened: 0, edited: 0, committed: 0 }, recent: [], ...rest,
})
const done = (id, at = T) => session(id, { endReason: 'answer', turnEndedAt: at })
const bash = { id: 'r', tool: 'Bash', label: 'x', startedAt: T, timeoutMs: 100_000 }

test('states', () => {
  assert.equal(describe(session('a'), T, P).state, 'idle')
  assert.equal(describe(session('a'), T, P).name, 'shop')
  assert.equal(describe(done('a'), T, P).state, 'done')
  assert.equal(describe(session('a', { phase: 'tool', running: [bash] }), T + 1000, P).mode, 'working')
  assert.equal(describe(session('a', { phase: 'tool', running: [bash] }), T + 80_000, P).mode, 'fault')
  assert.equal(describe(session('a', { phase: 'tool', running: [bash] }, { asking: { tool: 'Bash', since: T } }), T, P).state, 'needs')
  assert.equal(describe(session('a', { phase: 'tool', running: [{ ...bash, tool: 'AskUserQuestion' }] }), T, P).state, 'needs')
  assert.equal(describe(session('a', { endReason: 'answer', turnEndedAt: T, background: [{ type: 'shell', label: 'x' }] }), T, P).state, 'busy')
})

test('the plan fills the ring', () => {
  const s = session('a', { phase: 'thinking' }, { plan: { steps: [{ title: 'x', status: 'done' }, { title: 'y', status: 'active' }], isFinished: false } })
  assert.equal(describe(s, T, P).reactor.center, '50%')
})

test('who needs the person comes first, even over a picked session, until seen', () => {
  const all = [done('d'), session('b', { phase: 'thinking' }), session('n', { phase: 'tool' }, { asking: { tool: 'Bash', since: T } })]
  assert.equal(choose(all, T, P).id, 'n')
  assert.equal(choose(all.slice(0, 2), T, P).id, 'b')
  assert.equal(choose(all, T, P, 'd').id, 'n')
  const seen = new Set([needKey(describe(all[2], T, P))])
  assert.equal(choose(all, T, P, 'd', seen).id, 'd')
  const again = { ...all[2], asking: { tool: 'Bash', since: T + 9 } }
  assert.equal(choose([all[0], again], T, P, 'd', seen).id, 'n')
  assert.equal(choose([], T, P), undefined)
})

test('several callers queue by how long they wait; an awaited Discord reply does not call', () => {
  const ask = (id, since) => session(id, { phase: 'tool' }, { asking: { tool: 'Bash', since } })
  const relay = session('r', { endReason: 'answer', turnEndedAt: T }, { uplink: { isOn: true, waitSince: T, waitUntil: T + 60_000 } })
  const error = session('e', { endReason: 'error', turnEndedAt: T + 3 })
  assert.deepEqual(calling([ask('late', T + 5), relay, error, ask('early', T + 1)], T + 10, P).map(v => v.id), ['early', 'e', 'late'])
})

test('the sound: once per new need, then every two minutes until seen', () => {
  const need = (id, since) => ({ id, title: 'x', since })
  const plays = []
  let memory = { heard: [], at: 0 }
  for (let s = 0; s <= 400; s++) {
    // a calls from 0 s, b joins at 60 s, both are seen at 300 s, c flashes up for one second at 350 s
    const calls = [...(s < 300 ? [need('a', T)] : []), ...(s >= 60 && s < 300 ? [need('b', T + 60_000)] : []), ...(s === 350 || s === 351 ? [need('c', T + 350_000)] : [])]
    const r = soundDue(memory, calls, T + s * 1000)
    memory = r.memory
    if (r.isDue) plays.push(s)
  }
  assert.deepEqual(plays, [2, 62, 182])
})

test('news once per finished turn, silent for sessions seen first', () => {
  const first = news(new Map(), [done('a')], T, P)
  assert.equal(first.out.length, 0)
  const busy = news(first.after, [session('a', { phase: 'thinking' })], T, P)
  assert.equal(busy.out.length, 0)
  const end = news(busy.after, [done('a', T + 5)], T + 5, P)
  assert.equal(end.out.length, 1)
  assert.equal(news(end.after, [done('a', T + 5)], T + 9000, P).out.length, 0)
})

test('the reactor keeps its place in every view, in every corner', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  for (const orb of [{ x: 0, y: 0 }, { x: 1764, y: 0 }, { x: 0, y: 884 }, { x: 1764, y: 884 }]) {
    for (const view of Object.keys(SIZES)) {
      const { bounds: b, side, grow } = place(orb, view, area)
      assert.equal(side === 'left' ? b.x + b.width - ORB : b.x, orb.x)
      assert.equal(grow === 'up' ? b.y + b.height - ORB : b.y, orb.y)
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= 1920 && b.y + b.height <= 1040)
    }
  }
  assert.deepEqual(keepInside({ x: 5000, y: -50 }, area), { x: 1764, y: 0 })
})
