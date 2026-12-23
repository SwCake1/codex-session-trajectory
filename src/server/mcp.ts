import type { Detail, JsonMap } from '../model'
import { decodeMcp, omittedText, parseObject, wallHeader } from '../mcp'
import { clip } from './clip'
import type { Picture } from './images'

const scalar = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim() : ''
const short = (s: string) => clip(clip(s, 350, '').replace(/\s+/g, ' ').trim(), 80)

function argument(args: JsonMap) {
  const mr = scalar(args.merge_request_iid ?? args.mergeRequestIid)
  if (mr) return '!' + mr
  const file = scalar(args.filePath ?? args.file_path ?? args.path)
  if (file) return file.split(/[\\/]/).at(-1) || file
  const pipeline = scalar(args.pipeline_id)
  if (pipeline) return '#' + pipeline
  for (const key of [
    'issue_key',
    'issueKey',
    'query',
    'jql',
    'pattern',
    'title',
    'name',
    'source_branch',
    'url',
    'id',
    'prompt',
  ]) {
    if (scalar(args[key])) return scalar(args[key])
  }
  const pair = Object.entries(args).find(
    ([k, v]) => !/^(?:tabIdentifier|page|per_page|offset|limit|fields|ref)$/i.test(k) && scalar(v),
  )
  return pair ? pair[0] + '=' + scalar(pair[1]) : scalar(args.tabIdentifier)
}

function outcome(value: unknown): string {
  if (typeof value === 'string') {
    const text = value.replace(/^Truncated tool output:\s*/, '').trimStart()
    if (/^(<\?php|import |from |package |#include |\/\/|#!|\{\s*"|\[\s*\{)/.test(text)) return ''
    return text.split('\n', 1)[0].replace(/\*\*|^#+\s+|`/g, '')
  }
  if (Array.isArray(value)) return 'Элементов: ' + value.length
  if (!value || typeof value !== 'object') return scalar(value)
  const v = value as JsonMap
  if (v.buildResult === 'The project built successfully.') return 'Сборка успешна'
  const windows = scalar(v.message).match(/workspacePath: [^\n]*/g)
  if (windows) {
    const name = windows[0]
      .split('/')
      .at(-1)
      ?.replace(/\.(xcworkspace|xcodeproj)$/, '')
    return 'Окон: ' + windows.length + (name ? ' · ' + name : '')
  }
  for (const field of [
    'error',
    'Err',
    'buildResult',
    'message',
    'title',
    'summary',
    'status',
    'name',
    'result',
  ]) {
    const text = scalar(v[field]?.message ?? v[field])
    if (text) return text
  }
  for (const [k, x] of Object.entries(v)) {
    if (Array.isArray(x)) return k + ': ' + x.length
    if (scalar(x)) return k + ': ' + scalar(x)
  }
  return ''
}

export function mcpSummary(args: unknown, result: string | undefined, fallback?: string) {
  const input = short(fallback || (args && typeof args === 'object' ? argument(args) : scalar(args)))
  const first = result === undefined ? undefined : decodeMcp(result).parts[0]
  const output = first?.type === 'image' ? first.name : first ? short(outcome(parseObject(first.text))) : ''
  if (output && input === (args as JsonMap)?.tabIdentifier) return output
  return [input, output !== input ? output : ''].filter(Boolean).join(' → ')
}

export function mcpDetail(
  payload: string | undefined,
  result: string | undefined,
  output: unknown,
  pictures: Picture[],
): Pick<Detail, 'payload' | 'result' | 'mcp'> {
  const wall = typeof output === 'string' ? wallHeader.exec(output) : null
  const wallMs = wall ? Number(wall[1]) * 1000 : undefined
  const mcp: NonNullable<Detail['mcp']> = {
    payloadBytes: payload === undefined ? undefined : Buffer.byteLength(payload),
    resultBytes: result === undefined ? undefined : Buffer.byteLength(result),
    wallMs: Number.isFinite(wallMs) ? wallMs : undefined,
  }
  const detail = { payload, result, mcp }
  if (result === undefined) return detail
  pictures.length = 0
  const { texts } = decodeMcp(result, pictures)
  if (texts.length) {
    mcp.characters = 0
    mcp.textBytes = 0
    for (const text of texts) {
      mcp.textBytes += Buffer.byteLength(text)
      for (const _ of text) mcp.characters++
      if (/^Truncated tool output:/i.test(text) || omittedText.test(text)) mcp.truncated = true
    }
  }
  return detail
}
