import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Clock3, Plus, Minus } from 'lucide-react'
import { isToolKind, type Entry } from '../model'
import { ms, time, failed } from './format'
export type Range = [number, number]
const lane = (e: Entry) =>
  isToolKind(e.kind) ? 2 : ['assistant', 'reasoning', 'compaction', 'review'].includes(e.kind) ? 1 : 0
export function projectTime(events: Entry[], timed: boolean) {
  const spans = events.flatMap((e, i) => {
    const start =
      e.kind === 'turn' || e.record
        ? e.at
        : (e.start ?? (e.end != null && e.duration != null ? e.end - e.duration : e.at))
    if (timed && start == null) return []
    // Turn duration is a container, not another operation on the input lane.
    const a = timed ? start! : i
    const b = timed ? a + (e.kind === 'turn' || e.record ? 0 : (e.duration ?? 0)) : a + 1
    return [{ e, a, b, lane: lane(e) }]
  })
  const min = spans.reduce((n, s) => Math.min(n, s.a), Infinity)
  const max = spans.reduce((n, s) => Math.max(n, s.b), -Infinity)
  const pct = (v: number) => (100 * (v - min)) / Math.max(max - min, 1)
  return {
    spans: spans.map((s) => ({ ...s, left: pct(s.a), right: pct(s.b) })),
    rangeLabel([left, right]: Range) {
      if (!spans.length) return 'Диапазон'
      const from = min + ((max - min) * left) / 100
      const to = min + ((max - min) * right) / 100
      if (!timed) {
        // Include both intervals touching a boundary, just like the list filter.
        const first = Math.max(1, Math.ceil(from))
        const last = Math.min(spans.length, Math.floor(to) + 1)
        return first === last ? '№ ' + first : '№ ' + first + '–' + last
      }
      const stamp = (t: number) => time(t) + '.' + String(Math.floor(t) % 1000).padStart(3, '0')
      const format = to - from < 1000 ? stamp : time
      return format(from) + ' – ' + format(to)
    },
  }
}
// Keep the SVG children stable during a pinch, even with thousands of events.
function Zoom({ children, timed, toggleTime }: { children: ReactNode } & TimeMode) {
  const viewport = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const zoom = useRef(1)
  const anchor = useRef({ fraction: 0, x: 0 })
  function change(value: number, clientX?: number) {
    const el = viewport.current!
    const next = Math.max(1, Math.min(128, value))
    if (next === zoom.current || !el.clientWidth) return
    const x =
      clientX == null
        ? el.clientWidth / 2
        : Math.max(0, Math.min(el.clientWidth, clientX - el.getBoundingClientRect().left))
    anchor.current = { fraction: (el.scrollLeft + x) / el.scrollWidth, x }
    zoom.current = next
    setScale(next)
  }
  useLayoutEffect(() => {
    const el = viewport.current!
    el.scrollLeft = anchor.current.fraction * el.scrollWidth - anchor.current.x
  }, [scale])
  useLayoutEffect(() => {
    const el = viewport.current!
    // Chromium delivers trackpad pinch as a Ctrl-wheel sequence.
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1)
        change(zoom.current * Math.exp(-pixels / 100), e.clientX)
      } else if (zoom.current > 1 && !e.deltaX && !e.shiftKey && e.deltaY) {
        e.preventDefault()
        el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1)
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  return (
    <>
      <div
        className="timeViewport"
        ref={viewport}
        tabIndex={0}
        aria-label="Масштаб шкалы: плюс, минус, сброс — 0"
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return
          if (e.key === '+' || e.key === '=') change(scale * 2)
          else if (e.key === '-') change(scale / 2)
          else if (e.key === '0') change(1)
          else return
          e.preventDefault()
        }}
      >
        <div style={{ width: scale * 100 + '%' }}>{children}</div>
      </div>
      <button
        className="duration"
        aria-label="Реальная длительность"
        aria-pressed={timed}
        title={timed ? 'Показать операции равной ширины' : 'Показать реальную длительность'}
        data-help="duration"
        onClick={toggleTime}
      >
        <Clock3 size={15} />
      </button>
      <div className="zoomControls">
        <button
          title="Приблизить"
          aria-label="Приблизить"
          disabled={scale >= 128}
          onClick={() => change(scale * 2)}
        >
          <Plus size={13} />
        </button>
        <button
          title="Показать всю шкалу"
          aria-label="Показать всю шкалу"
          disabled={scale === 1}
          onClick={() => change(1)}
        >
          {Number(scale.toFixed(scale < 10 ? 1 : 0))}×
        </button>
        <button
          title="Отдалить"
          aria-label="Отдалить"
          disabled={scale === 1}
          onClick={() => change(scale / 2)}
        >
          <Minus size={13} />
        </button>
      </div>
    </>
  )
}
interface TimeMode {
  timed: boolean
  toggleTime: () => void
}
interface Props extends TimeMode {
  spans: ReturnType<typeof projectTime>['spans']
  range?: Range
  select: (key: string) => void
  selected?: string
  filter: (r?: Range) => void
}
export function Timeline({ spans, range, selected, select, filter, timed, toggleTime }: Props) {
  const [drag, setDrag] = useState<Range>()
  const start = useRef<number>()
  const target = useRef<string>()
  const focus = drag ?? range
  const pct = (el: HTMLElement, x: number) =>
    Math.min(100, Math.max(0, ((x - el.getBoundingClientRect().left) / el.clientWidth) * 100))
  return (
    <section className="timeline" aria-label="Шкала событий" data-help="timeline">
      <div className="lanes">
        {['Input', 'Model', 'Tools'].map((name, i) => (
          <span key={i} data-help={['laneInput', 'laneModel', 'tool'][i]}>
            {name}
          </span>
        ))}
      </div>
      <Zoom timed={timed} toggleTime={toggleTime}>
        <div
          className="plot"
          onPointerDown={(ev) => {
            if (ev.altKey || ev.button !== 0) return
            target.current =
              (ev.target as Element).closest('[data-record]')?.getAttribute('data-record') ?? undefined
            start.current = pct(ev.currentTarget, ev.clientX)
            ev.currentTarget.setPointerCapture(ev.pointerId)
          }}
          onPointerMove={(ev) => {
            const a = start.current
            if (a == null) return
            const b = pct(ev.currentTarget, ev.clientX)
            if (Math.abs(a - b) * ev.currentTarget.clientWidth > 300)
              setDrag([Math.min(a, b), Math.max(a, b)])
          }}
          onPointerUp={() => {
            if (start.current == null) return
            if (drag) filter(drag)
            else if (target.current) select(target.current)
            else filter()
            start.current = undefined
            setDrag(undefined)
          }}
          onPointerCancel={() => {
            start.current = undefined
            setDrag(undefined)
          }}
        >
          <svg width="100%" height="56" aria-label="Протяните по шкале, чтобы выбрать диапазон">
            {spans.map(({ e, left, right, lane: l }, index) => {
              const start = e.kind === 'turn' && e.end === undefined
              const picked = e.key === selected
              return (
                <g key={e.key} data-help={e.kind} data-record={e.key}>
                  {start && index > 0 && (
                    <line x1={left + '%'} x2={left + '%'} y1="0" y2="56" className="boundary" />
                  )}
                  <rect
                    y={l * 18 + 4}
                    rx={1.5}
                    height={11}
                    className={
                      ['inputBar', 'modelBar', 'toolBar'][l] +
                      (failed(e) ? ' failBar' : '') +
                      (picked ? ' marked' : '')
                    }
                    style={{
                      x: 'min(' + left + '%, calc(100% - 3px))',
                      width: 'max(3px, calc(' + (right - left) + '% - 1.5px))',
                    }}
                  >
                    <title>
                      {e.record
                        ? '#' + e.record.line + ' · ' + e.record.type + ' · ' + time(e.at)
                        : e.label + ' · ' + time(e.at) + (e.duration != null ? ' · ' + ms(e.duration) : '')}
                    </title>
                  </rect>
                </g>
              )
            })}
          </svg>
          {focus && (
            <div className="brush" style={{ left: focus[0] + '%', width: focus[1] - focus[0] + '%' }} />
          )}
          {!spans.length && <span className="noTime">Нет событий на шкале</span>}
        </div>
      </Zoom>
    </section>
  )
}
