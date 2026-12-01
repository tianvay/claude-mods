export type StepStatus = 'pending' | 'active' | 'done' | 'failed'
// key: the task id when the step mirrors a TaskCreate task
export type Step = { title: string; status: StepStatus; key?: string }
export type Bar = {
  id: string
  title: string
  steps: Step[]
  isFinished: boolean
  note?: string
  // ms since the epoch, for the T+ clock
  startedAt?: number
  finishedAt?: number
}
// the HUD's animation clock: tick moves the scanner, now drives T+
export type Frame = { tick: number; now: number }

declare module 'claude-code' {
  interface PluginState {
    'progress-bars': { bars: Bar[]; frame: Frame; prompt: string }
  }
}
