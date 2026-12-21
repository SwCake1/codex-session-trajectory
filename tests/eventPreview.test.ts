import { expect, it } from 'vitest'
import { project, describe } from '../src/server/project'
import { isHidden, setTypeVisible } from '../src/ui/TypeFilter'
import { event, line, meta } from './fixture'

function session(...rows: ReturnType<typeof line>[]) {
  const { data, details } = project({
    meta: meta().payload,
    archived: false,
    warnings: [],
    records: rows.map((raw, i) => ({ raw, file: 'demo.jsonl', line: i + 1 })),
  })
  expect(data.events).toHaveLength(rows.length)
  const detail = (i: number) => describe(details.get(data.events[i].key)!)
  for (const [i, e] of data.events.entries()) {
    expect(e.key).toBe('e' + i)
    expect(detail(i).source).toHaveLength(1)
    expect(JSON.parse(detail(i).raw).type).toBe(rows[i].type)
  }
  return { data, events: data.events, detail }
}

it('keeps unrecognized events and structures in Other including an unverified raw response', () => {
  const { events, detail } = session(
    event(1, 'raw_response_completed', { model: 'codex-auto-review', token_usage: { total_tokens: 100 } }),
    event(2, 'raw_response_completed', { guardian: { model: 'codex-auto-review' } }),
    event(3, 'raw_response_completed', { guardian: { model: '', parent_turn_id: 'x' } }),
    event(4, 'thread_settings_applied', { thread_settings: { future_field: true } }),
    line(5, 'world_state', { full: false, state: { new_section: [] } }),
    line(6, 'response_item', { type: 'additional_tools', tools: [{ type: 'future' }] }),
    event(7, 'configuration_update', { reasoning: { effort: 'high' } }),
    event(8, 'realtime_item'),
    event(9, 'plan', { text: 'original' }),
    line(10, 'world_state', { full: false, state: { command_sessions: 'unknown' } }),
  )
  expect(events.every((e) => e.kind === 'other')).toBe(true)
  expect(events[0].label).toBe('raw_response_completed')
  expect(events[8].preview).toBe('original')
  expect(detail(3).raw).toContain('future_field')
})

it('uses the guardian model and parent without assigning its tokens or verdict to the main turn', () => {
  const { events, data, detail } = session(
    event(1, 'turn_started', { turn_id: 'first' }),
    line(2, 'token_usage_record', { thread_token_usage: { total_tokens: 300 } }),
    event(3, 'turn_started', { turn_id: 'next' }),
    event(4, 'raw_response_completed', {
      model: 'different-model',
      guardian: { parent_turn_id: 'first', model: 'different-model', incomplete_error: 'timeout' },
      response_id: 'r',
      token_usage: { total_tokens: 1234 },
    }),
  )
  expect(events[3]).toMatchObject({
    kind: 'review',
    turn: 1,
    model: 'different-model',
    tokens: { total_tokens: 1234 },
  })
  expect(events[3].status).toBeUndefined()
  expect(detail(3).structured).toEqual({ type: 'review', parent: 'first', response: 'r', error: 'timeout' })
  expect(data.tokens?.total_tokens).toBe(300)
  expect(data.models).not.toContain('different-model')
})

it('compares single and simultaneous settings changes once across turns', () => {
  const base = { model: 'demo', service_tier: 'default', reasoning_effort: 'medium' }
  const updated = { ...base, service_tier: 'priority' }
  const rows = [
    base,
    updated,
    { ...updated, reasoning_effort: 'high', model: 'other' },
    { model: 'other', reasoning_effort: 'high', service_tier: 'priority' },
  ]
  const { events, detail } = session(
    ...rows.map((thread_settings, i) => event(i, 'thread_settings_applied', { thread_settings })),
  )
  expect(events.map((e) => e.subtypes?.[0])).toEqual([
    'Начальные настройки',
    'Изменения',
    'Изменения',
    'Без изменений',
  ])
  expect(events[1].preview).toContain('default → priority')
  expect(events[2].preview).toContain('2 изменения')
  const info = detail(2).structured
  expect(
    info?.type === 'settings' && info.rows.filter((r) => r.changed).map((r) => [r.before, r.after]),
  ).toEqual([
    ['demo', 'other'],
    ['medium', 'high'],
  ])
})

it('detects changes in unfamiliar settings without revealing protected values', () => {
  const { events, detail } = session(
    ...[1, 2, 2].map((future, i) =>
      event(i, 'thread_settings_applied', {
        thread_settings: { model: 'demo', future, base_instructions: 'SECRET' },
      }),
    ),
  )
  expect(events[1].preview).toBe('Изменены другие параметры')
  expect(events[2].preview).toBe('Без изменений')
  expect(JSON.stringify(detail(1))).not.toContain('SECRET')
  expect(JSON.stringify(detail(1).structured)).toContain('future')
})

it('matches each multi-section environment update once, with raw fallback for unknown fields', () => {
  const { events, detail } = session(
    line(1, 'world_state', { full: true, state: { permissions: {} } }),
    line(2, 'world_state', {
      full: false,
      state: { tools: {}, top_level_tools: {}, host_skills: {}, extension: 1 },
    }),
    line(3, 'world_state', {
      full: false,
      state: { command_sessions: { sessions: { '15': { status: 'Running' } } } },
    }),
    line(4, 'world_state', { full: false, state: { command_sessions: { sessions: { '15': null } } } }),
  )
  expect(events[0].subtypes).toEqual(['Полный снимок'])
  expect(events[1].subtypes).toEqual(['Инструменты', 'Навыки'])
  expect(detail(1).raw).toContain('extension')
  expect(events[2].preview).toContain('#15 · Запущен')
  expect(events[3].preview).toContain('Удалён из списка')
  let hidden = setTypeVisible(new Map(), 'environment', false)
  for (const tag of ['Инструменты', 'Навыки']) {
    hidden = setTypeVisible(hidden, 'environment', true, tag)
    expect(events.filter((e) => !isHidden(hidden, e))).toEqual([events[1]])
  }
  hidden = setTypeVisible(hidden, 'environment', false, 'Инструменты')
  expect(isHidden(hidden, events[1])).toBe(false)
})

it('keeps groups and declarations together, defers schema details and preserves redaction', () => {
  const groups = ['one', 'two'].map((name) => ({
    type: 'namespace',
    name,
    tools: [
      {
        name: 'test',
        type: 'function',
        description: 'Checks',
        parameters: { type: 'object', base_instructions: 'SECRET' },
      },
    ],
  }))
  const { events, detail } = session(line(1, 'response_item', { type: 'additional_tools', tools: groups }))
  expect(events[0]).toMatchObject({ kind: 'environment', preview: '2 группы · 2 инструмента' })
  expect(JSON.stringify(events)).not.toContain('Checks')
  expect(JSON.stringify(detail(0))).not.toContain('SECRET')
  expect(detail(0).structured).toMatchObject({
    type: 'additional_tools',
    groups: [{ name: 'one' }, { name: 'two' }],
  })
})
