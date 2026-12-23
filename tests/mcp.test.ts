import { expect, it } from 'vitest'
import { describe, project } from '../src/server/project'
import { describe as page } from '../src/server/engine'
import type { Detail } from '../src/model'
import { decodeMcp } from '../src/mcp'
import { matches } from '../src/ui/format'
import { event, line, meta } from './fixture'

const text = (text: string) => ({ type: 'text', text })
function inspect(result?: unknown, args: object = {}, output?: string) {
  const request = {
    type: 'function_call',
    call_id: 'call',
    namespace: 'mcp__example',
    name: 'read',
    arguments: JSON.stringify(args),
  }
  const records = [
    meta(),
    line(100, 'response_item', request),
    event(200, 'item_completed', {
      item: { type: 'McpToolCall', server: 'example', tool: request.name, id: 'call', result },
    }),
    ...(output === undefined
      ? []
      : [line(300, 'response_item', { type: 'function_call_output', call_id: 'call', output })]),
  ]
  const { data, details } = project({
    meta: records[0].payload,
    archived: false,
    warnings: [],
    records: records.map((raw, i) => ({ raw, file: 'fixture.jsonl', line: i + 1 })),
  })
  const entry = data.events[1]
  const read = (key: string) => describe(details.get(key)!)
  return { entry, details, read, detail: () => read(entry.key) }
}

it('prefers structured MCP content, retaining additional blocks and original text metrics', () => {
  const json = '{ "errors": [], "buildResult":"The project built successfully." }'
  const structuredContent = { buildResult: 'The project built successfully.', errors: [] }
  const result = { content: [text(json), text('Log 🔎')], structuredContent }
  const { entry, detail } = inspect(
    result,
    { tabIdentifier: 'tab1' },
    'Wall time: 166.2073 seconds\nOutput:\nother',
  )
  expect(entry.preview).toBe('Сборка успешна')
  expect(entry.mcp).toEqual({ server: 'example', bytes: Buffer.byteLength(JSON.stringify(result)) })
  expect(matches(entry, 'tabIdentifier')).toBe(true)
  const d = detail()
  expect(JSON.parse(d.result!)).toEqual(result)
  expect(d.mcp).toMatchObject({
    wallMs: expect.closeTo(166207.3, 6),
    characters: json.length + 5,
    textBytes: Buffer.byteLength(json + 'Log 🔎'),
    resultBytes: entry.mcp?.bytes,
    payloadBytes: Buffer.byteLength(d.payload!),
  })
  expect(decodeMcp(d.result!).parts).toEqual([text(JSON.stringify(structuredContent)), text('Log 🔎')])
  expect(d.source).toHaveLength(3)
})

it('handles missing, empty, errored and output-only responses without inventing status or time', () => {
  expect(inspect().detail().mcp?.resultBytes).toBeUndefined()
  expect(inspect('').detail().mcp).toMatchObject({ characters: 0, resultBytes: 0 })
  expect(inspect({ Ok: { isError: true, content: [text('Failure')] } }).entry.status).toBe('failed')
  const { detail, entry } = inspect(undefined, { issue_key: 'ME-1' }, 'Wall time: 0 seconds\nOutput:\nDone')
  expect(entry.preview).toBe('ME-1 → Done')
  expect(detail().mcp).toMatchObject({ wallMs: 0, characters: 4 })
  expect(inspect({ content: [text('Truncated tool output:\nDetails')] }).detail().mcp?.truncated).toBe(true)
  expect(inspect({ content: [text('Wall time: 5 seconds')] }).detail().mcp?.wallMs).toBeUndefined()
})

it('unwraps a second MCP text envelope without losing domain fields or changing the recorded size', () => {
  const source = JSON.stringify({ definitions: { a: 1 } })
  const inner = JSON.stringify({ content: [text(source)] })
  const { detail } = inspect({ content: [text(inner)] })
  const d = detail()
  expect(decodeMcp(d.result!).parts).toEqual([text(source)])
  expect(d.mcp?.characters).toBe(inner.length)
  const article = JSON.stringify({ title: 'Document', content: [text(source)] })
  expect(decodeMcp(JSON.stringify({ content: [text(article)] })).parts).toEqual([text(article)])
  const incomplete = '{\n  "id": 1\n}\n}'
  const nested = JSON.stringify({ content: [text(incomplete)] })
  const file = inspect({ content: [text(nested)] }, { file_path: 'demo/errors.json' })
  expect(decodeMcp(file.detail().result!).parts).toEqual([text(incomplete)])
  expect(file.entry.preview).toBe('errors.json')
})

it('pages selected details and Raw separately, preserving Unicode and redacting before transfer', () => {
  const body = '🔎'.repeat(70000) + ' finish'
  const result = { content: [text(body)], encrypted_content: 'DO_NOT_SEND' }
  const payload = { merge_request_iid: 14, filter: body }
  const { entry, details, detail } = inspect(result, payload)
  expect(entry.preview).toContain('!14 →')
  expect(JSON.stringify(entry)).not.toContain('finish')
  expect([...details.keys()].some((k) => k.includes(':'))).toBe(false)
  function load(chunk: NonNullable<Detail['chunk']>) {
    let value = ''
    for (;;) {
      expect(chunk.text.length).toBeLessThanOrEqual(96000)
      expect(Buffer.from(chunk.text).toString()).toBe(chunk.text)
      value += chunk.text
      if (!chunk.next) return value
      expect(chunk.next.startsWith(entry.key + ':')).toBe(true)
      chunk = page(details.get(chunk.next)!).chunk!
    }
  }
  const first = page(details.get(entry.key)!)
  expect(first.chunk?.next).toBeTruthy()
  const d: Detail = JSON.parse(load(first.chunk!))
  expect(d.parts).toBeUndefined()
  expect(d.mcp?.characters).toBe(Array.from(body).length)
  expect(JSON.parse(d.result!)).toEqual({ ...result, encrypted_content: '[скрыто]' })
  expect(JSON.parse(d.payload!)).toEqual(payload)
  expect(d.raw.length).toBeLessThanOrEqual(32000)
  expect(d.rawNext).toBeTruthy()
  const raw = load({ text: d.raw, next: d.rawNext })
  expect(raw).toBe(detail().raw)
  expect(raw).not.toContain('DO_NOT_SEND')
})

it('preserves both sides of a logged gap inside a broken nested MCP envelope', () => {
  const body = '{"results":[{"id":1, …82628 chars truncated…sender": "Last"}]}'
  const nested = '{"content":[{"type":"text","text":' + JSON.stringify(body) + '},"isError":false}'
  const result = { content: [text(nested)], isError: false }
  const d = inspect(result).detail()
  expect(d.mcp?.truncated).toBe(true)
  expect(JSON.parse(d.result!)).toEqual(result)
  expect(decodeMcp(d.result!).parts).toEqual([text(body)])
  const broken = nested.replace('…82628', '\\x…82628')
  expect(decodeMcp(JSON.stringify({ content: [text(broken)] })).parts).toEqual([text(broken)])
})

it('keeps embedded raster images in the snapshot without following links or file paths', () => {
  const result = {
    content: [
      { type: 'image', mimeType: 'image/png', data: 'AAAA' },
      { type: 'image', mimeType: 'image/svg+xml', data: 'AAAA' },
      { type: 'image', path: '/some/path.jpg' },
    ],
  }
  const { entry, details, detail } = inspect(result)
  expect(decodeMcp(detail().result!).parts.map((p) => p.type === 'image' && p.source)).toEqual([
    'embedded',
    'missing',
    'missing',
  ])
  expect(details.get(entry.key)?.message?.pictures).toEqual([{ url: 'data:image/png;base64,AAAA' }, {}, {}])
})
