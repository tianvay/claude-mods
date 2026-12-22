const HUD = `font-family="Bahnschrift, 'DIN Alternate', 'Segoe UI', system-ui, sans-serif"`;
const MONO = `font-family="ui-monospace, 'Cascadia Code', Consolas, monospace"`;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const svg = (w, h, body) => ({
  source: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  width: w,
  height: h
});
function onClock(source, nowMs) {
  const secs = nowMs / 1e3;
  return source.replace(/<(animate|animateTransform)\b([^>]*?)repeatCount="indefinite"/g, (all, tag, attrs) => {
    if (/\bbegin=/.test(attrs)) return all;
    const m = /\bdur="([\d.]+)s"/.exec(attrs);
    if (!m) return all;
    const dur = Number(m[1]);
    if (!(dur > 0)) return all;
    return `<${tag}${attrs}repeatCount="indefinite" begin="-${(secs % dur).toFixed(3)}s"`;
  });
}
const glow = (id, sd = 1.6) => `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${sd}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
const spinAround = (cx, cy, dur, reverse = false) => `<animateTransform attributeName="transform" type="rotate" from="${reverse ? 360 : 0} ${cx} ${cy}" to="${reverse ? 0 : 360} ${cx} ${cy}" dur="${dur}" repeatCount="indefinite"/>`;
function arcPath(cx, cy, r, a0, a1) {
  const rad = (a) => (a - 90) * Math.PI / 180;
  const x0 = cx + r * Math.cos(rad(a0));
  const y0 = cy + r * Math.sin(rad(a0));
  const x1 = cx + r * Math.cos(rad(a1));
  const y1 = cy + r * Math.sin(rad(a1));
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
function relayRing(c, R, w, outer, lead, dim, left) {
  const frac = Math.max(0, Math.min(1, left));
  const arc = frac >= 0.999 ? `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${lead}" stroke-width="${w}" filter="url(#g)"/>` : frac > 4e-3 ? `<path d="${arcPath(c, c, R, 0, frac * 360)}" stroke="${lead}" stroke-width="${w}" fill="none" filter="url(#g)"/>` : "";
  const r0 = +(R + w / 2).toFixed(2);
  const mid = +((r0 + outer) / 2).toFixed(2);
  const wave1 = `<circle cx="${c}" cy="${c}" r="${r0}" fill="none" stroke="${lead}" stroke-width="1.5"><animate attributeName="r" values="${r0};${outer}" dur="2.4s" repeatCount="indefinite"/><animate attributeName="stroke-opacity" values=".7;0" dur="2.4s" repeatCount="indefinite"/></circle>`;
  const wave2 = `<circle cx="${c}" cy="${c}" r="${mid}" fill="none" stroke="${lead}" stroke-width="1.5"><animate attributeName="r" values="${mid};${outer};${r0};${mid}" keyTimes="0;.5;.5;1" dur="2.4s" repeatCount="indefinite"/><animate attributeName="stroke-opacity" values=".35;0;.7;.35" keyTimes="0;.5;.5;1" dur="2.4s" repeatCount="indefinite"/></circle>`;
  return `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${dim}" stroke-width="${w}"/>` + wave1 + wave2 + arc;
}
function arcReactor(P, r, size = 132) {
  const c = size / 2;
  const R = size * 0.364;
  const isFinished = r.mode === "done";
  const isFault = r.mode === "fault";
  const isStill = r.mode === "idle" || r.mode === "done" || r.mode === "stopped";
  const lead = isFault ? P.bad : isFinished ? P.ok : r.color;
  const dark = isFinished ? P.ok : P.deep;
  let ticks = "";
  for (let i = 0; i < 60; i++) {
    const a = i * 6 * Math.PI / 180;
    const r1 = size * 0.462;
    const r2 = i % 5 ? size * 0.477 : size * 0.496;
    ticks += `<line x1="${(c + r1 * Math.sin(a)).toFixed(2)}" y1="${(c - r1 * Math.cos(a)).toFixed(2)}" x2="${(c + r2 * Math.sin(a)).toFixed(2)}" y2="${(c - r2 * Math.cos(a)).toFixed(2)}" stroke="${i % 5 ? dark : lead}" stroke-opacity="${i % 5 ? 0.55 : 0.75}" stroke-width="1"/>`;
  }
  let ring = "";
  const w = size * 0.068;
  if (r.mode === "relay") {
    ring = relayRing(c, R, w, +(size * 0.455).toFixed(2), lead, P.dim, r.left ?? 1);
  } else if (r.steps.length > 0) {
    const n = r.steps.length;
    const seg = 360 / n;
    const gap = n > 8 ? 4 : 7;
    ring = r.steps.map((st, i) => {
      const col = st === "failed" ? P.bad : st === "pending" ? P.dim : lead;
      const op = st === "done" && !isFinished ? 0.5 : 1;
      const blink = st === "active" ? `<animate attributeName="opacity" values="1;.35;1" dur="1s" repeatCount="indefinite"/>` : "";
      return `<path d="${arcPath(c, c, R, i * seg + gap / 2, (i + 1) * seg - gap / 2)}" stroke="${col}" stroke-opacity="${op}" stroke-width="${w}" fill="none" ${st === "active" || isFinished ? 'filter="url(#g)"' : ""}>${blink}</path>`;
    }).join("");
  } else if (isStill) {
    ring = `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${r.mode === "idle" ? P.dim : lead}" stroke-width="${w}" ${r.mode === "idle" ? "" : 'filter="url(#g)"'}/>`;
  } else {
    ring = `<circle cx="${c}" cy="${c}" r="${R}" fill="none" stroke="${P.dim}" stroke-width="${w}"/><g>${spinAround(c, c, r.mode === "waiting" ? "2.4s" : r.mode === "slow" ? "2s" : "1.1s")}<path d="${arcPath(c, c, R, 0, 96)}" stroke="${lead}" stroke-width="${w}" fill="none" filter="url(#g)"/></g>`;
  }
  const inner = `<g>${isStill ? "" : spinAround(c, c, r.mode === "relay" ? "9s" : "5s", true)}<circle cx="${c}" cy="${c}" r="${size * 0.273}" fill="none" stroke="${isStill ? dark : lead}" stroke-opacity="${isStill ? 0.35 : 0.55}" stroke-width="1.5" stroke-dasharray="3 6"/></g>`;
  const centerSize = r.center.length > 4 ? size * 0.13 : size * 0.2;
  return svg(
    size,
    size,
    `<defs>${glow("g")}</defs><g>${spinAround(c, c, "24s")}${ticks}</g>` + inner + ring + `<text x="${c}" y="${c + centerSize * 0.32}" text-anchor="middle" font-size="${centerSize.toFixed(1)}" font-weight="700" fill="${isFault ? P.bad : P.accentHi}" letter-spacing="1" ${HUD}>${esc(r.center)}</text><text x="${c}" y="${c + size * 0.17}" text-anchor="middle" font-size="${(size * 0.068).toFixed(1)}" letter-spacing="2.4" fill="${lead}" ${HUD}>${esc(r.sub)}</text>`
  );
}
function planSteps(P, steps, width, isFinished, live = P.live) {
  const W = Math.max(180, Math.round(width));
  const row = 21;
  const H = steps.length * row + 4;
  const maxChars = Math.max(10, Math.floor((W - 26) / 7.6));
  const cut = (s) => s.length > maxChars ? s.slice(0, maxChars - 1) + "\u2026" : s;
  const rail = `<line x1="6.5" y1="4" x2="6.5" y2="${H - 4}" stroke="${P.dim}" stroke-width="1"/>`;
  const body = steps.map((s, i) => {
    const y = i * row + 13;
    const done = isFinished ? P.ok : P.deep;
    const col = s.status === "failed" ? P.bad : s.status === "active" ? live : s.status === "done" ? done : P.dim;
    const txt = s.status === "failed" ? P.bad : s.status === "active" ? live : s.status === "done" ? done : P.deep;
    const fill = s.status === "pending" ? "none" : col;
    const blink = s.status === "active" ? `<animate attributeName="opacity" values="1;.25;1" dur="1s" repeatCount="indefinite"/>` : "";
    const lit = s.status === "active" ? 'filter="url(#sg)"' : "";
    return `<rect x="3" y="${y - 3.5}" width="7" height="7" transform="rotate(45 6.5 ${y})" fill="${fill === "none" ? "#000" : fill}" fill-opacity="${fill === "none" ? 0 : 1}" stroke="${col}" stroke-width="1.2" ${lit}>${blink}</rect><text x="22" y="${y + 4.5}" font-size="13.5" font-weight="${s.status === "active" ? 700 : 600}" letter-spacing=".4" fill="${txt}" fill-opacity="${s.status === "pending" ? 0.75 : 1}" ${lit} ${HUD}>${esc(cut(s.status === "active" ? s.title.toUpperCase() : s.title))}</text>`;
  }).join("");
  return svg(W, H, `<defs>${glow("sg", 1.4)}</defs>${rail}${body}`);
}
function rule(P, width, color) {
  const W = Math.max(60, Math.round(width));
  return svg(W, 5, `<rect y="2" width="${W}" height="1" fill="${P.dim}"/><rect y="1" width="22" height="3" fill="${color}"/><rect x="26" y="2" width="4" height="1" fill="${color}"/>`);
}
function gauges(P, items, width) {
  const W = Math.max(180, Math.round(width));
  const gap = 8;
  const h = 44;
  const bw = (W - gap * (items.length - 1)) / items.length;
  const body = items.map((it, i) => {
    const x = i * (bw + gap);
    return `<path d="M${x + 0.5} 0.5 H${x + bw - 8.5} L${x + bw - 0.5} 8.5 V${h - 0.5} H${x + 0.5} Z" fill="none" stroke="${P.dim}" stroke-width="1"/><line x1="${x + bw - 8.5}" y1="0.5" x2="${x + bw - 0.5}" y2="8.5" stroke="${it.isZero ? P.dim : it.color}" stroke-width="2" ${it.isZero ? "" : 'filter="url(#gg)"'}/><text x="${x + 9}" y="23" font-size="19" font-weight="700" letter-spacing=".5" fill="${P.accentHi}" fill-opacity="${it.isZero ? 0.7 : 1}" ${HUD}>${esc(it.value)}</text><text x="${x + 9}" y="36" font-size="9.5" letter-spacing="2" fill="${P.muted}" ${HUD}>${esc(it.label.toUpperCase())}</text>`;
  }).join("");
  return svg(W, h, `<defs>${glow("gg", 1.2)}</defs>${body}`);
}
function thinBar(P, width, fraction, color) {
  const w = Math.max(60, Math.round(width));
  const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  const fill = Math.round(w * pct / 100);
  return svg(
    w,
    7,
    `<defs>${glow("t", 1.2)}</defs><rect y="2" width="${w}" height="3" fill="${P.dim}"/><rect y="2" width="${fill}" height="3" fill="${color}" filter="url(#t)"/>`
  );
}
function sweepBar(P, width, color) {
  const w = Math.max(60, Math.round(width));
  const seg = Math.round(w * 0.22);
  return svg(
    w,
    7,
    `<defs>${glow("s", 1.2)}<clipPath id="c"><rect y="2" width="${w}" height="3"/></clipPath></defs><rect y="2" width="${w}" height="3" fill="${P.dim}"/><g clip-path="url(#c)"><rect x="${-seg}" y="2" width="${seg}" height="3" fill="${color}" filter="url(#s)"><animate attributeName="x" values="${-seg};${w}" dur="1.4s" repeatCount="indefinite"/></rect></g>`
  );
}
function shimmerText(text, color, highlight, size = 13) {
  const w = Math.ceil(text.length * size * 0.62) + 6;
  const h = size + 8;
  return svg(
    w,
    h,
    `<defs><linearGradient id="s" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${w}" y2="0"><stop offset="0" stop-color="${color}"/><stop offset=".42" stop-color="${color}"/><stop offset=".5" stop-color="${highlight}"/><stop offset=".58" stop-color="${color}"/><stop offset="1" stop-color="${color}"/><animateTransform attributeName="gradientTransform" type="translate" values="${-w} 0;${w} 0" dur="1.4s" repeatCount="indefinite"/></linearGradient></defs><text x="1" y="${size + 2}" font-size="${size}" font-weight="700" fill="url(#s)" ${MONO}>${esc(text)}</text>`
  );
}
function pill(label, color, options = {}) {
  const h = 18;
  const text = label.toUpperCase();
  const textW = Math.ceil(text.length * 6.6);
  const lead = options.pulse ? 17 : 8;
  const w = textW + lead + 8;
  const fg = options.solid ? "#11111B" : color;
  const shape = `M.5 .5 H${w - 6.5} L${w - 0.5} 6.5 V${h - 0.5} H.5 Z`;
  const mark = options.pulse ? `<rect x="6" y="6" width="6" height="6" transform="rotate(45 9 9)" fill="${fg}"><animate attributeName="opacity" values="1;.25;1" dur="1s" repeatCount="indefinite"/></rect>` : "";
  return svg(
    w,
    h,
    `<path d="${shape}" fill="${color}" fill-opacity="${options.solid ? 0.95 : 0.13}" stroke="${color}" stroke-opacity="${options.solid ? 0 : 0.6}"/>` + mark + `<text x="${lead}" y="12.5" font-size="10.5" font-weight="700" letter-spacing=".4" fill="${fg}" ${MONO}>${esc(text)}</text>`
  );
}
const EXT_COLORS = [
  [/^(js|jsx|mjs|cjs)$/, "#E8C534", "#1d1d1f"],
  [/^(ts|tsx|mts|cts)$/, "#3178C6", "#fff"],
  [/^(py|pyw)$/, "#3B78A8", "#fff"],
  [/^(json|jsonc|yml|yaml|toml)$/, "#C98A2E", "#fff"],
  [/^(md|mdx|txt|rst)$/, "#5E7A86", "#fff"],
  [/^pdf$/, "#E5484D", "#fff"],
  [/^(csv|tsv|xls|xlsx)$/, "#1FA36A", "#fff"],
  [/^(html|htm|xml)$/, "#E06A3B", "#fff"],
  [/^(css|scss|sass|less)$/, "#6E5BD8", "#fff"],
  [/^(ps1|sh|bash|bat|cmd|zsh)$/, "#2A6F86", "#fff"],
  [/^(png|jpg|jpeg|gif|svg|webp|ico)$/, "#B46ACF", "#fff"],
  [/^(go|rs|java|kt|c|cpp|h|cs|rb|php|swift)$/, "#5C6BC0", "#fff"]
];
function extOf(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}
function fileChip(name) {
  const ext = extOf(name);
  const label = ext === "" ? "\xB7" : ext.length > 4 ? ext.slice(0, 4) : ext;
  const [, bg, fg] = EXT_COLORS.find(([re]) => re.test(ext)) ?? [null, "#5E7A86", "#fff"];
  return svg(
    30,
    16,
    `<path d="M0 0 H25 L30 5 V16 H0 Z" fill="${bg}" fill-opacity=".92"/><text x="14" y="11.5" text-anchor="middle" font-size="8.5" font-weight="800" fill="${fg}" letter-spacing=".3" ${MONO}>${esc(label.toUpperCase())}</text>`
  );
}
function folderIcon(isOpen, color) {
  const body = isOpen ? `<path d="M1.5 3 H7 L8.6 4.8 H16.5 V6.6 H4 L1.5 13 Z" fill="${color}" fill-opacity=".55"/><path d="M4 7 H17 L14.5 14.5 H1.5 Z" fill="${color}"/>` : `<path d="M1.5 3 H7 L8.6 4.8 H16.5 V14.5 H1.5 Z" fill="${color}"/>`;
  return svg(18, 16, body);
}
export {
  arcReactor,
  extOf,
  fileChip,
  folderIcon,
  gauges,
  onClock,
  pill,
  planSteps,
  rule,
  shimmerText,
  sweepBar,
  thinBar
};
