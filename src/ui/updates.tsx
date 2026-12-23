import { useEffect, useRef, useState } from 'react'
import { BUILD, READ, type Reply } from '../model'
import { call } from './bridge'
import { sameSelection } from './records'
import type { Range } from './Timeline'
import type { HiddenTypes } from './TypeFilter'

type Session = Extract<Reply, { state: 'session' }>
type Build = Extract<Reply, { state: 'build' }>
export interface View {
  snapshot: Session
  selected?: string
  merge?: boolean
  recordTab?: string
  preferredTab: string
  mcpTab?: string
  timed: boolean
  q: string
  hidden?: HiddenTypes
  range?: Range
  folded: Set<number>
  sub: boolean
  scroll: number
}
type Mount = (view: View) => void
declare global {
  interface Window {
    trajectoryMount?: Mount
  }
}

async function download(version: string) {
  let text = ''
  for (;;) {
    const r = await call(BUILD, { version, offset: text.length })
    if (r.state !== 'build' || r.version !== version || !r.chunk)
      throw Error('Сборка изменилась. Повторите попытку.')
    text += r.chunk
    if (!r.more) break
  }
  const { css, js } = JSON.parse(text)
  if (typeof css !== 'string' || typeof js !== 'string') throw Error('Некорректная сборка')
  // A new bundle only registers its mount function. Keep the old UI until it is ready.
  const script = document.createElement('script')
  script.textContent = js
  document.body.append(script)
  script.remove()
  const mount = window.trajectoryMount
  delete window.trajectoryMount
  if (!mount) throw Error('Не удалось загрузить интерфейс. Переоткройте панель.')
  return { mount, css }
}

async function reload(view: View) {
  const old = view.snapshot
  const next = await call(READ, { id: old.data.id })
  if (next.state !== 'session' || next.data.id !== old.data.id) throw Error('Сессия недоступна')
  if (view.selected && !sameSelection(old.data, next.data, view.selected)) view.selected = undefined
  view.snapshot = next
}

export function Updates({ view, busy }: { view: () => View; busy: boolean }) {
  const active = useRef(true)
  const [available, set] = useState<Build>()
  const [loading, wait] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    active.current = true
    let closed = false,
      checking = false
    async function check() {
      if (document.hidden || checking || closed) return
      checking = true
      try {
        const r = await call(BUILD, {})
        if (!closed && r.state === 'build')
          set(r.version === document.documentElement.dataset.build ? undefined : r)
      } catch {
        /* Retry on the next tick, including after a transient disconnect. */
      } finally {
        checking = false
      }
    }
    check()
    const timer = setInterval(check, 10000)
    document.addEventListener('visibilitychange', check)
    return () => {
      active.current = false
      closed = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  if (!available) return null
  if (available.restart)
    return (
      <div className="release" data-help="update" role="status">
        Для новой сборки перезапустите Codex
      </div>
    )
  async function apply(version: string) {
    wait(true)
    fail('')
    try {
      const { mount, css } = await download(version)
      if (!active.current) return
      const state = view()
      await reload(state)
      const check = await call(BUILD, {})
      if (check.state !== 'build' || check.version !== version)
        throw Error('Сборка изменилась. Повторите попытку.')
      if (!active.current) return
      const style = document.getElementById('trajectory-css')!
      const old = style.textContent
      style.textContent = css
      try {
        mount(state)
        document.documentElement.dataset.build = version
      } catch (e) {
        style.textContent = old
        throw e
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Не удалось обновить панель')
      wait(false)
    }
  }
  return (
    <div className="release" data-help="update" role="status">
      <span>{error || 'Доступно обновление'}</span>
      <button disabled={loading || busy} onClick={() => apply(available.version)}>
        {loading ? 'Применяю…' : 'Применить'}
      </button>
    </div>
  )
}
