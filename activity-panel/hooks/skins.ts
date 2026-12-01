// The panel's looks. Every skin draws the same state; only colours, glyphs and the hero differ.

import type { SkinId } from '../types'

export type Palette = {
  /** The skin's main colour: frames, the active ring, headings. */
  accent: string
  accentHi: string
  /** Done steps, quiet labels, meta text. */
  deep: string
  /** Empty tracks and pending steps. */
  dim: string
  /** What is happening right now: the active step, the running command. */
  live: string
  /** Labels under read-outs, log text: between deep and accent. */
  muted: string
  /** Phase colours, as the panel always had them: waiting on the model, thinking. Writing and tools use accent. */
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

export type Skin = {
  id: SkinId
  name: string
  /** Shown in the switcher. */
  label: string
  palette: Palette
  glyphs: Glyphs
  /** Built: offered in the switcher. */
  isReady: boolean
}

export const SKINS: Record<SkinId, Skin> = {
  arc: {
    id: 'arc',
    name: 'Arc Reactor',
    label: 'ARC',
    isReady: true,
    // Catppuccin Mocha (catppuccin.com/palette): each role takes the flavour colour named beside it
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
  },
  visor: {
    id: 'visor',
    name: 'Helm-Visier',
    label: 'VISIER',
    isReady: false,
    // Catppuccin Mocha, warm side: Peach leads, Maroon marks what runs now
    palette: {
      accent: '#FAB387', // Peach
      accentHi: '#F5E0DC', // Rosewater
      deep: '#7F849C', // Overlay 1
      dim: '#45475A', // Surface 1
      live: '#EBA0AC', // Maroon
      muted: '#A6ADC8', // Subtext 0
      wait: '#F9E2AF', // Yellow
      think: '#F5C2E7', // Pink
      read: '#F2CDCD', // Flamingo
      readHi: '#F5E0DC', // Rosewater
      ok: '#A6E3A1', // Green
      warn: '#F9E2AF', // Yellow
      bad: '#F38BA8', // Red
      grey: '#6C7086', // Overlay 0
    },
    glyphs: { done: '▸', active: '⌖', pending: '·', failed: '✖', frame: '⟦⟧' },
  },
  comb: {
    id: 'comb',
    name: 'Wabe',
    label: 'WABE',
    isReady: false,
    // Catppuccin Mocha: Teal fills the cells, Pink marks the one in work
    palette: {
      accent: '#94E2D5', // Teal
      accentHi: '#CDD6F4', // Text
      deep: '#7F849C', // Overlay 1
      dim: '#45475A', // Surface 1
      live: '#F5C2E7', // Pink
      muted: '#A6ADC8', // Subtext 0
      wait: '#74C7EC', // Sapphire
      think: '#CBA6F7', // Mauve
      read: '#B4BEFE', // Lavender
      readHi: '#CDD6F4', // Text
      ok: '#A6E3A1', // Green
      warn: '#F9E2AF', // Yellow
      bad: '#F38BA8', // Red
      grey: '#6C7086', // Overlay 0
    },
    glyphs: { done: '⬢', active: '⬡', pending: '⬡', failed: '✖', frame: '⬢' },
  },
}

export const DEFAULT_SKIN: SkinId = 'arc'

export const readySkins = () => Object.values(SKINS).filter(s => s.isReady)

/** A stored or typed name, or undefined when it names no built skin. */
export function skinFrom(value: unknown): SkinId | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim().toLowerCase()
  const hit = Object.values(SKINS).find(s => s.id === v || s.label.toLowerCase() === v || s.name.toLowerCase() === v)
  return hit && hit.isReady ? hit.id : undefined
}
