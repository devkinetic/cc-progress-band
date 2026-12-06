export type Job = {
  id: string
  label: string
  done: number
  total: number
  note?: string
  state: 'running' | 'stalled' | 'done'
  /** running: "~3m left"; stalled: "stalled 4m"; done: "took 12m" */
  detail: string
}

declare module 'claude-code' {
  interface PluginState {
    'progress-band': { jobs: Job[] }
  }
}
