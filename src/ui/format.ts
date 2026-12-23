import { isToolKind, type Entry, type Kind, type Usage } from '../model'

const clock = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const time = (t?: number) => (t == null ? '—' : clock.format(t))
export const full = (t?: number) =>
  t == null
    ? '—'
    : new Date(t).toLocaleDateString('ru') + ' ' + time(t) + '.' + String(t % 1000).padStart(3, '0')
export const fmt = (value?: number) => (value == null ? '—' : value.toLocaleString('ru'))
export const bytes = (n: number) =>
  n < 1024
    ? fmt(n) + ' Б'
    : n < 1024 ** 2
      ? fmt(+(n / 1024).toFixed(1)) + ' КБ'
      : fmt(+(n / 1024 ** 2).toFixed(1)) + ' МБ'
export function ms(v?: number) {
  if (v == null) return '—'
  if (v === 0) return '0 мс'
  if (v < 1) return '<1 мс'
  if (v < 1000) return Math.round(v) + ' мс'
  if (v < 60000) return fmt(+(v / 1000).toFixed(2)) + ' с'
  if (v >= 3600000) return Math.floor(v / 3600000) + ' ч ' + Math.floor((v / 60000) % 60) + ' мин'
  return Math.floor(v / 60000) + ' мин ' + Math.floor((v / 1000) % 60) + ' с'
}
export const status = (value?: string) =>
  (
    ({
      completed: 'Выполнено',
      success: 'Успех',
      succeeded: 'Успех',
      failed: 'Ошибка',
      aborted: 'Прервано',
      error: 'Ошибка',
      result: 'Есть ответ',
      cancelled: 'Отменено',
      in_progress: 'В процессе',
      running: 'В процессе',
    }) as Record<string, string>
  )[value?.toLowerCase() ?? ''] ??
  value ??
  'Нет данных'
export const failed = (e: Entry) => e.kind === 'error' || /error|fail/i.test(e.status ?? '')
export const success = (e: Entry) => /^(completed|succeeded|success)$/i.test(e.status ?? '')
export const fields: Record<keyof Usage, string> = {
  input_tokens: 'Входные',
  cached_input_tokens: 'Из кэша',
  cache_write_input_tokens: 'Запись в кэш',
  output_tokens: 'Выходные',
  reasoning_output_tokens: 'Рассуждение',
  total_tokens: 'Всего токенов',
}
export const labels: Record<Kind, string> = {
  turn: 'Ход',
  user: 'Пользователь',
  assistant: 'Ассистент',
  reasoning: 'Рассуждение',
  context: 'Контекст',
  tool: 'Инструмент',
  mcp: 'MCP',
  review: 'Автопроверка',
  settings: 'Настройки',
  environment: 'Окружение',
  error: 'Ошибка',
  usage: 'Токены',
  system: 'Система',
  compaction: 'Сжатие',
  other: 'Событие',
  agent: 'Субагент',
}
export function matches(e: Entry, q: string, record = e.record) {
  return q
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((term) => {
      const [field, value] = term.split(':')
      if (record && /^#\d+$/.test(term)) return String(record.line) === term.slice(1)
      if (value) {
        if (field === 'tool') return isToolKind(e.kind) && e.label.toLowerCase().includes(value)
        if (field === 'turn') return String(e.turn) === value
        if (field === 'type')
          return e.kind === value || record?.type.toLowerCase().split(' / ').includes(value)
        if (field === 'model') return e.model?.toLowerCase().includes(value)
        if (field === 'status') return value === 'error' ? failed(e) : e.status?.toLowerCase() === value
        if (field === 'duration') {
          const d = /^([<>])([\d.]+)(ms|s|m)$/.exec(value)
          if (!d || e.duration === undefined) return false
          const target = Number(d[2]) * (d[3] === 's' ? 1000 : d[3] === 'm' ? 60000 : 1)
          return d[1] === '>' ? e.duration > target : e.duration < target
        }
      }
      return [
        e.label,
        record?.type,
        e.preview,
        e.searchPreview,
        ...(e.subtypes ?? []),
        ...(e.mentions ?? []),
        e.call,
        e.kind,
        labels[e.kind],
        e.model,
        e.status,
      ]
        .join(' ')
        .toLowerCase()
        .includes(term)
    })
}

export function compactTokens(n?: number) {
  if (n == null) return '—'
  if (n < 1000) return String(n)
  if (n < 999500) return +(n / 1000).toFixed(n < 10000 ? 1 : 0) + 'K'
  if (n < 999950000) return (n / 1e6).toFixed(1) + 'M'
  return (n / 1e9).toFixed(1) + 'B'
}

export function cacheStats({ input_tokens: input, cached_input_tokens: cached }: Usage) {
  if (input == null || cached == null || cached > input || cached < 0)
    return { fresh: undefined, rate: '—', ratio: '—' }
  const fresh = input - cached
  return {
    fresh,
    rate: input ? ((100 * cached) / input).toFixed(1) + '%' : '—',
    ratio: fresh ? (cached / fresh).toFixed(1) + '×' : '—',
  }
}
