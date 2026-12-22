import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { z } from 'zod'
import type * as Engine from './engine'

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const launcher = hash(readFileSync(new URL(import.meta.url)))
const file = new URL('./release.json', import.meta.url)
const schema = z.strictObject({
  launcher: z.string(),
  engine: z.string().min(1),
  js: z.string().min(1),
  css: z.string().min(1),
})
type Release = z.infer<typeof schema> & { id: string; stamp: string }
let cached: Release | undefined
export function release(): Release {
  const stat = statSync(file)
  const stamp = [stat.ino, stat.mtimeMs, stat.size].join(':')
  if (cached?.stamp === stamp) return cached
  const raw = readFileSync(file, 'utf8')
  const parsed = schema.parse(JSON.parse(raw))
  return (cached = { ...parsed, stamp, id: hash(raw) })
}
export function compatible(r: Release) {
  return r.launcher === launcher
}
export async function engineFor(r: Release): Promise<typeof Engine> {
  // The only module source is the installed package. No path or code comes from tool arguments.
  return import('data:text/javascript;base64,' + Buffer.from(r.engine).toString('base64'))
}
export function page(r: Release) {
  return `<!doctype html><html lang="ru" data-build="${r.id}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Codex Session Trajectory</title><style id="trajectory-css">${r.css}</style></head><body><div id="root"></div><script>${r.js.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
}
