import { App } from '@modelcontextprotocol/ext-apps'
import type { Reply } from '../model'

declare global {
  interface Window {
    trajectoryApp?: App
    trajectoryDispose?: () => void
    trajectoryRender?: (reply: Reply) => void
  }
}
const app = (window.trajectoryApp ??= new App(
  { name: 'Codex Session Trajectory', version: '0.1.0' },
  {},
  { autoResize: false },
))
const theme = (ctx?: { theme?: string }) => {
  if (ctx?.theme) document.documentElement.dataset.theme = ctx.theme
}
export function start(onResult: (reply: Reply) => void, teardown: () => void) {
  window.trajectoryRender = onResult
  window.trajectoryDispose = teardown
  let received = false
  const failure = () => {
    if (!received)
      onResult({
        state: 'unavailable',
        message:
          'Нет ответа от MCP Apps. Откройте панель из меню диалога Codex и проверьте подключение плагина.',
      })
  }
  const timer = setTimeout(failure, 12000)
  app.ontoolresult = (r) => {
    const value = r._meta?.trajectory as Reply | undefined
    if (value) {
      received = true
      clearTimeout(timer)
      window.trajectoryRender?.(value)
    } else failure()
  }
  app.onhostcontextchanged = theme
  app.onteardown = async () => {
    clearTimeout(timer)
    window.trajectoryDispose?.()
    return {}
  }
  app
    .connect()
    .then(() => theme(app.getHostContext()))
    .catch(failure)
}
export async function call(name: string, args: Record<string, unknown>) {
  const res = await app.callServerTool({ name, arguments: args }, { timeout: 30000 })
  const value = res._meta?.trajectory as Reply | undefined
  if (!value || res.isError) throw Error('Codex не вернул данные панели. Проверьте подключение MCP.')
  if (value.state === 'unavailable') throw Error(value.message)
  return value
}
export async function visit(url: string) {
  const response = await app.openLink({ url }, { timeout: 3500 })
  if (response.isError) throw Error()
}
