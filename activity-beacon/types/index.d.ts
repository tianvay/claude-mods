// The parts of the activity panel's state this mod reads. The panel owns and writes them;
// its own types/index.d.ts is the source.

export type Phase = 'idle' | 'waiting' | 'thinking' | 'writing' | 'tool'

export type Running = {
  id: string
  tool: string
  label: string
  startedAt: number
  timeoutMs?: number
  agentId?: string
}

export type Activity = {
  phase: Phase
  phaseSince: number
  turnStartedAt: number
  running: Running[]
  turnTouched: string[]
  turnCommitted: number
  endReason?: 'answer' | 'aborted' | 'refusal' | 'error'
  turnEndedAt?: number
  background?: { id: string; type: string; label: string }[]
}

export type FileMark = { read: number; edited: number; isCreated: boolean; isCommitted: boolean; lastAt: number }

export type Plan = {
  title: string
  steps: { title: string; status: 'pending' | 'active' | 'done' | 'failed'; key?: string }[]
  isFinished: boolean
  startedAt: number
  finishedAt?: number
}

export type Uplink = { present: boolean; isOn: boolean; waitSince?: number; waitUntil?: number }

declare module 'claude-code' {
  interface PluginState {
    'activity-panel': {
      activity: Shaped<Activity>
      files: Shaped<Record<string, FileMark>>
      plan: Shaped<Plan>
      planTitle: string
      uplink: Shaped<Uplink>
    }
  }
}
