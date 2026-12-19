import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { decodeFrames } from './zstd'
import { join, basename, resolve } from 'node:path'
import { homedir } from 'node:os'
import type { JsonMap } from '../model'

export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
export class Unavailable extends Error {}
export interface Source {
  file: string
  line: number
  raw: JsonMap
}
export interface History {
  meta: JsonMap
  archived: boolean
  records: Source[]
  warnings: string[]
}
interface Candidate {
  path: string
  archived: boolean
  thread: string
  rollout: string
  modified: number
}
const MB = 1024 * 1024
const fail = (message: string): never => {
  throw new Unavailable(message)
}
const limit = () =>
  fail('Локальный журнал превышает лимит чтения. До 96 МиБ на историю, 16 МиБ на строку и 100 000 записей.')
const notFound =
  'Локальный журнал с этим ID не найден. Облачная сессия доступна только при наличии локальной копии.'

// Only enumerate filenames. Neither prompts nor a "most recent" fallback are needed.
async function discover(home: string) {
  const found: Candidate[] = []
  let left = 100_000
  async function visit(dir: string, archived: boolean, depth: number) {
    if (depth > 12) return
    const stat = await lstat(dir).catch(() => null)
    if (!stat?.isDirectory() || (await realpath(dir)) !== dir) return
    for await (const item of await opendir(dir)) {
      if (--left < 0) fail('Слишком много файлов в каталогах сессий.')
      const path = join(dir, item.name)
      if (item.isDirectory()) await visit(path, archived, depth + 1)
      if (!item.isFile()) continue
      const match = /^rollout-.*?([a-f0-9-]{36})(?:_([a-f0-9-]{36}))?\.jsonl(?:\.zst)?$/i.exec(item.name)
      if (!match || !uuid.test(match[1]) || (match[2] && !uuid.test(match[2]))) continue
      const info = await lstat(path).catch(() => null)
      if (info?.isFile() && info.nlink === 1)
        found.push({
          path,
          archived,
          thread: match[1],
          rollout: match[2] ?? match[1],
          modified: info.mtimeMs,
        })
    }
  }
  await visit(join(home, 'sessions'), false, 0)
  await visit(join(home, 'archived_sessions'), true, 0)
  return found.sort((a, b) => b.modified - a.modified)
}

interface Boundary {
  thread_id: string
  end_byte_offset: number
  end_ordinal_exclusive: number
}
export async function readHistory(
  id: string,
  base = process.env.CODEX_HOME || join(homedir(), '.codex'),
): Promise<History> {
  if (!uuid.test(id)) fail('Нужен полный ID локального диалога.')
  const home = await realpath(resolve(base)).catch(() => fail(notFound))
  const found = await discover(home)
  const target = found.find((f) => f.thread === id) ?? fail(notFound)
  const warnings = new Set<string>()
  const visited = new Set<string>()
  let remaining = 96 * MB,
    linesLeft = 100_000
  async function segment(file: Candidate, until?: Boundary): Promise<{ meta: JsonMap; records: Source[] }> {
    if (visited.has(file.path) || visited.size >= 64)
      fail('Некорректная или слишком длинная цепочка истории.')
    visited.add(file.path)
    const records: Source[] = []
    let meta: JsonMap | undefined, ordinal: number | undefined
    let line = 0,
      offset = 0
    const handle = await open(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.nlink !== 1 || (await realpath(file.path)) !== file.path)
        fail('Небезопасный путь к журналу.')
      if (stat.size > 96 * MB && (!until || file.path.endsWith('.zst'))) limit()
      const input = handle.createReadStream({ autoClose: false, end: Math.max(0, stat.size - 1) })
      const stream = file.path.endsWith('.zst') ? decodeFrames(input) : input
      let tail: Buffer = Buffer.alloc(0)
      const consume = (bytes: Buffer, newline: boolean) => {
        if (--linesLeft < 0 || bytes.length > 16 * MB) limit()
        line++
        offset += bytes.length + Number(newline)
        if (until && offset > until.end_byte_offset) fail('Граница истории попала внутрь строки.')
        let raw
        try {
          raw = JSON.parse(bytes.toString('utf8'))
        } catch {
          if (!meta || until) fail('Повреждён заголовок или сегмент истории.')
          warnings.add('Пропущены повреждённые или недописанные строки. Данные неполны.')
          return
        }
        if (!raw || typeof raw.type !== 'string' || !raw.payload || typeof raw.payload !== 'object') {
          if (!meta || until) fail('Неизвестный формат журнала.')
          warnings.add('Пропущены строки неизвестного формата.')
          return
        }
        if (!meta) {
          if (raw.type !== 'session_meta' || (raw.payload.id ?? raw.payload.session_id) !== file.thread)
            fail('ID в заголовке журнала не совпадает с выбранным диалогом.')
          meta = raw.payload as JsonMap
          if (meta.history_mode === 'paginated' || meta.history_base || until)
            ordinal = meta.history_base?.end_ordinal_exclusive ?? 0
        }
        if (ordinal !== undefined && raw.ordinal !== ordinal++)
          fail('Нарушена последовательность сегментов истории.')
        if (
          line > 1 &&
          Number.isSafeInteger(meta.subagent_history_start_ordinal) &&
          raw.ordinal < meta.subagent_history_start_ordinal
        )
          return
        if (!until || line !== 1) records.push({ raw, file: basename(file.path), line })
      }
      try {
        outer: for await (const chunk of stream) {
          remaining -= chunk.length
          if (remaining < 0) limit()
          const buf = tail.length ? Buffer.concat([tail, chunk]) : (chunk as Buffer)
          let pos = 0
          for (;;) {
            const nl = buf.indexOf(10, pos)
            if (nl === -1) break
            consume(buf.subarray(pos, nl), true)
            if (until && offset === until.end_byte_offset) break outer
            pos = nl + 1
          }
          tail = buf.subarray(pos)
          if (tail.length > 16 * MB) limit()
        }
        if (!until && tail.length) consume(tail, false)
      } finally {
        input.destroy()
      }
      if (until && (offset !== until.end_byte_offset || ordinal !== until.end_ordinal_exclusive))
        fail('Недоступна подтверждённая граница родительской истории.')
    } finally {
      await handle.close()
    }
    if (!meta) return fail('Пустой журнал. Обновите панель после записи первого события.')
    const pointer = meta.history_base as Boundary | undefined
    if (!pointer) return { records, meta }
    if (
      !uuid.test(pointer.thread_id) ||
      !Number.isSafeInteger(pointer.end_byte_offset) ||
      pointer.end_byte_offset <= 0 ||
      !Number.isSafeInteger(pointer.end_ordinal_exclusive) ||
      pointer.end_ordinal_exclusive <= 0
    )
      fail('Некорректная ссылка на предыдущий сегмент.')
    const parent = found.find((f) => f.rollout === pointer.thread_id)
    if (!parent) {
      warnings.add('Предыдущий сегмент недоступен. Показана только локальная часть истории.')
      return { records, meta }
    }
    const older = await segment(parent, pointer)
    return { meta, records: [...older.records, ...records] }
  }
  const { meta, records } = await segment(target)
  return { meta, records, archived: target.archived, warnings: [...warnings] }
}
