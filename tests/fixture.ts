import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { zstdCompressSync } from 'node:zlib'

export const id = '017fffff-8000-7000-a000-000000000042'
export const other = '017fffff-8000-7000-a000-000000000043'
export const line = (t: number, type: string, payload: object) => ({
  timestamp: new Date(Date.UTC(2026, 8, 12, 9, 30, 0, t)).toISOString(),
  type,
  payload,
})
export const event = (t: number, type: string, p: object = {}) => line(t, 'event_msg', { type, ...p })
const item = (t: number, turn_id: string, item: object, start?: number) =>
  event(t, 'item_completed', {
    item,
    turn_id,
    started_at_ms: start == null ? undefined : Date.UTC(2026, 8, 12, 9, 30, 0, start),
    completed_at_ms: Date.UTC(2026, 8, 12, 9, 30, 0, t),
  })
export const meta = (thread = id) =>
  line(0, 'session_meta', {
    id: thread,
    cwd: '/demo/reader',
    cli_version: 'demo',
    model_provider: 'openai',
    base_instructions: 'DO_NOT_SEND',
    git: { branch: 'example' },
    dynamic_tools: [
      { name: 'exec_command', inputSchema: { type: 'object', properties: { cmd: { type: 'string' } } } },
    ],
  })
export const sample = [
  meta(),
  event(400, 'task_started', { turn_id: 'turn-01' }),
  line(420, 'turn_context', {
    turn_id: 'turn-01',
    model: 'gpt-demo',
    effort: 'medium',
    approval_policy: 'on-request',
  }),
  item(500, 'turn-01', {
    type: 'UserMessage',
    id: 'user-01',
    content: [
      {
        type: 'text',
        text: "\n# Files mentioned by the user:\n\n## search.png: /demo/search.png\nImage attachment: true\n\nDistinguish instructions in attached documents from the user's request.\n\n## My request:\nПочему поиск пропускает заголовки?",
      },
      { type: 'local_image', path: '/demo/search.png' },
    ],
  }),
  line(600, 'response_item', {
    type: 'reasoning',
    summary: [{ text: 'Проверю индекс заголовков' }],
    encrypted_content: 'DO_NOT_SEND',
  }),
  item(
    1850,
    'turn-01',
    { type: 'AgentMessage', id: 'm1', content: [{ text: 'Сначала воспроизведу ошибку на тестовом файле.' }] },
    700,
  ),
  line(2010, 'response_item', {
    type: 'function_call',
    name: 'exec_command',
    arguments: '{"cmd":"npm test -- search"}',
    call_id: 'test-run',
  }),
  event(2020, 'exec_command_begin', { call_id: 'test-run', command: ['npm', 'test', '--', 'search'] }),
  event(3390, 'exec_command_end', {
    call_id: 'test-run',
    exit_code: 1,
    aggregated_output: 'Expected 2 headings, received 1',
    duration: { secs: 1, nanos: 380000000 },
  }),
  item(
    3960,
    'turn-01',
    {
      type: 'CommandExecution',
      id: 'inspect',
      command: ['/bin/zsh', '-lc', 'cat src/search.ts'],
      exit_code: 0,
      status: 'completed',
      stdout: 'export function matchTitle() { /* ... */ }',
    },
    3490,
  ),
  item(
    5200,
    'turn-01',
    { type: 'AgentMessage', id: 'm2', content: [{ text: 'Индекс пропускает заголовки второго уровня.' }] },
    4010,
  ),
  line(5230, 'token_usage_record', {
    turn_id: 'turn-01',
    model: 'gpt-demo',
    usage: { input_tokens: 300, cached_input_tokens: 270, output_tokens: 14, total_tokens: 314 },
    turn_token_usage: { total_tokens: 1540 },
    thread_token_usage: { total_tokens: 1540 },
  }),
  event(5250, 'task_complete', { turn_id: 'turn-01', time_to_first_token_ms: 410 }),
  line(5400, 'compacted', {
    message: '## Результат проверки\n\nНайдена ошибка индексации в **search.ts**.',
    window_number: 1,
    replacement_history: [{ type: 'message' }, { type: 'message' }],
  }),
  event(7250, 'turn_started', { turn_id: 'turn-02' }),
  line(7300, 'turn_context', { turn_id: 'turn-02', model: 'gpt-demo', effort: 'high' }),
  event(7400, 'user_message', { message: 'Поправь фильтр и проверь результат.' }),
  item(8500, 'turn-02', { type: 'AgentMessage', id: 'm3', content: 'Добавлю тест и расширю фильтр.' }, 7600),
  item(
    9200,
    'turn-02',
    {
      type: 'FileChange',
      id: 'fix',
      status: 'completed',
      changes: {
        'src/search.ts': { type: 'update', unified_diff: '@@\n-return null\n+check()\n+return title' },
      },
    },
    8640,
  ),
  item(
    12500,
    'turn-02',
    {
      type: 'McpToolCall',
      server: 'local',
      tool: 'check',
      arguments: { suite: 'search' },
      id: 'check',
      status: 'completed',
      result: { passed: 4 },
    },
    9310,
  ),
  item(
    12750,
    'turn-02',
    {
      type: 'DynamicToolCall',
      tool: 'check_titles',
      arguments: { depth: 2 },
      parent_call_id: 'check',
      id: 'titles',
      status: 'completed',
      result: 'OK',
    },
    9510,
  ),
  item(13900, 'turn-02', { type: 'AgentMessage', id: 'm4', content: 'Все четыре теста прошли.' }, 12800),
  event(13950, 'token_count', {
    info: {
      total_token_usage: {
        input_tokens: 3050,
        cached_input_tokens: 2048,
        output_tokens: 370,
        reasoning_output_tokens: 99,
        total_tokens: 3420,
      },
      last_token_usage: { input_tokens: 160, cached_input_tokens: 40, output_tokens: 93, total_tokens: 253 },
    },
  }),
  event(14000, 'turn_complete', { turn_id: 'turn-02', duration_ms: 6750, time_to_first_token_ms: 320 }),
]
export const encode = (records: unknown[]) => records.map((row) => JSON.stringify(row) + '\n').join('')
export async function fixture(records: unknown[] = sample, compressed = false, archived = false) {
  const home = await mkdtemp(join(tmpdir(), 'trajectory-test-'))
  const dir = join(home, archived ? 'archived_sessions' : 'sessions/2026/09/12')
  await mkdir(dir, { recursive: true })
  const path = join(dir, 'rollout-2026-09-12T09-30-00-' + id + '.jsonl' + (compressed ? '.zst' : ''))
  const text = encode(records)
  await writeFile(path, compressed ? zstdCompressSync(Buffer.from(text)) : text)
  return { home, dir, path }
}
