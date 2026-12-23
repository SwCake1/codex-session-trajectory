import './base.css'
import { CompactionRow } from './Compaction'
import { flushSync } from 'react-dom'
import { Updates, type View } from './updates'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowUp,
  ArrowDown,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleDashed,
  Coins,
  CornerDownRight,
  FolderArchive,
  Layers,
  ListOrdered,
  LoaderCircle,
  Paperclip,
  RefreshCw,
  Search,
  SquareTerminal,
  X,
  XCircle,
} from 'lucide-react'
import {
  READ,
  SAVE_LAYOUT,
  defaultLayout,
  isToolKind,
  type Layout,
  type Usage,
  type Entry,
  type Reply,
  type RecordRef,
  type Turn,
} from '../model'
import { start, call } from './bridge'
import { indexHistory, sameSelection } from './records'
import { Help, modifier } from './help'
import {
  time,
  fmt,
  bytes,
  cacheStats,
  compactTokens,
  labels,
  ms,
  matches,
  failed,
  success,
  status,
} from './format'
import { EventIcon } from './EventIcon'
import { Inspector, Pane, SessionInfo } from './Inspector'
import { projectTime, Timeline } from './Timeline'
import { TypeFilter, isHidden, setTypeVisible, type HiddenTypes } from './TypeFilter'
import styles from './panel.module.css'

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
function TokenStats({ tokens, expanded, toggle }: { tokens: Usage; expanded: boolean; toggle: () => void }) {
  const { fresh, rate, ratio } = cacheStats(tokens)
  const {
    input_tokens: input,
    output_tokens: output,
    cached_input_tokens: cached,
    reasoning_output_tokens: reasoning,
  } = tokens
  return (
    <div className="tokenStrip">
      <button className="tokenToggle" aria-expanded={expanded} aria-controls="tokenDetails" onClick={toggle}>
        <span data-help="usage" title={'Всего токенов · ' + fmt(tokens.total_tokens)}>
          Токены <b>{compactTokens(tokens.total_tokens)}</b>
        </span>
        <span className="tokenInput">
          <span data-help="input_tokens" title={'Вход · ' + fmt(input)}>
            <ArrowDown size={13} aria-label="Вход" />
            <b>{compactTokens(input)}</b>
          </span>
          <span className="tokenDetails" id="tokenDetails" hidden={!expanded}>
            <span data-help="uncached" title={'Вход без кэша · ' + fmt(fresh)}>
              Входящие <b>{compactTokens(fresh)}</b>
            </span>
            <span data-help="cached_input_tokens" title={fmt(cached)}>
              Из кэша <b>{compactTokens(cached)}</b>
            </span>
          </span>
          {expanded && (
            <span data-help="cache_rate" title="Доля входных токенов из кэша">
              <b>{rate}</b>
            </span>
          )}
          <span data-help="cache_ratio" title="Из кэша / без кэша">
            {!expanded && 'Кэш '}
            <b>{ratio}</b>
          </span>
          <ChevronRight size={13} aria-hidden />
        </span>
        <span
          data-help="output_tokens"
          title={
            'Выход · ' + fmt(output) + (reasoning != null ? ' · Из них на рассуждения ' + fmt(reasoning) : '')
          }
        >
          <ArrowUp size={13} aria-label="Выход" />
          <b>{compactTokens(output)}</b>
        </span>
        {expanded && reasoning != null && (
          <span data-help="reasoning_output_tokens" title={'Из выходных · ' + fmt(reasoning)}>
            Рассуждения <b>{compactTokens(reasoning)}</b>
          </span>
        )}
      </button>
    </div>
  )
}
function Attachments({ names }: { names?: string[] }) {
  if (!names?.length) return null
  return (
    <span
      className="attachments"
      title={names.join('\n')}
      aria-label={'Вложения: ' + names.join(', ')}
      data-help="attachments"
    >
      <Paperclip size={13} />
      {names.length}
    </span>
  )
}
// Keep a server's accent stable as the list is filtered or refreshed.
function serverColor(name: string) {
  const colors = ['orange', 'green', 'teal', 'violet', 'blue', 'magenta']
  let hash = 5381
  for (const char of name) hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0
  return 'var(--' + colors[hash % colors.length] + ')'
}
function EventRow({
  e,
  selected,
  choose,
  sources,
  records,
}: {
  e: Entry
  selected: boolean
  choose: () => void
  sources?: number[]
  records: RecordRef[]
}) {
  const tool = isToolKind(e.kind)
  if (e.record) {
    const { line, type } = e.record
    return (
      <button
        className={'event recordRow ' + e.kind + (e.parent ? ' child' : '')}
        data-help="raw"
        data-key={e.key}
        aria-pressed={selected}
        onClick={choose}
        title={'#' + line + ' · ' + type + '\n' + e.label}
      >
        <span className="recordLine" data-help="source">
          #{line}
        </span>
        <time data-help="timestamp">{time(e.at)}</time>
        <EventIcon kind={e.kind} toolIcon={e.toolIcon} />
        <code className="recordType">{type}</code>
        <span className="preview">{e.label}</span>
      </button>
    )
  }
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
      <EventIcon kind={e.kind} toolIcon={e.toolIcon} />
      {sources && sources.length > 1 && (
        <span
          className="recordCount"
          data-help="merge"
          aria-label={'Записей в событии: ' + sources.length}
          title={
            sources
              .slice(0, 12)
              .map((i) => '#' + records[i].line + ' · ' + records[i].type)
              .join('\n') + (sources.length > 12 ? '\n…' : '')
          }
        >
          <Layers size={12} />
          {sources.length}
        </span>
      )}
      <Attachments names={e.mentions} />
      {e.compaction && <CompactionRow data={e.compaction} />}
      {!e.compaction && showLabel && (
        <span className="label" title={tool ? e.label : undefined}>
          {e.mcp?.server && e.label.startsWith(e.mcp.server + '.') ? (
            <>
              <span className="mcpServer" style={{ color: serverColor(e.mcp.server) }}>
                {e.mcp.server}
              </span>
              {e.label.slice(e.mcp.server.length)}
            </>
          ) : (
            e.label
          )}
        </span>
      )}
      {!e.compaction && e.preview && (
        <span
          className="preview"
          data-help={e.kind}
          title={tool || e.kind === 'usage' ? e.preview : undefined}
        >
          {e.kind === 'usage' && e.tokens?.total_tokens != null
            ? compactTokens(e.tokens.total_tokens)
            : e.preview}
        </span>
      )}
      {e.mcp?.bytes != null && (
        <span
          className={'mcpSize' + (e.mcp.bytes >= 24000 ? ' large' : '')}
          data-help="mcpSize"
          title={'Ответ в журнале · ' + fmt(e.mcp.bytes) + ' Б'}
        >
          {bytes(e.mcp.bytes)}
        </span>
      )}
      {e.lineCounts && (
        <span className="lineCounts" title="Строки в патче">
          {e.lineCounts.added > 0 && <span className="ok">+{e.lineCounts.added}</span>}
          {e.lineCounts.removed > 0 && <span className="bad">−{e.lineCounts.removed}</span>}
        </span>
      )}
      {e.kind === 'review' && e.tokens?.total_tokens != null && (
        <span className="elapsed" data-help="review" title={fmt(e.tokens.total_tokens)}>
          {compactTokens(e.tokens.total_tokens)}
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
  prompt?: Entry
}
const rowHeight = (row: Row) => (row.turn ? 39 : 36)
function countTools(entries: Entry[]) {
  return new Set(entries.filter((e) => isToolKind(e.kind)).map((e) => e.record?.eventKey ?? e.key)).size
}
function Trajectory({ initial, restore }: { initial: Loaded; restore?: View }) {
  const [snapshot, set] = useState(initial)
  const { data, handle } = snapshot
  const [merge, setMerge] = useState(restore?.merge ?? true)
  const index = useMemo(() => indexHistory(data), [data])
  const events = useMemo(() => (merge ? data.events : index.expand()), [data, index, merge])
  const [busy, wait] = useState(false),
    [error, notify] = useState('')
  const [refreshed, setRefreshed] = useState(false)
  useEffect(() => {
    if (!refreshed) return
    const timer = window.setTimeout(() => setRefreshed(false), 1200)
    return () => window.clearTimeout(timer)
  }, [refreshed])
  const [layout, setLayout] = useState<Layout>(initial.layout ?? defaultLayout)
  function resize(patch: Partial<Layout>) {
    setLayout((old) => ({ ...old, ...patch }))
    call(SAVE_LAYOUT, patch).catch((ex) => notify(ex.message))
  }
  const [timed, duration] = useState(restore?.timed ?? true)
  const [preferredTab, changeTab] = useState(restore?.preferredTab ?? 'Preview')
  const [mcpTab, changeMcpTab] = useState(restore?.mcpTab ?? 'Preview')
  const [recordTab, changeRecordTab] = useState(restore?.recordTab ?? 'Raw')
  // Keep the exact raw selection when crossing into a group and back.
  const [selection, pick] = useState(restore?.selected)
  const [q, search] = useState(restore?.q ?? '')
  const selected = selection && index.keyFor(selection, merge, q)
  const [hidden, setHidden] = useState<HiddenTypes>(restore?.hidden ?? new Map())
  const [range, filter] = useState(restore?.range)
  const [folded, fold] = useState(restore?.folded ?? new Set<number>())
  const [sub, hideSub] = useState(restore?.sub ?? false)
  const [jump, go] = useState<string>()
  const scroller = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null)
  const scrollBefore = useRef<{ key: string; offset: number }>()
  const keepScroll = useRef(false)
  const { spans, rangeLabel } = useMemo(() => projectTime(events, timed), [events, timed])
  const visibleSpans = useMemo(
    () => (hidden.size ? spans.filter((s) => !isHidden(hidden, s.e)) : spans),
    [spans, hidden],
  )
  const visibleEvents = useMemo(
    () => (hidden.size ? events.filter((e) => !isHidden(hidden, e)) : events),
    [events, hidden],
  )
  const chosen = events.find((e) => e.key === selected)
  function changeTypes(next: HiddenTypes) {
    if (chosen && isHidden(next, chosen)) pick(undefined)
    setHidden(next)
  }
  const groups = useMemo(() => {
    const turns = new Map<number, Entry[]>()
    for (const e of visibleEvents) {
      if (!e.turn) continue
      if (!turns.has(e.turn)) turns.set(e.turn, [])
      turns.get(e.turn)!.push(e)
    }
    return turns
  }, [visibleEvents])
  const collapsed = groups.size > 0 && Array.from(groups.keys()).every((k) => folded.has(k))
  const filtering = Boolean(range || q.trim())
  const rows = useMemo(() => {
    const inRange =
      range && new Set(spans.filter((s) => s.left <= range[1] && s.right >= range[0]).map((s) => s.e.key))
    const result: Row[] = []
    const added = new Set<number>()
    for (const e of visibleEvents) {
      if (inRange && !inRange.has(e.key)) continue
      if (q.trim() && (merge ? index.matchingRecord(e.key, q) == null : !matches(e, q))) continue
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
            tools: countTools(group),
            prompt: group.find((v) => v.kind === 'user'),
          })
        }
        if (closed) continue
      }
      if (!filtering && sub && isToolKind(e.kind) && e.parent) continue
      result.push({ key: e.key, event: e })
    }
    return result
  }, [q, range, spans, groups, folded, filtering, sub, data, visibleEvents, merge, index])
  const virtual = useVirtualizer({
    count: rows.length,
    initialOffset: restore?.scroll ?? 0,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => rowHeight(rows[i]),
    getItemKey: (i) => rows[i].key,
    overscan: 10,
  })
  // Reflowing from a side inspector to a bottom inspector changes the
  // visible list height. Keep the selection on screen on resize only.
  useEffect(() => {
    const el = scroller.current
    let skipInitial = keepScroll.current
    keepScroll.current = false
    if (!el || !selected || selected === 'session') return
    const idx = rows.findIndex((r) => r.key === selected)
    if (idx < 0) return
    const observer = new ResizeObserver(() => {
      if (skipInitial) {
        skipInitial = false
        return
      }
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
  const tools = useMemo(() => countTools(visibleEvents), [visibleEvents])
  const available = visibleEvents.some((e) => isToolKind(e.kind) && e.parent)
  const focus = (id: string) => {
    const e = events.find((v) => v.key === id)
    if (!e) return
    if (!rows.some((r) => r.key === id)) {
      if (isHidden(hidden, e)) setHidden(setTypeVisible(hidden, e.kind, true, e.subtypes?.[0] ?? e.label))
      search('')
      filter(undefined)
      fold((old) => {
        const next = new Set(old)
        if (e.turn) next.delete(e.turn)
        return next
      })
      if (isToolKind(e.kind) && e.parent) hideSub(false)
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
    // Keep long sessions positioned at the latest event on first open.
    if (data.events.length > 320 && rows.length && !restore)
      virtual.scrollToIndex(rows.length - 1, { align: 'end' })
  }, [])
  useLayoutEffect(() => {
    const pos = scrollBefore.current
    if (!pos) return
    let i = rows.findIndex((r) => r.key === pos.key)
    if (i < 0) i = rows.findIndex((r) => index.logicalKey(r.key) === index.logicalKey(pos.key))
    if (i >= 0) {
      let top = 0
      for (let j = 0; j < i; j++) top += rowHeight(rows[j])
      virtual.scrollToOffset(Math.max(0, top + pos.offset))
    }
    scrollBefore.current = undefined
  }, [snapshot, merge])
  function toggleMerge() {
    const el = scroller.current
    if (el) {
      const visibleChoice = virtual
        .getVirtualItems()
        .find(
          (v) =>
            rows[v.index].key === selected &&
            v.start >= el.scrollTop &&
            v.end <= el.scrollTop + el.clientHeight,
        )
      const anchor = visibleChoice ?? virtual.getVirtualItemForOffset(el.scrollTop)
      if (anchor) {
        const key = visibleChoice ? selection! : rows[anchor.index].key
        keepScroll.current = !visibleChoice
        scrollBefore.current = { key: index.keyFor(key, !merge, q), offset: el.scrollTop - anchor.start }
      }
    }
    setMerge(!merge)
  }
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
      if (e.target === input.current || (e.target as Element)?.closest('aside,.popover,.typeFilter')) return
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
  const update = async () => {
    if (busy) return
    wait(true)
    setRefreshed(false)
    notify('')
    try {
      const r = await call(READ, { id: data.id, previous: handle })
      const top = virtual.getVirtualItemForOffset(scroller.current?.scrollTop ?? 0)
      if (top)
        scrollBefore.current = {
          key: rows[top.index].key,
          offset: (scroller.current?.scrollTop ?? 0) - top.start,
        }
      if (r.state === 'session') {
        set(r)
        setRefreshed(true)
        if (selection && !sameSelection(data, r.data, selection)) pick(undefined)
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
    { name: 'Subcalls', on: sub, act: () => hideSub(!sub), no: !available },
  ]
  const numbers = rows.filter((r) => r.event).length
  const interval = range && rangeLabel(range)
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
          {refreshed ? (
            <Check size={15} strokeWidth={2.5} className="refreshDone" />
          ) : (
            <RefreshCw size={15} className={busy ? 'spin' : ''} />
          )}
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
          mcpTab,
          timed,
          selected: selection,
          merge,
          recordTab,
          q,
          hidden,
          range,
          folded,
          sub,
          scroll: scroller.current?.scrollTop ?? 0,
        })}
      />
      <div className="stats">
        <span data-help="turn">
          Ходы <b>{data.turns.length}</b>
        </span>
        <span data-help="calls">
          {hidden.size ? 'Вызовы на экране' : 'Вызовы'} <b>{tools}</b>
        </span>
        <span
          data-help="records"
          title={fmt(data.events.length) + ' событий · ' + fmt(data.records.length) + ' записей JSONL'}
        >
          События <b>{fmt(events.length)}</b> / {fmt(data.records.length)}
        </span>
        {data.tokens ? (
          <TokenStats
            tokens={data.tokens}
            expanded={layout.tokensOpen ?? false}
            toggle={() => resize({ tokensOpen: !layout.tokensOpen })}
          />
        ) : (
          <span data-help="usage">Токены —</span>
        )}
        {data.first != null && data.last != null && (
          <span data-help="span">
            {time(data.first)} – {time(data.last)}
          </span>
        )}
      </div>
      <Timeline
        spans={visibleSpans}
        range={range}
        filter={filter}
        select={focus}
        selected={selected}
        timed={timed}
        toggleTime={() => {
          duration(!timed)
          filter(undefined)
        }}
      />
      <div className="toolbar">
        <div className="controls">
          <div role="group" aria-label="Сворачивание в списке">
            {toggles.map((t) => (
              <button
                key={t.name}
                title={
                  t.no
                    ? 'Нет доступных групп'
                    : filtering
                      ? 'Сворачивание недоступно во время поиска и выделения диапазона'
                      : (t.on ? 'Развернуть ' : 'Свернуть ') + t.name
                }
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
          <span className="controlDivider" aria-hidden />
          <div role="group" aria-label="События на шкале и в списке">
            <button
              aria-pressed={!merge}
              onClick={toggleMerge}
              data-help="merge"
              title={merge ? 'Показать каждую запись JSONL отдельно' : 'Вернуться к объединённым событиям'}
            >
              <ListOrdered size={14} /> Raw
            </button>
            <TypeFilter events={events} hidden={hidden} change={changeTypes} />
          </div>
        </div>
        <div className="searchTools">
          {interval && (
            <button
              className="rangeFilter"
              title={'Сбросить диапазон ' + interval}
              aria-label={'Сбросить диапазон ' + interval}
              data-help="range"
              onClick={() => filter(undefined)}
            >
              <span>{interval}</span>
              <X size={13} />
            </button>
          )}
          <div className="search" data-help="search">
            <label>
              <Search size={14} />
              <input
                ref={input}
                type="search"
                placeholder="Поиск"
                value={q}
                onChange={(e) => search(e.target.value)}
                aria-label="Поиск событий"
              />
            </label>
            {filtering && (
              <span role="status" aria-label="Найдено событий">
                {fmt(numbers)}
              </span>
            )}
            {q ? (
              <button
                aria-label="Очистить поиск"
                title="Очистить поиск"
                onClick={() => {
                  search('')
                  input.current?.focus()
                }}
              >
                <X size={14} />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
        </div>
      </div>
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
                      {r.closed && <Attachments names={r.prompt?.mentions} />}
                      <span className="prompt">{r.closed ? r.prompt?.preview : t.model}</span>
                      <span data-help="calls" title={r.count + ' событий'}>
                        <SquareTerminal size={13} />
                        {r.tools}
                      </span>
                      {t.tokens?.total_tokens != null && (
                        <span data-help="counters" title={fmt(t.tokens.total_tokens)}>
                          <Coins size={12} />
                          {compactTokens(t.tokens.total_tokens)}
                        </span>
                      )}
                      <span data-help={t.basis === 'interval' ? 'interval' : 'timing'}>{ms(t.duration)}</span>
                    </button>
                  ) : (
                    <EventRow
                      e={r.event!}
                      sources={index.sources.get(r.key)}
                      records={data.records}
                      selected={r.key === selected}
                      choose={() => pick(r.key)}
                    />
                  )}
                </div>
              )
            })}
          </div>
          {!rows.length && (
            <div className="blank">
              {hidden.size ? (
                <div>
                  Нет подходящих событий{' '}
                  <button onClick={() => changeTypes(new Map())}>Показать все типы</button>
                </div>
              ) : filtering ? (
                'Совпадений нет'
              ) : (
                'Нет событий для отображения'
              )}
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
                (chosen.record
                  ? '#' + chosen.record.line + ' · ' + chosen.record.type
                  : isToolKind(chosen.kind)
                    ? chosen.label
                    : labels[chosen.kind]) +
                (chosen.turn ? ' · Ход ' + chosen.turn : '') +
                (chosen.at != null ? ' · ' + time(chosen.at) : '')
              }
              help={chosen.kind}
              close={() => pick(undefined)}
            >
              <Inspector
                preferredTab={!merge ? recordTab : chosen.kind === 'mcp' ? mcpTab : preferredTab}
                change={!merge ? changeRecordTab : chosen.kind === 'mcp' ? changeMcpTab : changeTab}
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
            <Trajectory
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
    window.trajectoryDispose?.()
    container.id = 'root'
    previous.replaceWith(container)
    window.trajectoryDispose = () => root.unmount()
    window.trajectoryRender = render
  } else {
    render()
    start(render, () => root.unmount())
  }
}
if (window.trajectoryDispose) window.trajectoryMount = mount
else mount()
