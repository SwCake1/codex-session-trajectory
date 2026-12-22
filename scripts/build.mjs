import { build as vite } from 'vite'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { rename, cp, writeFile, mkdir, readFile } from 'node:fs/promises'
const root = 'build/plugins/codex-session-trajectory'
const out = root + '/dist'
await mkdir('build/.agents/plugins', { recursive: true })
await cp('marketplace.json', 'build/.agents/plugins/marketplace.json')
await cp('plugin', root, { recursive: true })
await mkdir(out, { recursive: true })
const sdk = await build({
  entryPoints: ['src/server/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: { js: "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);" },
  outfile: out + '/server.mjs',
  metafile: true,
  minify: true,
})
const result = await vite({
  configFile: false,
  publicDir: false,
  build: {
    write: false,
    target: 'es2022',
    cssCodeSplit: false,
    lib: { entry: 'src/ui/main.tsx', name: 'Trajectory', formats: ['iife'] },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  define: { 'process.env.NODE_ENV': '"production"' },
})
const files = (Array.isArray(result) ? result[0] : result).output
const js = files.find((f) => f.type === 'chunk')
const css = files.find((f) => f.fileName.endsWith('.css')).source
const engine = await build({
  entryPoints: ['src/server/engine.ts'],
  platform: 'node',
  target: 'node24',
  bundle: true,
  format: 'esm',
  write: false,
  minify: true,
})
const launcher = createHash('sha256')
  .update(await readFile(out + '/server.mjs'))
  .digest('hex')
const release = JSON.stringify({ launcher, engine: engine.outputFiles[0].text, css, js: js.code })
await writeFile(out + '/release.tmp', release)
await rename(out + '/release.tmp', out + '/release.json')
const licenses = new Map()
for (const file of [...Object.keys(sdk.metafile.inputs), ...Object.keys(js.modules)]) {
  const prefix = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1]
  if (!prefix || licenses.has(prefix)) continue
  for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENSE-MIT', 'License.txt']) {
    try {
      licenses.set(prefix, await readFile(prefix + '/' + name, 'utf8'))
      break
    } catch {}
  }
}
await writeFile(
  root + '/THIRD_PARTY_NOTICES.txt',
  [...licenses].map(([name, body]) => name.split('node_modules/').pop() + '\n' + body).join('\n\n'),
)
