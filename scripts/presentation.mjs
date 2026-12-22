// Run after npm run build. All events and tool results below are fictional.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { build } from 'esbuild'
import { page } from '../src/server/release.ts'
import { BUILD, READ, SAVE_LAYOUT, DETAIL, defaultLayout } from '../src/model.ts'

const id = '01992100-0000-7000-a000-000000000042'
const file = 'rollout-2026-09-12T09-30-00-' + id + '.jsonl'
const epoch = Date.parse('2026-09-12T09:30:00Z')
const rows = []
const add = (t, type, payload) => rows.push({ timestamp: new Date(epoch + t).toISOString(), type, payload })
let turn_id, started
const event = (t, type, data = {}) => add(t, 'event_msg', { type, turn_id, ...data })
function turn(t, n, message) {
  turn_id = 'turn-' + n
  started = t
  event(t, 'task_started')
  add(t + 20, 'turn_context', { turn_id, model: 'gpt-demo', effort: 'medium' })
  event(t + 50, 'user_message', { message })
}
const item = (start, end, data) =>
  event(end, 'item_completed', {
    started_at_ms: epoch + start,
    completed_at_ms: epoch + end,
    item: { id: 'demo-' + start, ...data },
  })
const say = (start, end, content) => item(start, end, { type: 'AgentMessage', content })
const run = (start, end, cmd, stdout, exit_code = 0) =>
  item(start, end, {
    type: 'CommandExecution',
    command: ['/bin/zsh', '-lc', cmd],
    stdout,
    exit_code,
    status: exit_code ? 'failed' : 'completed',
  })
const totals = {}
function finish(t, input_tokens, cached_input_tokens, output_tokens) {
  const usage = {
    input_tokens,
    cached_input_tokens,
    output_tokens,
    total_tokens: input_tokens + output_tokens,
  }
  for (const [key, value] of Object.entries(usage)) totals[key] = (totals[key] ?? 0) + value
  add(t, 'token_usage_record', {
    turn_id,
    model: 'gpt-demo',
    usage,
    turn_token_usage: usage,
    thread_token_usage: { ...totals },
  })
  event(t + 100, 'task_complete', { duration_ms: t + 100 - started })
}
add(0, 'session_meta', {
  id,
  cwd: '/demo/concerts',
  cli_version: 'demo',
  model_provider: 'openai',
  git: { branch: 'fix/local-date' },
  dynamic_tools: [
    {
      name: 'exec_command',
      inputSchema: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] },
    },
  ],
})
turn(
  200,
  1,
  'Концерт начинается 1 июня в 00:30 по Москве. Почему в билете стоит 31 мая? Пока ничего не меняй.',
)
say(800, 2400, 'Сравню дату из афиши с тем, что попадает в билет при переходе через полночь.')
run(
  2600,
  3240,
  'rg -n ticketDate src',
  'src/ticket.ts:4:export function ticketDate(startsAt: string) {\nsrc/card.ts:18:  date: ticketDate(show.startsAt),',
)
run(
  3400,
  4150,
  'cat src/ticket.ts',
  '// API sends ISO timestamps with the venue offset.\n// Example: 2026-06-01T00:30:00+03:00\n\nexport function ticketDate(startsAt: string) {\n  return new Date(startsAt).toISOString().slice(0, 10)\n}',
)
run(
  4400,
  7650,
  'npm test -- ticket',
  'FAIL ticket.test.ts > midnight in Moscow\n  Expected: "2026-06-01"\n  Received: "2026-05-31"\n\n1 failed | 3 passed',
  1,
)
say(
  8000,
  11500,
  'Дата сдвигается в `ticketDate`. Метод `toISOString()` переводит время в UTC. **1 июня в 00:30** в Москве соответствует **31 мая в 21:30** UTC. В билет попадают первые десять символов этой строки.\n\nОшибка воспроизвелась в тесте. Файлы не менял.',
)
finish(11600, 8400, 6144, 320)
add(12500, 'compacted', {
  window_number: 1,
  message:
    '## Дата концерта\n\n- API передаёт ISO-строку со смещением площадки.\n- Тест `midnight in Moscow` падает из-за перевода в UTC.\n- Изменений пока нет.',
})
turn(
  14000,
  2,
  'Исправь дату. Проверь ещё концерт в Лос-Анджелесе вечером 31 декабря, когда в UTC уже новый год.',
)
say(14600, 16600, 'Возьму дату прямо из строки площадки и добавлю тест на переход в следующий год.')
item(16800, 20000, {
  type: 'FileChange',
  status: 'completed',
  changes: {
    'src/ticket.ts': {
      type: 'update',
      unified_diff:
        '@@ -4,3 +4,3 @@\n export function ticketDate(startsAt: string) {\n-  return new Date(startsAt).toISOString().slice(0, 10)\n+  return startsAt.slice(0, 10)\n }',
    },
    'tests/ticket.test.ts': {
      type: 'update',
      unified_diff:
        '@@ -1,1 +1,5 @@\n import { ticketDate } from "../src/ticket"\n+\n+it("New Year in Los Angeles", () => {\n+  expect(ticketDate("2026-12-31T20:00:00-08:00")).toBe("2026-12-31")\n+})',
    },
  },
})
run(
  20300,
  23100,
  'npm test -- ticket',
  'PASS tests/ticket.test.ts\n✓ midnight in Moscow\n✓ New Year in Los Angeles\n5 passed',
)
item(23700, 27000, {
  type: 'DynamicToolCall',
  id: 'dates',
  tool: 'check_dates',
  arguments: { zones: ['Europe/Moscow', 'America/Los_Angeles'] },
  status: 'completed',
  result: { passed: 2 },
})
for (const [start, end, city, date] of [
  [23800, 25000, 'Moscow', '2026-06-01'],
  [25100, 26900, 'Los Angeles', '2026-12-31'],
])
  item(start, end, {
    type: 'DynamicToolCall',
    parent_call_id: 'dates',
    tool: 'preview_ticket',
    arguments: { city },
    status: 'completed',
    result: { date },
  })
run(
  27200,
  31900,
  'npm test',
  'PASS tests/ticket.test.ts\nPASS tests/card.test.ts\nPASS tests/calendar.test.ts\n3 suites passed · 24 tests passed',
)
say(
  32400,
  36000,
  'Теперь билет показывает **дату на площадке**. Функция `ticketDate` берёт её из исходной ISO-строки до перевода времени в UTC.\n\n| Концерт | Было | Стало |\n| --- | --- | --- |\n| Москва, 00:30 | 31 мая | 1 июня |\n| Лос-Анджелес, 20:00 | 1 января | 31 декабря |\n\nВсе **24 теста** прошли, включая новый тест на смену года.',
)
finish(36200, 2200, 1024, 480)

const bundle = await build({
  entryPoints: ['src/server/project.ts'],
  platform: 'node',
  bundle: true,
  write: false,
  format: 'esm',
})
const { project, describe } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const { data, details } = project({
  meta: rows[0].payload,
  archived: false,
  warnings: [],
  records: rows.slice(1).map((raw, i) => ({ file, line: i + 2, raw })),
})
const snapshot = { state: 'session', handle: 'demo', layout: defaultLayout, data }
const events = Object.fromEntries([...details].map(([key, d]) => [key, describe(d)]))
// Provide the panel with an in-memory host. No Codex profile or server is needed.
function host(session, events, names) {
  const reply = (trajectory) => ({ _meta: { trajectory } })
  window.trajectoryApp = {
    async connect() {
      this.ontoolresult(reply(session))
    },
    getHostContext() {
      return { theme: 'light' }
    },
    async callServerTool({ name, arguments: args }) {
      switch (name) {
        case names.READ:
          return reply(session)
        case names.DETAIL:
          return reply({ state: 'detail', detail: events[args.key] })
        case names.BUILD:
          return reply({ state: 'build', version: 'demo', restart: false })
        case names.SAVE_LAYOUT:
          Object.assign(session.layout, args)
          return reply({ state: 'saved' })
        default:
          throw Error('Offline demo')
      }
    },
    async openLink() {
      return { isError: true }
    },
  }
}
const release = JSON.parse(await readFile('build/plugins/codex-session-trajectory/dist/release.json', 'utf8'))
const init =
  '(' +
  host.toString() +
  ')(...' +
  JSON.stringify([snapshot, events, { READ, DETAIL, BUILD, SAVE_LAYOUT }]) +
  ');'
const html = page({ ...release, id: 'demo', js: init + release.js }).replace('</title>', ' · Демо</title>')
await mkdir('build/demo', { recursive: true })
await writeFile('build/demo/' + file, rows.map((row) => JSON.stringify(row) + '\n').join(''))
await writeFile('build/demo/index.html', html)
console.log('build/demo/index.html', data.events.length, 'events,', data.tokens.total_tokens, 'tokens')
