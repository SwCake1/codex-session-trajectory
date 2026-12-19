import type { Detail, Entry, JsonMap, Kind, Summary, Turn, Usage } from '../model'
import type { History, Source } from './files'

interface Data {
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
function parse(v: unknown) {
  if (typeof v !== 'string' || !/^[\s]*[\[{]/.test(v)) return v
  try {
    return JSON.parse(v)
  } catch {
    return v
  }
}
function render(v: unknown) {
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
        2,
      ) ?? ''
    )
  } catch {
    return '[Слишком глубокая структура]'
  }
}
const clip = (s: string, len = 170) => (s.length > len ? s.slice(0, len) + '…' : s)
const brief = (v: unknown) => clip(render(v).slice(0, 600).replace(/\s+/g, ' ').trim())
function pick(p: JsonMap, ...keys: string[]) {
  const vals = Object.fromEntries(keys.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))
  if (Object.keys(vals).length) return vals
}
export function describe(d: Data): Detail {
  const format = (v: unknown) => (v === undefined ? undefined : clip(render(v), 24000))
  return {
    source: d.sources.map(
      ({ raw: r, file, line }) =>
        file +
        ' · ' +
        line +
        (r.ordinal != null ? ' · ordinal ' + r.ordinal : '') +
        ' · ' +
        [r.type, r.payload.type, r.payload.item?.type].filter(Boolean).join(' / '),
    ),
    raw: clip(d.sources.map((s) => render(s.raw)).join('\n\n'), 32000),
    preview: format(d.preview),
    payload: format(d.payload),
    result: format(d.result),
    schema: format(d.schema),
  }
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

export function project(history: History): Snapshot {
  const { meta: m, archived, records } = history
  const events: Entry[] = [],
    turns: Turn[] = []
  const details = new Map<string, Data>(),
    warnings = new Set(history.warnings)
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
  const canonical = new Set<string>()
  for (const { raw: r } of records) {
    const item = r.payload?.item
    if (item && ['item_started', 'item_completed'].includes(r.payload.type) && item.id)
      canonical.add(String(item.id))
  }
  const seenMessages = new Map<string, { entry: Entry; origin: string }>()
  const answered = new Set<number>()
  const beforeUsage = new Map<number, Usage>()
  let previous: Usage | undefined
  for (const [index, source] of records.entries()) {
    const r = source.raw,
      p = r.payload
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
    if (!wrapped && origin === 'response_item' && id && canonical.has(id) && !tools.has(type)) continue
    let turn = turnId ? byId.get(turnId) : active
    if (type === 'session_meta') turn = undefined
    else if (isStart || (turnId && !turn) || (!turn && (isMsg || type === 'turn_context' || isEnd))) {
      turn = turn ?? newTurn(turnId)
      active = turn
    } else if (isMsg && turn && !turn.id && turn.start === undefined && answered.has(turn.number)) {
      active = turn = newTurn()
    }
    if (turn && !beforeUsage.has(turn.number)) beforeUsage.set(turn.number, previous ?? {})
    const model = str(p.model) ?? str(a.model)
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
      details.set(key, { sources: [source], preview: preview || undefined })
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
      const server = str(a.server) ?? str(a.invocation?.server)
      const fullName = server ? server + '.' + name : name
      const prev = id ? calls.get(id) : undefined
      const e =
        prev ?? add('tool', fullName, '', { call: id, parent: str(a.parent_call_id) ?? str(a.parentCallId) })
      const d = details.get(e.key)!
      if (prev) {
        if (d.sources.length < 12) d.sources.push(source)
        if (!outputOnly && (e.label === 'Результат без вызова' || wrapped)) e.label = clip(fullName, 140)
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
      if (result !== undefined) d.result = result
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
        a.result?.Err != null ||
        (e.exit !== undefined && e.exit !== 0)
      if (failed) e.status = 'failed'
      else if (explicit && e.status !== 'failed') e.status = explicit
      else if (e.status !== 'failed' && (a.success === true || e.exit === 0 || a.result?.Ok !== undefined))
        e.status = 'completed'
      else if ((outputOnly || terminal) && (!e.status || /^(in_progress|running)$/i.test(e.status)))
        e.status = d.result === undefined ? undefined : 'result'
      const parsed = parse(d.payload)
      const command = Array.isArray(parsed?.command) ? parsed.command.join(' ') : parsed?.command
      const input = brief(parsed?.cmd ?? command ?? parsed?.query ?? parsed ?? '')
      const output = brief(d.result ?? '')
      e.preview = clip([input, output].filter(Boolean).join(' → '))
      continue
    }
    if (['compacted', 'context_compaction', 'context_compacted'].includes(type)) {
      add('compaction', 'Сжатие контекста', str(a.message) ?? '')
      continue
    }
    if (type === 'reasoning' || type === 'agent_reasoning' || type === 'agent_reasoning_raw_content') {
      const summary = blocks(a.summary_text ?? a.summary ?? (type === 'agent_reasoning' ? a.text : undefined))
      const e = add('reasoning', 'Резюме рассуждений', summary || 'Резюме недоступно')
      if (type === 'agent_reasoning_raw_content')
        details.get(e.key)!.sources = [{ ...source, raw: { ...r, payload: { type } } }]
      if (type === 'reasoning') {
        const safe = { ...a, content: undefined, raw_content: undefined, encrypted_content: undefined }
        details.get(e.key)!.sources = [
          { ...source, raw: { ...r, payload: wrapped ? { ...p, item: safe } : safe } },
        ]
      }
      continue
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
    const signature = [turn?.number, kind, value].join('|')
    const twin = seenMessages.get(signature)
    const existing =
      (wrapped && id && items.get(id)) ||
      (value &&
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
      const d = details.get(e.key)!
      if (d.sources.length < 8) d.sources.push(source)
      if (value) {
        e.preview = brief(value)
        d.preview = value
      }
    }
    if (wrapped && id) items.set(id, e)
    if (value && ['user', 'assistant'].includes(kind)) seenMessages.set(signature, { entry: e, origin })
    e.contentTokens = num(p.content_token_count) ?? e.contentTokens
    if (wrapped) {
      e.start ??= milliseconds(p.started_at_ms) ?? (evt === 'item_started' ? at : undefined)
      if (evt === 'item_completed') e.end = milliseconds(p.completed_at_ms) ?? at
      e.duration = duration(a) ?? span(e.start, e.end)
      if (e.duration !== undefined) e.basis = duration(a) !== undefined ? 'recorded' : 'interval'
    }
  }
  for (const e of events) {
    if (e.parent && (!calls.has(e.parent) || e.call === e.parent)) {
      warnings.add('Некоторые связи вызовов не удалось проверить.')
      e.parent = undefined
    }
  }
  const data: Summary = {
    id: m.id ?? m.session_id,
    meta: sessions,
    archived,
    first,
    last,
    events,
    tokens,
    tokenBasis,
    turns,
    models: [...models],
    warnings: [...warnings],
  }
  return { data, details }
}
