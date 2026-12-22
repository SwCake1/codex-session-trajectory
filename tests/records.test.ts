import { expect, it } from 'vitest'
import { describe, project } from '../src/server/project'
import { indexHistory } from '../src/ui/records'
import { matches } from '../src/ui/format'
import { event, line, meta } from './fixture'

function snapshot(...rows: ReturnType<typeof line>[]) {
  return project({
    meta: meta().payload,
    archived: false,
    warnings: [],
    records: rows.map((raw, i) => ({ file: 'history.jsonl', line: 10 + i, raw })),
  })
}

it('indexes superseded records before and after their owner and redacts each raw detail', () => {
  const duplicate = line(1, 'response_item', {
    type: 'reasoning',
    id: 'same',
    content: 'PRIVATE',
    encrypted_content: 'PRIVATE',
  })
  const { data, details } = snapshot(
    duplicate,
    event(2, 'item_completed', {
      item: { type: 'Reasoning', id: 'same', content: 'PRIVATE', summary: 'ok' },
    }),
    duplicate,
    event(3, 'agent_reasoning_raw_content', { text: 'PRIVATE' }),
    meta(),
  )
  expect(data.records.map((r) => r.eventKey)).toEqual(['e1', 'e1', 'e1', 'e3', 'e4'])
  expect(describe(details.get('e1')!).source).toHaveLength(3)
  expect(data.records.map((r) => r.line)).toEqual([10, 11, 12, 13, 14])
  for (const i of data.records.keys()) {
    const detail = describe(details.get('r' + i)!)
    expect(detail.source).toHaveLength(1)
    expect(detail.source[0]).toContain(' · ' + (10 + i) + ' · ')
    expect(detail.raw).not.toMatch(/PRIVATE|DO_NOT_SEND/)
  }
  expect(JSON.stringify(data)).not.toMatch(/PRIVATE|DO_NOT_SEND/)
})

it('keeps interleaved records individually addressable beyond the merged source limit', () => {
  const rows = Array.from({ length: 15 }, (_, i) =>
    event(i, 'exec_command_begin', { call_id: 'one', command: ['test', i] }),
  )
  rows.splice(1, 0, event(1, 'exec_command_begin', { call_id: 'two', command: ['test'] }))
  const { data, details } = snapshot(...rows)
  const index = indexHistory(data)
  expect(data.events).toHaveLength(2)
  expect(index.sources.get('e0')).toHaveLength(15)
  expect(describe(details.get('e0')!).source).toHaveLength(12)
  expect(JSON.parse(describe(details.get('r15')!).raw).payload.command).toEqual(['test', 14])
  const raw = index.expand()
  expect(raw.map((e) => e.at)).toEqual(rows.map((r) => Date.parse(r.timestamp)))
  expect(index.logicalKey('r15')).toBe('e0')
  expect(index.keyFor('e0', false, '#25')).toBe('r15')
  expect(index.keyFor('e0', false)).toBe('r0')
  expect(index.keyFor('r1', true)).toBe('e1')
  expect(matches(raw[15], '#25 type:exec_command_begin tool:exec_command')).toBe(true)
  expect(matches(raw[1], '#25')).toBe(false)
})
