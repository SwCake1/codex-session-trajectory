import { constants } from 'node:fs'
import { open, realpath, lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { JsonMap, PreviewPart } from '../model'
import type { presentUserMessage } from './userMessage'

export type Picture = { url?: string; path?: string }
type Mention = ReturnType<typeof presentUserMessage>
const embedded = /^data:image\/(?:png|jpeg|webp|gif);base64,/i

// Keep bytes on the server. The inspector receives only the names and per-event indices.
export function messageParts(item: JsonMap, mention: Mention) {
  if (!Array.isArray(item.content)) return
  const content: JsonMap[] = item.content
  if (!content.some((p) => p?.type === 'input_image' || p?.type === 'local_image')) return
  const parts: PreviewPart[] = []
  const pictures: Picture[] = []
  let remaining = 24000
  function text(s: string) {
    if (!s || remaining <= 0) return
    parts.push({ type: 'text', text: s.length > remaining ? s.slice(0, remaining) + '…' : s })
    remaining -= s.length
  }
  if (mention) text(mention.request)
  for (const p of content) {
    if (parts.length >= 128 || pictures.length >= 64) {
      parts.push({ type: 'text', text: '…' })
      break
    }
    if (p?.type !== 'input_image' && p?.type !== 'local_image') {
      if (!mention && typeof p?.text === 'string') text(p.text)
      else if (!mention && typeof p === 'string') text(p)
      continue
    }
    const index = pictures.length
    const url =
      p.type === 'input_image' && typeof p.image_url === 'string' && embedded.test(p.image_url)
        ? p.image_url
        : undefined
    const path =
      p.type === 'local_image' && typeof p.path === 'string' && p.path.startsWith('/') ? p.path : undefined
    const name = basename(mention?.images[index] ?? path ?? '') || 'Изображение ' + (index + 1)
    pictures.push({ url, path })
    parts.push({
      type: 'image',
      index,
      name: name.slice(0, 255),
      source: url ? 'embedded' : path ? 'local' : 'missing',
    })
  }
  return { parts, pictures }
}

// ImageView records use file URLs, while view_image arguments can contain absolute paths.
export function imageViewParts(value: unknown) {
  if (typeof value !== 'string') return
  let path = value
  if (value.startsWith('file:///')) {
    try {
      const url = new URL(value)
      if (url.host || url.search || url.hash) return
      path = fileURLToPath(url)
    } catch {
      return
    }
  }
  if (!path.startsWith('/') || path.includes('\0') || resolve(path) !== path) return
  return messageParts({ content: [{ type: 'local_image', path }] }, undefined)
}

// Load only structured paths from the journal. Never accept a path from the UI.
async function localData(path: string) {
  if (!path.startsWith(homedir() + '/') || resolve(path) !== path || !/\.(png|jpe?g|gif|webp)$/i.test(path))
    return
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 12 * 1024 * 1024 || (await realpath(path)) !== path)
    return
  const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const current = await f.stat()
    if (stat.dev !== current.dev || stat.ino !== current.ino || current.size !== stat.size) return
    const bytes = Buffer.alloc(stat.size)
    if ((await f.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) return
    const magic = bytes.subarray(0, 12).toString('hex')
    const type = magic.startsWith('89504e470d0a1a0a')
      ? 'png'
      : magic.startsWith('ffd8ff')
        ? 'jpeg'
        : /^47494638(37|39)61/.test(magic)
          ? 'gif'
          : /^52494646.{8}57454250/.test(magic)
            ? 'webp'
            : undefined
    if (type) return 'data:image/' + type + ';base64,' + bytes.toString('base64')
  } finally {
    await f.close()
  }
}

export async function imageChunk(image: Picture, offset: number, local: boolean) {
  if (!image.url && local && image.path && offset === 0) image.url = await localData(image.path)
  const value = image.url
  if (!value || (image.path && !local) || offset >= value.length) return
  const chunk = value.slice(offset, offset + 128000)
  const more = offset + chunk.length < value.length
  if (!more && image.path) image.url = undefined
  return { chunk, more }
}
