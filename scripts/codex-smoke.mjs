// Real Codex CLI in a throwaway environment. No model turns, user config or journal access.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
const tmp = await mkdtemp(join(tmpdir(), 'trajectory-cli-'))
const options = { env: { CODEX_HOME: tmp, HOME: tmp, PATH: process.env.PATH }, cwd: tmp }
const cli = (...args) => execFileSync('codex', args, options).toString()
let child
try {
  cli('plugin', 'marketplace', 'add', resolve('build'))
  cli('plugin', 'add', 'codex-session-trajectory@session-trajectory-local')
  const list = JSON.parse(cli('plugin', 'list', '--json', '--marketplace', 'session-trajectory-local'))
  assert.equal(list.installed[0].pluginId, 'codex-session-trajectory@session-trajectory-local')
  assert.equal(list.installed[0].enabled, true)
  console.log('Plugin loaded into isolated marketplace')
  child = spawn('codex', ['app-server'], { ...options, stdio: ['pipe', 'pipe', 'ignore'] })
  const requests = new Map()
  const rl = createInterface({ input: child.stdout })
  rl.on('line', (line) => {
    const msg = JSON.parse(line)
    requests.get(msg.id)?.(msg)
  })
  let id = 0
  const send = (data) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  const request = (method, params) =>
    new Promise((ok, fail) => {
      const key = ++id
      const timeout = setTimeout(() => fail(Error('No response to ' + method)), 18000)
      requests.set(key, (res) => {
        clearTimeout(timeout)
        requests.delete(key)
        if (res.error) fail(Error(res.error.message))
        else ok(res.result)
      })
      send({ id: key, method, params })
    })
  await request('initialize', {
    clientInfo: { name: 'session_trajectory_test', version: '0.1.0' },
    capabilities: { experimentalApi: true },
  })
  send({ method: 'initialized' })
  const result = await request('mcpServerStatus/list', {})
  const server = result.data.find((s) => s.name === 'codex-session-trajectory')
  if (!server) throw Error('Server missing. Listed servers: ' + result.data.map((s) => s.name).join(','))
  console.log(server.name, Object.keys(server.tools))
  assert.deepEqual(Object.keys(server.tools).sort(), [
    'open_session_trajectory',
    'trajectory_build',
    'trajectory_inspect_event',
    'trajectory_preview_image',
    'trajectory_read_session',
    'trajectory_save_layout',
  ])
  const tool = server.tools.open_session_trajectory
  assert.equal(tool._meta.ui.resourceUri, 'ui://codex-session-trajectory/viewer.html')
  assert.equal(tool?._meta?.['openai/ui']?.entrypoints?.[0]?.type, 'thread')
  const root = resolve('build/plugins/codex-session-trajectory')
  const manifest = JSON.parse(await readFile(join(root, '.codex-plugin/plugin.json'), 'utf8'))
  for (const [theme, file] of [
    ['light', manifest.interface.logo],
    ['dark', manifest.interface.logoDark],
  ]) {
    const icon = tool.icons.find((item) => item.theme === theme)
    assert.equal(icon.mimeType, 'image/png')
    assert.equal(icon.src, 'data:image/png;base64,' + (await readFile(join(root, file), 'base64')))
  }
  console.log('Codex app-server discovered thread entrypoint with light and dark icons')
} finally {
  if (child) {
    child.stdin.end()
    child.kill()
    await new Promise((resolve) => child.once('exit', resolve))
  }
  await rm(tmp, { recursive: true, force: true })
}
