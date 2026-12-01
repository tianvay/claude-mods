export type StepStatus = 'pending' | 'active' | 'done' | 'failed'
export type Step = { title: string; status: StepStatus }
export type Bar = { id: string; title: string; steps: Step[]; isFinished: boolean; note?: string }

declare module 'claude-code' {
  interface PluginState {
    'progress-bars': { bars: Bar[] }
  }
}
