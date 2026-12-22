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

test('an open permission prompt survives other calls and goes with its own', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  let last = ''
  const running = ['Bash', 'Read'].map(tool => ({ id: tool, tool, label: '', startedAt: T0 }))
  on('env.get', () => ({ value: 'C:/Users/x' }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'C:/proj' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('state.get', (_, e) =>
    (e as { key?: string }).key === 'activity'
      ? { value: { value: { shape: 'a1', value: { phase: 'tool', phaseSince: T0, turnStartedAt: T0, running, turnTouched: [], turnCommitted: 0 } }, version: 1 } }
      : { value: { value: undefined, version: 0 } },
  )
  on('fs.write', (_, e) => {
    last = (e as unknown as { text: string }).text
    return { value: undefined }
  })
  on('classic.PermissionRequest', () => ({}))
  on('tool.call', () => ({ result: {} }) as never)

  await $.session.start({ cwd: 'C:/proj', surface: 'desktop', isInteractive: true })
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'rm x' } } as never)
  await $.tool.call({ tool: 'Read', file_path: 'a' } as never)
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  await clock.advance(1_000)
  expect(JSON.parse(last).asking.tool).toBe('Bash')
  await $.tool.call({ tool: 'Bash', command: 'rm x' } as never)
  await clock.advance(1_000)
  expect(JSON.parse(last).asking).toBe(undefined)
})
