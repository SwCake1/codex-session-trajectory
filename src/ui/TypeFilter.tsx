import { ChevronDown, ChevronRight, ListFilter } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { isToolKind, type Entry, type Kind } from '../model'
import { EventIcon } from './EventIcon'
import { fmt } from './format'

// Insertion order sets the filter order. Keep matching icon colors together.
const names: Record<Kind, string> = {
  user: 'Пользователь',
  assistant: 'Ассистент',
  reasoning: 'Резюме рассуждений',
  agent: 'Субагенты',
  review: 'Автопроверка',
  tool: 'Инструменты',
  mcp: 'MCP',
  context: 'Контекст',
  compaction: 'Сжатие контекста',
  settings: 'Настройки',
  environment: 'Окружение',
  error: 'Ошибки',
  usage: 'Токены',
  turn: 'Начало и конец хода',
  system: 'Система',
  other: 'Прочие события',
}
const kinds = Object.keys(names) as Kind[]

// A group sets the default for newly loaded rows. Individual labels can override it.
export type HiddenTypes = Map<Kind, { hidden: boolean; exceptions: Set<string> }>
export function isHidden(types: HiddenTypes, e: Pick<Entry, 'kind' | 'label' | 'subtypes'>) {
  const rule = types.get(e.kind)
  if (!rule) return false
  // A single environment update can match several filters. Keep it once if any match.
  return (e.subtypes ?? [e.label]).every((tag) => rule.hidden !== rule.exceptions.has(tag))
}

export function setTypeVisible(types: HiddenTypes, kind: Kind, visible: boolean, label?: string) {
  const next = new Map(types)
  const rule = label === undefined ? undefined : types.get(kind)
  const hidden = label === undefined ? !visible : (rule?.hidden ?? false)
  const exceptions = new Set(rule?.exceptions)
  if (label !== undefined) {
    if (visible === hidden) exceptions.add(label)
    else exceptions.delete(label)
  }
  if (!hidden && !exceptions.size) next.delete(kind)
  else next.set(kind, { hidden, exceptions })
  return next
}

function options(events: Entry[]) {
  const groups = new Map(kinds.map((kind) => [kind, { kind, count: 0, labels: new Map<string, number>() }]))
  for (const { kind, label, subtypes } of events) {
    const group = groups.get(kind)!
    group.count++
    for (const tag of subtypes ?? (isToolKind(kind) || kind === 'other' ? [label] : []))
      group.labels.set(tag, (group.labels.get(tag) ?? 0) + 1)
  }
  return [...groups.values()]
}

export function TypeFilter({
  events,
  hidden,
  change,
}: {
  events: Entry[]
  hidden: HiddenTypes
  change: (types: HiddenTypes) => void
}) {
  const [open, setOpen] = useState(false)
  const [expanded, expand] = useState(new Set<Kind>())
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const groups = useMemo(() => options(events), [events])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (!host.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
    }
  }, [open])

  return (
    <div
      className="typeFilter"
      ref={host}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <button
        ref={trigger}
        className="typeButton"
        aria-expanded={open}
        aria-controls="typeOptions"
        data-help="types"
        title="Фильтр по типу события"
        data-active={!!hidden.size}
        onClick={() => setOpen(!open)}
      >
        <ListFilter size={15} />
        Типы
        {hidden.size > 0 && <span aria-label="Фильтр включён" />}
      </button>
      {open && (
        <div className="typeOptions" id="typeOptions" role="group" aria-label="Типы событий">
          <div className="typeActions">
            <button
              onClick={() =>
                change(new Map(kinds.map((kind) => [kind, { hidden: true, exceptions: new Set<string>() }])))
              }
            >
              Снять всё
            </button>
            <button onClick={() => change(new Map())}>Выбрать всё</button>
          </div>
          <div className="typeList">
            {groups.map(({ kind, count, labels }) => {
              const selected = [...labels.keys()].filter((label) => !isHidden(hidden, { kind, label })).length
              const mixed = selected > 0 && selected < labels.size
              const checked = labels.size ? selected === labels.size : !hidden.get(kind)?.hidden
              return (
                <div key={kind}>
                  <div className="typeRow">
                    <label>
                      <input
                        type="checkbox"
                        checked={checked}
                        ref={(el) => {
                          if (el) el.indeterminate = mixed
                        }}
                        onChange={(e) => change(setTypeVisible(hidden, kind, e.target.checked))}
                      />
                      <EventIcon kind={kind} />
                      <span>{names[kind]}</span>
                      <small aria-hidden>{fmt(count)}</small>
                    </label>
                    {!!labels.size && (
                      <button
                        aria-label={
                          names[kind] +
                          (kind === 'settings' || kind === 'environment' ? ' по типу' : ' по названию')
                        }
                        aria-expanded={expanded.has(kind)}
                        onClick={() => {
                          const next = new Set(expanded)
                          if (!next.delete(kind)) next.add(kind)
                          expand(next)
                        }}
                      >
                        {expanded.has(kind) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                    )}
                  </div>
                  {expanded.has(kind) &&
                    [...labels].map(([label, n]) => (
                      <label key={label} className="typeChild">
                        <input
                          type="checkbox"
                          checked={!isHidden(hidden, { kind, label })}
                          onChange={(e) => change(setTypeVisible(hidden, kind, e.target.checked, label))}
                        />
                        <span title={label}>{label}</span>
                        <small aria-hidden>{fmt(n)}</small>
                      </label>
                    ))}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
