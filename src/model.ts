export type JsonMap = Record<string, any>
export type Kind =
  | 'user'
  | 'assistant'
  | 'tool'
  | 'context'
  | 'turn'
  | 'reasoning'
  | 'usage'
  | 'compaction'
  | 'system'
  | 'error'
  | 'agent'
  | 'other'
export type Usage = Partial<
  Record<
    | 'input_tokens'
    | 'cached_input_tokens'
    | 'output_tokens'
    | 'reasoning_output_tokens'
    | 'total_tokens'
    | 'cache_write_input_tokens',
    number
  >
>
export interface Entry {
  key: string
  kind: Kind
  label: string
  preview: string
  toolIcon?: 'terminal' | 'read' | 'edit' | 'image' | 'search' | 'agent' | 'wait'
  turn?: number
  model?: string
  at?: number
  start?: number
  end?: number
  duration?: number
  basis?: 'recorded' | 'interval'
  ttft?: number
  status?: string
  exit?: number
  call?: string
  parent?: string
  tokens?: Usage
  tokenBasis?: string
  contentTokens?: number
}
export interface Turn {
  number: number
  id?: string
  model?: string
  effort?: string
  start?: number
  end?: number
  duration?: number
  basis?: Entry['basis']
  tokens?: Usage
  tokenBasis?: string
  ttft?: number
  status?: string
}
export interface Summary {
  id: string
  meta: Record<string, string>
  archived: boolean
  models: string[]
  tokens?: Usage
  tokenBasis?: string
  first?: number
  last?: number
  turns: Turn[]
  warnings: string[]
  events: Entry[]
}
export interface Detail {
  raw: string
  source: string[]
  preview?: string
  payload?: string
  result?: string
  schema?: string
}
export const defaultLayout = { width: 365, height: 330 }
export type Layout = typeof defaultLayout
export const SAVE_LAYOUT = 'explorer_save_layout'
export const BUILD = 'explorer_build'
export type Reply =
  | { state: 'build'; version: string; restart: boolean; chunk?: string; more?: boolean }
  | { state: 'saved' }
  | { state: 'unavailable'; message: string }
  | { state: 'session'; layout: Layout; handle: string; data: Summary; before: number; count: number }
  | { state: 'detail'; detail: Detail }
  | { state: 'page'; events: Entry[]; before: number }
export const OPEN = 'open_session_explorer'
export const READ = 'explorer_read_session'
export const DETAIL = 'explorer_inspect_event'
export const PAGE = 'explorer_previous_events'
export const UI = 'ui://codex-session-explorer/viewer.html'
