import { useEffect, useState, type ReactNode } from 'react'
import { Code } from './Code'
import { McpPreview, McpSection } from './McpPreview'
import { Preview } from './Preview'
import { CompactionInfo } from './Compaction'
import { EventDetails } from './EventPreview'
import { ChevronRight, X } from 'lucide-react'
import {
  DETAIL,
  defaultLayout,
  isToolKind,
  type Layout,
  type Entry,
  type Summary,
  type Usage,
  type Detail,
} from '../model'
import { call } from './bridge'
import { fields, cacheStats, fmt, full, ms, status } from './format'

export function Field({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  if (children == null || children === '') return null
  return (
    <div className="field" data-help={help}>
      <span>{label}</span>
      <div>{children}</div>
    </div>
  )
}
function Metrics({ tokens, basis }: { tokens?: Usage; basis?: string }) {
  if (!tokens)
    return (
      <Field label="Токены" help="usage">
        Нет данных
      </Field>
    )
  const { fresh, rate, ratio } = cacheStats(tokens)
  return (
    <>
      <Field label="Счётчик" help="counters">
        {basis}
      </Field>
      {(Object.keys(fields) as (keyof Usage)[]).map((k) =>
        tokens[k] != null ? (
          <Field key={k} label={fields[k]} help={k}>
            {fmt(tokens[k])}
          </Field>
        ) : null,
      )}
      {(tokens.input_tokens != null || tokens.cached_input_tokens != null) && (
        <>
          <Field label="Без кэша" help="uncached">
            {fmt(fresh)}
          </Field>
          <Field label="Cache hit" help="cache_rate">
            {rate}
          </Field>
          <Field label="Cache×" help="cache_ratio">
            {ratio}
          </Field>
        </>
      )}
    </>
  )
}
function Clock({ at }: { at?: number }) {
  const [unix, set] = useState(false)
  return at == null ? (
    <>—</>
  ) : (
    <button className="clock" title="Переключить формат времени" onClick={() => set(!unix)}>
      {unix ? at + ' ms' : full(at)}
    </button>
  )
}
const metaNames: Record<string, string> = {
  timestamp: 'Создана',
  cwd: 'Каталог',
  source: 'Среда',
  cli_version: 'Версия Codex',
  originator: 'Клиент',
  model_provider: 'Провайдер',
  parent_thread_id: 'Родитель',
  branch: 'Ветка Git',
  commit_hash: 'Коммит',
  history_mode: 'Формат',
}
export function SessionInfo({ data }: { data: Summary }) {
  return (
    <div className="info" data-help="session">
      <Field label="ID диалога" help="id">
        {data.id}
      </Field>
      <Field label="Хранилище" help="session">
        {data.archived ? 'Локальный архив' : 'Локальные сессии'}
      </Field>
      <Field label="Модели" help="model">
        {data.models.join(', ') || 'Нет данных'}
      </Field>
      <Field label="Первая запись" help="span">
        <Clock at={data.first} />
      </Field>
      <Field label="Последняя" help="span">
        <Clock at={data.last} />
      </Field>
      <Metrics tokens={data.tokens} basis={data.tokenBasis} />
      {Object.entries(data.meta).map(([k, v]) => (
        <Field key={k} label={metaNames[k] ?? k} help={k}>
          {v}
        </Field>
      ))}
    </div>
  )
}
interface Props {
  entry: Entry
  data: Summary
  handle: string
  preferredTab: string
  change: (name: string) => void
  select: (id: string) => void
}
// Assemble a complete value before rendering or copying it. Stop fetching pages
// when the user moves on to another event.
async function readChunks(handle: string, chunk: NonNullable<Detail['chunk']>, active: () => boolean) {
  const pieces = [chunk.text]
  let next = chunk.next
  while (next && active()) {
    const response = await call(DETAIL, { handle, key: next })
    if (response.state !== 'detail' || !response.detail.chunk?.text)
      throw Error('Не удалось прочитать продолжение.')
    pieces.push(response.detail.chunk.text)
    next = response.detail.chunk.next
  }
  if (active()) return pieces.join('')
}

async function readDetail(handle: string, key: string, active: () => boolean): Promise<Detail | undefined> {
  const reply = await call(DETAIL, { handle, key })
  if (reply.state !== 'detail') throw Error('Не удалось прочитать запись.')
  if (!reply.detail.chunk) return reply.detail
  const json = await readChunks(handle, reply.detail.chunk, active)
  if (json !== undefined) return JSON.parse(json)
}

export function Inspector({ entry: e, data, handle, select, preferredTab, change }: Props) {
  const [d, set] = useState<Detail>()
  const [err, error] = useState('')
  const rawOpen = e.record ? preferredTab !== 'Source' : preferredTab === 'Raw' && e.kind !== 'tool'
  const pendingRaw = !!d?.rawNext && rawOpen
  useEffect(() => {
    if (err || (d && !pendingRaw)) return
    let active = true
    async function read() {
      if (d) {
        const raw = await readChunks(handle, { text: d.raw, next: d.rawNext }, () => active)
        if (raw !== undefined) set({ ...d, raw, rawNext: undefined })
      } else {
        const detail = await readDetail(handle, e.key, () => active)
        if (active) set(detail)
      }
    }
    read().catch((ex) => {
      if (active) error(ex.message)
    })
    return () => {
      active = false
    }
  }, [handle, e.key, d, pendingRaw, err])
  const progress = err ? (
    <button className="link" onClick={() => error('')}>
      {err} Повторить
    </button>
  ) : (
    <p>Читаю запись…</p>
  )
  if (e.record) {
    const source = preferredTab === 'Source'
    return (
      <>
        <nav className="tabs" aria-label="Детали записи">
          {['Raw', 'Source'].map((name) => (
            <button
              key={name}
              data-help={name.toLowerCase()}
              aria-pressed={name === (source ? 'Source' : 'Raw')}
              onClick={() => change(name)}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className="info" key={preferredTab} data-help={source ? 'source' : 'raw'}>
          {d && !pendingRaw ? <Code text={source ? d.source.join('\n') : d.raw} /> : progress}
        </div>
      </>
    )
  }
  const tool = isToolKind(e.kind)
  const mcp = e.kind === 'mcp'
  const turn = data.turns.find((t) => t.number === e.turn)
  const parent = e.parent && data.events.find((a) => a.call === e.parent)
  const sections: Record<string, string | undefined> = tool
    ? {
        Preview: mcp || d?.parts?.length ? e.preview : undefined,
        Payload: d?.payload,
        Result: d?.result,
        Schema: d?.schema,
      }
    : { Preview: d?.preview, Raw: d?.raw, Source: d?.source.join('\n') }
  // Put the schema before the call so the response (or a lone request)
  // stays readable in full. Source is metadata, not another text field.
  const summaryFields = ['Preview', 'Schema', 'Payload', 'Result'].filter((k) => sections[k] !== undefined)
  const tabs = [
    ...(!mcp ? ['Summary'] : []),
    ...Object.keys(sections).filter((k) => sections[k] !== undefined),
    ...(tool && (e.at != null || e.duration != null || e.start != null || e.end != null) ? ['Timing'] : []),
    ...(mcp ? ['Summary', 'Raw'] : []),
  ]
  const tab = tabs.includes(preferredTab) ? preferredTab : tabs[0]
  const timing = (
    <>
      <Field label="Запись" help="timestamp">
        <Clock at={e.at} />
      </Field>
      {e.start != null && (
        <Field label="Начало" help="timestamp">
          <Clock at={e.start} />
        </Field>
      )}
      {e.end != null && (
        <Field label="Окончание" help="timestamp">
          <Clock at={e.end} />
        </Field>
      )}
      {(tool || e.duration != null) && (
        <Field label="Длительность" help={e.basis === 'interval' ? 'interval' : 'timing'}>
          {ms(e.duration)}
          {e.basis === 'interval' ? ' · по меткам' : e.basis === 'recorded' ? ' · записано' : ''}
        </Field>
      )}
      {e.ttft != null && (
        <Field label="Первый токен" help="ttft">
          {ms(e.ttft)}
        </Field>
      )}
    </>
  )
  return (
    <>
      <nav className={mcp ? 'tabs mcpTabs' : 'tabs'} aria-label="Детали события">
        {tabs.map((name) => (
          <button
            key={name}
            data-help={name.toLowerCase()}
            aria-pressed={tab === name}
            onClick={() => change(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <div className="info" key={tab} data-help={tab === 'Summary' ? e.kind : tab.toLowerCase()}>
        {e.compaction && (tab === 'Summary' || tab === 'Preview') && <CompactionInfo data={e.compaction} />}
        {tab === 'Summary' ? (
          <>
            <Field label="Событие" help={e.kind}>
              {e.label}
            </Field>
            <Field label="Ход" help="turn">
              {turn?.id ?? e.turn}
            </Field>
            {e.mentions && (
              <>
                <Field label="Вложения" help="attachments">
                  {e.mentions.join(', ')}
                </Field>
                <Field label="Шаблон" help="attachments">
                  Files mentioned by the user
                </Field>
                <Field label="Запрос" help="user">
                  {d?.request}
                </Field>
              </>
            )}
            <Field label="Модель" help="model">
              {e.model}
            </Field>
            {e.kind !== 'review' && (
              <Field label="Усилие" help="effort">
                {turn?.effort}
              </Field>
            )}
            {tool && (
              <Field label="ID вызова" help="call_id">
                {e.call ?? '—'}
              </Field>
            )}
            {e.parent && (
              <Field label="Родитель" help="subcalls">
                {parent ? (
                  <button className="link" onClick={() => select(parent.key)}>
                    {parent.label}
                    <ChevronRight size={13} />
                  </button>
                ) : (
                  e.parent
                )}
              </Field>
            )}
            {(tool || e.status) && (
              <Field label="Статус" help="status">
                {status(e.status)}
              </Field>
            )}
            <Field label="Код выхода" help="exit_code">
              {e.exit}
            </Field>
            {timing}
            {e.contentTokens != null && (
              <Field label="Токены текста" help="usage">
                {fmt(e.contentTokens)}
              </Field>
            )}
            {(e.kind === 'usage' || e.tokens) && <Metrics tokens={e.tokens} basis={e.tokenBasis} />}
            {e.kind === 'turn' && turn && <Metrics tokens={turn.tokens} basis={turn.tokenBasis} />}
            {!tool && e.kind === 'system' && <SessionInfo data={data} />}
            {!d && progress}
            {summaryFields.map((k, i) => {
              const text = k === 'Preview' ? (d?.request ?? sections[k]) : sections[k]
              const compact = i < summaryFields.length - 1
              return (
                <section key={k} data-help={k.toLowerCase()}>
                  <button className="sectionTitle" onClick={() => change(k)}>
                    {k}
                    <ChevronRight size={14} />
                  </button>
                  {!(e.mentions && k === 'Preview') && (
                    <pre className={compact ? 'excerpt' : undefined}>
                      {(compact ? text?.slice(0, 640) : text) || 'Пустая строка'}
                    </pre>
                  )}
                </section>
              )
            })}
            {sections.Source && (
              <section data-help="source">
                <button className="sectionTitle" onClick={() => change('Source')}>
                  Source
                  <ChevronRight size={14} />
                </button>
                <pre>{sections.Source}</pre>
              </section>
            )}
            {tool && d && (
              <>
                <small>
                  {d.schema === undefined ? 'Схема не записана. ' : ''}
                  {d.result === undefined ? 'Результат не записан.' : ''}
                </small>
                <div className="origin" data-help="source">
                  {d.source.join('\n')}
                </div>
              </>
            )}
          </>
        ) : tab === 'Timing' ? (
          timing
        ) : !d || pendingRaw ? (
          progress
        ) : tab === 'Raw' ? (
          <Code text={d.raw} />
        ) : d.mcp && tab === 'Preview' ? (
          <McpPreview detail={d} handle={handle} entry={e} />
        ) : d.mcp && (tab === 'Payload' || tab === 'Result') ? (
          <McpSection detail={d} field={tab === 'Payload' ? 'payload' : 'result'} />
        ) : tab === 'Preview' && d.structured ? (
          d.structured.type === 'review' ? (
            <div data-help="review">
              <Field label="Модель проверки" help="review">
                {e.model}
              </Field>
              <Field label="Родительский ход" help="turn">
                {turn ? 'Ход ' + turn.number + ' · ' + d.structured.parent : d.structured.parent}
              </Field>
              <Field label="ID ответа" help="review">
                {d.structured.response}
              </Field>
              <Field label="Ошибка обработки" help="review">
                {d.structured.error}
              </Field>
              <section>
                <strong>Токены проверки</strong>
                <Metrics tokens={e.tokens} />
              </section>
            </div>
          ) : (
            <EventDetails info={d.structured} />
          )
        ) : tab === 'Preview' && tool && d.parts ? (
          <>
            <Preview detail={d} handle={handle} eventKey={e.key} autoLoadLocal />
            <small>В журнале сохранён путь. Файл на диске мог измениться с момента вызова.</small>
          </>
        ) : tab === 'Preview' && ['user', 'assistant', 'reasoning', 'compaction'].includes(e.kind) ? (
          <Code text={d.preview ?? ''}>
            <Preview detail={d} handle={handle} eventKey={e.key} names={e.mentions} />
          </Code>
        ) : (
          <Code text={sections[tab] ?? ''} />
        )}
      </div>
    </>
  )
}
export function Pane({
  layout,
  resize,
  children,
  title,
  help,
  close,
}: {
  layout: Layout
  resize: (patch: Partial<Layout>) => void
  children: ReactNode
  title: string
  help: string
  close: () => void
}) {
  const [drag, setDrag] = useState<Partial<Layout>>()
  const { width, height } = { ...layout, ...drag }
  return (
    <aside style={{ '--wide': width + 'px', '--high': height + 'px' } as React.CSSProperties}>
      <div
        className="grip"
        role="separator"
        aria-label="Размер инспектора"
        onDoubleClick={() =>
          resize(innerWidth >= 850 ? { width: defaultLayout.width } : { height: defaultLayout.height })
        }
        onPointerDown={(ev) => ev.currentTarget.setPointerCapture(ev.pointerId)}
        onPointerMove={(ev) => {
          if (!ev.currentTarget.hasPointerCapture(ev.pointerId)) return
          if (innerWidth >= 850)
            setDrag({ width: Math.round(Math.max(300, Math.min(innerWidth * 0.6, innerWidth - ev.clientX))) })
          else setDrag({ height: Math.round(Math.max(160, innerHeight - ev.clientY)) })
        }}
        onPointerUp={() => {
          if (drag) resize(drag)
          setDrag(undefined)
        }}
        onLostPointerCapture={() => setDrag(undefined)}
      />
      <header data-help={help}>
        <strong>{title}</strong>
        <button onClick={close} aria-label="Закрыть детали">
          <X size={16} />
        </button>
      </header>
      {children}
    </aside>
  )
}
