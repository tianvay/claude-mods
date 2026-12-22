const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, screen } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { ORB, keepInside, place } = require('./layout')

const IS_DEMO = process.argv.includes('--demo')
const HOME = path.join(os.homedir(), '.claude', 'activity-assistant')
const SESSIONS = path.join(HOME, 'sessions')
const SETTINGS = path.join(HOME, 'settings.json')
const POLL_MS = 500
// The mod writes at least every 5 s; a file older than this belongs to a session that is gone.
const STALE_MS = 20_000

app.setPath('userData', path.join(HOME, IS_DEMO ? 'electron-demo' : 'electron'))
if (!app.requestSingleInstanceLock()) app.quit()

let win
let tray
let view = 'orb'
let orb = { x: 0, y: 0 }
let settings = {}
let drag
let lastSent = ''
const cache = new Map()

function loadSettings() {
  try {
    settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'))
  } catch {
    settings = {}
  }
}
function saveSettings(patch) {
  settings = { ...settings, ...patch }
  if (IS_DEMO) return
  fs.mkdirSync(HOME, { recursive: true })
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2))
}

function readSessions() {
  if (IS_DEMO) return require('./demo').sessions(Date.now())
  let names = []
  try {
    names = fs.readdirSync(SESSIONS).filter(n => n.endsWith('.json'))
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    const file = path.join(SESSIONS, name)
    try {
      const { mtimeMs } = fs.statSync(file)
      if (Date.now() - mtimeMs > STALE_MS) {
        cache.delete(name)
        continue
      }
      const hit = cache.get(name)
      if (hit?.mtimeMs !== mtimeMs) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (data.v === 1) cache.set(name, { mtimeMs, data })
      }
    } catch {
      // half written or just removed: the last good copy stands until the next look
    }
    if (cache.has(name)) out.push(cache.get(name).data)
  }
  return out
}

function poll() {
  if (!win || win.isDestroyed()) return
  const sessions = readSessions()
  const body = JSON.stringify(sessions.map(({ updatedAt, ...s }) => s))
  if (body === lastSent) return
  lastSent = body
  win.webContents.send('sessions', sessions)
}

const areaAt = p => screen.getDisplayNearestPoint({ x: Math.round(p.x + ORB / 2), y: Math.round(p.y + ORB / 2) }).workArea

function applyLayout() {
  orb = keepInside(orb, areaAt(orb))
  const at = place(orb, view, areaAt(orb))
  win.setBounds(at.bounds)
  win.webContents.send('layout', { view, side: at.side, grow: at.grow })
}

function dragStep() {
  const p = screen.getCursorScreenPoint()
  orb = { x: drag.orb.x + p.x - drag.from.x, y: drag.orb.y + p.y - drag.from.y }
  // The size is set each time as well: on scaled displays a bare move makes the window creep larger.
  const { bounds } = place(orb, 'orb', areaAt(orb))
  win.setBounds(bounds)
}
function endDrag() {
  if (!drag) return
  clearInterval(drag.timer)
  drag = undefined
  applyLayout()
  saveSettings({ orb })
}

function menu() {
  return Menu.buildFromTemplate([
    { label: win.isVisible() ? 'Ausblenden' : 'Einblenden', click: () => (win.isVisible() ? win.hide() : win.showInactive()) },
    {
      label: 'Immer im Vordergrund', type: 'checkbox', checked: settings.onTop !== false,
      click: item => {
        saveSettings({ onTop: item.checked })
        setOnTop()
      },
    },
    {
      label: 'Sprechblasen zeigen', type: 'checkbox', checked: settings.bubbles !== false,
      click: item => {
        saveSettings({ bubbles: item.checked })
        win.webContents.send('settings', settings)
      },
    },
    {
      label: 'Ton bei Rückfragen', type: 'checkbox', checked: settings.sound !== false,
      click: item => {
        saveSettings({ sound: item.checked })
        win.webContents.send('settings', settings)
      },
    },
    { label: 'Ton anhören', click: () => win.webContents.send('chime') },
    { type: 'separator' },
    { label: 'Beenden', click: () => app.quit() },
  ])
}
const setOnTop = () => win.setAlwaysOnTop(settings.onTop !== false, 'screen-saver')

/** A small ring in the panel's sky blue; drawn here so no image file is needed. */
function trayIcon() {
  const n = 32
  const px = Buffer.alloc(n * n * 4)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x - 15.5, y - 15.5)
      const alpha = Math.max(clampEdge(r, 9, 14), clampEdge(r, -1, 4.5))
      const i = (y * n + x) * 4
      px[i] = 0xeb * alpha
      px[i + 1] = 0xdc * alpha
      px[i + 2] = 0x89 * alpha
      px[i + 3] = 255 * alpha
    }
  }
  return nativeImage.createFromBitmap(px, { width: n, height: n })
}
const clampEdge = (r, lo, hi) => Math.max(0, Math.min(1, r - lo + 0.5, hi - r + 0.5))

app.whenReady().then(() => {
  loadSettings()
  const area = screen.getPrimaryDisplay().workArea
  orb = settings.orb ?? { x: area.x + area.width - ORB - 24, y: area.y + area.height - ORB - 24 }

  win = new BrowserWindow({
    width: ORB, height: ORB, show: false,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, hasShadow: false, title: 'Claude Assistent',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  })
  setOnTop()
  win.loadFile('index.html')
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('did-finish-load', () => {
    lastSent = ''
    win.webContents.send('settings', settings)
    applyLayout()
    poll()
    win.showInactive() // never takes the keyboard from the program in front
  })

  ipcMain.on('view', (_, next) => {
    if (!['orb', 'bubble', 'panel'].includes(next) || next === view) return
    view = next
    if (!drag) applyLayout()
  })
  ipcMain.on('pass-through', (_, isOn) => win.setIgnoreMouseEvents(isOn === true, { forward: true }))
  ipcMain.on('menu', () => menu().popup({ window: win }))
  ipcMain.on('drag-start', () => {
    if (drag) return
    view = 'orb'
    win.webContents.send('layout', { view, side: 'right', grow: 'down' })
    drag = { from: screen.getCursorScreenPoint(), orb: { ...orb }, timer: setInterval(dragStep, 12) }
  })
  ipcMain.on('drag-end', endDrag)

  tray = new Tray(trayIcon())
  tray.setToolTip('Claude Assistent')
  tray.on('click', () => (win.isVisible() ? win.hide() : win.showInactive()))
  tray.on('right-click', () => tray.popUpContextMenu(menu()))

  screen.on('display-removed', applyLayout)
  screen.on('display-metrics-changed', applyLayout)
  setInterval(poll, POLL_MS)

  // For checking the look without a person: --shot=<folder> saves each view and quits.
  const shot = process.argv.find(x => x.startsWith('--shot='))
  if (shot) require('./shots').run(win, shot.slice(7))
})

app.on('second-instance', () => win?.showInactive())
app.on('window-all-closed', () => app.quit())
