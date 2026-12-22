// The call sound: three soft glassy notes rising (D5, A5, E6), with a slight shimmer and a
// quiet echo. Made on the spot, so there is no sound file.
// A synth bass was tried instead and liked less.

const NOTES = [
  { hz: 587.33, at: 0, level: 0.11 },
  { hz: 880, at: 0.13, level: 0.09 },
  { hz: 1318.51, at: 0.26, level: 0.06 },
]

export function chime(ctx, start = ctx.currentTime + 0.03) {
  const out = ctx.createBiquadFilter() // takes the edge off
  out.type = 'lowpass'
  out.frequency.value = 3200
  out.connect(ctx.destination)

  const echo = ctx.createDelay(1)
  echo.delayTime.value = 0.21
  const fade = ctx.createGain()
  fade.gain.value = 0.28
  echo.connect(fade)
  fade.connect(echo)
  fade.connect(out)

  let last
  for (const { hz, at, level } of NOTES) {
    const t = start + at
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(level, t + 0.025)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9)
    gain.connect(out)
    gain.connect(echo)

    const tone = ctx.createOscillator()
    tone.frequency.setValueAtTime(hz * 0.985, t) // glides up into the note
    tone.frequency.exponentialRampToValueAtTime(hz, t + 0.07)
    const shimmer = ctx.createOscillator()
    shimmer.frequency.value = hz * 2.01
    const depth = ctx.createGain()
    depth.gain.setValueAtTime(hz * 0.5, t)
    depth.gain.exponentialRampToValueAtTime(1, t + 0.35)
    shimmer.connect(depth)
    depth.connect(tone.frequency)

    tone.connect(gain)
    for (const o of [tone, shimmer]) {
      o.start(t)
      o.stop(t + 0.95)
    }
    last = tone
  }
  // The echo feeds itself: cut loose once it has died away.
  last.onended = () => setTimeout(() => {
    fade.disconnect()
    echo.disconnect()
    out.disconnect()
  }, 2000)
}
