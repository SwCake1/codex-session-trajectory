import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { compatible, engineFor, page, release } from './release'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Icon, JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod'
import { BUILD, OPEN, DETAIL, IMAGE, READ, UI, SAVE_LAYOUT, defaultLayout, type Reply } from '../model'
import { uuid } from './files'
import type { Snapshot } from './project'

const server = new McpServer({ name: 'codex-session-trajectory', version: '0.1.0' })
const snapshots = new Map<string, Snapshot & { engine: typeof import('./engine') }>()
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true }
const privateMeta = { 'openai/visibility': 'private', ui: { visibility: ['app'] } }
const reply = (value: Reply) => ({ content: [], _meta: { trajectory: value } })
const unavailable = (message: string) => reply({ state: 'unavailable', message })
const stale = () => unavailable('Снимок больше недоступен. Обновите панель.')

// Sandboxed MCP Apps may have no localStorage. Store the panel layout separately from session logs.
const layoutFile = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'session-trajectory-layout.json')
const dimensions = z.strictObject({
  width: z.number().int().min(300).max(32768),
  height: z.number().int().min(160).max(32768),
  tokensOpen: z.boolean().optional(),
})
function readLayout() {
  try {
    const stat = lstatSync(layoutFile)
    if (stat.isFile() && stat.size < 1024)
      return dimensions.parse(JSON.parse(readFileSync(layoutFile, 'utf8')))
  } catch {
    /* First launch or invalid preferences. */
  }
  return defaultLayout
}
server.registerTool(
  SAVE_LAYOUT,
  {
    title: 'Save Session Trajectory layout',
    annotations: { ...annotations, readOnlyHint: false },
    inputSchema: dimensions.partial(),
    _meta: privateMeta,
  },
  async (patch) => {
    const temp = layoutFile + '.' + randomUUID()
    try {
      const layout = dimensions.parse({ ...readLayout(), ...patch })
      writeFileSync(temp, JSON.stringify(layout), { flag: 'wx', mode: 0o600 })
      renameSync(temp, layoutFile)
      return reply({ state: 'saved' })
    } catch {
      try {
        unlinkSync(temp)
      } catch {
        /* No temporary file. */
      }
      return unavailable('Изменение действует до закрытия панели. Не удалось сохранить настройки.')
    }
  },
)

// The opening request's identity belongs to that request only. Later calls use
// a random snapshot handle, never an ambient process/thread or a file path.
async function load(id: string, previous?: string) {
  const prior = previous ? snapshots.get(previous) : undefined
  const current = release()
  const pinned = prior?.data.id === id ? prior.engine : undefined
  if (!pinned && !compatible(current)) return unavailable('Для новой сборки перезапустите Codex.')
  const engine = pinned ?? (await engineFor(current))
  const { readHistory, Unavailable, project } = engine
  try {
    const snapshot = project(await readHistory(id))
    const handle = randomUUID()
    if (snapshots.size >= 3) snapshots.delete(snapshots.keys().next().value!)
    snapshots.set(handle, { ...snapshot, engine })
    return reply({
      state: 'session',
      layout: readLayout(),
      handle,
      data: snapshot.data,
    })
  } catch (error) {
    return unavailable(
      error instanceof Unavailable
        ? error.message
        : 'Не удалось прочитать локальный журнал. Проверьте доступ, целостность файла и поддержку Zstandard в Node.js.',
    )
  }
}
server.registerTool(
  OPEN,
  {
    title: 'Codex Session Trajectory',
    description: 'View the current local session in the conversation panel.',
    inputSchema: z.strictObject({}),
    annotations,
    _meta: {
      ...privateMeta,
      ui: { resourceUri: UI, visibility: ['app'] },
      'openai/ui': { entrypoints: [{ type: 'thread' }] },
      'openai/outputTemplate': UI,
    },
  },
  async (_, extra) => {
    const ids = [extra._meta?.thread_id, extra._meta?.threadId].filter((v) => v !== undefined)
    const id = ids[0]
    if (typeof id !== 'string' || !uuid.test(id) || ids.some((v) => v !== id))
      return unavailable(
        'Codex не передал однозначный ID диалога. Вставьте полный ID, чтобы открыть локальную копию.',
      )
    return load(id)
  },
)
server.registerTool(
  READ,
  {
    title: 'Read local session by exact ID',
    inputSchema: { id: z.string().regex(uuid), previous: z.string().optional() },
    annotations,
    _meta: privateMeta,
  },
  ({ id, previous }) => load(id, previous),
)
server.registerTool(
  DETAIL,
  {
    title: 'Inspect selected event',
    inputSchema: { handle: z.string(), key: z.string() },
    annotations,
    _meta: privateMeta,
  },
  async ({ handle, key }) => {
    const snapshot = snapshots.get(handle)
    const d = snapshot?.details.get(key)
    return d && snapshot ? reply({ state: 'detail', detail: snapshot.engine.describe(d) }) : stale()
  },
)
server.registerTool(
  IMAGE,
  {
    title: 'Preview an attached image',
    inputSchema: z.strictObject({
      handle: z.string(),
      key: z.string(),
      index: z.number().int().min(0).max(63),
      offset: z.number().int().nonnegative(),
      local: z.boolean().default(false),
    }),
    annotations,
    _meta: privateMeta,
  },
  async ({ handle, key, index, offset, local }) => {
    const snapshot = snapshots.get(handle)
    if (!snapshot) return stale()
    const picture = snapshot.details.get(key)?.message?.pictures[index]
    const result =
      picture && (await snapshot.engine.imageChunk(picture, offset, local).catch(() => undefined))
    return result ? reply({ state: 'image', ...result }) : unavailable('Изображение недоступно.')
  },
)
// Polls return only the build ID. The panel requests packaged UI chunks on explicit apply.
server.registerTool(
  BUILD,
  {
    title: 'Check installed Session Trajectory build',
    annotations,
    _meta: privateMeta,
    inputSchema: z.strictObject({
      version: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      offset: z.number().int().nonnegative().optional(),
    }),
  },
  async ({ version, offset = 0 }) => {
    const r = release()
    const info = { state: 'build' as const, version: r.id, restart: !compatible(r) }
    if (!version || info.restart) return reply(info)
    if (version !== r.id) return unavailable('Сборка изменилась. Проверьте обновление ещё раз.')
    const text = JSON.stringify({ js: r.js, css: r.css })
    let end = offset + 64000
    // Avoid splitting a UTF-16 surrogate pair across JSON-RPC responses.
    if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
    const chunk = text.slice(offset, end)
    return reply({ ...info, chunk, more: offset + chunk.length < text.length })
  },
)
registerAppResource(server, 'Session Trajectory', UI, {}, async () => ({
  contents: [
    {
      uri: UI,
      mimeType: RESOURCE_MIME_TYPE,
      text: page(release()),
      _meta: { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [] } } },
    },
  ],
}))
const icons = (['light', 'dark'] as const).map((theme): Icon => {
  const file = theme === 'light' ? 'icon.png' : 'icon-dark.png'
  const image = readFileSync(new URL('../assets/' + file, import.meta.url), 'base64')
  return { theme, mimeType: 'image/png', sizes: ['96x96'], src: 'data:image/png;base64,' + image }
})

// McpServer.registerTool drops icons in SDK 1.x. Add them to the thread entry in tools/list.
class TrajectoryTransport extends StdioServerTransport {
  override send(message: JSONRPCMessage) {
    if ('result' in message && Array.isArray(message.result.tools)) {
      const entry = message.result.tools.find((tool) => tool.name === OPEN)
      if (entry) entry.icons = icons
    }
    return super.send(message)
  }
}

await server.connect(new TrajectoryTransport())
