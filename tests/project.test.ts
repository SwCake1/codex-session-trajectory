import { afterEach, expect, it } from 'vitest'
import { readHistory } from '../src/server/files'
import { describe, project } from '../src/server/project'
import { appendFile, readFile, rename, rm, symlink, writeFile, link } from 'node:fs/promises'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { matches } from '../src/ui/format'
import { encode, event, fixture, id, line, meta, other, sample } from './fixture'
const dirs: string[] = []
async function make(...args: Parameters<typeof fixture>) {
  const f = await fixture(...args)
  dirs.push(f.home)
  return f
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})
async function run(rows: unknown[]) {
  const { home } = await make(rows)
  return project(await readHistory(id, home))
}
it.each([false, true])('reads exact session, never writes to journal (zstd=%s)', async (compressed) => {
  const f = await make(sample, compressed, compressed),
    before = await readFile(f.path)
  const { data, details } = project(await readHistory(id, f.home))
  expect(await readFile(f.path)).toEqual(before)
  expect(data.archived).toBe(compressed)
  expect(data.turns.map((t) => t.duration)).toEqual([4850, 6750])
  expect(data.turns[1].tokens?.total_tokens).toBe(1880)
  expect(data.tokens?.total_tokens).toBe(3420)
  expect(data.turns[0].ttft).toBe(410)
  const tools = data.events.filter((e) => e.kind === 'tool')
  expect(tools).toHaveLength(5)
  expect(tools[0]).toMatchObject({ call: 'test-run', duration: 1380, status: 'failed', basis: 'recorded' })
  expect(tools[1].duration).toBe(470)
  expect(tools.at(-1)?.parent).toBe('check')
  expect(matches(tools[0], 'tool:EXEC_COMMAND duration:>1s status:error turn:1')).toBe(true)
  const detail = describe(details.get(tools[0].key)!)
  expect(detail.source.length).toBe(3)
  expect(detail.schema).toContain('cmd')
  expect(detail.result).toContain('Expected')
  expect(JSON.stringify([...details.values()].map(describe))).not.toContain('DO_NOT_SEND')
})
it('rejects a mismatched header, prefix and file paths', async () => {
  const { home, path } = await make([meta(other)])
  for (const value of [id, other, id.slice(0, 8), path, '../sessions'])
    await expect(readHistory(value, home)).rejects.toThrow()
})
it.each(['sym', 'hard'])('refuses %s links', async (kind) => {
  const { home, path } = await make()
  await rename(path, path + '.hidden')
  await (kind === 'sym' ? symlink : link)(path + '.hidden', path)
  await expect(readHistory(id, home)).rejects.toThrow()
})
it('keeps real zero durations, unknown fields and unpaired calls distinct', async () => {
  const { data } = await run([
    meta(),
    event(10, 'turn_started'),
    line(20, 'response_item', { type: 'function_call', call_id: 'c', name: 'demo' }),
    line(20, 'response_item', { type: 'function_call_output', call_id: 'c', output: 'ok' }),
    line(25, 'response_item', { type: 'function_call_output', call_id: 'orphan', output: 'ok' }),
    line(30, 'response_item', { type: 'function_call', name: 'missing', call_id: 'm' }),
    event(100, 'future_type'),
  ])
  const calls = data.events.filter((e) => e.kind === 'tool')
  expect(calls.map((e) => e.duration)).toEqual([0, undefined, undefined])
  expect(calls[2].status).toBeUndefined()
  expect(data.events.at(-1)?.kind).toBe('other')
  expect(data.tokens).toBeUndefined()
  expect(data.turns[0].duration).toBeUndefined()
})
it('keeps overlapping responses paired by id', async () => {
  const { data } = await run([
    meta(),
    ...['a', 'b'].map((call_id, i) =>
      line(10 + i, 'response_item', { type: 'function_call', call_id, name: 'tool' }),
    ),
    ...['b', 'a'].map((call_id, i) =>
      line(20 + i, 'response_item', { type: 'function_call_output', call_id, output: 'test' }),
    ),
  ])
  expect(data.events.slice(1).map((e) => e.duration)).toEqual([11, 9])
})
it('skips a partially written tail with a warning', async () => {
  const f = await make()
  await appendFile(f.path, '{"unfinished":')
  expect((await readHistory(id, f.home)).warnings.length).toBeGreaterThan(0)
})
it('reads only the referenced bytes in compressed history and verifies ordinals', async () => {
  const head = { ...meta(other), ordinal: 0, payload: { id: other, history_mode: 'paginated' } }
  const first = [head, { ...event(32, 'user_message', { message: 'included' }), ordinal: 1 }]
  const pointer = {
    thread_id: other,
    end_byte_offset: Buffer.byteLength(encode(first)),
    end_ordinal_exclusive: 2,
  }
  const current = { ...meta(), ordinal: 2, payload: { id, history_mode: 'paginated', history_base: pointer } }
  const f = await make([current])
  expect((await readHistory(id, f.home)).warnings.length).toBe(1)
  const prior = join(f.dir, 'rollout-prior-' + other + '.jsonl.zst')
  await writeFile(
    prior,
    zstdCompressSync(
      Buffer.from(encode([...first, { ...event(40, 'user_message', { message: 'excluded' }), ordinal: 2 }])),
    ),
  )
  const { data } = project(await readHistory(id, f.home))
  expect(data.events.map((e) => e.preview)).toContain('included')
  expect(JSON.stringify(data)).not.toContain('excluded')
  await writeFile(f.path, encode([{ ...current, ordinal: 3 }]))
  await expect(readHistory(id, f.home)).rejects.toThrow()
})
it('does not attribute an increase inside a first turn to the entire turn', async () => {
  const { data } = await run([
    meta(),
    event(1, 'task_started'),
    ...[100, 130].map((total_tokens) =>
      event(3, 'token_count', { info: { total_token_usage: { total_tokens } } }),
    ),
  ])
  expect(data.tokens?.total_tokens).toBe(130)
  expect(data.turns[0].tokens).toBeUndefined()
})
it('detects a counter reset, preserves a zero and drops invalid deltas', async () => {
  const total = (total_tokens: number) =>
    event(4, 'token_count', { info: { total_token_usage: { total_tokens } } })
  const { data } = await run([
    meta(),
    total(50),
    event(1, 'task_started'),
    total(100),
    total(0),
    event(6, 'turn_aborted'),
  ])
  expect(data.turns[0].tokens).toBeUndefined()
  expect(data.tokens?.total_tokens).toBe(0)
  expect(data.warnings).toHaveLength(1)
  expect(data.turns[0].status).toBe('aborted')
})
it('joins item boundaries, distinguishes duration evidence and avoids replaying private reasoning', async () => {
  const item = { type: 'McpToolCall', server: 'test', tool: 'example', id: 'x' }
  const { data, details } = await run([
    meta(),
    event(12, 'item_started', { item, turn_id: 't' }),
    event(32, 'item_completed', {
      item: { ...item, status: 'completed', result: { isError: true } },
      turn_id: 't',
    }),
    line(45, 'response_item', {
      type: 'reasoning',
      content: 'DO_NOT_SEND',
      raw_content: ['DO_NOT_SEND'],
      summary: [{ text: 'Visible' }],
    }),
  ])
  expect(data.events[1]).toMatchObject({
    label: 'test.example',
    status: 'failed',
    duration: 20,
    basis: 'interval',
  })
  expect(data.events[2].preview).toBe('Visible')
  expect(JSON.stringify([...details.values()].map(describe))).not.toContain('DO_NOT_SEND')
})
it('supports distinct rollout and thread identities on a reverted history', async () => {
  const f = await make([meta()])
  const path = f.path.replace(id, id + '_' + other)
  await rename(f.path, path)
  const history = await readHistory(id, f.home)
  expect(history.meta.id).toEqual(id)
  await expect(readHistory(other, f.home)).rejects.toThrow()
})

it('reads a Zstandard stream made of multiple frames', async () => {
  const f = await make([], true)
  const bytes = Buffer.concat(sample.map((row) => zstdCompressSync(Buffer.from(encode([row])))))
  await writeFile(f.path, bytes)
  expect((await readHistory(id, f.home)).records).toHaveLength(sample.length)
})

it('rejects cycles in history pointers', async () => {
  const cyclic = {
    ...meta(),
    ordinal: 1,
    payload: {
      id,
      history_mode: 'paginated',
      history_base: { thread_id: id, end_byte_offset: 70, end_ordinal_exclusive: 1 },
    },
  }
  const f = await make([cyclic])
  await expect(readHistory(id, f.home)).rejects.toThrow('цепочка')
})

it('rejects truncated zstd even after a complete prefix', async () => {
  const f = await make([meta()], true)
  const partial = zstdCompressSync(Buffer.from(encode(sample.slice(1)))).subarray(0, -1)
  await appendFile(f.path, partial)
  await expect(readHistory(id, f.home)).rejects.toThrow('Incomplete')
})

it('handles large multi-block zstd and skips a seek table', async () => {
  const { randomBytes } = await import('node:crypto')
  const f = await make(
    [meta(), event(100, 'agent_message', { message: randomBytes(210000).toString('base64') })],
    true,
  )
  await appendFile(f.path, Buffer.from([0x5e, 0x2a, 0x4d, 0x18, 2, 0, 0, 0, 7, 9]))
  expect((await readHistory(id, f.home)).records[1].raw.payload.message.length).toBe(280000)
})
