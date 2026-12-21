import type { Entry, JsonMap } from '../model'

type Preview = Pick<Entry, 'preview' | 'toolIcon' | 'lineCounts'>
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string')
const file = (path: string) => path.split(/[\\/]/).at(-1) || path
const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ')

function command(value: unknown) {
  if (!strings(value)) return text(value)
  const [shell, flag, script] = value
  if (value.length === 3 && /^(?:ba|z|da)?sh$/.test(file(shell)) && /^-(?:lc|c)$/.test(flag))
    return text(script)
  return text(value.join(' '))
}

function shellPreview(cmd: string): Preview {
  const toolIcon = /^(?:cat|head|tail|less|more)\s/.test(cmd)
    ? 'read'
    : /^(?:rg|grep|find|fd|git grep)\s/.test(cmd)
      ? 'search'
      : 'terminal'
  return { preview: cmd, toolIcon }
}

// Match only a complete, single call. Don't interpret expressions or run journal code.
function wrappedExec(input: string): Preview | undefined {
  if (input.length > 16000) return
  const code = input.trim().replace(/;$/, '')
  const wrappers = [
    ['text(await tools.exec_command(', '))'],
    ['text((await tools.exec_command(', ')).output)'],
  ]
  const wrapper = wrappers.find(([start, end]) => code.startsWith(start) && code.endsWith(end))
  if (!wrapper) return
  const args = code.slice(wrapper[0].length, -wrapper[1].length).trim()
  const match =
    /^\{\s*"?cmd"?\s*:\s*(`[^`]*`|'[^'\r\n]*'|"(?:[^"\\]|\\.)*")(\s*(?:,\s*(?:max_output_tokens|yield_time_ms)\s*:\s*\d+\s*)*)\}$/.exec(
      args,
    )
  if (!match) return
  const literal = match[1]
  if (literal.startsWith('`') && literal.includes('${')) return
  try {
    const cmd = literal.startsWith('"')
      ? JSON.parse(literal)
      : !literal.includes('\\') && literal.slice(1, -1)
    if (text(cmd)) return shellPreview(cmd)
  } catch {
    return
  }
}

function diffCounts(diff: string) {
  let added = 0,
    removed = 0,
    hunk = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) hunk = true
    else if (hunk && line.startsWith('+')) added++
    else if (hunk && line.startsWith('-')) removed++
  }
  if (hunk) return { added, removed }
}

function changeCounts(change: JsonMap, kind: string | undefined) {
  if (typeof change.unified_diff === 'string') return diffCounts(change.unified_diff)
  const body = change.content ?? change.diff
  if (typeof body !== 'string') return
  if (kind === 'update') return diffCounts(body)
  if (kind === 'add' || kind === 'delete') {
    const lines = body ? body.replace(/\n$/, '').split('\n').length : 0
    return { added: kind === 'add' ? lines : 0, removed: kind === 'delete' ? lines : 0 }
  }
}

function patchPreview(changes: unknown): Preview | undefined {
  if (!changes || typeof changes !== 'object') return
  const names: string[] = []
  let added = 0,
    removed = 0,
    complete = true
  for (const [key, change] of Object.entries(changes)) {
    if (!change || typeof change !== 'object') return
    const path = Array.isArray(changes) ? text(change.path) : text(key)
    if (!path) return
    const moved = text(change.move_path ?? change.kind?.move_path ?? change.kind?.movePath)
    names.push(moved ? file(path) + ' → ' + file(moved) : file(path))
    const counts = changeCounts(change, change.type ?? change.kind?.type ?? change.kind)
    if (!counts) complete = false
    else {
      added += counts.added
      removed += counts.removed
    }
  }
  if (!names.length) return
  return {
    preview: names.slice(0, 3).join(', ') + (names.length > 3 ? ' и ещё ' + (names.length - 3) : ''),
    toolIcon: 'edit',
    lineCounts: complete && added + removed > 0 ? { added, removed } : undefined,
  }
}

function literalPatch(input: string): Preview | undefined {
  const lines = input.trim().split(/\r?\n/)
  if (lines[0] !== '*** Begin Patch' || lines.at(-1) !== '*** End Patch') return
  const names: string[] = []
  let added = 0,
    removed = 0,
    complete = true
  for (const line of lines.slice(1, -1)) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line)
    if (header) {
      names.push(file(header[2]))
      if (header[1] === 'Delete') complete = false
    } else if (line.startsWith('*** Move to: ') && names.length) {
      names[names.length - 1] += ' → ' + file(line.slice(13))
    } else if (line.startsWith('+')) added++
    else if (line.startsWith('-')) removed++
    else if (line.startsWith('*** ') && line !== '*** End of File') return
  }
  if (names.length)
    return {
      preview: names.join(', '),
      toolIcon: 'edit',
      lineCounts: complete && added + removed > 0 ? { added, removed } : undefined,
    }
}

export function toolPreview(label: string, payload: unknown): Preview | undefined {
  const name = label.split(/\.|__/).at(-1)!.replaceAll('-', '_')
  const p: JsonMap = payload && typeof payload === 'object' ? payload : {}
  const path = text(p.path ?? p.file_path ?? p.filePath)
  const query = text(p.query ?? p.pattern)
  const repo =
    text(p.repository_full_name ?? p.repository) ??
    (text(p.owner) && text(p.repo) ? p.owner + '/' + p.repo : text(p.repo))
  switch (name) {
    case 'exec':
      if (typeof payload === 'string') return wrappedExec(payload)
      break
    case 'exec_command':
    case 'local_shell_call':
    case 'shell':
    case 'shell_command': {
      const cmd = command(p.cmd ?? p.command ?? p.action?.command)
      if (cmd) return shellPreview(cmd)
      break
    }
    case 'apply_patch': {
      const source = typeof payload === 'string' ? payload : (p.patch ?? p.input)
      return patchPreview(p.changes) ?? (typeof source === 'string' ? literalPatch(source) : undefined)
    }
    case 'image_view':
    case 'view_image':
      if (path) return { preview: file(path), toolIcon: 'image' }
      break
    case 'read_file':
    case 'fetch_file':
    case 'get_file_contents':
      if (path) return { preview: join(repo, path), toolIcon: 'read' }
      break
    case 'search':
    case 'search_files':
    case 'search_repositories':
    case 'search_code':
    case 'web_search': {
      const q =
        query ??
        text(p.action?.query) ??
        (strings(p.action?.queries) ? p.action.queries.join(', ') : undefined)
      if (q) return { preview: join(q, repo, path), toolIcon: 'search' }
      break
    }
    case 'query_docs':
    case 'resolve_library_id': {
      const library = text(p.libraryId ?? p.library_id ?? p.libraryName ?? p.library_name)
      if (library || query) return { preview: join(library, query), toolIcon: 'search' }
      break
    }
    case 'spawn_agent':
    case 'followup_task':
    case 'send_message':
    case 'send_input': {
      const task = join(
        text(p.task_name ?? p.target ?? p.agent_name ?? p.name ?? p.agent_type),
        text(p.message ?? p.prompt),
      )
      if (task) return { preview: task, toolIcon: 'agent' }
      break
    }
    case 'wait':
    case 'wait_agent':
    case 'write_stdin': {
      const targets = p.ids ?? p.receiver_thread_ids
      const target = text(p.target) ?? (strings(targets) ? targets.join(', ') : undefined)
      if (target) return { preview: target, toolIcon: 'wait' }
      if (p.cell_id != null && (text(p.cell_id) || Number.isSafeInteger(p.cell_id)))
        return { preview: 'Ячейка ' + p.cell_id, toolIcon: 'wait' }
      if (Number.isSafeInteger(p.session_id) && !p.chars)
        return { preview: 'Процесс ' + p.session_id, toolIcon: 'wait' }
      break
    }
  }
}
