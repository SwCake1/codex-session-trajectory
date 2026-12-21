import { expect, it } from 'vitest'
import { toolPreview } from '../src/server/toolPreview'
import { describe, project } from '../src/server/project'
import { matches } from '../src/ui/format'
import { event, line, meta } from './fixture'

it('summarizes commands after pairing, keeping source, payload, result and search', () => {
  const command = ['/bin/zsh', '-lc', 'cat src/read.ts']
  const records = [
    meta(),
    event(1, 'item_completed', {
      item: { type: 'CommandExecution', command, id: 'c', stdout: 'needle', status: 'completed' },
    }),
    line(2, 'response_item', {
      type: 'function_call',
      name: 'exec_command',
      arguments: '{"cmd":"rg foo src"}',
      call_id: 'f',
    }),
    line(3, 'response_item', { type: 'function_call_output', output: 'found', call_id: 'f' }),
  ]
  const { data, details } = project({
    meta: meta().payload,
    archived: false,
    warnings: [],
    records: records.map((raw, i) => ({ file: 'fixture', line: i + 1, raw })),
  })
  const [, read, search] = data.events
  expect(read).toMatchObject({ preview: 'cat src/read.ts', toolIcon: 'read', label: 'exec_command' })
  expect(matches(read, 'needle')).toBe(true)
  expect(search).toMatchObject({ preview: 'rg foo src', toolIcon: 'search' })
  expect(matches(search, 'found')).toBe(true)
  const d = describe(details.get(read.key)!)
  expect(JSON.parse(d.payload!)).toEqual({ command })
  expect(d.result).toContain('needle')
  expect(d.source).toHaveLength(1)
})

it('only unwraps simple shell invocations and literal exec commands', () => {
  expect(toolPreview('exec_command', { command: ['bash', '-c', 'npm test'] })?.preview).toBe('npm test')
  expect(toolPreview('exec_command', { command: ['bash', '-c', 'echo $0', 'foo'] })?.preview).toBe(
    'bash -c echo $0 foo',
  )
  expect(
    toolPreview('exec', 'text((await tools.exec_command({cmd:`git status`, max_output_tokens: 100})).output)')
      ?.preview,
  ).toBe('git status')
  expect(toolPreview('exec', 'text(await tools.exec_command({cmd:"ls"}))')?.preview).toBe('ls')
  for (const source of [
    'text(await tools.exec_command({cmd:`cat ${name}`}))',
    'text(await tools.exec_command({cmd:"ls"})); other()',
    'const a = 1',
  ])
    expect(toolPreview('exec', source)).toBeUndefined()
})

it('counts changed lines in actual hunks and file contents without counting headers', () => {
  const changes = {
    'src/main.ts': {
      type: 'update',
      unified_diff: '--- old\n+++ new\n@@ -1 +1,2 @@\n-foo\n+bar\n+baz\n@@ -4 +5 @@\n---flag\n+++flag',
    },
    'src/new.ts': { type: 'add', content: 'first\nsecond\n' },
    'src/old.ts': { type: 'delete', content: 'one line' },
  }
  expect(toolPreview('apply_patch', { changes })).toEqual({
    preview: 'main.ts, new.ts, old.ts',
    toolIcon: 'edit',
    lineCounts: { added: 5, removed: 3 },
  })
  expect(
    toolPreview('apply_patch', { changes: { ...changes, 'unknown.ts': { type: 'update' } } })?.lineCounts,
  ).toBeUndefined()
  expect(
    toolPreview('apply_patch', {
      changes: [{ path: 'src/a', kind: { type: 'update', movePath: 'src/b' }, diff: '@@\n-aa\n+bb' }],
    }),
  ).toMatchObject({ preview: 'a → b', lineCounts: { added: 1, removed: 1 } })
  expect(
    toolPreview(
      'apply_patch',
      '*** Begin Patch\n*** Update File: /dir/example.ts\n@@\n-old\n+new\n*** End Patch',
    ),
  ).toMatchObject({ preview: 'example.ts', lineCounts: { added: 1, removed: 1 } })
  expect(
    toolPreview('apply_patch', '*** Begin Patch\n*** Delete File: src/file\n*** End Patch')?.lineCounts,
  ).toBeUndefined()
})

it.each([
  ['image_view', { path: 'C:\\img\\photo.png' }, 'photo.png', 'image'],
  [
    'codex_apps.github.fetch_file',
    { repository_full_name: 'acme/demo', path: 'src/app.ts' },
    'acme/demo · src/app.ts',
    'read',
  ],
  ['mcp__github__search_repositories', { query: 'example' }, 'example', 'search'],
  [
    'codex_apps.context7.query-docs',
    { libraryId: '/acme/docs', query: 'open' },
    '/acme/docs · open',
    'search',
  ],
  ['web_search', { action: { query: 'hello' } }, 'hello', 'search'],
  ['spawn_agent', { task_name: 'review', message: 'Check tests' }, 'review · Check tests', 'agent'],
  ['wait', { cell_id: '45' }, 'Ячейка 45', 'wait'],
  ['wait_agent', { ids: ['a', 'b'] }, 'a, b', 'wait'],
] as const)('summarizes %s', (name, input, preview, toolIcon) => {
  expect(toolPreview(name, input)).toEqual({ preview, toolIcon })
})

it('leaves unknown or incomplete formats to the normal renderer', () => {
  for (const [name, input] of [
    ['custom', { cmd: 'ls' }],
    ['image_view', {}],
    ['apply_patch', { changes: [null] }],
    ['wait', { timeout_ms: 100 }],
    ['exec_command', null],
  ] as const)
    expect(toolPreview(name, input)).toBeUndefined()
})
