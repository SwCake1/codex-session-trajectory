import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Preview } from './Preview'
import { CompactionInfo } from './Compaction'
import { EventDetails } from './EventPreview'
import { ChevronRight, Copy, Check, X, CodeXml } from 'lucide-react'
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
async function copyBlock(block: HTMLElement, fullText?: string) {
  const selection = window.getSelection()
  const partial =
    selection &&
    !selection.isCollapsed &&
    block.contains(selection.anchorNode) &&
    block.contains(selection.focusNode)
  const value = partial ? selection.toString() : (fullText ?? block.textContent ?? '')
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    // Embedded viewers may deny Clipboard API access but allow a native copy.
    if (!selection || !block.isConnected) return false
    const source = document.createElement('pre')
    if (!partial) {
      source.style.position = 'fixed'
      source.style.left = '-10000px'
      source.textContent = value
      document.body.append(source)
      selection.selectAllChildren(source)
    }
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      if (!partial) {
        selection.removeAllRanges()
        source.remove()
      }
    }
  }
}
function Code({ text, children }: { text: string; children?: ReactNode }) {
  const block = useRef<HTMLDivElement>(null)
  const [source, showSource] = useState(false)
  const [copy, set] = useState('')
  let shown = text
  if (!children && /^[\s]*[\[{]/.test(text)) {
    try {
      shown = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* keep incomplete or plain text */
    }
  }
  return (
    <div className={children ? 'previewBlock' : 'code'}>
      <div className={children ? 'previewActions' : undefined}>
        {children && (
          <button
            aria-label="Исходный текст"
            aria-pressed={source}
            title={source ? 'Показать Markdown' : 'Исходный текст'}
            onClick={() => showSource(!source)}
          >
            <CodeXml size={16} />
          </button>
        )}
        <button
          title="Скопировать выделенный текст или весь блок"
          aria-label="Скопировать"
          onMouseDown={(event) => event.preventDefault()}
          onClick={async () => {
            if (!block.current) return
            set(
              (await copyBlock(block.current, shown))
                ? 'ok'
                : /Mac/.test(navigator.platform)
                  ? 'Нажмите ⌘C'
                  : 'Нажмите Ctrl+C',
            )
            setTimeout(() => set(''), 1800)
          }}
        >
          {copy === 'ok' ? <Check size={14} /> : copy || <Copy size={14} />}
        </button>
      </div>
      <div ref={block}>
        {children ? (
          source ? (
            <pre>{text}</pre>
          ) : (
            children
          )
        ) : (
          <pre>
            {shown.split('\n').map((line, i) => {
              const m = /^(\s*)"([\w.-]+)"(\s*:\s*)(.*)$/.exec(line)
              return (
                <span key={i}>
                  {i > 0 && '\n'}
                  {m ? (
                    <span data-help={m[2]}>
                      {m[1]}
                      <b>"{m[2]}"</b>
                      {m[3]}
                      <span>{m[4]}</span>
                    </span>
                  ) : (
                    line
                  )}
                </span>
              )
            })}
          </pre>
        )}
      </div>
    </div>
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
export function Inspector({ entry: e, data, handle, select, preferredTab, change }: Props) {
  const [d, set] = useState<Detail>()
  const [err, error] = useState('')
  const [retry, again] = useState(0)
  useEffect(() => {
    let active = true
    call(DETAIL, { handle, key: e.key })
      .then((reply) => {
        if (active && reply.state === 'detail') set(reply.detail)
      })
      .catch((ex) => {
        if (active) error(ex.message)
      })
    return () => {
      active = false
    }
  }, [handle, e.key, retry])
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
          {err ? (
            <button
              className="link"
              onClick={() => {
                error('')
                again(retry + 1)
              }}
            >
              {err} Повторить
            </button>
          ) : d ? (
            <Code text={source ? d.source.join('\n') : d.raw} />
          ) : (
            <p>Читаю запись…</p>
          )}
        </div>
      </>
    )
  }
  const tool = isToolKind(e.kind)
  const turn = data.turns.find((t) => t.number === e.turn)
  const parent = e.parent && data.events.find((a) => a.call === e.parent)
  const sections: Record<string, string | undefined> = tool
    ? {
        Preview: d?.parts?.length ? e.preview : undefined,
        Payload: d?.payload,
        Result: d?.result,
        Schema: d?.schema,
      }
    : { Preview: d?.preview, Raw: d?.raw, Source: d?.source.join('\n') }
  const tabs = [
    'Summary',
    ...Object.keys(sections).filter((k) => sections[k] !== undefined),
    ...(tool && (e.at != null || e.duration != null || e.start != null || e.end != null) ? ['Timing'] : []),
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
      <nav className="tabs" aria-label="Детали события">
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
            {err ? (
              <button
                className="link"
                onClick={() => {
                  again(retry + 1)
                  error('')
                }}
              >
                {err} Повторить
              </button>
            ) : !d ? (
              <p>Читаю запись…</p>
            ) : null}
            {Object.entries(sections)
              .filter(([k, v]) => k !== 'Raw' && v !== undefined)
              .map(([k, v]) => (
                <section key={k} data-help={k.toLowerCase()}>
                  <button className="sectionTitle" onClick={() => change(k)}>
                    {k}
                    <ChevronRight size={14} />
                  </button>
                  {!(e.mentions && k === 'Preview') && (
                    <pre className="excerpt">{v?.slice(0, 640) || 'Пустая строка'}</pre>
                  )}
                </section>
              ))}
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
        ) : tab === 'Preview' && d?.structured ? (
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
        ) : tab === 'Preview' && tool && d?.parts ? (
          <>
            <Preview detail={d} handle={handle} eventKey={e.key} autoLoadLocal />
            <small>В журнале сохранён путь. Файл на диске мог измениться с момента вызова.</small>
          </>
        ) : tab === 'Preview' && d && ['user', 'assistant', 'reasoning', 'compaction'].includes(e.kind) ? (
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
