// Where the window goes. The reactor keeps its place on the screen; a bubble or the panel
// opens towards the side with room, so the window grows around the reactor.

const ORB = 156
const SIZES = {
  orb: { width: ORB, height: ORB },
  bubble: { width: ORB + 270, height: ORB },
  panel: { width: ORB + 350, height: 500 },
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi))

/** Keeps the reactor inside the work area. */
function keepInside(orb, area) {
  return {
    x: Math.round(clamp(orb.x, area.x, area.x + area.width - ORB)),
    y: Math.round(clamp(orb.y, area.y, area.y + area.height - ORB)),
  }
}

/** Window bounds for a view, and the corner of it the reactor sits in. */
function place(orb, view, area) {
  const size = SIZES[view]
  const isLeft = orb.x + ORB / 2 > area.x + area.width / 2 // the extra part opens to the left
  const isUp = orb.y + ORB / 2 > area.y + area.height / 2
  return {
    bounds: {
      x: isLeft ? orb.x - (size.width - ORB) : orb.x,
      y: isUp ? orb.y - (size.height - ORB) : orb.y,
      width: size.width,
      height: size.height,
    },
    side: isLeft ? 'left' : 'right',
    grow: isUp ? 'up' : 'down',
  }
}

module.exports = { ORB, SIZES, keepInside, place }
