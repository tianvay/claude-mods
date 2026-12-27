export type Phase = 'idle' | 'waiting' | 'thinking' | 'writing' | 'tool'

export type Running = {
  id: string
  tool: string
  label: string
  startedAt: number
  timeoutMs?: number
  agentId?: string
  /** Project-relative path of the file this call works on, if any. */
  path?: string
  verb?: 'reading' | 'editing' | 'writing' | 'searching'
}

export type FileMark = {
  read: number
  edited: number
  isCreated: boolean
  isCommitted: boolean
  lastAt: number
}

export type LogLine = { at: number; text: string; kind: 'ok' | 'err' | 'info' }

/** Background work still in flight when the turn ended (a [bg] shell, a background agent, a monitor). */
export type BgTask = { id: string; type: string; label: string }

export type Activity = {
  phase: Phase
  phaseSince: number
  turnStartedAt: number
  running: Running[]
  current?: { path: string; verb: 'reading' | 'editing' | 'writing' | 'searching' }
  log: LogLine[]
  /** Paths touched in the latest turn, for the end-of-turn summary. */
  turnTouched: string[]
  turnCommitted: number
  lastCommit?: { branch: string; hash: string }
  endReason?: 'answer' | 'aborted' | 'refusal' | 'error'
  turnEndedAt?: number
  /** Background tasks the engine reported as in flight when the turn stopped; cleared when the next turn starts. */
  background?: BgTask[]
}

export type DirEntry = { name: string; isDir: boolean }

export type StepStatus = 'pending' | 'active' | 'done' | 'failed'
/** `key` ties a step to a TaskCreate task, so TaskUpdate can find it. */
export type Step = { title: string; status: StepStatus; key?: string }

/** Claude's task list, mirrored from update_plan, TodoWrite or TaskCreate/TaskUpdate. No steps: no plan. */
export type Plan = {
  title: string
  steps: Step[]
  isFinished: boolean
  startedAt: number
  finishedAt?: number
}

/** One line of the Discord bridge's traffic: up = sent to the person, down = their reply. */
export type UplinkEvent = { at: number; dir: 'up' | 'down' | 'info'; kind: string; text: string }

/**
 * A Discord bridge beside the session, read from its folder. `present` false: no bridge,
 * nothing about it is drawn. `waitUntil` set: the turn ended and a reply is awaited.
 */
export type Uplink = {
  present: boolean
  isOn: boolean
  waitSince?: number
  waitUntil?: number
  events: UplinkEvent[]
}

/** The machine's load now and over the last samples. Percentages 0–100, memory in GiB. */
export type SystemLoad = {
  cpu: { load: number; temp?: number; threads: number[]; history: number[] }
  memUsed?: number
  memTotal?: number
  gpu?: { load: number; temp?: number; watts?: number; memUsed?: number; memTotal?: number; history: number[] }
}

declare module 'claude-code' {
  interface PluginState {
    'activity-panel': {
      activity: Shaped<Activity>
      files: Shaped<Record<string, FileMark>>
      dirs: Shaped<Record<string, DirEntry[]>>
      expanded: Shaped<Record<string, boolean>>
      now: number
      query: string
      /** The person closed the panel this session: don't bring it back unasked. */
      hidden: boolean
      showAllTouched: boolean
      plan: Shaped<Plan>
      /** The person's last prompt, shortened: the name a new plan gets. */
      planTitle: string
      /** The find field under FILES is shown. */
      searchOpen: boolean
      /** The Discord bridge's state for this session, polled from its folder. */
      uplink: Shaped<Uplink>
      /** CPU, memory and GPU load; null until two samples were read. */
      system: Shaped<SystemLoad | null>
    }
  }
}
