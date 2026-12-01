import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'progress-bars',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10 },
} as const

const TOOL = 'mcp__progress-bars__progress'
const PLAN = 'mcp__ccd_turn__update_plan'
const WRAP = 'mcp__ccd_turn__wrap_up'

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
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    expect((await ui.find({ type: 'Text', text: /Fix login/ }))?.text).toBe('Fix login')
    expect((await ui.find({ type: 'Text', text: /PATCH BUG/ }))?.text).toContain('PATCH BUG')
    expect((await ui.find({ type: 'Text', text: /01\/03/ }))?.text).toBe('01/03')
    expect((await ui.find({ type: 'Text', text: /033%/ }))?.text).toBe('033%')
    await ui.unmount()
  }

  const done = await $.tool.call({ tool: TOOL, id: 'fix', finish: true } as never)
  expect(JSON.stringify(done)).toContain('3/3, finished')
})

test('the bar follows the desktop task list by itself', async ($, on) => {
  on('command.register', () => ({ value: { command: 'progress-clear' } }))
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: PLAN }, () => ({ result: 'Plan shown.' }) as never)
  on('tool.call', { tool: WRAP }, () => ({ result: 'ok' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.tool.call({
    tool: PLAN,
    items: [
      { content: 'Read the code', status: 'in_progress' },
      { content: 'Fix the bug', status: 'pending' },
      { content: 'Run tests', status: 'pending' },
    ],
  } as never)

  let ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await ui.find({ type: 'Text', text: /READ THE CODE/ }))?.text).toContain('READ THE CODE')
  expect((await ui.find({ type: 'Text', text: /00\/03/ }))?.text).toBe('00/03')
  await ui.unmount()

  await $.tool.call({ tool: PLAN, advance: true } as never)
  ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await ui.find({ type: 'Text', text: /FIX THE BUG/ }))?.text).toContain('FIX THE BUG')
  expect((await ui.find({ type: 'Text', text: /01\/03/ }))?.text).toBe('01/03')
  await ui.unmount()

  await $.tool.call({ tool: WRAP, recap: 'done' } as never)
  ui = await $.ui.mount({ ...BAND, surface: 'terminal' } as never)
  expect((await ui.find({ type: 'Text', text: /COMPLETE/ }))?.text).toContain('COMPLETE')
  expect((await ui.find({ type: 'Text', text: /100%/ }))?.text).toBe('100%')
  await ui.unmount()
})

test('the bar follows TodoWrite by itself', async ($, on) => {
  on('command.register', () => ({ value: { command: 'progress-clear' } }))
  on('tool.register', () => ({ value: { tool: TOOL } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: 'ok' }) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'Plan', status: 'completed', activeForm: 'Planning' },
      { content: 'Build', status: 'in_progress', activeForm: 'Building' },
    ],
  } as never)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' } as never)
  expect((await ui.find({ type: 'Text', text: /BUILD/ }))?.text).toContain('BUILD')
  expect((await ui.find({ type: 'Text', text: /050%/ }))?.text).toBe('050%')
  await ui.unmount()
})
