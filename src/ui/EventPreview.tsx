import type { EventPreview } from '../model'
import './eventPreview.css'

type Settings = Extract<EventPreview, { type: 'settings' }>

function SettingsTable({ rows, compare }: { rows: Settings['rows']; compare: boolean }) {
  return (
    <table className="settingsTable">
      <thead>
        <tr>
          <th>Параметр</th>
          {compare && <th>Было</th>}
          <th>{compare ? 'Стало' : 'Значение'}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row" title={r.key}>
              {r.name}
            </th>
            {compare && <td>{r.before ?? '—'}</td>}
            <td>{r.after ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function EventDetails({ info }: { info: Exclude<EventPreview, { type: 'review' }> }) {
  if (info.type === 'settings') {
    const changed = info.rows.filter((r) => r.changed)
    const stable = info.rows.filter((r) => !r.changed)
    return (
      <div className="eventDetails" data-help="settings">
        {info.initial || !changed.length ? (
          <>
            <strong>{info.initial ? 'Начальные настройки' : 'Без изменений'}</strong>
            <SettingsTable rows={info.rows} compare={false} />
          </>
        ) : (
          <>
            <SettingsTable rows={changed} compare />
            {!!stable.length && (
              <details>
                <summary>
                  Без изменений <span>{stable.length}</span>
                </summary>
                <SettingsTable rows={stable} compare={false} />
              </details>
            )}
          </>
        )}
      </div>
    )
  }
  if (info.type === 'environment')
    return (
      <div className="eventDetails" data-help="environment">
        <strong>{info.full ? 'Полный снимок' : 'Обновление окружения'}</strong>
        {info.sections.map((s) => (
          <details key={s.key} open={info.sections.length === 1}>
            <summary title={s.key}>{s.name}</summary>
            <pre>{s.value}</pre>
          </details>
        ))}
      </div>
    )
  return (
    <div className="eventDetails" data-help="environment">
      <strong>Дополнительные инструменты</strong>
      {info.groups.map((g, i) => (
        <details key={i} open={info.groups.length === 1}>
          <summary>
            {g.name} <span>{g.tools.length}</span>
          </summary>
          {g.tools.map((tool, j) => (
            <details key={j}>
              <summary>{tool.name}</summary>
              {tool.description && <p>{tool.description}</p>}
              {tool.schema && <pre>{tool.schema}</pre>}
              {!tool.description && !tool.schema && <p>Описание и схема не записаны.</p>}
            </details>
          ))}
        </details>
      ))}
    </div>
  )
}
