import { expect, mock, test } from 'claude-code/testing'

import { advance, parseProbe } from '../hooks/system'

const probe = (busy: number, idle: number, gpu = 'gpu 92, 6620, 16376, 64, 217.51') =>
  [
    `cpu  ${busy} 0 0 ${idle} 0 0 0 0 0 0`,
    `cpu0 ${busy} 0 0 ${idle} 0 0 0 0 0 0`,
    'MemTotal:       32000000 kB',
    'MemAvailable:   16000000 kB',
    'temp 61250',
    gpu,
  ].join('\n')

test('CPU load is the share of busy time between two samples', async () => {
  const a = parseProbe(probe(1000, 1000))
  const b = parseProbe(probe(1030, 1070))
  expect(advance(null, [], a)).toBe(null) // one sample says nothing yet
  const s = advance(null, a.cpu, b)
  expect(s?.cpu.load).toBe(30)
  expect(s?.cpu.threads).toEqual([30])
  expect(s?.cpu.temp).toBe(61)
  expect(s?.gpu?.load).toBe(92)
  expect(s?.gpu?.watts).toBe(218)
})

test('a machine without an NVIDIA card, or a card that hides a value, still reads', async () => {
  const before = parseProbe(probe(1000, 1000)).cpu
  expect(advance(null, before, parseProbe(probe(1030, 1070, '')))?.gpu).toBe(undefined)
  const g = advance(null, before, parseProbe(probe(1030, 1070, 'gpu 5, 100, 1000, 40, [N/A]')))?.gpu
  expect(g?.load).toBe(5)
  expect(g?.watts).toBe(undefined)
})

for (const isShown of [true, false]) {
  test(`the panel ${isShown ? 'draws the load' : 'reads nothing while it is off screen'}`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_762_700_000_000 })
    let runs = 0
    on('command.register', () => ({ value: { command: 'activity' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.panes', () => ({ value: [{ id: 'activity-panel', title: 'Activity', isShown }] as never }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('fs.list', () => ({ value: [] }))
    on('process.run', () => {
      runs++
      return { value: { exitCode: 0, stdout: probe(runs * 30, runs * 70), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
    await clock.advance(6_500)
    expect(runs > 0).toBe(isShown)
    for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
      const ui = await $.ui.mount({
        plugin: 'activity-panel',
        component: 'Pane',
        requestId: 'activity-panel',
        surface,
        props: { title: 'Activity', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
      })
      const found =
        surface === 'terminal'
          ? (await ui.find({ type: 'Text', text: /^GPU$/ })) !== undefined
          : (await ui.findAll({ type: 'Svg' })).some(x => String(x.props.alt).startsWith('CPU 30%, GPU 92%'))
      expect(found).toBe(isShown)
      await ui.unmount()
    }
  })
}
