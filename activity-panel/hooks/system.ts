// CPU, memory and GPU load, read with one short shell run (Linux; elsewhere nothing is read
// and nothing is drawn). The parsing is pure, so it can be tested without a machine.

import type { SystemLoad } from '../types'

export const HISTORY = 60

/** Tagged lines: /proc's own `cpu…` and `Mem…` rows, `temp <millidegrees>`, `gpu <csv>`. */
export const PROBE = [
  "[ -r /proc/stat ] || exit 3",
  "grep '^cpu' /proc/stat",
  "grep -E '^(MemTotal|MemAvailable):' /proc/meminfo",
  'for h in /sys/class/hwmon/hwmon*; do case "$(cat "$h/name" 2>/dev/null)" in k10temp|zenpower|coretemp) echo "temp $(cat "$h/temp1_input" 2>/dev/null)"; break;; esac; done',
  "command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader,nounits 2>/dev/null | head -n 1 | sed 's/^/gpu /'",
  'exit 0',
].join('\n')

/** Busy and total jiffies per /proc/stat row: the whole machine first, then each thread. */
export type CpuTimes = { busy: number; total: number }[]

export type Sample = {
  cpu: CpuTimes
  cpuTemp?: number
  memUsed?: number
  memTotal?: number
  gpu?: { load: number; memUsed?: number; memTotal?: number; temp?: number; watts?: number }
}

const num = (s: string | undefined): number | undefined => {
  const n = Number.parseFloat(s ?? '')
  return Number.isFinite(n) ? n : undefined
}

export function parseProbe(out: string): Sample {
  const s: Sample = { cpu: [] }
  let memFree: number | undefined
  for (const line of out.split('\n')) {
    const [tag = '', ...rest] = line.trim().split(/\s+/)
    if (/^cpu\d*$/.test(tag)) {
      // user nice system idle iowait irq softirq steal; guest time is already inside user
      const v = rest.slice(0, 8).map(x => Number(x) || 0)
      const total = v.reduce((a, b) => a + b, 0)
      s.cpu.push({ busy: total - (v[3] ?? 0) - (v[4] ?? 0), total })
    } else if (tag === 'MemTotal:') s.memTotal = (num(rest[0]) ?? 0) / 1024 ** 2
    else if (tag === 'MemAvailable:') memFree = (num(rest[0]) ?? 0) / 1024 ** 2
    else if (tag === 'temp') {
      const milli = num(rest[0])
      if (milli !== undefined) s.cpuTemp = milli / 1000
    } else if (tag === 'gpu') {
      const [load, used, total, temp, watts] = rest.join(' ').split(',').map(num)
      if (load !== undefined)
        s.gpu = {
          load,
          memUsed: used === undefined ? undefined : used / 1024,
          memTotal: total === undefined ? undefined : total / 1024,
          temp,
          watts,
        }
    }
  }
  if (s.memTotal !== undefined && memFree !== undefined) s.memUsed = s.memTotal - memFree
  return s
}

const share = (now: CpuTimes[number], before: CpuTimes[number] | undefined): number => {
  const total = now.total - (before?.total ?? 0)
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round(((now.busy - (before?.busy ?? 0)) / total) * 100)))
}

/** The next state to draw: CPU load is what passed between two samples, so it takes two. */
export function advance(old: SystemLoad | null, before: CpuTimes, s: Sample): SystemLoad | null {
  const [all, ...threads] = s.cpu
  if (all === undefined || before[0] === undefined) return old
  const cpu = share(all, before[0])
  const push = (list: number[] | undefined, v: number) => [...(list ?? []), v].slice(-HISTORY)
  const round = (n: number | undefined, digits = 0) => (n === undefined ? undefined : Number(n.toFixed(digits)))
  return {
    cpu: { load: cpu, temp: round(s.cpuTemp), threads: threads.map((x, i) => share(x, before[i + 1])), history: push(old?.cpu.history, cpu) },
    memUsed: round(s.memUsed, 1),
    memTotal: round(s.memTotal, 1),
    gpu: s.gpu
      ? {
          load: Math.round(s.gpu.load),
          temp: round(s.gpu.temp),
          watts: round(s.gpu.watts),
          memUsed: round(s.gpu.memUsed, 1),
          memTotal: round(s.gpu.memTotal, 1),
          history: push(old?.gpu?.history, Math.round(s.gpu.load)),
        }
      : undefined,
  }
}

const BLOCKS = '▁▂▃▄▅▆▇█'
/** The newest `cells` values as block characters, for the terminal. */
export const sparkline = (values: number[], cells: number): string =>
  values
    .slice(-cells)
    .map(v => BLOCKS[Math.min(7, Math.floor(v / 12.5))])
    .join('')
