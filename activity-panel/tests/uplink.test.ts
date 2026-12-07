import { expect, test } from 'claude-code/testing'

import { arcReactor, onClock } from '../hooks/art'
import { ARC } from '../hooks/skins'

const relay = (left: number) =>
  arcReactor(ARC.palette, { steps: [], mode: 'relay', center: 'RX', sub: 'DISCORD', color: ARC.palette.read, left }).source

test('relay mode keeps byte-identical markup while the wait step stays the same', () => {
  expect(relay(0.5)).toBe(relay(0.5))
  expect(relay(0.5)).not.toBe(relay(0.4917))
})

test('every relay animation loops on the wall clock, so a rebuilt image carries on mid-wave', () => {
  const src = relay(0.75)
  const loops = src.match(/repeatCount="indefinite"/g)?.length ?? 0
  expect(loops).toBeGreaterThan(4)
  // no animation carries its own begin, which onClock would leave alone
  expect(src).not.toContain('begin=')
  const at = onClock(src, 10_000)
  expect(at.match(/begin="-/g)?.length ?? 0).toBe(loops)
  // the waves (2.4 s) sit at 10 mod 2.4 = 0.4 s
  expect(at).toContain('dur="2.4s" repeatCount="indefinite" begin="-0.400s"')
})

test('the second wave runs half a cycle behind the first, jumping only where it is invisible', () => {
  const src = relay(1)
  expect(src).toContain('keyTimes="0;.5;.5;1"')
  expect(src).toContain('values=".35;0;.7;.35"')
})
