import { expect, mock, test } from 'claude-code/testing'

const T0 = 1_762_700_000_000
const slash = (p: string) => p.split(String.fromCharCode(92)).join('/')

test('writes the session file at start, again on the heartbeat, and removes it at the end', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const writes: { path: string; data: string }[] = []
  const removed: string[] = []
  on('env.get', (_, e) => ({ value: (e as { name?: string }).name === 'USERPROFILE' ? 'C:\\Users\\x' : undefined }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'C:/proj' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('fs.write', (_, e) => {
    const w = e as unknown as { path: string; text: string }
    writes.push({ path: slash(w.path), data: w.text })
    return { value: undefined }
  })
  on('fs.remove', (_, e) => {
    removed.push(slash((e as unknown as { path: string }).path))
    return { value: undefined }
  })

  await $.session.start({ cwd: 'C:/proj', surface: 'desktop', isInteractive: true })
  expect(writes.length).toBe(1)
  expect(writes[0]!.path).toBe('C:/Users/x/.claude/activity-assistant/sessions/s1.json')
  const snap = JSON.parse(writes[0]!.data)
  expect(snap.cwd).toBe('C:/proj')
  expect(snap.activity.phase).toBe('idle')
  expect(snap.updatedAt).toBe(T0)

  await clock.advance(3_000) // nothing changed: no write yet
  expect(writes.length).toBe(1)
  await clock.advance(3_000)
  expect(writes.length).toBe(2)

  await $.session.end({ reason: 'other', sessionId: 's1' } as never)
  expect(removed).toEqual(['C:/Users/x/.claude/activity-assistant/sessions/s1.json'])
})
