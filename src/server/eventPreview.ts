import { isDeepStrictEqual } from 'node:util'
import type { EventPreview, JsonMap } from '../model'

export type DescribeEvent = (format: (value: unknown) => string) => EventPreview
interface Presentation {
  label: string
  preview: string
  subtypes: string[]
  describe: DescribeEvent
}

const object = (v: unknown): v is JsonMap => !!v && typeof v === 'object' && !Array.isArray(v)
const named = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 512
const plural = new Intl.PluralRules('ru')
function count(n: number, one: string, few: string, many: string) {
  const form = plural.select(n)
  return n + ' ' + (form === 'one' ? one : form === 'few' ? few : many)
}

export function guardian(p: JsonMap) {
  const g = p.guardian
  if (!object(g) || !named(g.model) || !named(g.parent_turn_id)) return
  const describe: DescribeEvent = (format) => ({
    type: 'review',
    parent: g.parent_turn_id,
    response: named(p.response_id) ? p.response_id : undefined,
    error: g.incomplete_error != null ? format(g.incomplete_error) : undefined,
  })
  return { model: g.model, parent: g.parent_turn_id, describe }
}

const settings: Record<string, string> = {
  model: 'Модель',
  model_provider_id: 'Провайдер',
  service_tier: 'Service tier',
  approval_policy: 'Подтверждения',
  approvals_reviewer: 'Проверяющий',
  requested_approvals_reviewer: 'Запрошенный проверяющий',
  permission_profile: 'Профиль доступа',
  active_permission_profile: 'Активный профиль',
  cwd: 'Рабочая папка',
  runtime_workspace_roots: 'Рабочие каталоги',
  reasoning_effort: 'Reasoning',
  reasoning_summary: 'Резюме рассуждений',
  personality: 'Стиль общения',
  collaboration_mode: 'Режим взаимодействия',
  disabled_plugin_ids: 'Отключённые плагины',
  guardian_retention: 'Хранение проверок',
}

function smallValue(v: unknown) {
  if (v === undefined) return '—'
  if (object(v)) return typeof v.mode === 'string' ? v.mode : undefined
  return Array.isArray(v) ? undefined : JSON.stringify(v)?.replace(/^"|"$/g, '')
}

export function settingsPreview(current: unknown, previous?: JsonMap): Presentation | undefined {
  if (!object(current) || !Object.keys(settings).some((k) => Object.hasOwn(current, k))) return
  const rows = Object.entries(settings)
    .filter(([k]) => Object.hasOwn(current, k) || (previous && Object.hasOwn(previous, k)))
    .map(([key, name]) => ({ key, name, before: previous?.[key], after: current[key] }))
  // Keep unfamiliar keys together so formatting can still redact sensitive fields by name.
  const extra = (v?: JsonMap) => {
    const entries = Object.entries(v ?? {}).filter(([k]) => !Object.hasOwn(settings, k))
    return entries.length ? Object.fromEntries(entries) : undefined
  }
  const oldExtra = extra(previous)
  const newExtra = extra(current)
  if (oldExtra || newExtra)
    rows.push({ key: 'other', name: 'Другие параметры', before: oldExtra, after: newExtra })
  const changed = previous ? rows.filter((r) => !isDeepStrictEqual(r.before, r.after)) : []
  let preview = previous ? 'Без изменений' : 'Начальные настройки'
  if (changed.length === 1) {
    const row = changed[0]
    const before = smallValue(row.before)
    const after = smallValue(row.after)
    preview =
      row.key === 'other'
        ? 'Изменены другие параметры'
        : before != null && after != null && before !== after
          ? row.name + ' · ' + before + ' → ' + after
          : row.name + ' · изменено'
  } else if (changed.length > 1) {
    preview =
      count(changed.length, 'изменение', 'изменения', 'изменений') +
      ' · ' +
      changed.map((r) => r.name).join(', ')
  }
  return {
    label: 'Настройки',
    preview,
    subtypes: [previous ? (changed.length ? 'Изменения' : 'Без изменений') : 'Начальные настройки'],
    describe: (format) => ({
      type: 'settings',
      initial: !previous,
      rows: rows.map((r) => ({
        key: r.key,
        name: r.name,
        changed: changed.includes(r),
        before: r.before === undefined ? undefined : format(r.before),
        after: r.after === undefined ? undefined : format(r.after),
      })),
    }),
  }
}

// Section name in Preview and its (possibly shared) filter category.
const sections: Record<string, [string, string]> = {
  command_sessions: ['Командные сессии', 'Процессы'],
  environments: ['Среда выполнения', 'Среда'],
  environments_instructions: ['Инструкции среды', 'Среда'],
  tools: ['Инструменты', 'Инструменты'],
  top_level_tools: ['Инструменты верхнего уровня', 'Инструменты'],
  host_skills: ['Локальные навыки', 'Навыки'],
  cloud_skills: ['Облачные навыки', 'Навыки'],
  skills: ['Навыки', 'Навыки'],
  permissions: ['Разрешения', 'Разрешения'],
  agents_md: ['AGENTS.md', 'Инструкции'],
  apps_instructions: ['Инструкции приложений', 'Инструкции'],
  plugins_instructions: ['Инструкции плагинов', 'Инструкции'],
  managed_developer_instructions: ['Инструкции разработчика', 'Инструкции'],
  model: ['Модель', 'Модель'],
  model_catalog: ['Каталог моделей', 'Модель'],
  model_catalog_change: ['Изменение каталога', 'Модель'],
  collaboration_mode: ['Режим взаимодействия', 'Режимы'],
  multi_agent_mode: ['Режим субагентов', 'Режимы'],
  multi_agent_usage_hint: ['Подсказки по субагентам', 'Режимы'],
  persistent_mode: ['Постоянный режим', 'Режимы'],
  realtime: ['Режим реального времени', 'Режимы'],
  context_window_guidance: ['Окно контекста', 'Контекст'],
  additional_context: ['Дополнительный контекст', 'Контекст'],
  git_attribution: ['Авторство Git', 'Git'],
}

function processLabel(value: unknown) {
  if (!object(value) || !object(value.sessions)) return
  const rows = Object.entries(value.sessions)
  if (rows.length !== 1) return count(rows.length, 'процесс', 'процесса', 'процессов')
  const [id, process] = rows[0]
  const status =
    process === null
      ? 'Удалён из списка'
      : process?.status === 'Running'
        ? 'Запущен'
        : process?.status === 'Exited'
          ? 'Завершён'
          : named(process?.status)
            ? process.status
            : undefined
  return status ? 'Процесс #' + id + ' · ' + status : undefined
}

export function worldPreview(p: JsonMap): Presentation | undefined {
  const { state, full } = p
  if (!object(state) || typeof full !== 'boolean') return
  const keys = Object.keys(state).filter((k) =>
    k === 'command_sessions' ? object(state[k]) && object(state[k].sessions) : Object.hasOwn(sections, k),
  )
  if (!keys.length) return
  const tags = [...new Set(keys.map((k) => sections[k][1]))]
  const process =
    keys.length === 1 && keys[0] === 'command_sessions' ? processLabel(state.command_sessions) : undefined
  const preview = full
    ? 'Полный снимок'
    : (process ??
      (keys.length === 1
        ? sections[keys[0]][0]
        : count(keys.length, 'раздел', 'раздела', 'разделов') + ' · ' + tags.join(', ')))
  return {
    label: 'Окружение',
    preview,
    subtypes: full ? ['Полный снимок'] : tags,
    describe: (format) => ({
      type: 'environment',
      full,
      sections: keys.map((k) => ({ key: k, name: sections[k][0], value: format(state[k]) })),
    }),
  }
}

export function additionalToolsPreview(tools: unknown): Presentation | undefined {
  if (!Array.isArray(tools) || !tools.length) return
  const groups: { name: string; tools: JsonMap[] }[] = []
  const valid = (v: unknown) => object(v) && named(v.name) && (v.type === 'function' || v.type === 'custom')
  const standalone: JsonMap[] = []
  for (const t of tools) {
    if (valid(t)) standalone.push(t)
    else if (
      object(t) &&
      t.type === 'namespace' &&
      named(t.name) &&
      Array.isArray(t.tools) &&
      t.tools.every(valid)
    )
      groups.push({ name: t.name, tools: t.tools })
    else return
  }
  if (standalone.length) groups.push({ name: 'Без группы', tools: standalone })
  const n = groups.reduce((sum, g) => sum + g.tools.length, 0)
  const label = groups.length === 1 ? groups[0].name : count(groups.length, 'группа', 'группы', 'групп')
  return {
    label: 'Доп. инструменты',
    preview: label + ' · ' + count(n, 'инструмент', 'инструмента', 'инструментов'),
    subtypes: ['Доп. инструменты'],
    describe: (format) => ({
      type: 'additional_tools',
      groups: groups.map((g) => ({
        name: g.name,
        tools: g.tools.map((t) => {
          const schema = t.parameters ?? t.input_schema ?? t.inputSchema ?? t.format
          return {
            name: t.name,
            description: typeof t.description === 'string' ? format(t.description) : undefined,
            schema: schema != null ? format(schema) : undefined,
          }
        }),
      })),
    }),
  }
}
