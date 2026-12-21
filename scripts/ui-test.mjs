import assert from 'node:assert/strict'
import { access, mkdir, readFile, rm, cp, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fixture, id, other, sample, event } from '../tests/fixture.ts'
import { DETAIL, OPEN, READ, PAGE, UI, SAVE_LAYOUT } from '../src/model.ts'

const f = await fixture()
const root = join(f.home, 'package')
await cp(resolve('build/plugins/codex-session-explorer'), root, { recursive: true })
const descriptor = JSON.parse(await readFile(join(root, '.mcp.json'), 'utf8')).mcpServers[
  'codex-session-explorer'
]
const history = await fixture([
  ...sample,
  ...Array.from({ length: 670 }, (_, i) => event(16000 + i, 'other_event', { text: String(i) })),
])
const client = new Client({ name: 'synthetic-test', version: '1.0' })
const rpc = (name, args = {}, meta = {}) => client.callTool({ name, arguments: args, _meta: meta })
const errors = [],
  opened = []
let browser
try {
  await client.connect(
    new StdioClientTransport({
      ...descriptor,
      cwd: root,
      env: { CODEX_HOME: f.home, PATH: process.env.PATH },
    }),
  )
  const { tools } = await client.listTools()
  assert.equal(tools.length, 6)
  assert.ok(
    tools.every(
      (t) =>
        t.annotations.readOnlyHint === (t.name !== SAVE_LAYOUT) && String(t._meta.ui.visibility) === 'app',
    ),
  )
  const entry = tools.find((t) => t.name === OPEN)
  assert.deepEqual(entry._meta['openai/ui'].entrypoints, [{ type: 'thread' }])
  assert.equal(entry._meta.ui.resourceUri, UI)
  const { contents } = await client.readResource({ uri: UI })
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app')
  const pageHTML = contents[0].text
  const missing = await rpc(OPEN)
  assert.equal(missing._meta.explorer.state, 'unavailable')
  assert.equal((await rpc(OPEN, {}, { threadId: id, thread_id: other }))._meta.explorer.state, 'unavailable')
  assert.equal((await rpc(OPEN, {}, { thread_id: other }))._meta.explorer.state, 'unavailable')
  const initial = await rpc(OPEN, {}, { thread_id: id })
  assert.equal(initial._meta.explorer.state, 'session')
  assert.deepEqual(initial.content, [])
  assert.equal(initial.structuredContent, undefined)
  assert.equal(JSON.stringify(initial).includes('DO_NOT_SEND'), false)
  const { handle, data } = initial._meta.explorer
  const key = data.events.find((e) => e.call === 'test-run').key
  assert.equal((await rpc(DETAIL, { key, handle }))._meta.explorer.state, 'detail')
  assert.equal((await rpc(DETAIL, { key, handle: 'expired' }))._meta.explorer.state, 'unavailable')
  const long = new Client({ name: 'long-test', version: '1.0' })
  try {
    await long.connect(
      new StdioClientTransport({
        ...descriptor,
        cwd: root,
        env: { CODEX_HOME: history.home, PATH: process.env.PATH },
      }),
    )
    const summary = (await long.callTool({ name: READ, arguments: { id } }))._meta.explorer
    assert.equal(summary.data.events.length, 320)
    const previous = (
      await long.callTool({ name: PAGE, arguments: { handle: summary.handle, before: summary.before } })
    )._meta.explorer
    assert.equal(previous.events.at(-1).preview, '349')
  } finally {
    await long.close()
  }
  console.log(
    'MCP: packaged stdio launcher, thread binding, resource, app-only privacy, paging and event details OK',
  )
  if (!process.env.MCP_ONLY) {
    const locations = [
      process.env.CHROMIUM_PATH,
      chromium.executablePath(),
      join(
        homedir(),
        'Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell',
      ),
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/chromium',
    ]
    let executablePath
    for (const loc of locations)
      if (
        loc &&
        (await access(loc).then(
          () => true,
          () => false,
        ))
      ) {
        executablePath = loc
        break
      }
    assert.ok(executablePath, 'Set CHROMIUM_PATH to an existing Chromium executable')
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--disable-background-networking'],
    })
    const page = await browser.newPage({
      viewport: { width: 1080, height: 740 },
      timezoneId: 'Europe/Moscow',
    })
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('console', (e) => {
      if (e.type() === 'error') console.error(e.text().slice(0, 250))
    })
    await page.route('**/*', (route) => {
      errors.push('unexpected network')
      return route.abort()
    })
    const saves = []
    await page.exposeFunction('callLocal', async (name, args) => {
      const result = await rpc(name, args)
      if (name === SAVE_LAYOUT) saves.push({ args, result: result._meta?.explorer })
      return result
    })
    await page.exposeFunction('recordLink', (url) => opened.push(url))
    page.setDefaultTimeout(4500)
    await mkdir('test-output', { recursive: true })
    const boot = async (result) => {
      await page.setContent(
        '<style>body{margin:0}iframe{display:block;border:0;width:100%;height:100%}</style><iframe sandbox="allow-scripts"></iframe>',
      )
      await page.evaluate(
        ({ html, result }) => {
          const iframe = document.querySelector('iframe')
          window.onmessage = async (e) => {
            if (e.source !== iframe.contentWindow) return
            const { id, method, params } = e.data
            const send = (data) => iframe.contentWindow.postMessage({ jsonrpc: '2.0', ...data }, '*')
            const ok = (result) => send({ id, result })
            if (method === 'ui/initialize') {
              ok({
                protocolVersion: '2026-01-26',
                hostInfo: { name: 'synthetic', version: '1.0.0' },
                hostCapabilities: { serverTools: {}, openLinks: {} },
                hostContext: { theme: 'light', displayMode: 'fullscreen', locale: 'ru-RU' },
              })
            } else if (method === 'ui/notifications/initialized')
              send({ method: 'ui/notifications/tool-result', params: result })
            else if (method === 'tools/call') ok(await window.callLocal(params.name, params.arguments))
            else if (method === 'ui/open-link') {
              await window.recordLink(params.url)
              window.sentLink = true
              ok({})
            } else if (id != null) send({ id, error: { code: -32601, message: 'Unsupported' } })
          }
          iframe.srcdoc = html
        },
        { html: pageHTML, result },
      )
    }
    await boot(initial)
    const frame = page.frameLocator('iframe')
    const element = (s) => frame.locator(s)
    const shot = async (name) => {
      await page.waitForTimeout(220)
      await page.screenshot({ path: 'test-output/' + name + '.png' })
    }
    const tool = element('[data-key="' + key + '"]')
    const weight = (selector) =>
      element(selector)
        .first()
        .evaluate((el) => getComputedStyle(el).fontWeight)
    assert.equal(await weight('.event.user .preview'), '700')
    assert.equal(await weight('.event.assistant .preview'), '700')
    assert.equal(await weight('.event.usage .label'), '500')
    assert.equal(await weight('.event.usage .preview'), '400')
    assert.equal(await weight('.event.tool .label'), '500')
    assert.equal(await weight('.event.tool .preview'), '400')
    assert.equal(await weight('.turnHeader .turnNumber'), '500')
    assert.equal(await weight('.turnHeader .prompt'), '400')
    await tool.click()
    await frame.getByText('Schema', { exact: true }).first().waitFor()
    await shot('wide')
    await frame.getByText('Payload', { exact: true }).first().click()
    const block = element('.code pre')
    const copy = element('.code button')
    // Exercise both paths without replacing the user's system clipboard.
    await block.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (value) => {
            if (window.denyClipboard) throw new Error('Denied')
            window.copied = value
          },
        },
      })
      document.execCommand = (command) => {
        if (command !== 'copy') return false
        window.copied = window.getSelection().toString()
        return true
      }
    })
    for (const denied of [false, true]) {
      await block.evaluate((_, denied) => {
        window.denyClipboard = denied
        window.getSelection().removeAllRanges()
      }, denied)
      await copy.click()
      assert.equal(await block.evaluate(() => window.copied), await block.textContent())
      await element('.code [data-help=cmd] b').evaluate((key) => window.getSelection().selectAllChildren(key))
      await copy.click()
      assert.equal(await block.evaluate(() => window.copied), '"cmd"')
    }
    await block.evaluate(() => {
      window.getSelection().removeAllRanges()
      delete navigator.clipboard
      delete document.execCommand
    })
    await element('.code [data-help=cmd]').click({ modifiers: ['Alt'] })
    await element('.popover').getByText('Команда', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await frame.getByText('Summary', { exact: true }).first().click()
    await element('.event.user')
      .first()
      .click({ modifiers: ['Alt'] })
    await element('.popover').getByText('Сообщение пользователя').waitFor()
    assert.equal(await tool.getAttribute('aria-pressed'), 'true')
    await element('.doc').click()
    await page.waitForFunction(() => window.sentLink === true)
    assert.deepEqual(opened, [
      'https://github.com/openai/codex/blob/main/codex-rs/history/src/rollout_payload.rs',
    ])
    await page.keyboard.press('Escape')
    await frame.getByText('Turns', { exact: true }).click()
    assert.equal(await element('.event.tool').count(), 0)
    assert.equal(await weight('.turnHeader .prompt'), '700')
    assert.ok(await element('aside').isVisible())
    const search = element('input[type=search]')
    await search.fill('tool:exec_command status:error')
    await tool.waitFor()
    assert.equal(await element('.event.tool').count(), 1)
    await search.fill('')
    await frame.getByText('Turns', { exact: true }).click()
    await frame.getByText('Duration', { exact: true }).click()
    const bounds = await element('.plot').boundingBox()
    await page.mouse.move(bounds.x + 10, bounds.y + 30)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width * 0.35, bounds.y + 30, { steps: 10 })
    await page.mouse.up()
    await element('.brush').waitFor()
    await element('[title="Сбросить диапазон"]').click()
    await frame.getByText('Duration', { exact: true }).click()
    await page.setViewportSize({ width: 428, height: 780 })
    await frame.getByText('Result', { exact: true }).first().click()
    await element('.code')
      .getByText(/Expected 2/)
      .waitFor()
    await element('aside')
      .getByText(/exec_command · Ход 1/)
      .waitFor()
    await shot('narrow')
    assert.ok(
      await tool.evaluate(
        (el) =>
          el.getBoundingClientRect().bottom <= document.querySelector('aside').getBoundingClientRect().top,
      ),
      'selection remains visible in narrow view',
    )
    await element('.stats [data-help=usage]').click({ modifiers: ['Alt'] })
    await element('.popover').waitFor()
    await shot('explain')
    await page.keyboard.press('Escape')
    await element('[aria-label="Закрыть детали"]').click()
    await element('.identity').click()
    await element('[data-help=cached_input_tokens]').click({ modifiers: ['Alt'] })
    await element('.popover').getByText('Чтение из кэша').waitFor()
    await page.keyboard.press('Escape')
    await element('[aria-label="Закрыть детали"]').click()
    await tool.focus()
    await page.keyboard.press('Shift+Slash')
    await element('.popover').getByText('Вызов инструмента').waitFor()
    await page.keyboard.press('Escape')
    await tool.focus()
    await page.keyboard.press('Alt+Enter')
    await element('.popover').getByText('Вызов инструмента').waitFor()
    await page.keyboard.press('Escape')
    await page.evaluate(() =>
      document
        .querySelector('iframe')
        .contentWindow.postMessage(
          { jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'dark' } },
          '*',
        ),
    )
    await element('html[data-theme=dark]').waitFor()
    await shot('dark')
    await element('[aria-label=Обновить]').click()
    await element('[aria-label=Обновить]:enabled').waitFor()
    await page.setViewportSize({ width: 325, height: 640 })
    assert.ok(await element('body').evaluate((el) => el.scrollWidth <= innerWidth))
    const grip = element('.grip')
    const dragTo = async (x, y) => {
      await grip.hover()
      await page.mouse.down()
      await page.mouse.move(x, y, { steps: 5 })
      await page.mouse.up()
    }
    const checkLayout = async (width, height) => {
      const expected = { width, height }
      for (let n = 0; n < 60 && !saves.length; n++) await page.waitForTimeout(50)
      const saved = saves.shift()
      assert.equal(
        saved?.result?.state,
        'saved',
        JSON.stringify(saved) || 'No layout save, width ' + (await element('aside').boundingBox()).width,
      )
      assert.deepEqual(
        JSON.parse(await readFile(join(f.home, 'session-explorer-layout.json'), 'utf8')),
        expected,
      )
    }
    await page.setViewportSize({ width: 1080, height: 740 })
    const users = element('.event.user')
    const activeTab = (name) => element('.tabs [aria-pressed=true]').filter({ hasText: name }).waitFor()
    await users.first().click()
    await element('.tabs').getByText('Preview').click()
    await users.last().click()
    await activeTab('Preview')
    assert.match(await element('.code pre').textContent(), /Поправь фильтр/)
    await tool.click()
    await element('.tabs').getByText('Payload').waitFor()
    await activeTab('Summary')
    await users.first().click()
    await activeTab('Preview')
    await element('[aria-label="Закрыть детали"]').click()
    await element('.identity').click()
    await dragTo(580, 500)
    await checkLayout(500, 330)
    await element('[aria-label="Закрыть детали"]').click()
    await tool.click()
    assert.equal((await element('aside').boundingBox()).width, 500)
    await page.setViewportSize({ width: 428, height: 780 })
    await dragTo(210, 510)
    await checkLayout(500, 270)
    await boot(await rpc(OPEN, {}, { thread_id: id }))
    await element('.identity').click()
    assert.equal((await element('aside').boundingBox()).height, 270)
    await page.setViewportSize({ width: 1080, height: 740 })
    assert.equal((await element('aside').boundingBox()).width, 500)
    await users.first().click()
    await element('.tabs').getByText('Preview').click()
    await element('.search input').fill('type:user')
    const file = join(root, 'dist/release.json')
    const release = JSON.parse(await readFile(file, 'utf8'))
    const publish = async (patch) => {
      await writeFile(file, JSON.stringify({ ...release, ...patch }))
      await element('body').evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    }
    const engineURL = 'data:text/javascript;base64,' + Buffer.from(release.engine).toString('base64')
    for (const tag of ['one', 'two']) {
      await publish({
        js: release.js + '\ndocument.documentElement.dataset.run="' + tag + '"',
        css: release.css + '\nbody{--test-build:' + tag + '}',
        engine: `export * from "${engineURL}"; import {project as base} from "${engineURL}"; export function project(h){const s=base(h);s.data.models.push("${tag}");return s}`,
      })
      await element('.release button').waitFor()
      assert.notEqual(await element('html').getAttribute('data-run'), tag)
      await element('.release button').click()
      await element('html[data-run="' + tag + '"]').waitFor()
      await element('.modelName[title*="' + tag + '"]').waitFor()
      await activeTab('Preview')
      assert.match(await element('.code pre').textContent(), /Почему поиск/)
      assert.equal(await element('.search input').inputValue(), 'type:user')
      assert.equal((await element('aside').boundingBox()).width, 500)
      assert.equal(
        await element('body').evaluate((el) => getComputedStyle(el).getPropertyValue('--test-build').trim()),
        tag,
      )
      await element('.release').waitFor({ state: 'detached' })
    }
    await publish({ launcher: 'different' })
    await element('.release')
      .getByText(/перезапустите Codex/)
      .waitFor()
    await publish({})
    console.log(
      'UI: two live UI + engine updates, restored selection, tab, search and width, restart warning OK',
    )
    await grip.dblclick()
    await checkLayout(365, 270)
    await boot(missing)
    await element('#sessionId').fill(id)
    await frame.getByText('Открыть', { exact: true }).click()
    await element('.timeline').waitFor()
    assert.deepEqual(errors, [])
    console.log(
      'UI: MCP Apps handshake, inspector, folds, search, modifier + keyboard help, theme, refresh and fallback OK',
    )
  }
} finally {
  await browser?.close()
  await client.close()
  for (const dir of [f.home, history.home]) await rm(dir, { recursive: true, force: true })
}
