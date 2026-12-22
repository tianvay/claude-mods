// `electron . --demo --shot=<folder>`: saves a picture of each view, reports the window, and quits.
const fs = require('node:fs')
const path = require('node:path')
const { app } = require('electron')

const wait = ms => new Promise(done => setTimeout(done, ms))

async function run(win, folder) {
  fs.mkdirSync(folder, { recursive: true })
  const errors = []
  win.webContents.on('console-message', e => {
    if (e.level === 'error' || e.level === 'warning') errors.push(e.message)
  })
  const shoot = async name => {
    let image
    for (let i = 0; i < 5 && !image; i++) image = await win.webContents.capturePage().catch(() => wait(200))
    if (image) fs.writeFileSync(path.join(folder, `${name}.png`), image.toPNG())
    else console.log(name, 'no picture')
    console.log(name, JSON.stringify(win.getBounds()), 'onTop', win.isAlwaysOnTop(), 'focused', win.isFocused())
  }
  const click = () => {
    const [w, h] = win.getSize()
    const at = { x: w - 78, y: h - 78, button: 'left', clickCount: 1 } // the reactor sits bottom right at start
    win.webContents.sendInputEvent({ type: 'mouseDown', ...at })
    win.webContents.sendInputEvent({ type: 'mouseUp', ...at })
  }
  // Muted here; the sound is measured instead, and the times it plays are counted.
  win.webContents.setAudioMuted(true)
  const js = code => win.webContents.executeJavaScript(code)
  await wait(2000)
  console.log('sound', JSON.stringify(await js(`(async () => {
    const { chime } = await import('./sound.mjs')
    const ctx = new OfflineAudioContext(1, 48000 * 4, 48000)
    chime(ctx, 0)
    const d = (await ctx.startRendering()).getChannelData(0)
    let peak = 0, end = 0
    d.forEach((x, i) => { peak = Math.max(peak, Math.abs(x)); if (Math.abs(x) > 0.002) end = i / 48000 })
    window.played = []
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (t) { window.played.push(this.context.state); return start.call(this, t) }
    return { peak, seconds: end }
  })()`)))
  await wait(1000)
  await shoot('orb')
  click()
  await wait(5500)
  await shoot('panel')
  click()
  await wait(1000)
  await shoot('orb-again')
  click()
  await wait(9700) // the demo asks for permission 18 s in, while the panel is open on another view
  await shoot('panel-call')
  click()
  await wait(1200)
  await shoot('bubble')
  await wait(5500) // answered at 24 s: the bubble goes by itself
  await shoot('orb-after-call')
  console.log('played', JSON.stringify(await js('window.played')), '(6 = one chime)')
  console.log('errors', JSON.stringify(errors))
  app.quit()
}

module.exports = { run }
