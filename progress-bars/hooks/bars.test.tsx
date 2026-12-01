import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'progress-bars',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10 },
} as const

const TOOL = 'mcp__progress-bars__progress'

test('a bar is created, moved and drawn, on terminal and desktop', async ($, on) => {
  on('command.register', () => ({ value: { command: 'progress-clear' } }))
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const made = await $.tool.call({ tool: TOOL, id: 'fix', title: 'Fix login', steps: ['Read code', 'Patch bug', 'Run tests'] } as never)
  expect(JSON.stringify(made)).toContain('0/3, active: Read code')

  const moved = await $.tool.call({ tool: TOOL, id: 'fix', next: true } as never)
  expect(JSON.stringify(moved)).toContain('1/3, active: Patch bug')

  const wrong = await $.tool.call({ tool: TOOL, id: 'fix', active: 'Nope' } as never)
  expect(JSON.stringify(wrong)).toContain('no step titled')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Fix login/ }))?.text).toBe('Fix login')
    expect((await ui.find({ type: 'Text', text: /Patch bug/ }))?.text).toContain('Patch bug')
    expect((await ui.find({ type: 'Text', text: /1\/3/ }))?.text).toBe('1/3')
    await ui.unmount()
  }

  const done = await $.tool.call({ tool: TOOL, id: 'fix', finish: true } as never)
  expect(JSON.stringify(done)).toContain('3/3, finished')
})
