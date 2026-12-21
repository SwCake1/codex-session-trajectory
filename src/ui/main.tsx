import './base.css'
import { flushSync } from 'react-dom'
import { Updates, type View } from './updates'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  Activity,
  AlertCircle,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleDashed,
  Clock3,
  Coins,
  Compass,
  CornerDownRight,
  FileText,
  FolderArchive,
  Info,
  Layers,
  LoaderCircle,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  SquareTerminal,
  UserRound,
  Workflow,
  X,
  XCircle,
} from 'lucide-react'
import {
  PAGE,
  READ,
  SAVE_LAYOUT,
  defaultLayout,
  type Layout,
  type Entry,
  type Reply,
  type Turn,
} from '../model'
import { start, call } from './bridge'
import { Help, modifier } from './help'
import { time, fmt, labels, ms, matches, failed, success, status } from './format'
import { Inspector, Pane, SessionInfo } from './Inspector'
import { projectTime, Timeline } from './Timeline'
import styles from './panel.module.css'

const icons = {
  tool: SquareTerminal,
  user: UserRound,
  assistant: Sparkles,
  usage: Coins,
  reasoning: Compass,
  context: Info,
  turn: Activity,
  agent: Workflow,
  other: FileText,
  error: AlertCircle,
  system: Settings2,
  compaction: FolderArchive,
}
type Loaded = Extract<Reply, { state: 'session' }>
function Empty({ message, onLoad }: { message: string; onLoad: (value: Loaded) => void }) {
  const [id, set] = useState('')
  const [err, error] = useState('')
  const [busy, wait] = useState(false)
  async function open() {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id.trim()))
      return error('Введите полный UUID диалога.')
    if (busy) return
    wait(true)
    error('')
    try {
      const r = await call(READ, { id: id.trim() })
      if (r.state === 'session') onLoad(r)
    } catch (ex) {
      error((ex as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="empty" data-help="session">
      <FolderArchive size={26} />
      <h2>История недоступна</h2>
      <p>{message}</p>
      <div className="openById">
        <label htmlFor="sessionId">ID локального диалога</label>
        <div>
          <input
            id="sessionId"
            value={id}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') open()
            }}
            required
            placeholder="Полный UUID"
            data-help="id"
          />
          <button disabled={busy} onClick={open}>
            Открыть
          </button>
        </div>
      </div>
      {err && <p role="alert">{err}</p>}
      <small>Поиск ограничен локальными журналами. Плагин не загружает диалоги из облака.</small>
    </div>
  )
}
function EventRow({ e, selected, choose }: { e: Entry; selected: boolean; choose: () => void }) {
  const Icon = icons[e.kind],
    tool = e.kind === 'tool'
  const Status = failed(e) ? XCircle : success(e) ? CheckCircle2 : CircleDashed
  const showLabel = !['user', 'assistant'].includes(e.kind) || !e.preview
  return (
    <button
      className={'event ' + e.kind + (e.parent ? ' child' : '')}
      data-help={e.kind}
      data-key={e.key}
      aria-pressed={selected}
      onClick={choose}
    >
      <time data-help="timestamp">{time(e.at)}</time>
      {e.parent && <CornerDownRight size={12} data-help="subcalls" />}
      <i>
        <Icon size={14} />
      </i>
      {showLabel && <span className="label">{e.label}</span>}
      {e.preview && (
        <span className="preview" data-help={e.kind}>
          {e.preview}
        </span>
      )}
      {tool && (
        <span
          className={'state ' + (failed(e) ? 'bad' : success(e) ? 'ok' : '')}
          data-help="status"
          title={status(e.status)}
          aria-label={status(e.status)}
        >
          <Status size={14} />
        </span>
      )}
      {(tool || e.duration != null) && (
        <span className="elapsed" data-help={e.basis === 'interval' ? 'interval' : 'timing'}>
          {ms(e.duration)}
        </span>
      )}
    </button>
  )
}
type Row = {
  key: string
  event?: Entry
  turn?: Turn
  closed?: boolean
  count?: number
  tools?: number
  prompt?: string
}
function Explorer({ initial, restore }: { initial: Loaded; restore?: View }) {
  const [snapshot, set] = useState(initial)
  const { data, handle, before, count } = snapshot
  const [busy, wait] = useState(false),
    [error, notify] = useState('')
  const [layout, setLayout] = useState(initial.layout ?? defaultLayout)
  function resize(patch: Partial<Layout>) {
    setLayout((old) => ({ ...old, ...patch }))
    call(SAVE_LAYOUT, patch).catch((ex) => notify(ex.message))
  }
  const [timed, duration] = useState(restore?.timed ?? true)
  const [preferredTab, changeTab] = useState(restore?.preferredTab ?? 'Summary')
  const [selected, pick] = useState(restore?.selected)
  const [q, search] = useState(restore?.q ?? '')
  const [range, filter] = useState(restore?.range)
  const [folded, fold] = useState(restore?.folded ?? new Set<number>())
  const [calls, hideCalls] = useState(restore?.calls ?? false),
    [sub, hideSub] = useState(restore?.sub ?? false)
  const [jump, go] = useState<string>()
  const scroller = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null)
  const scrollBefore = useRef<{ key: string; offset: number }>()
  const spans = useMemo(() => projectTime(data.events, timed), [data.events, timed])
  const chosen = data.events.find((e) => e.key === selected)
  const groups = useMemo(() => {
    const turns = new Map<number, Entry[]>()
    for (const e of data.events) {
      if (!e.turn) continue
      if (!turns.has(e.turn)) turns.set(e.turn, [])
      turns.get(e.turn)!.push(e)
    }
    return turns
  }, [data.events])
  const collapsed = groups.size > 0 && Array.from(groups.keys()).every((k) => folded.has(k))
  const filtering = Boolean(range || q.trim())
  const rows = useMemo(() => {
    const inRange =
      range && new Set(spans.filter((s) => s.left <= range[1] && s.right >= range[0]).map((s) => s.e.key))
    const result: Row[] = []
    const added = new Set<number>()
    for (const e of data.events) {
      if ((inRange && !inRange.has(e.key)) || (q.trim() && !matches(e, q))) continue
      if (e.turn) {
        const group = groups.get(e.turn)!
        const closed = !filtering && folded.has(e.turn)
        if (!added.has(e.turn)) {
          added.add(e.turn)
          result.push({
            key: 't' + e.turn,
            turn: data.turns[e.turn - 1],
            closed,
            count: group.length,
            tools: group.filter((v) => v.kind === 'tool').length,
            prompt: group.find((v) => v.kind === 'user')?.preview,
          })
        }
        if (closed) continue
      }
      if (!filtering && e.kind === 'tool' && (calls || (sub && e.parent))) continue
      result.push({ key: e.key, event: e })
    }
    return result
  }, [q, range, spans, groups, folded, filtering, calls, sub, data])
  const virtual = useVirtualizer({
    count: rows.length,
    initialOffset: restore?.scroll ?? 0,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i]?.turn ? 39 : 36),
    getItemKey: (i) => rows[i].key,
    overscan: 10,
  })
  // Reflowing from a side inspector to a bottom inspector changes the
  // visible list height. Keep the selection on screen on resize only.
  useEffect(() => {
    const el = scroller.current
    if (!el || !selected || selected === 'session') return
    const idx = rows.findIndex((r) => r.key === selected)
    if (idx < 0) return
    const observer = new ResizeObserver(() => {
      const pos = virtual.getOffsetForIndex(idx, 'center')
      const row = el.querySelector<HTMLElement>('[data-key="' + selected + '"]')
      const bounds = row?.getBoundingClientRect(),
        viewport = el.getBoundingClientRect()
      if (bounds && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom) return
      if (pos && el.clientHeight > 0) el.scrollTop = pos[0]
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [selected, rows, virtual])
  const tools = data.events.filter((e) => e.kind === 'tool')
  const available = tools.some((e) => e.parent)
  const focus = (id: string) => {
    const e = data.events.find((v) => v.key === id)
    if (!e) return
    if (!rows.some((r) => r.key === id)) {
      search('')
      filter(undefined)
      fold((old) => {
        const next = new Set(old)
        if (e.turn) next.delete(e.turn)
        return next
      })
      if (e.kind === 'tool') {
        hideCalls(false)
        if (e.parent) hideSub(false)
      }
    }
    pick(id)
    go(id)
  }
  useEffect(() => {
    if (!jump) return
    const i = rows.findIndex((r) => r.key === jump)
    if (i !== -1) virtual.scrollToIndex(i, { align: 'center' })
    go(undefined)
  }, [rows, jump])
  useEffect(() => {
    if (before > 0) virtual.scrollToIndex(rows.length - 1, { align: 'end' })
  }, [])
  useEffect(() => {
    const pos = scrollBefore.current
    if (!pos) return
    const i = rows.findIndex((r) => r.key === pos.key)
    if (i >= 0) virtual.scrollToOffset((virtual.getOffsetForIndex(i, 'start')?.[0] ?? 0) + pos.offset)
    scrollBefore.current = undefined
  }, [snapshot])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (q) search('')
        else if (range) filter(undefined)
        else pick(undefined)
      }
      if (e.key === '/' && e.target !== input.current) {
        e.preventDefault()
        input.current?.focus()
      }
      if (e.target === input.current || (e.target as Element)?.closest('aside,.popover')) return
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const dir = e.key === 'ArrowUp' ? -1 : 1
        let idx = rows.findIndex((r) => r.event?.key === selected)
        if (idx === -1 && dir === -1) idx = rows.length
        for (let i = idx + dir; i >= 0 && i < rows.length; i += dir)
          if (rows[i].event) {
            e.preventDefault()
            focus(rows[i].key)
            break
          }
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const update = async (earlier = false) => {
    if (busy) return
    wait(true)
    notify('')
    try {
      const r = earlier
        ? await call(PAGE, { handle, before })
        : await call(READ, { id: data.id, previous: handle })
      const top = virtual.getVirtualItemForOffset(scroller.current?.scrollTop ?? 0)
      if (top)
        scrollBefore.current = {
          key: rows[top.index].key,
          offset: (scroller.current?.scrollTop ?? 0) - top.start,
        }
      if (r.state === 'page')
        set({ ...snapshot, before: r.before, data: { ...data, events: [...r.events, ...data.events] } })
      if (r.state === 'session') {
        set(r)
        const current = r.data.events.find((e) => e.key === selected)
        if (
          selected !== 'session' &&
          (!current ||
            current.at !== chosen?.at ||
            current.label !== chosen?.label ||
            current.call !== chosen?.call)
        )
          pick(undefined)
      }
      filter(undefined)
    } catch (ex) {
      notify((ex as Error).message)
    } finally {
      wait(false)
    }
  }
  const flip = (n: number) =>
    fold((old) => {
      const set = new Set(old)
      if (set.has(n)) set.delete(n)
      else set.add(n)
      return set
    })
  const toggles = [
    {
      name: 'Turns',
      on: collapsed,
      act: () => fold(collapsed ? new Set() : new Set(groups.keys())),
      no: !groups.size,
    },
    { name: 'Calls', on: calls, act: () => hideCalls(!calls), no: !tools.length },
    { name: 'Subcalls', on: sub, act: () => hideSub(!sub), no: !available || calls },
  ]
  const numbers = rows.filter((r) => r.event).length
  return (
    <>
      <header className="top">
        <button
          className="identity"
          data-help="session"
          title={data.id}
          aria-pressed={selected === 'session'}
          onClick={() => pick(selected === 'session' ? undefined : 'session')}
        >
          <Layers size={16} />
          <strong>Сессия</strong>
          <code>{data.id.slice(0, 8)}</code>
          <ChevronDown size={13} />
        </button>
        <span className="modelName" data-help="model" title={data.models.join(', ')}>
          {data.models.at(-1) ?? 'Модель неизвестна'}
        </span>
        <button
          aria-label="Обновить"
          title="Обновить"
          data-help="refresh"
          disabled={busy}
          onClick={() => update()}
        >
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
        </button>
        <button
          className="guide"
          data-help="help"
          data-guide
          title={modifier + ' + клик · Как читать сессию'}
          aria-label="Как читать сессию"
        >
          <BookOpen size={15} />
          <span>{modifier} + клик</span>
        </button>
      </header>
      <Updates
        busy={busy}
        view={() => ({
          snapshot,
          preferredTab,
          timed,
          selected,
          q,
          range,
          folded,
          calls,
          sub,
          scroll: scroller.current?.scrollTop ?? 0,
        })}
      />
      <div className="stats">
        <span data-help="turn">
          Ходы <b>{data.turns.length}</b>
        </span>
        <span data-help="calls">
          {before ? 'Вызовы на экране' : 'Вызовы'} <b>{tools.length}</b>
        </span>
        <span data-help="usage">
          Токены <b>{fmt(data.tokens?.total_tokens)}</b>
        </span>
        {data.first != null && data.last != null && (
          <span data-help="span">
            {time(data.first)} – {time(data.last)}
          </span>
        )}
      </div>
      <div className="toolbar">
        <div className="controls">
          <button
            aria-pressed={timed}
            onClick={() => {
              duration(!timed)
              filter(undefined)
            }}
            data-help="duration"
            title={timed ? 'Равная ширина операций' : 'Реальная длительность'}
          >
            <Clock3 size={14} />
            Duration
          </button>
          {toggles.map((t) => (
            <button
              key={t.name}
              title={t.no ? 'Нет доступных групп' : (t.on ? 'Развернуть ' : 'Свернуть ') + t.name}
              data-help={t.name.toLowerCase()}
              aria-pressed={t.on}
              aria-disabled={t.no || filtering}
              onClick={() => {
                if (!t.no && !filtering) t.act()
              }}
            >
              {t.on ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
              {t.name}
            </button>
          ))}
        </div>
        <label className="search" data-help="search">
          <Search size={14} />
          <input
            ref={input}
            type="search"
            placeholder="Поиск"
            value={q}
            onChange={(e) => search(e.target.value)}
            aria-label="Поиск событий"
          />
          {filtering ? <span>{numbers}</span> : <kbd>/</kbd>}
        </label>
      </div>
      <Timeline spans={spans} range={range} filter={filter} select={focus} selected={selected} />
      {!!before && (
        <button className="earlier" disabled={busy} onClick={() => update(true)}>
          <ArrowUp size={13} />
          Загрузить ещё · доступны {count - before} из {count} событий
        </button>
      )}
      {filtering && (
        <button
          className="earlier"
          onClick={() => {
            search('')
            filter(undefined)
          }}
        >
          Сбросить фильтр · {numbers} <X size={13} />
        </button>
      )}
      {(error || data.warnings.length > 0) && (
        <div className="warning" role="alert">
          {error || data.warnings.join(' ')}
        </div>
      )}
      <div className="work">
        <div className="list" ref={scroller} aria-label="Хронология">
          <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
            {virtual.getVirtualItems().map((v) => {
              const r = rows[v.index],
                t = r.turn
              return (
                <div
                  key={r.key}
                  className="slot"
                  style={{ height: v.size, transform: 'translateY(' + v.start + 'px)' }}
                >
                  {t ? (
                    <button
                      className="turnHeader"
                      data-help="turn"
                      aria-expanded={!r.closed}
                      aria-disabled={filtering}
                      onClick={() => {
                        if (!filtering) flip(t.number)
                      }}
                    >
                      {r.closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      <span className="turnNumber">Ход {t.number}</span>
                      <span className="prompt">{r.closed ? r.prompt : t.model}</span>
                      <span data-help="calls" title={r.count + ' событий'}>
                        <SquareTerminal size={13} />
                        {r.tools}
                      </span>
                      {t.tokens?.total_tokens != null && (
                        <span data-help="counters">
                          <Coins size={12} />
                          {fmt(t.tokens.total_tokens)}
                        </span>
                      )}
                      <span data-help={t.basis === 'interval' ? 'interval' : 'timing'}>{ms(t.duration)}</span>
                    </button>
                  ) : (
                    <EventRow e={r.event!} selected={r.key === selected} choose={() => pick(r.key)} />
                  )}
                </div>
              )
            })}
          </div>
          {!rows.length && (
            <div className="blank">
              {filtering ? 'В загруженных событиях совпадений нет' : 'Нет событий для отображения'}
            </div>
          )}
        </div>
        {selected === 'session' ? (
          <Pane
            layout={layout}
            resize={resize}
            title="Сведения о сессии"
            help="session"
            close={() => pick(undefined)}
          >
            <SessionInfo data={data} />
          </Pane>
        ) : (
          chosen && (
            <Pane
              layout={layout}
              resize={resize}
              title={
                (chosen.kind === 'tool' ? chosen.label : labels[chosen.kind]) +
                (chosen.turn ? ' · Ход ' + chosen.turn : '') +
                (chosen.at != null ? ' · ' + time(chosen.at) : '')
              }
              help={chosen.kind}
              close={() => pick(undefined)}
            >
              <Inspector
                preferredTab={preferredTab}
                change={changeTab}
                key={handle + chosen.key}
                handle={handle}
                entry={chosen}
                data={data}
                select={focus}
              />
            </Pane>
          )
        )}
      </div>
    </>
  )
}
function mount(restore?: View) {
  const previous = document.getElementById('root')!
  const container = restore ? document.createElement('div') : previous
  const root = createRoot(container)
  function render(reply?: Reply) {
    root.render(
      <main className={styles.root}>
        <Help>
          {reply?.state === 'session' ? (
            <Explorer
              key={reply.handle}
              initial={reply}
              restore={restore?.snapshot.handle === reply.handle ? restore : undefined}
            />
          ) : reply?.state === 'unavailable' ? (
            <Empty message={reply.message} onLoad={render} />
          ) : (
            <div className="blank">
              <LoaderCircle size={17} className="spin" />
              Читаю локальную историю…
            </div>
          )}
        </Help>
      </main>,
    )
  }
  if (restore) {
    flushSync(() => render(restore.snapshot))
    if (!container.querySelector('.identity')) {
      root.unmount()
      throw Error('Ошибка запуска новой версии')
    }
    window.explorerDispose?.()
    container.id = 'root'
    previous.replaceWith(container)
    window.explorerDispose = () => root.unmount()
    window.explorerRender = render
  } else {
    render()
    start(render, () => root.unmount())
  }
}
if (window.explorerDispose) window.explorerMount = mount
else mount()
