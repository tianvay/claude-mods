// The panel's look: the arc reactor, in the Catppuccin Mocha palette (catppuccin.com/palette).
// Each role names the flavour colour it takes.

export type Palette = {
  /** Frames and headings; also the writing and tool phases. */
  accent: string
  accentHi: string
  /** Done steps, quiet labels, meta text. */
  deep: string
  /** Empty tracks and pending steps. */
  dim: string
  /** What is happening right now when no phase colour applies. */
  live: string
  /** Labels under read-outs, log text: between deep and accent. */
  muted: string
  /** Phase colours: waiting on the model, thinking. */
  wait: string
  think: string
  /** Files Claude only read. */
  read: string
  readHi: string
  ok: string
  warn: string
  bad: string
  grey: string
}

export type Glyphs = { done: string; active: string; pending: string; failed: string; frame: string }

export const ARC: { palette: Palette; glyphs: Glyphs } = {
  palette: {
    accent: '#89DCEB', // Sky
    accentHi: '#CDD6F4', // Text
    deep: '#7F849C', // Overlay 1
    dim: '#45475A', // Surface 1
    live: '#89DCEB', // Sky
    muted: '#A6ADC8', // Subtext 0
    wait: '#89B4FA', // Blue
    think: '#CBA6F7', // Mauve
    read: '#B4BEFE', // Lavender
    readHi: '#CDD6F4', // Text
    ok: '#A6E3A1', // Green
    warn: '#FAB387', // Peach
    bad: '#F38BA8', // Red
    grey: '#6C7086', // Overlay 0
  },
  glyphs: { done: '◆', active: '◈', pending: '◇', failed: '✖', frame: '◢◤' },
}
