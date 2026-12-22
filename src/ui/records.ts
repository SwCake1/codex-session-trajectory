import type { Entry, Summary } from '../model'
import { matches } from './format'

// Event keys refer to the merged view. Record keys use the order of the whole
// history, since the physical line number can start over in each segment.
export function indexHistory(data: Summary) {
  const events = new Map(data.events.map((e) => [e.key, e]))
  const sources = new Map<string, number[]>()
  data.records.forEach(({ eventKey }, i) => {
    const list = sources.get(eventKey)
    if (list) list.push(i)
    else sources.set(eventKey, [i])
  })
  function logicalKey(key: string) {
    return key.startsWith('r') ? (data.records[Number(key.slice(1))]?.eventKey ?? key) : key
  }
  function matchingRecord(key: string, query: string) {
    const event = events.get(key)
    const list = sources.get(key)
    if (!query.trim()) return list?.[0]
    return event && list?.find((i) => matches(event, query, data.records[i]))
  }
  function keyFor(key: string, merge: boolean, query = '') {
    if (merge) return logicalKey(key)
    const first = matchingRecord(key, query) ?? sources.get(key)?.[0]
    return first == null ? key : 'r' + first
  }
  function expand() {
    return data.records.map((record, i): Entry => ({
      ...events.get(record.eventKey)!,
      key: 'r' + i,
      record,
      at: record.at,
    }))
  }
  return { sources, logicalKey, keyFor, expand, matchingRecord }
}

export function sameSelection(before: Summary, after: Summary, key: string) {
  if (key === 'session') return true
  if (key.startsWith('r')) {
    const i = Number(key.slice(1))
    const a = before.records[i],
      b = after.records[i]
    return a && b && a.line === b.line && a.type === b.type && a.at === b.at
  }
  const a = before.events.find((e) => e.key === key),
    b = after.events.find((e) => e.key === key)
  return a && b && a.at === b.at && a.call === b.call && a.label === b.label
}
