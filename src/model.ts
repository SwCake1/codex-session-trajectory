export type JsonMap = Record<string, any>
export type Kind =
  | 'user'
  | 'assistant'
  | 'tool'
  | 'mcp'
  | 'review'
  | 'settings'
  | 'environment'
  | 'context'
  | 'turn'
  | 'reasoning'
  | 'usage'
  | 'compaction'
  | 'system'
  | 'error'
  | 'agent'
  | 'other'
export const isToolKind = (kind: Kind) => kind === 'tool' || kind === 'mcp'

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
export interface RequestInput {
  input_tokens?: number
  cached_input_tokens?: number
  turn?: number
}
export interface Compaction {
  window?: number
  items?: number
  before?: RequestInput
  after?: RequestInput
}
// Position in Summary.records identifies a record even when file line numbers restart.
export interface RecordRef {
  eventKey: string
  line: number
  type: string
  at?: number
}
export interface Entry {
  key: string
  record?: RecordRef
  kind: Kind
  label: string
  preview: string
  searchPreview?: string
  mcp?: { server?: string; bytes?: number }
  subtypes?: string[]
  toolIcon?: 'terminal' | 'read' | 'edit' | 'image' | 'search' | 'agent' | 'wait'
  lineCounts?: { added: number; removed: number }
  compaction?: Compaction
  mentions?: string[]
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
  records: RecordRef[]
}
export type PreviewPart =
  | { type: 'text'; text: string }
  | { type: 'image'; index: number; name: string; source: 'embedded' | 'local' | 'missing' }
export type EventPreview =
  | { type: 'review'; parent: string; response?: string; error?: string }
  | {
      type: 'settings'
      initial: boolean
      rows: { key: string; name: string; before?: string; after?: string; changed: boolean }[]
    }
  | { type: 'environment'; full: boolean; sections: { key: string; name: string; value: string }[] }
  | {
      type: 'additional_tools'
      groups: { name: string; tools: { name: string; description?: string; schema?: string }[] }[]
    }
export interface Detail {
  mcp?: {
    payloadBytes?: number
    resultBytes?: number
    textBytes?: number
    characters?: number
    wallMs?: number
    truncated?: boolean
  }
  chunk?: { text: string; next?: string }
  structured?: EventPreview
  parts?: PreviewPart[]
  request?: string
  raw: string
  rawNext?: string
  source: string[]
  preview?: string
  payload?: string
  result?: string
  schema?: string
}
export const defaultLayout = { width: 365, height: 330 }
export type Layout = typeof defaultLayout & { tokensOpen?: boolean }
export const SAVE_LAYOUT = 'trajectory_save_layout'
export const BUILD = 'trajectory_build'
export const IMAGE = 'trajectory_preview_image'
export type Reply =
  | { state: 'image'; chunk: string; more: boolean }
  | { state: 'build'; version: string; restart: boolean; chunk?: string; more?: boolean }
  | { state: 'saved' }
  | { state: 'unavailable'; message: string }
  | { state: 'session'; layout: Layout; handle: string; data: Summary }
  | { state: 'detail'; detail: Detail }
export const OPEN = 'open_session_trajectory'
export const READ = 'trajectory_read_session'
export const DETAIL = 'trajectory_inspect_event'
export const UI = 'ui://codex-session-trajectory/viewer.html'
