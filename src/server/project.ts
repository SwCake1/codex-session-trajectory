import { clip } from './clip'
import { imageViewParts, messageParts } from './images'
import { isImageResizeNotice, presentUserMessage } from './userMessage'
import { toolPreview } from './toolPreview'
import { parseObject } from '../mcp'
import { mcpDetail, mcpSummary } from './mcp'
import {
  guardian,
  settingsPreview,
  worldPreview,
  additionalToolsPreview,
  type DescribeEvent,
} from './eventPreview'
import { isToolKind } from '../model'
import type { Compaction, Detail, Entry, JsonMap, Kind, RequestInput, Summary, Turn, Usage } from '../model'
import type { History, Source } from './files'

interface Data {
  describeMcp?: () => ReturnType<typeof mcpDetail>
  chunk?: Detail['chunk']
  paginate?: (field: 'raw' | 'detail', text: string, firstLimit: number) => NonNullable<Detail['chunk']>
  callOutput?: unknown
  describeEvent?: DescribeEvent
  message?: ReturnType<typeof messageParts>
  request?: string
  sources: Source[]
  preview?: string
  payload?: unknown
  result?: unknown
  schema?: unknown
}
export interface Snapshot {
  data: Summary
  details: Map<string, Data>
}
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
const str = (v: unknown) => (typeof v === 'string' && v.length ? v : undefined)
const typeName = (v: unknown) => (str(v) ?? '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
const parseTimestamp = (v: unknown) =>
  typeof v === 'string'
    ? num(Date.parse(v))
    : num(v) === undefined
      ? undefined
      : Number(v) * (Number(v) < 1e11 ? 1000 : 1)
const timestamp = (v: unknown) => {
  const parsed = parseTimestamp(v)
  return parsed !== undefined && parsed <= 8640000000000000 ? parsed : undefined
}
const milliseconds = (v: unknown) => (typeof v === 'number' && v > 0 && v <= 8640000000000000 ? v : undefined)
const span = (from?: number, to?: number) =>
  from !== undefined && to !== undefined ? num(to - from) : undefined
function duration(p: JsonMap) {
  const secs = num(p.duration?.secs),
    nanos = num(p.duration?.nanos)
  return (
    num(p.duration_ms) ??
    num(p.durationMs) ??
    (secs !== undefined && nanos !== undefined && nanos < 1e9 ? secs * 1000 + nanos / 1e6 : undefined)
  )
}
const snakeKeys = [
  'input_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
  'total_tokens',
] as const
function usage(p: JsonMap | undefined) {
  const u: Usage = {}
  for (const key of snakeKeys) if (num(p?.[key]) !== undefined) u[key] = p![key]
  return Object.keys(u).length ? u : undefined
}
function delta(now: Usage, prior: Usage) {
  const u: Usage = {}
  for (const k of snakeKeys) {
    if (now[k] === undefined || prior[k] === undefined) continue
    if (now[k]! < prior[k]!) return
    u[k] = now[k]! - prior[k]!
  }
  return Object.keys(u).length ? u : undefined
}
function blocks(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value
    .map((v) =>
      typeof v === 'string'
        ? v
        : (str(v?.text) ?? (typeName(v?.type).includes('image') ? '[Изображение]' : '')),
    )
    .filter(Boolean)
    .join('\n')
}
function render(v: unknown, indent = 2) {
  if (typeof v === 'string') return v
  try {
    return (
      JSON.stringify(
        v,
        (k, x) =>
          /^(encrypted_content|raw_content|base_instructions|encryptedContent|rawContent|image_url|audio_url)$/i.test(
            k,
          )
            ? '[скрыто]'
            : x,
        indent,
      ) ?? ''
    )
  } catch {
    return '[Слишком глубокая структура]'
  }
}
const brief = (v: unknown) => clip(clip(render(v), 600, '').replace(/\s+/g, ' ').trim())
function pick(p: JsonMap, ...keys: string[]) {
  const vals = Object.fromEntries(keys.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))
  if (Object.keys(vals).length) return vals
}
function recordType(r: JsonMap) {
  return clip([r.type, r.payload.type, r.payload.item?.type].filter(Boolean).join(' / '), 240)
}

// Apply the same redaction even to response items superseded by canonical events.
function safeSource(source: Source): Source {
  const { raw } = source
  const p = raw.payload
  const wrapped =
    raw.type === 'event_msg' && ['item_started', 'item_completed'].includes(typeName(p.type)) && p.item
  const item = wrapped ? p.item : p
  const type = typeName(['event_msg', 'response_item'].includes(raw.type) ? item.type : raw.type)
  if (type === 'agent_reasoning_raw_content') return { ...source, raw: { ...raw, payload: { type } } }
  if (type !== 'reasoning') return source
  const safe = { ...item, content: undefined, raw_content: undefined, encrypted_content: undefined }
  return { ...source, raw: { ...raw, payload: wrapped ? { ...p, item: safe } : safe } }
}
export function describe(d: Data): Detail {
  if (d.chunk) return { raw: '', source: [], chunk: d.chunk }
  const format = (v: unknown) => (v === undefined ? undefined : render(v))
  const detail: Detail = {
    structured: d.describeEvent?.((value) => render(value)),
    source: d.sources.map(
      ({ raw: r, file, line }) =>
        file + ' · ' + line + (r.ordinal != null ? ' · ordinal ' + r.ordinal : '') + ' · ' + recordType(r),
    ),
    raw: d.sources.map((s) => render(s.raw)).join('\n\n'),
    preview: format(d.preview),
    request: format(d.request),
    ...(d.describeMcp?.() ?? {
      parts: d.message?.parts,
      payload: format(d.payload),
      result: format(d.result),
    }),
    schema: format(d.schema),
  }
  return detail
}

// Keep each transport reply small. Raw can duplicate a multi-megabyte answer,
// so only fetch its continuation if the user opens the Raw tab.
export function detailPage(d: Data): Detail {
  const detail = describe(d)
  if (detail.chunk || !d.paginate) return detail
  if (detail.raw.length > 32000) {
    const { text, next } = d.paginate('raw', detail.raw, 32000)
    detail.raw = text
    detail.rawNext = next
  }
  const json = JSON.stringify(detail)
  return json.length <= 96000 ? detail : { raw: '', source: [], chunk: d.paginate('detail', json, 96000) }
}
const tools = new Set([
  'command_execution',
  'dynamic_tool_call',
  'collab_agent_tool_call',
  'mcp_tool_call',
  'web_search',
  'web_search_call',
  'image_view',
  'image_generation',
  'image_generation_call',
  'extension',
  'file_change',
  'function_call',
  'custom_tool_call',
  'local_shell_call',
  'tool_call',
  'exec_command',
  'patch_apply',
])
const toolNames: Record<string, string> = {
  command_execution: 'exec_command',
  patch_apply: 'apply_patch',
  file_change: 'apply_patch',
  web_search_call: 'web_search',
}
const endTypes = [
  'task_complete',
  'task_completed',
  'turn_complete',
  'turn_completed',
  'turn_aborted',
  'turn_failed',
]
const started = ['task_started', 'turn_started']
const summaryIntro =
  'Another language model started to solve this problem and produced a summary of its thinking process. You also have access to the state of the tools that were used by that language model. Use this to build on the work that has already been done and avoid duplicating work. Here is the summary produced by the other language model, use the information in this summary to assist with your own analysis:'

export function project(history: History): Snapshot {
  const { meta: m, archived, records } = history
  const events: Entry[] = [],
    turns: Turn[] = []
  const details = new Map<string, Data>(),
    warnings = new Set(history.warnings)
  // Keys are private to this snapshot. Only redacted inspector values reach here.
  const pagesFor =
    (key: string): NonNullable<Data['paginate']> =>
    (field, text, firstLimit) => {
      const prefix = key + ':' + field + ':'
      const first = clip(text, firstLimit, '')
      for (let start = first.length; start < text.length;) {
        const part = clip(text.slice(start), 96000, '')
        const end = start + part.length
        const next = end < text.length ? prefix + end : undefined
        details.set(prefix + start, { sources: [], chunk: { text: part, next } })
        start = end
      }
      return { text: first, next: prefix + first.length }
    }
  const models = new Set<string>(),
    byId = new Map<string, Turn>(),
    calls = new Map<string, Entry>()
  const items = new Map<string, Entry>()
  const sessions: Record<string, string> = {}
  for (const key of [
    'timestamp',
    'cli_version',
    'cwd',
    'originator',
    'model_provider',
    'parent_thread_id',
    'forked_from_id',
    'agent_role',
    'agent_path',
    'history_mode',
    'source',
  ]) {
    if (m[key] != null) sessions[key] = clip(render(m[key]), 550)
  }
  if (m.git)
    for (const key of ['branch', 'commit_hash']) if (str(m.git[key])) sessions[key] = clip(m.git[key])
  let active: Turn | undefined,
    tokens: Usage | undefined,
    tokenBasis: string | undefined,
    first: number | undefined,
    last: number | undefined
  let schemas = new Map<string, unknown>()
  function setTools(value: unknown) {
    if (!Array.isArray(value)) return
    schemas = new Map()
    for (const spec of value) if (str(spec?.name)) schemas.set(spec.name, spec)
  }
  setTools(m.dynamic_tools)
  if (str(m.model)) models.add(m.model)
  function newTurn(id?: string) {
    const t: Turn = { number: turns.length + 1, id }
    turns.push(t)
    if (id) byId.set(id, t)
    return t
  }
  // One call may be recorded as response_item, exec_command_* and item_completed.
  // Prefer durable item data while retaining all source references.
  const canonical = new Map<string, number>()
  const owners: Entry[] = []
  const aliases = new Map<number, number>()
  for (const [index, { raw: r }] of records.entries()) {
    const item = r.payload?.item
    if (
      r.type === 'event_msg' &&
      item &&
      ['item_started', 'item_completed'].includes(r.payload.type) &&
      item.id
    )
      canonical.set(String(item.id), index)
  }
  let lastMention: { nextIndex: number; raw: string; entry: Entry; origin: string } | undefined
  const seenMessages = new Map<string, { entry: Entry; origin: string }>()
  const answered = new Set<number>()
  const beforeUsage = new Map<number, Usage>()
  let previous: Usage | undefined
  let lastInput: RequestInput | undefined
  let pending: Compaction | undefined
  let previousSettings: JsonMap | undefined
  for (const [index, source] of records.entries()) {
    const r = source.raw,
      p = r.payload
    // Desktop can insert resize metadata between the embedded and local copies of one message.
    if (lastMention?.nextIndex === index && isImageResizeNotice(r)) lastMention.nextIndex++
    const origin = r.type,
      evt = typeName(p.type)
    const wrapped =
      origin === 'event_msg' &&
      ['item_started', 'item_completed'].includes(evt) &&
      p.item &&
      typeof p.item === 'object'
    const a: JsonMap = wrapped ? p.item : p
    const type = wrapped ? typeName(a.type) : ['event_msg', 'response_item'].includes(origin) ? evt : origin
    const at = timestamp(r.timestamp)
    if (at !== undefined) {
      first = first === undefined ? at : Math.min(first, at)
      last = last === undefined ? at : Math.max(last, at)
    }
    const turnId = str(p.turn_id) ?? str(p.turnId)
    const isStart = started.includes(type),
      isEnd = endTypes.includes(type)
    const isMsg = type === 'user_message' || (type === 'message' && a.role === 'user')
    const id = str(a.call_id) ?? str(a.callId) ?? str(a.id) ?? str(a.invocation?.call_id)
    const containsImage =
      isMsg && Array.isArray(a.content) && a.content.some((v: JsonMap) => v?.type === 'input_image')
    if (
      !wrapped &&
      origin === 'response_item' &&
      id &&
      canonical.has(id) &&
      !tools.has(type) &&
      type !== 'additional_tools' &&
      !containsImage
    ) {
      aliases.set(index, canonical.get(id)!)
      continue
    }
    let turn = turnId ? byId.get(turnId) : active
    if (type === 'session_meta') turn = undefined
    else if (isStart || (turnId && !turn) || (!turn && (isMsg || type === 'turn_context' || isEnd))) {
      turn = turn ?? newTurn(turnId)
      active = turn
    } else if (isMsg && turn && !turn.id && turn.start === undefined && answered.has(turn.number)) {
      active = turn = newTurn()
    }
    if (turn && !beforeUsage.has(turn.number)) beforeUsage.set(turn.number, previous ?? {})
    const review = type === 'raw_response_completed' ? guardian(a) : undefined
    const model = review ? undefined : (str(p.model) ?? str(a.model))
    if (model) {
      models.delete(model)
      models.add(model)
      if (turn) turn.model = model
    }
    const key = 'e' + index
    function add(kind: Kind, label: string, preview = '', extra: Partial<Entry> = {}): Entry {
      const e: Entry = {
        key,
        kind,
        label: clip(label, 140),
        at,
        turn: turn?.number,
        model: turn?.model,
        preview: brief(preview),
        ...extra,
      }
      events.push(e)
      owners[index] = e
      details.set(key, { sources: [], preview: preview || undefined, paginate: pagesFor(key) })
      return e
    }
    if (type === 'session_meta') {
      add('system', 'Метаданные сессии', str(m.cwd) ?? '')
      continue
    }
    if (type === 'turn_context') {
      if (turn) turn.effort = str(p.effort) ?? str(p.reasoning_effort)
      add(
        'context',
        'Контекст',
        [model, turn?.effort, str(p.approval_policy), str(p.sandbox_policy?.type)]
          .filter(Boolean)
          .join(' · '),
      )
      continue
    }
    if (type === 'dynamic_tools_updated') {
      setTools(p.tools)
      add('context', 'Обновлены инструменты', schemas.size + ' в каталоге')
      continue
    }
    if (isStart && turn) {
      turn.start = at ?? timestamp(p.started_at)
      add('turn', 'Начало хода', '', { start: turn.start })
      continue
    }
    if (isEnd && turn) {
      turn.status =
        type === 'turn_aborted' ? 'aborted' : p.error || type === 'turn_failed' ? 'failed' : 'completed'
      turn.start ??= timestamp(p.started_at)
      turn.end = at ?? timestamp(p.completed_at)
      turn.duration = duration(p) ?? span(turn.start, turn.end)
      turn.basis =
        duration(p) !== undefined ? 'recorded' : turn.duration !== undefined ? 'interval' : undefined
      turn.ttft = num(p.time_to_first_token_ms)
      add(
        'turn',
        turn.status === 'aborted' ? 'Ход прерван' : turn.status === 'failed' ? 'Ошибка хода' : 'Конец хода',
        str(p.error?.message) ?? '',
        {
          status: turn.status,
          duration: turn.duration,
          basis: turn.basis,
          start: turn.start,
          end: turn.end,
          ttft: turn.ttft,
        },
      )
      if (active === turn) active = undefined
      continue
    }
    if (type === 'token_count' || type === 'token_usage_record') {
      const totals = usage(p.thread_token_usage ?? p.info?.total_token_usage)
      const single = usage(p.usage ?? p.info?.last_token_usage)
      const direct = usage(p.turn_token_usage)
      // token_count can repeat the last request or reset to zero just after compaction.
      // Keep all events in the list, but don't compare those snapshots or cumulative totals.
      const repeat =
        !p.usage && totals?.total_tokens != null && totals.total_tokens === previous?.total_tokens
      if (single && !repeat && (single.input_tokens || single.output_tokens || single.total_tokens)) {
        lastInput = {
          input_tokens: single.input_tokens,
          cached_input_tokens: single.cached_input_tokens,
          turn: turn?.number,
        }
        if (pending) pending.after = lastInput
        pending = undefined
      }
      if (totals) {
        tokens = totals
        tokenBasis = p.thread_token_usage ? 'thread_token_usage' : 'total_token_usage'
        if (previous && !delta(totals, previous)) {
          warnings.add('Счётчики изменили базу. Показан последний сохранённый снимок.')
          if (turn) {
            beforeUsage.set(turn.number, {})
            if (turn.tokenBasis === 'Δ total_token_usage') {
              turn.tokens = undefined
              turn.tokenBasis = undefined
            }
          }
        }
        previous = totals
      }
      if (turn) {
        const base = beforeUsage.get(turn.number)
        const diff = totals && base && delta(totals, base)
        if (direct) {
          turn.tokens = direct
          turn.tokenBasis = 'turn_token_usage'
        } else if (diff && turn.tokenBasis !== 'turn_token_usage') {
          turn.tokens = diff
          turn.tokenBasis = 'Δ total_token_usage'
        }
      }
      const val = single ?? totals ?? direct
      add('usage', 'Токены', val?.total_tokens?.toLocaleString('ru-RU') ?? '', {
        tokens: val,
        tokenBasis: single
          ? p.usage
            ? 'usage'
            : 'last_token_usage'
          : totals
            ? tokenBasis
            : direct
              ? 'turn_token_usage'
              : undefined,
      })
      continue
    }
    const terminal = type.endsWith('_end') || type.endsWith('_output') || evt === 'item_completed'
    const baseType = type.replace(/_(end|begin|output)$/, '')
    if (
      tools.has(baseType) ||
      ['tool_result', 'custom_tool_call_output', 'function_call_output'].includes(type)
    ) {
      const outputOnly = type.endsWith('_output') || type === 'tool_result'
      const name =
        str(a.name) ??
        str(a.tool) ??
        str(a.invocation?.tool) ??
        str(a.kind) ??
        toolNames[baseType] ??
        (outputOnly ? 'Результат без вызова' : baseType)
      // A direct call can arrive before its McpToolCall item, or have no completion yet.
      const namespace = type === 'function_call' ? str(a.namespace)?.match(/^mcp__(.+)$/)?.[1] : undefined
      const legacy = type === 'function_call' ? name.match(/^mcp__(.+?)__(.+)$/) : undefined
      const mcp = baseType === 'mcp_tool_call' || !!namespace || !!legacy
      const server = str(a.server) ?? str(a.invocation?.server) ?? namespace ?? legacy?.[1]
      const fullName = server ? server + '.' + (legacy?.[2] ?? name) : name
      const prev = id ? calls.get(id) : undefined
      const e =
        prev ?? add('tool', fullName, '', { call: id, parent: str(a.parent_call_id) ?? str(a.parentCallId) })
      const d = details.get(e.key)!
      if (prev) {
        owners[index] = prev
        if (!outputOnly && (e.label === 'Результат без вызова' || wrapped || (mcp && server)))
          e.label = clip(fullName, 140)
      }
      if (mcp) {
        e.kind = 'mcp'
        e.mcp = { server: server ?? e.mcp?.server }
      }
      if (id) calls.set(id, e)
      e.parent ??= str(a.parent_call_id) ?? str(a.parentCallId)
      e.start ??=
        milliseconds(p.started_at_ms) ??
        milliseconds(a.started_at_ms) ??
        (!terminal && !outputOnly ? at : undefined)
      if (terminal || outputOnly)
        e.end = milliseconds(p.completed_at_ms) ?? milliseconds(a.completed_at_ms) ?? at
      const recorded = duration(a) ?? duration(p)
      if (recorded !== undefined) {
        e.duration = recorded
        e.basis = 'recorded'
      } else if (e.basis !== 'recorded') {
        e.duration = span(e.start, e.end)
        if (e.duration !== undefined) e.basis = 'interval'
      }
      const args =
        a.arguments ??
        a.invocation?.arguments ??
        a.input ??
        pick(
          a,
          'command',
          'cwd',
          'query',
          'action',
          'changes',
          'path',
          'prompt',
          'receiver_thread_ids',
          'agent_thread_id',
        )
      if (args !== undefined && !outputOnly) d.payload ??= args
      const result =
        a.output !== undefined
          ? a.output
          : a.result !== undefined
            ? a.result
            : (a.aggregated_output ??
              a.results ??
              pick(a, 'stdout', 'stderr', 'error', 'agents_states', 'content_items'))
      if (e.kind === 'mcp' && result == null && a.error != null) d.result = { error: a.error }
      else if (result !== undefined) d.result = result
      if (type === 'function_call_output') d.callOutput = a.output
      d.schema ??= a.input_schema ?? a.inputSchema ?? a.schema ?? schemas.get(name)
      const exit = a.exit_code ?? a.exitCode
      if (Number.isSafeInteger(exit)) e.exit = exit
      const explicit = str(a.status)
      const failed =
        explicit === 'failed' ||
        a.success === false ||
        a.error != null ||
        a.is_error === true ||
        a.result?.isError === true ||
        a.result?.is_error === true ||
        a.result?.Ok?.isError === true ||
        a.result?.Err != null ||
        (e.exit !== undefined && e.exit !== 0)
      if (failed) e.status = 'failed'
      else if (explicit && e.status !== 'failed') e.status = explicit
      else if (e.status !== 'failed' && (a.success === true || e.exit === 0 || a.result?.Ok !== undefined))
        e.status = 'completed'
      else if ((outputOnly || terminal) && (!e.status || /^(in_progress|running)$/i.test(e.status)))
        e.status = d.result === undefined ? undefined : 'result'
      continue
    }
    if (['compacted', 'context_compaction', 'context_compacted'].includes(type)) {
      const message = str(a.message) ?? ''
      if (type === 'compacted' || message || Array.isArray(a.replacement_history)) {
        pending = {
          window: Number.isSafeInteger(a.window_number) ? num(a.window_number) : undefined,
          items: Array.isArray(a.replacement_history) ? a.replacement_history.length : undefined,
          before: lastInput,
        }
        lastInput = undefined
        const e = add('compaction', 'Сжатие контекста', message, { compaction: pending })
        if (message.startsWith(summaryIntro + '\n')) {
          const body = message.slice(summaryIntro.length).trimStart()
          if (body) {
            details.get(e.key)!.request = body
            e.preview = brief(body)
          }
        }
      } else {
        add('compaction', evt === 'item_started' ? 'Начато сжатие контекста' : 'Сжатие завершено')
      }
      continue
    }
    if (type === 'reasoning' || type === 'agent_reasoning' || type === 'agent_reasoning_raw_content') {
      const summary = blocks(a.summary_text ?? a.summary ?? (type === 'agent_reasoning' ? a.text : undefined))
      add('reasoning', 'Резюме рассуждений', summary || 'Резюме недоступно')
      continue
    }
    if (review) {
      const e = add('review', 'Автопроверка', review.model, {
        model: review.model,
        turn: byId.get(review.parent)?.number,
        tokens: usage(a.token_usage),
        searchPreview: type,
      })
      details.get(e.key)!.describeEvent = review.describe
      continue
    }
    if (type === 'thread_settings_applied' || type === 'world_state' || type === 'additional_tools') {
      const info =
        type === 'thread_settings_applied'
          ? settingsPreview(a.thread_settings, previousSettings)
          : type === 'world_state'
            ? worldPreview(a)
            : additionalToolsPreview(a.tools)
      if (type === 'thread_settings_applied') previousSettings = info ? a.thread_settings : undefined
      if (info) {
        const e = add(
          type === 'thread_settings_applied' ? 'settings' : 'environment',
          info.label,
          info.preview,
          {
            subtypes: info.subtypes,
            searchPreview: type,
          },
        )
        details.get(e.key)!.describeEvent = info.describe
        continue
      }
    }
    const role = type === 'message' ? a.role : type
    const kind: Kind = isMsg
      ? 'user'
      : ['agent_message', 'assistant'].includes(role)
        ? 'assistant'
        : ['developer', 'system', 'hook_prompt', 'context'].includes(role)
          ? 'context'
          : type === 'error'
            ? 'error'
            : type.includes('agent')
              ? 'agent'
              : 'other'
    const value = blocks(a.content ?? a.message ?? a.text ?? a.fragments) || str(a.agent_path) || ''
    if (turn && kind === 'assistant') answered.add(turn.number)
    const mention = kind === 'user' ? presentUserMessage(a) : undefined
    const pair =
      mention &&
      lastMention &&
      lastMention.nextIndex === index &&
      turn &&
      lastMention.entry.turn === turn.number &&
      lastMention.origin !== origin &&
      lastMention.raw === mention.raw &&
      lastMention.entry
    const signature = [turn?.number, kind, value].join('|')
    const twin = seenMessages.get(signature)
    const existing =
      ((wrapped || containsImage) && id && items.get(id)) ||
      pair ||
      (!mention &&
        value &&
        ['user', 'assistant'].includes(kind) &&
        twin &&
        twin.origin !== origin &&
        twin.entry.key !== key &&
        twin.entry)
    const e =
      existing ||
      add(
        kind,
        kind === 'user'
          ? 'Вы'
          : kind === 'assistant'
            ? 'Ассистент'
            : kind === 'agent'
              ? 'Субагент'
              : type === 'hook_prompt'
                ? 'Хук'
                : (str(role) ?? 'Событие'),
        value,
      )
    if (existing) {
      owners[index] = e
      const d = details.get(e.key)!
      if (value && !d.message?.pictures.some((p) => p.url)) {
        e.preview = brief(value)
        d.preview = value
      }
    }
    if (kind === 'user') {
      const d = details.get(e.key)!
      const message = messageParts(a, mention)
      if (message && (!d.message || message.pictures.some((p) => p.url))) d.message = message
    }
    if (mention) {
      e.preview = brief(mention.request || mention.names.join(', '))
      e.mentions = mention.names
      details.get(e.key)!.request = mention.request
      lastMention = pair ? undefined : { nextIndex: index + 1, raw: mention.raw, entry: e, origin }
    }
    if ((wrapped || containsImage) && id) items.set(id, e)
    if (!mention && value && ['user', 'assistant'].includes(kind))
      seenMessages.set(signature, { entry: e, origin })
    e.contentTokens = num(p.content_token_count) ?? e.contentTokens
    if (wrapped) {
      e.start ??= milliseconds(p.started_at_ms) ?? (evt === 'item_started' ? at : undefined)
      if (evt === 'item_completed') e.end = milliseconds(p.completed_at_ms) ?? at
      e.duration = duration(a) ?? span(e.start, e.end)
      if (e.duration !== undefined) e.basis = duration(a) !== undefined ? 'recorded' : 'interval'
    }
  }
  for (const [index, owner] of aliases) {
    const p = records[index].raw.payload
    if (owners[owner]?.kind === 'mcp' && p.type === 'function_call_output')
      details.get(owners[owner].key)!.callOutput = p.output
  }
  for (const e of events) {
    if (isToolKind(e.kind)) {
      const d = details.get(e.key)!
      const parsed = parseObject(
        e.kind === 'mcp' && d.payload !== undefined ? render(d.payload, 0) : d.payload,
      )
      if (e.kind === 'mcp') {
        d.result ??= d.callOutput
        if (d.callOutput != null && (!e.status || /^(in_progress|running)$/i.test(e.status)))
          e.status = 'result'
      }
      if (e.label === 'image_view' || e.label === 'view_image') {
        d.message = imageViewParts(parsed?.path ?? parsed?.file_path ?? parsed?.filePath)
      }
      const command = Array.isArray(parsed?.command) ? parsed.command.join(' ') : parsed?.command
      const input = brief(parsed?.cmd ?? command ?? parsed?.query ?? parsed ?? '')
      const summary = toolPreview(e.label, parsed)
      if (e.kind === 'mcp') {
        const result = d.result === undefined ? undefined : render(d.result, 0)
        if (result !== undefined && e.mcp) e.mcp.bytes = Buffer.byteLength(result)
        e.preview = mcpSummary(parsed, result, summary?.preview)
        // Keep the original search terms, without copying inline binary data into the event list.
        const output = brief(result ?? '').replace(/"(?:data|blob)"\s*:\s*".*$/, '')
        const original = clip([input, output].filter(Boolean).join(' → '))
        if (original !== e.preview) e.searchPreview = original
        d.message = { parts: [], pictures: [] }
        d.describeMcp = () =>
          mcpDetail(
            d.payload === undefined ? undefined : render(d.payload, 0),
            d.result === undefined ? undefined : render(d.result, 0),
            d.callOutput,
            d.message!.pictures,
          )
      } else {
        const original = clip([input, brief(d.result ?? '')].filter(Boolean).join(' → '))
        const picture = d.message?.parts[0]
        e.preview =
          picture?.type === 'image' ? brief(picture.name) : summary ? brief(summary.preview) : original
        if (summary) {
          e.toolIcon = summary.toolIcon
          e.lineCounts = summary.lineCounts
          if (original !== e.preview) e.searchPreview = original
        }
      }
    }
    if (e.parent && (!calls.has(e.parent) || e.call === e.parent)) {
      warnings.add('Некоторые связи вызовов не удалось проверить.')
      e.parent = undefined
    }
  }
  // Keep an ordered index, independent of the per-event inspector's source limits.
  // Raw JSON stays in the snapshot and is fetched via the existing detail tool.
  const refs = records.map((source, index) => {
    const owner = owners[aliases.get(index) ?? index]
    const safe = safeSource(source)
    const group = details.get(owner.key)!
    if (group.sources.length < (isToolKind(owner.kind) ? 12 : 8)) group.sources.push(safe)
    details.set('r' + index, { sources: [safe], paginate: pagesFor('r' + index) })
    return {
      eventKey: owner.key,
      line: source.line,
      type: recordType(source.raw),
      at: timestamp(source.raw.timestamp),
    }
  })
  const data: Summary = {
    id: m.id ?? m.session_id,
    meta: sessions,
    archived,
    first,
    last,
    events,
    records: refs,
    tokens,
    tokenBasis,
    turns,
    models: [...models],
    warnings: [...warnings],
  }
  return { data, details }
}
