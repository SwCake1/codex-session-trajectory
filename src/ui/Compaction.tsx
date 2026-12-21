import type { Compaction, RequestInput } from '../model'
import { cacheStats, compactTokens, fmt } from './format'

function difference(c: Compaction) {
  const from = c.before?.input_tokens
  const to = c.after?.input_tokens
  if (!from || to == null) return
  const percent = Math.round(((to - from) * 1000) / from) / 10
  return (percent > 0 ? '+' : percent < 0 ? '−' : '') + fmt(Math.abs(percent)) + '%'
}

export function CompactionRow({ data }: { data: Compaction }) {
  const before = data.before?.input_tokens
  const after = data.after?.input_tokens
  const delta = difference(data)
  return (
    <span className="compactRow">
      <span className="compactLabel">
        Сжатие<span> контекста</span>
        {data.window != null && ' №' + data.window}
      </span>
      <span className="compactRule" />
      {(before != null || after != null) && (
        <span
          className="compactValues"
          title={'Входящие токены соседних запросов · ' + fmt(before) + ' → ' + fmt(after)}
        >
          {compactTokens(before)} → {compactTokens(after)}
          {delta && <span className="delta">{delta}</span>}
        </span>
      )}
    </span>
  )
}

export function CompactionInfo({ data }: { data: Compaction }) {
  const { before, after } = data
  const delta = difference(data)
  const rate = (request?: RequestInput) => (request ? cacheStats(request).rate : '—')
  const turns = before?.turn !== after?.turn
  return (
    <div className="compactInfo" data-help="compaction">
      <div className="compactHeading">
        <strong>{data.window != null ? 'Окно №' + data.window : 'Сжатие контекста'}</strong>
        {data.items != null && (
          <span title="Количество элементов replacement_history">
            Элементов в истории · {fmt(data.items)}
          </span>
        )}
      </div>
      <table aria-label="Ближайшие запросы до и после сжатия">
        <thead>
          <tr>
            <th>Запрос</th>
            <th>До{turns && before?.turn ? ' · ход ' + before.turn : ''}</th>
            <th>После{turns && after?.turn ? ' · ход ' + after.turn : ''}</th>
          </tr>
        </thead>
        <tbody>
          <tr data-help="input_tokens">
            <th>Входящие</th>
            <td>{fmt(before?.input_tokens)}</td>
            <td>{fmt(after?.input_tokens)}</td>
          </tr>
          <tr data-help="cached_input_tokens">
            <th>Из кэша</th>
            <td>{fmt(before?.cached_input_tokens)}</td>
            <td>{fmt(after?.cached_input_tokens)}</td>
          </tr>
          <tr data-help="cache_rate">
            <th>Cache hit</th>
            <td>{rate(before)}</td>
            <td>{rate(after)}</td>
          </tr>
        </tbody>
      </table>
      <p>
        {delta
          ? 'Изменение входящих токенов между запросами ' + delta + '. На него влияет и содержимое запросов.'
          : 'Для сравнения нужны входящие токены обоих запросов. Прочерк означает, что данных нет.'}
      </p>
    </div>
  )
}
