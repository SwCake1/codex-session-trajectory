import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'

const src = 'build/plugins/codex-session-trajectory/dist'
const dest = join(
  process.env.CODEX_HOME || join(homedir(), '.codex'),
  'plugins/cache/session-trajectory-local/codex-session-trajectory/0.1.0/dist',
)
const release = await readFile(join(src, 'release.json'))
const { launcher } = JSON.parse(release)
const hash = (b) => createHash('sha256').update(b).digest('hex')
async function replace(name, bytes) {
  const target = join(dest, name)
  const tmp = target + '.' + randomUUID()
  await writeFile(tmp, bytes, { flag: 'wx' })
  await rename(tmp, target)
}
const server = await readFile(join(src, 'server.mjs'))
if (hash(server) !== launcher) throw Error('Incomplete build')
const restart = hash(await readFile(join(dest, 'server.mjs'))) !== launcher
await mkdir(join(dest, '../assets'), { recursive: true })
for (const name of [
  '../assets/icon.png',
  '../assets/icon-dark.png',
  '../assets/icon.svg',
  '../.codex-plugin/plugin.json',
]) {
  await replace(name, await readFile(join(src, name)))
}
const notices = '../THIRD_PARTY_NOTICES.txt'
await replace(notices, await readFile(join(src, notices)))
if (restart) await replace('server.mjs', server)
await replace('release.json', release)
console.log('Installed', hash(release).slice(0, 10), restart ? '— restart Codex' : '— ready for Apply')
