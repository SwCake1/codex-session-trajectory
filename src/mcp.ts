import type { JsonMap, PreviewPart } from './model'

export function parseObject(value: unknown) {
  if (typeof value === 'string' && /^\s*[\[{]/.test(value)) {
    try {
      return JSON.parse(value)
    } catch {
      // Incomplete JSON and ordinary text are still useful as-is.
    }
  }
  return value
}

export const wallHeader = /^Wall time: (\d+(?:\.\d+)?) seconds?\r?\nOutput:\r?\n/
export const omittedText = /…\d+ chars truncated…/

// Some size-limited records contain one intact text string in a broken MCP
// envelope (missing the closing content bracket). Decode only that string,
// keeping the original omission marker and leaving Result untouched.
function nestedEnvelope(text: string) {
  const parsed = parseObject(text)
  if (typeof parsed !== 'string' || !omittedText.test(text)) return parsed
  const start = '{"content":[{"type":"text","text":'
  const end = '},"isError":false}'
  if (!text.startsWith(start) || !text.endsWith(end)) return
  try {
    const inner = JSON.parse(text.slice(start.length, -end.length))
    if (typeof inner === 'string') return { content: [{ type: 'text', text: inner }] }
  } catch {
    // The cut may also break an escape sequence. Preserve the entire block.
  }
}

export function decodeMcp(result: string, pictures?: { url?: string }[]) {
  try {
    let decoded = unpack(parseObject(result.replace(wallHeader, '')), pictures)
    const texts = decoded.texts
    // Some servers return another serialized MCP envelope as their only text block.
    // Keep the logged text for sizing, and unwrap only recognizable envelopes.
    for (let depth = 0; depth < 3; depth++) {
      const [part] = decoded.parts
      if (decoded.parts.length !== 1 || part.type !== 'text' || !/^\s*\{/.test(part.text)) break
      const inner = nestedEnvelope(part.text)
      if (
        !Array.isArray(inner?.content) ||
        !inner.content.length ||
        !inner.content.every((b: JsonMap) => b?.type === 'text' || b?.type === 'image') ||
        !Object.keys(inner).every((key) =>
          ['content', 'structuredContent', 'structured_content', 'isError', '_meta'].includes(key),
        )
      )
        break
      decoded = unpack(inner, pictures)
    }
    return { parts: decoded.parts, texts }
  } catch {
    // Extremely deep JSON from a tool must not prevent opening the session.
    return { parts: [{ type: 'text' as const, text: result }], texts: [result] }
  }
}

function unpack(raw: JsonMap | string, pictures?: { url?: string }[]) {
  if (typeof raw === 'string') return { parts: [{ type: 'text' as const, text: raw }], texts: [raw] }
  const value = raw?.Ok ?? raw
  const structured = value?.structuredContent ?? value?.structured_content
  const content = Array.isArray(value?.content) ? value.content : undefined
  const texts: string[] = []
  const parts: PreviewPart[] = []
  const add = (text: string) => parts.push({ type: 'text', text })
  if (structured !== undefined) add(JSON.stringify(structured))
  let index = 0
  for (const block of content ?? []) {
    if (block?.type === 'image') {
      const mime = block.mimeType ?? block.mime_type
      const embedded =
        index < 64 &&
        typeof mime === 'string' &&
        /^image\/(png|jpeg|webp|gif)$/i.test(mime) &&
        typeof block.data === 'string'
      if (pictures && index < 64)
        pictures.push(embedded ? { url: 'data:' + mime + ';base64,' + block.data } : {})
      parts.push({
        type: 'image',
        index,
        name: 'Изображение ' + (index + 1),
        source: embedded ? 'embedded' : 'missing',
      })
      index++
      continue
    }
    const text = typeof block === 'string' ? block : (block?.text ?? block?.resource?.text)
    if (typeof text === 'string') {
      texts.push(text)
      if (structured !== undefined && equalJSON(parseObject(text), structured)) continue
      add(text)
    } else add(JSON.stringify(block))
  }
  if (!parts.length && !content) add(typeof value === 'string' ? value : JSON.stringify(value))
  if (!texts.length) for (const part of parts) if (part.type === 'text') texts.push(part.text)
  return { parts, texts }
}

function equalJSON(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && equalJSON((a as JsonMap)[k], (b as JsonMap)[k]))
  )
}
