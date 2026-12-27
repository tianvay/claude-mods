// SVG artwork for the graphical surfaces (desktop, VS Code, mobile).
// Every function takes the skin's palette and returns markup that stays identical
// while its inputs do, so an animation inside it keeps running across redraws:
// nothing here may depend on the clock. Colours are mid-tones and fills are
// translucent, since the panel has no light/dark signal.

import type { StepStatus, SystemLoad } from '../types'
import type { Palette } from './skins'

export type Art = { source: string; width: number; height: number }

const HUD = `font-family="Bahnschrift, 'DIN Alternate', 'Segoe UI', system-ui, sans-serif"`
const MONO = `font-family="ui-monospace, 'Cascadia Code', Consolas, monospace"`

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const svg = (w: number, h: number, body: string): Art => ({
  source: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  width: w,
  height: h,
})

/**
 * Ties every looping animation in `source` to the wall clock. The panel builds its
 * images anew on each redraw (twice a second while Claude works), which would start
 * every animation over; with each one begun at minus (now mod its duration), a
 * rebuilt image shows the animation exactly where an unbroken one would be.
 */
export function onClock(source: string, nowMs: number): string {
  const secs = nowMs / 1000
  return source.replace(/<(animate|animateTransform)\b([^>]*?)repeatCount="indefinite"/g, (all, tag: string, attrs: string) => {
    if (/\bbegin=/.test(attrs)) return all
    const m = /\bdur="([\d.]+)s"/.exec(attrs)
    if (!m) return all
    const dur = Number(m[1])
    if (!(dur > 0)) return all
    return `<${tag}${attrs}repeatCount="indefinite" begin="-${(secs % dur).toFixed(3)}s"`
  })
}

const glow = (id: string, sd = 1.6) =>
  `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${sd}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`

const spinAround = (cx: number, cy: number, dur: string, reverse = false) =>
  `<animateTransform attributeName="transform" type="rotate" from="${reverse ? 360 : 0} ${cx} ${cy}" to="${reverse ? 0 : 360} ${cx} ${cy}" dur="${dur}" repeatCount="indefinite"/>`

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const rad = (a: number) => ((a - 90) * Math.PI) / 180
  const x0 = cx + r * Math.cos(rad(a0))
  const y0 = cy + r * Math.sin(rad(a0))
  const x1 = cx + r * Math.cos(rad(a1))
  const y1 = cy + r * Math.sin(rad(a1))
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
}

// ── A · arc reactor ────────────────────────────────────────────────────────

export type ReactorMode = 'idle' | 'waiting' | 'working' | 'slow' | 'fault' | 'done' | 'stopped' | 'relay'

export type Reactor = {
  /** One segment per plan step; empty for no plan. */
  steps: StepStatus[]
  mode: ReactorMode
  /** Big centre text: the plan's percent, or a short phase word. */
  center: string
  /** Small text under it. */
  sub: string
  /** The phase colour (waiting, thinking, writing, tool, slow, stuck…): the ring takes it on. */
  color: string
  /** Relay mode: the share of the reply wait still left, 0–1. Quantise it before passing it in. */
  left?: number
}

/**
 * Relay mode's ring: the wait still left as a still arc over the track, and two signal
 * waves running out from it. The waves loop on the wall clock (see onClock); the second
 * runs half a cycle behind the first through its keyTimes, not a `begin`, which onClock
 * would leave alone. Its jump back sits where both its values are invisible.
 */
function relayRing(c: number, R: number, w: number, outer: number, lead: string, dim: string, left: number): string {
  const frac = Math.max(0, Math.min(1, left))
  const arc =
    frac >= 0.999
      ? `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${lead}" stroke-width="${w}" filter="url(#g)"/>`
      : frac > 0.004
        ? `<path d="${arcPath(c, c, R, 0, frac * 360)}" stroke="${lead}" stroke-width="${w}" fill="none" filter="url(#g)"/>`
        : ''
  const r0 = +(R + w / 2).toFixed(2)
  const mid = +((r0 + outer) / 2).toFixed(2)
  const wave1 =
    `<circle cx="${c}" cy="${c}" r="${r0}" fill="none" stroke="${lead}" stroke-width="1.5">` +
    `<animate attributeName="r" values="${r0};${outer}" dur="2.4s" repeatCount="indefinite"/>` +
    `<animate attributeName="stroke-opacity" values=".7;0" dur="2.4s" repeatCount="indefinite"/></circle>`
  const wave2 =
    `<circle cx="${c}" cy="${c}" r="${mid}" fill="none" stroke="${lead}" stroke-width="1.5">` +
    `<animate attributeName="r" values="${mid};${outer};${r0};${mid}" keyTimes="0;.5;.5;1" dur="2.4s" repeatCount="indefinite"/>` +
    `<animate attributeName="stroke-opacity" values=".35;0;.7;.35" keyTimes="0;.5;.5;1" dur="2.4s" repeatCount="indefinite"/></circle>`
  return `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${dim}" stroke-width="${w}"/>` + wave1 + wave2 + arc
}

/**
 * The plan as a reactor ring: a segment per step around a percent, inside a slowly
 * turning tick ring. With no plan the ring shows the phase instead.
 */
export function arcReactor(P: Palette, r: Reactor, size = 132): Art {
  const c = size / 2
  const R = size * 0.364
  const isFinished = r.mode === 'done'
  const isFault = r.mode === 'fault'
  const isStill = r.mode === 'idle' || r.mode === 'done' || r.mode === 'stopped'
  const lead = isFault ? P.bad : isFinished ? P.ok : r.color
  const dark = isFinished ? P.ok : P.deep

  let ticks = ''
  for (let i = 0; i < 60; i++) {
    const a = (i * 6 * Math.PI) / 180
    const r1 = size * 0.462
    const r2 = i % 5 ? size * 0.477 : size * 0.496
    ticks += `<line x1="${(c + r1 * Math.sin(a)).toFixed(2)}" y1="${(c - r1 * Math.cos(a)).toFixed(2)}" x2="${(c + r2 * Math.sin(a)).toFixed(2)}" y2="${(c - r2 * Math.cos(a)).toFixed(2)}" stroke="${i % 5 ? dark : lead}" stroke-opacity="${i % 5 ? 0.55 : 0.75}" stroke-width="1"/>`
  }

  let ring = ''
  const w = size * 0.068
  if (r.mode === 'relay') {
    ring = relayRing(c, R, w, +(size * 0.455).toFixed(2), lead, P.dim, r.left ?? 1)
  } else if (r.steps.length > 0) {
    const n = r.steps.length
    const seg = 360 / n
    const gap = n > 8 ? 4 : 7
    ring = r.steps
      .map((st, i) => {
        // done segments carry the phase colour, dimmed; the active one carries it bright
        const col = st === 'failed' ? P.bad : st === 'pending' ? P.dim : lead
        const op = st === 'done' && !isFinished ? 0.5 : 1
        const blink = st === 'active' ? `<animate attributeName="opacity" values="1;.35;1" dur="1s" repeatCount="indefinite"/>` : ''
        return `<path d="${arcPath(c, c, R, i * seg + gap / 2, (i + 1) * seg - gap / 2)}" stroke="${col}" stroke-opacity="${op}" stroke-width="${w}" fill="none" ${st === 'active' || isFinished ? 'filter="url(#g)"' : ''}>${blink}</path>`
      })
      .join('')
  } else if (isStill) {
    ring = `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${r.mode === 'idle' ? P.dim : lead}" stroke-width="${w}" ${r.mode === 'idle' ? '' : 'filter="url(#g)"'}/>`
  } else {
    ring =
      `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${P.dim}" stroke-width="${w}"/>` +
      `<g>${spinAround(c, c, r.mode === 'waiting' ? '2.4s' : r.mode === 'slow' ? '2s' : '1.1s')}<path d="${arcPath(c, c, R, 0, 96)}" stroke="${lead}" stroke-width="${w}" fill="none" filter="url(#g)"/></g>`
  }

  const inner =
    `<g>${isStill ? '' : spinAround(c, c, r.mode === 'relay' ? '9s' : '5s', true)}<circle cx="${c}" cy="${c}" r="${size * 0.273}" fill="none" stroke="${isStill ? dark : lead}" stroke-opacity="${isStill ? 0.35 : 0.55}" stroke-width="1.5" stroke-dasharray="3 6"/></g>`
  const centerSize = r.center.length > 4 ? size * 0.13 : size * 0.2
  return svg(
    size,
    size,
    `<defs>${glow('g')}</defs>` +
      `<g>${spinAround(c, c, '24s')}${ticks}</g>` +
      inner +
      ring +
      `<text x="${c}" y="${c + centerSize * 0.32}" text-anchor="middle" font-size="${centerSize.toFixed(1)}" font-weight="700" fill="${isFault ? P.bad : P.accentHi}" letter-spacing="1" ${HUD}>${esc(r.center)}</text>` +
      `<text x="${c}" y="${c + size * 0.17}" text-anchor="middle" font-size="${(size * 0.068).toFixed(1)}" letter-spacing="2.4" fill="${lead}" ${HUD}>${esc(r.sub)}</text>`,
  )
}

/**
 * The plan's steps down a thin rail, a diamond on it per step: done ones solid,
 * the active one bright, glowing and blinking, pending ones hollow.
 */
export function planSteps(
  P: Palette,
  steps: { title: string; status: StepStatus }[],
  width: number,
  isFinished: boolean,
  live: string = P.live,
): Art {
  const W = Math.max(180, Math.round(width))
  const row = 21
  const H = steps.length * row + 4
  const maxChars = Math.max(10, Math.floor((W - 26) / 7.6))
  const cut = (s: string) => (s.length > maxChars ? s.slice(0, maxChars - 1) + '…' : s)
  const rail = `<line x1="6.5" y1="4" x2="6.5" y2="${H - 4}" stroke="${P.dim}" stroke-width="1"/>`
  const body = steps
    .map((s, i) => {
      const y = i * row + 13
      const done = isFinished ? P.ok : P.deep
      const col = s.status === 'failed' ? P.bad : s.status === 'active' ? live : s.status === 'done' ? done : P.dim
      const txt = s.status === 'failed' ? P.bad : s.status === 'active' ? live : s.status === 'done' ? done : P.deep
      const fill = s.status === 'pending' ? 'none' : col
      const blink = s.status === 'active' ? `<animate attributeName="opacity" values="1;.25;1" dur="1s" repeatCount="indefinite"/>` : ''
      const lit = s.status === 'active' ? 'filter="url(#sg)"' : ''
      return (
        `<rect x="3" y="${y - 3.5}" width="7" height="7" transform="rotate(45 6.5 ${y})" fill="${fill === 'none' ? '#000' : fill}" fill-opacity="${fill === 'none' ? 0 : 1}" stroke="${col}" stroke-width="1.2" ${lit}>${blink}</rect>` +
        `<text x="22" y="${y + 4.5}" font-size="13.5" font-weight="${s.status === 'active' ? 700 : 600}" letter-spacing=".4" fill="${txt}" fill-opacity="${s.status === 'pending' ? 0.75 : 1}" ${lit} ${HUD}>${esc(cut(s.status === 'active' ? s.title.toUpperCase() : s.title))}</text>`
      )
    })
    .join('')
  return svg(W, H, `<defs>${glow('sg', 1.4)}</defs>${rail}${body}`)
}

/** A hairline divider with a bright notch at its left end. */
export function rule(P: Palette, width: number, color: string): Art {
  const W = Math.max(60, Math.round(width))
  return svg(W, 5, `<rect y="2" width="${W}" height="1" fill="${P.dim}"/><rect y="1" width="22" height="3" fill="${color}"/><rect x="26" y="2" width="4" height="1" fill="${color}"/>`)
}

/** Three read-outs with a clipped corner, side by side. */
export function gauges(P: Palette, items: { value: string; label: string; color: string; isZero?: boolean }[], width: number): Art {
  const W = Math.max(180, Math.round(width))
  const gap = 8
  const h = 44
  const bw = (W - gap * (items.length - 1)) / items.length
  const body = items
    .map((it, i) => {
      const x = i * (bw + gap)
      // a hairline frame with the top-right corner cut; the cut glows in the read-out's colour once it counts
      return (
        `<path d="M${x + 0.5} 0.5 H${x + bw - 8.5} L${x + bw - 0.5} 8.5 V${h - 0.5} H${x + 0.5} Z" fill="none" stroke="${P.dim}" stroke-width="1"/>` +
        `<line x1="${x + bw - 8.5}" y1="0.5" x2="${x + bw - 0.5}" y2="8.5" stroke="${it.isZero ? P.dim : it.color}" stroke-width="2" ${it.isZero ? '' : 'filter="url(#gg)"'}/>` +
        `<text x="${x + 9}" y="23" font-size="19" font-weight="700" letter-spacing=".5" fill="${P.accentHi}" fill-opacity="${it.isZero ? 0.7 : 1}" ${HUD}>${esc(it.value)}</text>` +
        `<text x="${x + 9}" y="36" font-size="9.5" letter-spacing="2" fill="${P.muted}" ${HUD}>${esc(it.label.toUpperCase())}</text>`
      )
    })
    .join('')
  return svg(W, h, `<defs>${glow('gg', 1.2)}</defs>${body}`)
}

/** The colour a load reads as: calm, busy, full. */
export const loadColor = (P: Palette, pct: number) => (pct >= 85 ? P.bad : pct >= 60 ? P.warn : P.ok)

/**
 * CPU, GPU and memory in the manner of btop: a dotted history graph each, green at the
 * foot and red at the top, with the threads (or the video memory) beside it.
 */
export function systemMonitor(P: Palette, s: SystemLoad, width: number, samples: number): Art {
  const W = Math.max(180, Math.round(width))
  const side = Math.round(Math.min(132, W * 0.32))
  const gw = W - side - 12 // the graph's width
  const gh = 40
  const sx = gw + 12
  const block = gh + 32
  const text = (x: number, y: number, size: number, fill: string, body: string, extra = '') =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra} ${MONO}>${esc(body)}</text>`
  const bar = (x: number, y: number, w: number, pct: number, color: string) =>
    `<rect x="${x}" y="${y}" width="${w}" height="4" fill="${P.dim}"/><rect x="${x}" y="${y}" width="${((w * Math.max(0, Math.min(100, pct))) / 100).toFixed(1)}" height="4" fill="${color}"/>`

  const graph = (y: number, name: string, load: number, info: string, history: number[]) => {
    const step = gw / samples
    const from = samples - history.length
    const cols = history
      .map((v, i) => {
        const h = Math.max(1, (v / 100) * gh)
        return `<rect x="${((from + i) * step).toFixed(2)}" y="${(gh - h).toFixed(1)}" width="${(step + 0.3).toFixed(2)}" height="${h.toFixed(1)}"/>`
      })
      .join('')
    return (
      text(0, y + 13, 12, P.muted, name, 'font-weight="700" letter-spacing="1"') +
      text(34, y + 13, 14, loadColor(P, load), `${load}%`, 'font-weight="700"') +
      text(gw, y + 13, 11, P.deep, info, 'text-anchor="end"') +
      `<g transform="translate(0 ${y + 20})"><rect width="${gw}" height="${gh}" fill="${P.dim}" fill-opacity=".22"/>` +
      `<g fill="url(#heat)" mask="url(#dots)">${cols}</g><rect y="${gh}" width="${gw}" height="1" fill="${P.dim}"/></g>`
    )
  }

  let y = 0
  let body = graph(y, 'CPU', s.cpu.load, s.cpu.temp === undefined ? '' : `${s.cpu.temp}°C`, s.cpu.history)
  const n = s.cpu.threads.length
  if (n > 0) {
    const slot = side / n
    const tw = Math.max(1, slot - (slot > 4 ? 2 : 0.5))
    body += text(sx, y + 13, 11, P.deep, `${n} threads`)
    body += s.cpu.threads
      .map((v, i) => {
        const h = Math.max(1, (v / 100) * gh)
        const x = (sx + i * slot).toFixed(2)
        return (
          `<rect x="${x}" y="${y + 20}" width="${tw.toFixed(2)}" height="${gh}" fill="${P.dim}" fill-opacity=".45"/>` +
          `<rect x="${x}" y="${(y + 20 + gh - h).toFixed(1)}" width="${tw.toFixed(2)}" height="${h.toFixed(1)}" fill="${loadColor(P, v)}"/>`
        )
      })
      .join('')
  }
  y += block

  const g = s.gpu
  if (g) {
    body += graph(y, 'GPU', g.load, g.temp === undefined ? '' : `${g.temp}°C`, g.history)
    if (g.watts !== undefined) body += text(sx, y + 13, 11, P.deep, `${g.watts} W`)
    if (g.memUsed !== undefined && g.memTotal) {
      const pct = (g.memUsed / g.memTotal) * 100
      body += text(sx, y + 32, 11, P.muted, 'VRAM', 'font-weight="700" letter-spacing="1"')
      body += text(sx, y + 47, 11, P.deep, `${g.memUsed.toFixed(1)}/${g.memTotal.toFixed(0)} GB`)
      body += bar(sx, y + 56, side, pct, loadColor(P, pct))
    }
    y += block
  }

  if (s.memUsed !== undefined && s.memTotal) {
    const pct = (s.memUsed / s.memTotal) * 100
    body += text(0, y + 10, 12, P.muted, 'RAM', 'font-weight="700" letter-spacing="1"')
    body += bar(34, y + 4, gw - 34, pct, loadColor(P, pct))
    body += text(sx, y + 10, 11, P.deep, `${s.memUsed.toFixed(1)}/${s.memTotal.toFixed(0)} GB`)
    y += 16
  }

  return svg(
    W,
    y,
    `<defs><linearGradient id="heat" gradientUnits="userSpaceOnUse" x1="0" y1="${gh}" x2="0" y2="0"><stop offset="0" stop-color="${P.ok}"/><stop offset=".6" stop-color="${P.warn}"/><stop offset="1" stop-color="${P.bad}"/></linearGradient>` +
      `<pattern id="dot" width="4" height="4" patternUnits="userSpaceOnUse"><rect x=".5" y=".5" width="3" height="3" rx="1" fill="#fff"/></pattern>` +
      `<mask id="dots" maskUnits="userSpaceOnUse" x="0" y="0" width="${gw}" height="${gh}"><rect width="${gw}" height="${gh}" fill="url(#dot)"/></mask></defs>${body}`,
  )
}

/** A hair-thin glowing bar; quantised to whole percents so it redraws about once a second at most. */
export function thinBar(P: Palette, width: number, fraction: number, color: string): Art {
  const w = Math.max(60, Math.round(width))
  const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)))
  const fill = Math.round((w * pct) / 100)
  return svg(
    w,
    7,
    `<defs>${glow('t', 1.2)}</defs><rect y="2" width="${w}" height="3" fill="${P.dim}"/><rect y="2" width="${fill}" height="3" fill="${color}" filter="url(#t)"/>`,
  )
}

/** For work with no timeout: a short bright segment running along the bar. */
export function sweepBar(P: Palette, width: number, color: string): Art {
  const w = Math.max(60, Math.round(width))
  const seg = Math.round(w * 0.22)
  return svg(
    w,
    7,
    `<defs>${glow('s', 1.2)}<clipPath id="c"><rect y="2" width="${w}" height="3"/></clipPath></defs><rect y="2" width="${w}" height="3" fill="${P.dim}"/>` +
      `<g clip-path="url(#c)"><rect x="${-seg}" y="2" width="${seg}" height="3" fill="${color}" filter="url(#s)"><animate attributeName="x" values="${-seg};${w}" dur="1.4s" repeatCount="indefinite"/></rect></g>`,
  )
}

// ── shared pieces ──────────────────────────────────────────────────────────

/** A file name with the scanner sweeping over it. */
export function shimmerText(text: string, color: string, highlight: string, size = 13): Art {
  const w = Math.ceil(text.length * size * 0.62) + 6
  const h = size + 8
  return svg(
    w,
    h,
    `<defs><linearGradient id="s" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${w}" y2="0">` +
      `<stop offset="0" stop-color="${color}"/><stop offset=".42" stop-color="${color}"/><stop offset=".5" stop-color="${highlight}"/><stop offset=".58" stop-color="${color}"/><stop offset="1" stop-color="${color}"/>` +
      `<animateTransform attributeName="gradientTransform" type="translate" values="${-w} 0;${w} 0" dur="1.4s" repeatCount="indefinite"/>` +
      `</linearGradient></defs>` +
      `<text x="1" y="${size + 2}" font-size="${size}" font-weight="700" fill="url(#s)" ${MONO}>${esc(text)}</text>`,
  )
}

/** A state tag: clipped corner, mono caps. */
export function pill(label: string, color: string, options: { pulse?: boolean; solid?: boolean } = {}): Art {
  const h = 18
  const text = label.toUpperCase()
  const textW = Math.ceil(text.length * 6.6)
  const lead = options.pulse ? 17 : 8
  const w = textW + lead + 8
  const fg = options.solid ? '#11111B' : color // Catppuccin Crust on a solid tag
  const shape = `M.5 .5 H${w - 6.5} L${w - 0.5} 6.5 V${h - 0.5} H.5 Z`
  const mark = options.pulse
    ? `<rect x="6" y="6" width="6" height="6" transform="rotate(45 9 9)" fill="${fg}"><animate attributeName="opacity" values="1;.25;1" dur="1s" repeatCount="indefinite"/></rect>`
    : ''
  return svg(
    w,
    h,
    `<path d="${shape}" fill="${color}" fill-opacity="${options.solid ? 0.95 : 0.13}" stroke="${color}" stroke-opacity="${options.solid ? 0 : 0.6}"/>` +
      mark +
      `<text x="${lead}" y="12.5" font-size="10.5" font-weight="700" letter-spacing=".4" fill="${fg}" ${MONO}>${esc(text)}</text>`,
  )
}

const EXT_COLORS: [RegExp, string, string][] = [
  [/^(js|jsx|mjs|cjs)$/, '#E8C534', '#1d1d1f'],
  [/^(ts|tsx|mts|cts)$/, '#3178C6', '#fff'],
  [/^(py|pyw)$/, '#3B78A8', '#fff'],
  [/^(json|jsonc|yml|yaml|toml)$/, '#C98A2E', '#fff'],
  [/^(md|mdx|txt|rst)$/, '#5E7A86', '#fff'],
  [/^pdf$/, '#E5484D', '#fff'],
  [/^(csv|tsv|xls|xlsx)$/, '#1FA36A', '#fff'],
  [/^(html|htm|xml)$/, '#E06A3B', '#fff'],
  [/^(css|scss|sass|less)$/, '#6E5BD8', '#fff'],
  [/^(ps1|sh|bash|bat|cmd|zsh)$/, '#2A6F86', '#fff'],
  [/^(png|jpg|jpeg|gif|svg|webp|ico)$/, '#B46ACF', '#fff'],
  [/^(go|rs|java|kt|c|cpp|h|cs|rb|php|swift)$/, '#5C6BC0', '#fff'],
]

export function extOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function fileChip(name: string): Art {
  const ext = extOf(name)
  const label = ext === '' ? '·' : ext.length > 4 ? ext.slice(0, 4) : ext
  const [, bg, fg] = EXT_COLORS.find(([re]) => re.test(ext)) ?? [null, '#5E7A86', '#fff']
  return svg(
    30,
    16,
    `<path d="M0 0 H25 L30 5 V16 H0 Z" fill="${bg}" fill-opacity=".92"/><text x="14" y="11.5" text-anchor="middle" font-size="8.5" font-weight="800" fill="${fg}" letter-spacing=".3" ${MONO}>${esc(label.toUpperCase())}</text>`,
  )
}

export function folderIcon(isOpen: boolean, color: string): Art {
  const body = isOpen
    ? `<path d="M1.5 3 H7 L8.6 4.8 H16.5 V6.6 H4 L1.5 13 Z" fill="${color}" fill-opacity=".55"/><path d="M4 7 H17 L14.5 14.5 H1.5 Z" fill="${color}"/>`
    : `<path d="M1.5 3 H7 L8.6 4.8 H16.5 V14.5 H1.5 Z" fill="${color}"/>`
  return svg(18, 16, body)
}
