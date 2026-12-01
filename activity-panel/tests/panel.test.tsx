import { expect, mock, test } from 'claude-code/testing'

import { onClock } from '../hooks/art'

test('a rebuilt image picks its animations up where the clock says, not from the start', async () => {
  const src = '<svg><g><animateTransform attributeName="transform" type="rotate" dur="1.1s" repeatCount="indefinite"/></g><animate dur="4s" begin="2s" repeatCount="indefinite"/></svg>'
  const at = onClock(src, 10_000) // 10 s: 10 mod 1.1 = 0.1
  expect(at).toContain('repeatCount="indefinite" begin="-0.100s"')
  expect(at).toContain('begin="2s" repeatCount="indefinite"/>') // an explicit begin is left alone
  expect(onClock(src, 10_550)).toContain('begin="-0.650s"') // half a second later, half a second further on
})

const PANE = {
  plugin: 'activity-panel',
  component: 'Pane',
  requestId: 'activity-panel',
  props: {
    title: 'Activity',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const entry = (name: string, kind: 'file' | 'dir') => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })

/** The alt texts of every Svg drawn: what a pill or icon says. */
async function alts(ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }): Promise<string[]> {
  return (await ui.findAll({ type: 'Svg' })).map(el => String(el.props.alt))
}

test('the reactor keeps the very same markup while nothing in it changes, and its own frame', async ($, on) => {
  const clock = mock.clock(on, { now: 1_762_700_000_000 })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))

  await $.session.start({ cwd: 'C:/proj', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't1' })
  const reactorOf = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const el = (await ui.findAll({ type: 'Svg' })).find(x => String(x.props.alt).startsWith('WORKING'))
    await ui.unmount()
    return el?.props as { source?: string; isInteractive?: boolean } | undefined
  }
  const first = await reactorOf()
  await clock.advance(3_000) // the T+ clock moves on; the ring does not change
  const later = await reactorOf()
  expect(first?.isInteractive).toBe(true)
  expect(later?.source).toBe(first?.source)
})

test('a turn that reads, edits and commits ends in a summary', async ($, on) => {
  mock.clock(on, { now: 1_762_700_000_000 })
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: true }))
  on('fs.list', (_, e) => {
    const p = String((e as { path?: string }).path ?? '')
    return {
      value: p.endsWith('/src')
        ? [entry('client.js', 'file'), entry('stations.js', 'file')]
        : [entry('src', 'dir'), entry('README.md', 'file')],
    }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('tool.call', (_, e) =>
    e.tool === 'Bash'
      ? { result: {}, text: '[main a1c9e42] Raise MAX_RETRIES to 3\n 1 file changed' }
      : { result: {} },
  )

  await $.session.start({ cwd: 'C:\\proj', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.tool.call({ tool: 'Read', file_path: 'C:\\proj\\README.md' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:\\proj\\src\\client.js', old_string: '2', new_string: '3' })

  // Mid-turn: the edited file shimmers with an "editing" pill, the read one says "opened".
  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const midAlts = await alts(desk)
  expect(midAlts).toContain('editing')
  expect(midAlts).toContain('opened')
  expect(midAlts).toContain('client.js') // the shimmering name
  await desk.unmount()

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // The tree lists touched files only: stations.js was never opened.
  expect(await term.find({ type: 'Text', text: /^stations\.js$/ })).toBeFalsy()
  expect(await term.find({ type: 'Text', text: /^README\.md$/ })).toBeTruthy()
  expect((await term.find({ type: 'Text', text: /^ editing $/ }))?.text).toBe(' editing ')
  expect((await term.find({ type: 'Text', text: /^opened$/ }))?.text).toBe('opened')
  await term.unmount()

  await $.tool.call({ tool: 'Bash', command: 'git commit -am "Raise MAX_RETRIES to 3"' })
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'Done.' })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^DONE$/ }))?.text).toBe('DONE')
    expect((await ui.find({ type: 'Text', text: /^Claude committed/ }))?.text).toBe('Claude committed 1 file')
    expect(await ui.find({ type: 'Text', text: /a1c9e42 on main/ })).toBeTruthy()
    if (surface === 'terminal') {
      expect((await ui.find({ type: 'Text', text: /^ committed $/ }))?.text).toBe(' committed ')
    } else {
      const done = await alts(ui)
      expect(done).toContain('DONE') // the status icon
      expect(done).toContain('committed')
      expect(done).toContain('1 committed') // summary pill
    }
    await ui.unmount()
  }
})

test('a command near its timeout is flagged as maybe hung', async ($, on) => {
  const clock = mock.clock(on, { now: 1_762_700_000_000 })
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  // The command never answers within the test.
  on('tool.call', () => new Promise(() => {}))

  await $.session.start({ cwd: 'C:\\proj', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't1' })
  void $.tool.call({ tool: 'Bash', command: 'npm test', timeout: 60_000 })
  await clock.advance(50_000)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /may be hung/ })).toBeTruthy()
  expect(await alts(ui)).toContain('WORKING · MAYBE STUCK')
  await ui.unmount()
})

test('the panel shows itself on the first prompt in a narrow window', async ($, on) => {
  const clock = mock.clock(on, { now: 1_762_700_000_000 })
  const shown = false
  let opens = 0
  on('command.register', () => ({ value: { command: 'activity' } }))
  // A narrow window: an unasked open waits undrawn.
  on('ui.open', () => {
    opens++
    return { value: { isPlaced: false, reason: 'narrow' } }
  })
  on('ui.panes', () => ({ value: shown ? [{ id: 'activity-panel', title: 'Activity', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('command.run', () => ({ text: '' }))

  await $.session.start({ cwd: 'C:\\proj', surface: 'desktop', isInteractive: true })
  await clock.settle()
  const atStart = opens
  expect(atStart).toBeGreaterThan(0)

  await $.prompt.submit({ text: 'hello' })
  expect(opens).toBe(atStart + 1) // reopened from the person's prompt

  await $.command.run({ command: 'activity' } as never)
  expect(opens).toBe(atStart + 2) // /activity opens it too
})

test('a turn that ends with a background task running shows WAITING, not DONE', async ($, on) => {
  mock.clock(on, { now: 1_762_700_000_000 })
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('classic.Stop', () => ({}))

  await $.session.start({ cwd: 'C:\proj', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.classic.Stop({
    stop_hook_active: false,
    background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'maps', command: 'bash tools/maps-batch.sh' }],
  })
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'Started it.' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^DONE$/ })).toBeFalsy()
    expect((await ui.find({ type: 'Text', text: /^Waiting on/ }))?.text).toBe('Waiting on 1 background task')
    expect(await ui.find({ type: 'Text', text: /maps-batch\.sh/ })).toBeTruthy()
    await ui.unmount()
  }

  // Claude is woken when the task finishes; that turn ends with nothing in flight: DONE.
  await $.turn.start({ text: 'task finished', turnId: 't2' })
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [] })
  await $.turn.complete({ turnId: 't2', reason: 'answer', answer: 'All done.' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^DONE$/ }))?.text).toBe('DONE')
  await ui.unmount()
})

test('the file tree comes before a short touched list that can show all', async ($, on) => {
  mock.clock(on, { now: 1_762_700_000_000 })
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: true }))
  on('fs.list', () => ({ value: [entry('README.md', 'file')] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: 'C:/proj', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'go', turnId: 't1' })
  for (let i = 1; i <= 7; i++) await $.tool.call({ tool: 'Read', file_path: `C:/proj/tests/f${i}.py` })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })).map(el => String((el as { text?: string }).text))
  expect(texts.indexOf('FILES')).toBeGreaterThan(-1)
  expect(texts.indexOf('FILES')).toBeLessThan(texts.indexOf('RECENTLY TOUCHED'))
  expect(texts).not.toContain('README.md') // untouched project file stays out of the tree
  expect(texts.filter(t => t === 'tests')).toHaveLength(5)
  expect(texts).toContain(' reading ') // the file being read is in the short list

  await ui.press({ key: 'touched-toggle' })
  const after = (await ui.findAll({ type: 'Text' })).map(el => String((el as { text?: string }).text))
  expect(after.filter(t => t === 'tests')).toHaveLength(7)
  await ui.unmount()
})

test('the panel follows the session into its real folder and ignores files elsewhere', async ($, on) => {
  const clock = mock.clock(on, { now: 1_762_700_000_000 })
  let cwd = 'C:/Temp/spare-2s7nz7'
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: cwd }))
  on('fs.exists', () => ({ value: true }))
  on('fs.list', (_, e) => {
    const p = String((e as { path?: string }).path ?? '').replace(/\\/g, '/')
    if (p === 'C:/draftgott') return { value: [entry('components', 'dir'), entry('README.md', 'file')] }
    if (p === 'C:/draftgott/components') return { value: [entry('synergy.py', 'file'), entry('other.py', 'file')] }
    return { value: [entry('placeholder.txt', 'file')] }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.call', (_, e) => (e.tool === 'Edit' ? new Promise(() => {}) : { result: {} }))

  await $.session.start({ cwd, surface: 'desktop', isInteractive: true })
  // The desktop app moves the session to the folder the person picked.
  cwd = 'C:/draftgott'
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/Users/me/.claude/projects/x/tool-results/bn81.txt' })
  await $.tool.call({ tool: 'Read', file_path: 'C:/Users/me/AppData/Local/Temp/claude/s/scratchpad/survey.py' })
  void $.tool.call({ tool: 'Edit', file_path: 'C:\\draftgott\\components\\synergy.py', old_string: 'a', new_string: 'b' })
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })).map(el => String((el as { text?: string }).text))
  expect(texts.some(t => /No files touched/.test(t))).toBe(false)
  expect(texts).toContain('// draftgott') // the files section names the real folder
  expect(texts).toContain('synergy.py')
  expect(texts).toContain('in components') // the hero says where the edited file is
  expect(texts).not.toContain('other.py')
  expect(texts.some(t => /bn81|survey\.py|tool-results|scratchpad/.test(t))).toBe(false)
  await ui.unmount()
})

test("Claude's task list becomes the plan ring and finishes with the wrap-up", async ($, on) => {
  mock.clock(on, { now: 1_762_700_000_000 })
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () => ({ value: [] }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.call', () => ({ result: 'ok' }))

  await $.session.start({ cwd: 'C:/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Umbau des Panels' } as never)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.tool.call({
    tool: 'mcp__ccd_turn__update_plan',
    items: [
      { content: 'Plan-Logik übernehmen', status: 'in_progress' },
      { content: 'Ring zeichnen', status: 'pending' },
      { content: 'Tests anpassen', status: 'pending' },
      { content: 'Vorschau laden', status: 'pending' },
    ],
    scope: 'continuation',
  } as never)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', advance: true } as never)

  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const deskTexts = (await desk.findAll({ type: 'Text' })).map(el => String((el as { text?: string }).text))
  expect(deskTexts).toContain('PLAN // Umbau des Panels')
  expect(deskTexts).toContain('◈ RING ZEICHNEN') // the active step under the title
  const steps = (await alts(desk)).find(t => t.includes('Ring zeichnen (active)'))
  expect(steps).toContain('1 Plan-Logik übernehmen (done)') // the drawn step rail
  await desk.unmount()

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /^01\/04 · 25%$/ })).toBeTruthy()
  await term.unmount()

  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'done' } as never)
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: /^04\/04 · 100%$/ })).toBeTruthy()
  await after.unmount()

  // The next prompt clears the finished plan.
  await $.prompt.submit({ text: 'next' } as never)
  const fresh = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await fresh.find({ type: 'Text', text: /^PLAN \/\// })).toBeFalsy()
  await fresh.unmount()
})

test('the plan draws on every surface while a command runs', async ($, on) => {
  const clock = mock.clock(on, { now: 1_762_700_000_000 })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: true }))
  on('fs.list', () => ({ value: [] }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.call', (_, e) => (e.tool === 'Bash' ? new Promise(() => {}) : { result: 'ok' }))

  await $.session.start({ cwd: 'C:/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Arc bauen' } as never)
  await $.turn.start({ text: 'go', turnId: 't1' })
  await $.tool.call({
    tool: 'mcp__ccd_turn__update_plan',
    items: [
      { content: 'Ring zeichnen', status: 'completed' },
      { content: 'Farben setzen', status: 'in_progress' },
      { content: 'Testen', status: 'pending' },
    ],
  } as never)
  await $.tool.call({ tool: 'Read', file_path: 'C:/proj/a.ts' })
  void $.tool.call({ tool: 'Bash', command: 'npm test', timeout: 60_000 })
  await clock.settle() // the command is on the board before the panel draws

  for (const surface of ['desktop', 'vscode', 'mobile', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const texts = (await ui.findAll({ type: 'Text' })).map(el => String((el as { text?: string }).text))
    expect(texts).toContain('WORKING · TOOL') // the hook drew (a skipped hook draws nothing)
    if (surface !== 'terminal') {
      const steps = (await alts(ui)).find(t => t.includes('Farben setzen (active)'))
      expect(steps).toContain('1 Ring zeichnen (done)')
    } else {
      expect(texts).toContain('01/03 · 33%')
    }
    await ui.unmount()
  }
})