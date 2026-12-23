import assert from 'node:assert/strict'
import { access, appendFile, mkdir, readFile, realpath, rm, cp, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fixture, id, other, sample, event, line } from '../tests/fixture.ts'
import { DETAIL, IMAGE, OPEN, READ, UI, SAVE_LAYOUT } from '../src/model.ts'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const demo = structuredClone(sample)
const userIndex = demo.findIndex((row) => row.payload.item?.id === 'user-01')
demo.splice(
  userIndex,
  0,
  line(490, 'response_item', {
    type: 'message',
    role: 'user',
    content: [
      { type: 'input_text', text: demo[userIndex].payload.item.content[0].text },
      { type: 'input_text', text: '<image name=[Image #1] path="/demo/search.png">' },
      { type: 'input_image', image_url: png },
      { type: 'input_text', text: '</image>' },
    ],
  }),
  line(495, 'response_item', {
    type: 'message',
    role: 'developer',
    content: [
      {
        type: 'input_text',
        text: '<image_resize_notice>\nImage 1 of 1 in the preceding user message was resized from 2x2 to 1x1 pixels.\n</image_resize_notice>',
      },
    ],
  }),
)
const answer = demo.find((row) => row.payload.item?.id === 'm4').payload.item
answer.content +=
  '\n\n## Проверка **Markdown**\n\n| Тест | Итог |\n| --- | --- |\n| Поиск | 4 из 4 |\n\n- [x] Готово\n\n```js\nconst ok = true\n```\n\n![Внешняя картинка](https://example.invalid/img.png)\n\n<script>throw Error()</script>\n\n[unsafe](javascript:alert(1))'
const f = await fixture(demo)
const testHome = await realpath(f.home)
const root = join(f.home, 'package')
await cp(resolve('build/plugins/codex-session-trajectory'), root, { recursive: true })
const descriptor = JSON.parse(await readFile(join(root, '.mcp.json'), 'utf8')).mcpServers[
  'codex-session-trajectory'
]
const extraEvents = 5600
const history = await fixture([
  ...sample,
  ...Array.from({ length: extraEvents }, (_, i) => event(16000 + i, 'other_event', { text: String(i) })),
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
      env: { CODEX_HOME: f.home, HOME: testHome, PATH: process.env.PATH },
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
  assert.equal(missing._meta.trajectory.state, 'unavailable')
  assert.equal(
    (await rpc(OPEN, {}, { threadId: id, thread_id: other }))._meta.trajectory.state,
    'unavailable',
  )
  assert.equal((await rpc(OPEN, {}, { thread_id: other }))._meta.trajectory.state, 'unavailable')
  const initial = await rpc(OPEN, {}, { thread_id: id })
  assert.equal(initial._meta.trajectory.state, 'session')
  assert.deepEqual(initial.content, [])
  assert.equal(initial.structuredContent, undefined)
  assert.equal(JSON.stringify(initial).includes('DO_NOT_SEND'), false)
  assert.ok(!JSON.stringify(initial).includes(png))
  const { handle, data } = initial._meta.trajectory
  const userKey = data.events.find((e) => e.kind === 'user').key
  const imageDetail = await rpc(DETAIL, { key: userKey, handle })
  assert.equal(imageDetail._meta.trajectory.detail.source.length, 2)
  assert.ok(!JSON.stringify(imageDetail).includes(png))
  assert.equal(imageDetail._meta.trajectory.detail.parts[1].source, 'embedded')
  assert.equal(
    (await rpc(IMAGE, { handle, key: userKey, index: 7, offset: 0 }))._meta.trajectory.state,
    'unavailable',
  )
  const invalid = await rpc(IMAGE, { handle, key: userKey, index: 0, offset: 0, path: '/tmp/image.png' })
  assert.ok(invalid.isError || !invalid._meta?.trajectory?.chunk)
  const key = data.events.find((e) => e.call === 'test-run').key
  const rawKeys = data.records.flatMap((r, i) => (r.eventKey === key ? ['r' + i] : []))
  assert.equal(data.records.length, demo.length)
  assert.equal(rawKeys.length, 3)
  const rawDetail = (await rpc(DETAIL, { key: rawKeys[2], handle }))._meta.trajectory.detail
  assert.equal(rawDetail.source.length, 1)
  assert.equal(JSON.parse(rawDetail.raw).payload.type, 'exec_command_end')
  assert.equal((await rpc(DETAIL, { key, handle }))._meta.trajectory.state, 'detail')
  assert.equal((await rpc(DETAIL, { key, handle: 'expired' }))._meta.trajectory.state, 'unavailable')
  let longResult
  const long = new Client({ name: 'long-test', version: '1.0' })
  try {
    await long.connect(
      new StdioClientTransport({
        ...descriptor,
        cwd: root,
        env: { CODEX_HOME: history.home, PATH: process.env.PATH },
      }),
    )
    longResult = await long.callTool({ name: OPEN, arguments: {}, _meta: { thread_id: id } })
    const summary = longResult._meta.trajectory
    const checkHistory = (events) => {
      assert.ok(events.some((e) => e.call === 'test-run'))
      assert.deepEqual(
        events.slice(-extraEvents).map((e) => e.preview),
        Array.from({ length: extraEvents }, (_, i) => String(i)),
      )
    }
    checkHistory(summary.data.events)
    const refresh = await long.callTool({ name: READ, arguments: { id, previous: summary.handle } })
    checkHistory(refresh._meta.trajectory.data.events)
  } finally {
    await long.close()
  }
  console.log(
    'MCP: packaged stdio launcher, thread binding, resource, app-only privacy, full history and event details OK',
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
      if (['error', 'warning'].includes(e.type())) console.error(e.text().slice(0, 250))
    })
    await page.route('**/*', (route) => {
      errors.push('unexpected network')
      return route.abort()
    })
    const saves = []
    let imageRequests = 0
    await page.exposeFunction('callLocal', async (name, args) => {
      if (name === IMAGE) imageRequests++
      const result = await rpc(name, args)
      if (name === SAVE_LAYOUT) saves.push({ args, result: result._meta?.trajectory })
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
    await tool.waitFor()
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
    assert.equal(await element('.controls').getByText('Calls', { exact: true }).count(), 0)
    const subcalls = element('.controls').getByText('Subcalls', { exact: true })
    await subcalls.click()
    assert.equal(await element('.event.tool.child').count(), 0)
    assert.equal(await element('.event.tool').count(), 3)
    assert.equal(await element('.event.mcp .lucide-plug').count(), 1)
    await subcalls.click()
    await element('.event.tool.child').waitFor()
    await tool.click()
    await frame.getByText('Schema', { exact: true }).first().waitFor()
    const recordsButton = element('.controls').getByRole('button', { name: 'Raw', exact: true })
    assert.equal(await recordsButton.getAttribute('aria-pressed'), 'false')
    assert.equal(await tool.locator('.recordCount').textContent(), '3')
    const totals = element('.stats [data-help=records]')
    assert.equal(await totals.textContent(), 'События ' + data.events.length + ' / ' + demo.length)
    await recordsButton.click()
    assert.equal(await recordsButton.getAttribute('aria-pressed'), 'true')
    const rawTool = element('[data-key="' + rawKeys[0] + '"]')
    assert.equal(await rawTool.getAttribute('aria-pressed'), 'true')
    assert.equal(await totals.textContent(), 'События ' + demo.length + ' / ' + demo.length)
    await element('.info pre').filter({ hasText: 'function_call' }).waitFor()
    const rawEnd = element('[data-key="' + rawKeys[2] + '"]')
    await rawEnd.click()
    await element('.info pre').filter({ hasText: 'exec_command_end' }).waitFor()
    await shot('records')
    await element('.tabs').getByText('Source').click()
    await element('.info pre').filter({ hasText: 'exec_command_end' }).waitFor()
    await recordsButton.click()
    assert.equal(await recordsButton.getAttribute('aria-pressed'), 'false')
    assert.equal(await tool.getAttribute('aria-pressed'), 'true')
    await recordsButton.click()
    assert.equal(await rawEnd.getAttribute('aria-pressed'), 'true')
    assert.equal(await element('.tabs [aria-pressed=true]').textContent(), 'Source')
    await element('.tabs').getByRole('button', { name: 'Raw', exact: true }).click()
    assert.equal(await element('.tabs [aria-pressed=true]').textContent(), 'Raw')
    assert.equal(await recordsButton.getAttribute('aria-pressed'), 'true')
    await recordsButton.click()
    await tool.click()
    await frame.getByText('Schema', { exact: true }).first().waitFor()
    assert.equal(await element('.stats [data-help=usage] b').textContent(), '3.4K')
    const tokens = element('.tokenToggle')
    const expanded = element('.tokenDetails')
    assert.equal(await tokens.getAttribute('aria-expanded'), 'false')
    assert.ok(await expanded.isHidden())
    assert.equal(await tokens.locator('[data-help=cache_ratio]').textContent(), 'Кэш 2.0×')
    assert.equal(await tokens.locator('[data-help=cache_rate]').count(), 0)
    assert.equal(await element('.identity svg').count(), 1)
    const toolbarY = async () => (await element('.toolbar').boundingBox()).y
    const listY = async () => (await element('.list').boundingBox()).y
    const duration = element('.timeline').getByRole('button', { name: 'Реальная длительность' })
    assert.equal(await duration.getAttribute('aria-pressed'), 'true')
    const timeline = await element('.timeline').boundingBox()
    assert.equal(await toolbarY(), timeline.y + timeline.height)
    const checkReadout = async () => {
      assert.match(await expanded.innerText(), /Входящие[\s\S]+Из кэша/)
      const group = element('.tokenInput')
      assert.notEqual(await group.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
      const ys = await group
        .locator('b:visible')
        .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().y))
      assert.ok(ys.length >= 4 && Math.max(...ys) - Math.min(...ys) < 1)
      assert.ok(await element('.tokenStrip').evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    const wideY = await toolbarY()
    await shot('compact')
    await tokens.click()
    await expanded.waitFor()
    assert.equal(await tokens.getAttribute('aria-expanded'), 'true')
    assert.equal(await toolbarY(), wideY)
    assert.equal(await element('.cacheBar').count(), 0)
    await checkReadout()
    assert.equal(await element('.stats [data-help=cache_write_input_tokens]').count(), 0)
    for (const [field, value] of Object.entries({
      cached_input_tokens: '2K',
      uncached: '1K',
      cache_rate: '67.1%',
      cache_ratio: '2.0×',
      output_tokens: '370',
      reasoning_output_tokens: '99',
    })) {
      assert.equal(await element('.stats span[data-help=' + field + '] b').textContent(), value)
    }
    await shot('wide')
    for (let n = 0; n < 60 && !saves.length; n++) await page.waitForTimeout(50)
    assert.deepEqual(saves.shift()?.args, { tokensOpen: true })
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
    assert.equal(await element('.turnHeader .attachments').first().getAttribute('title'), 'search.png')
    assert.equal(await weight('.turnHeader .prompt'), '700')
    assert.equal(
      await element('.turnHeader .prompt').first().textContent(),
      'Почему поиск пропускает заголовки?',
    )
    assert.ok(await element('aside').isVisible())
    const search = element('input[type=search]')
    const listTop = await listY()
    await search.fill('tool:exec_command status:error')
    await tool.waitFor()
    assert.equal(await listY(), listTop)
    assert.equal(await element('.search [role=status]').textContent(), '1')
    assert.equal(await element('.event.tool').count(), 1)
    await recordsButton.click()
    assert.equal(await element('.event.tool').count(), 3)
    assert.equal(await search.inputValue(), 'tool:exec_command status:error')
    await search.fill('exec_command_end')
    assert.equal(await element('.event').count(), 1)
    await search.fill(await rawEnd.locator('.recordLine').textContent())
    assert.equal(await element('.event').count(), 1)
    await recordsButton.click()
    assert.equal(await tool.getAttribute('aria-pressed'), 'true')
    await recordsButton.click()
    assert.equal(await rawEnd.getAttribute('aria-pressed'), 'true')
    await recordsButton.click()
    await search.fill('')
    await frame.getByText('Turns', { exact: true }).click()
    const types = element('.typeButton')
    const menu = element('.typeOptions')
    const checkbox = (name) => menu.getByRole('checkbox', { name, exact: true })
    const checkIconGroups = async () => {
      const groups = await menu.locator('.typeRow .eventIcon').evaluateAll((icons) => {
        const rows = []
        for (const icon of icons) {
          const style = getComputedStyle(icon)
          const tone = ['blue', 'magenta', 'violet', 'orange', 'teal', 'green', 'red', 'sub'].find(
            (name) => style.getPropertyValue('--' + name) === style.getPropertyValue('--tone'),
          )
          const kind = icon.classList[1]
          if (rows.at(-1)?.[0] !== tone) rows.push([tone])
          rows.at(-1).push(kind)
          for (const match of document.querySelectorAll('.event .eventIcon.' + kind)) {
            const eventStyle = getComputedStyle(match)
            if (eventStyle.color !== style.color || eventStyle.backgroundColor !== style.backgroundColor)
              throw Error('Mismatched icon: ' + kind)
          }
        }
        return rows
      })
      assert.deepEqual(groups, [
        ['blue', 'user'],
        ['magenta', 'assistant'],
        ['violet', 'reasoning', 'agent', 'review'],
        ['orange', 'tool'],
        ['teal', 'mcp'],
        ['green', 'context', 'compaction', 'settings', 'environment'],
        ['red', 'error'],
        ['sub', 'usage', 'turn', 'system', 'other'],
      ])
    }
    await types.click()
    await element('.event.assistant .lucide-bot').first().waitFor()
    await menu.locator('.eventIcon.assistant .lucide-bot').waitFor()
    assert.equal(await menu.locator('.typeRow:not(:has(.eventIcon svg))').count(), 0)
    await checkIconGroups()
    await shot('event-icons')
    await menu.getByText('Снять всё').click()
    assert.equal(await element('.event,.turnHeader,.plot [data-record]').count(), 0)
    assert.equal(await element('aside').count(), 0)
    await checkbox('MCP').check()
    assert.equal(await element('.event').count(), 1)
    assert.equal(await element('.event.mcp .label').textContent(), 'local.check')
    assert.equal(await element('.event.mcp .state.ok').count(), 1)
    assert.equal(await element('.plot .toolBar').count(), 1)
    assert.equal(await element('.stats [data-help=calls] b').textContent(), '1')
    await menu.getByRole('button', { name: 'MCP по названию' }).click()
    await checkbox('local.check').uncheck()
    assert.equal(await element('.event').count(), 0)
    await checkbox('MCP').check()
    await element('.event.mcp').click()
    await element('.tabs').getByText('Result').waitFor()
    assert.equal(await element('.tabs [aria-pressed=true]').textContent(), 'Preview')
    await element('.mcpPair').filter({ hasText: 'passed' }).waitFor()
    await element('.tabs').getByText('Timing').waitFor()
    await shot('mcp')
    await types.click()
    await checkbox('MCP').uncheck()
    assert.equal(await element('aside').count(), 0)
    await checkbox('Токены').check()
    assert.equal(await element('.event.usage').count(), 2)
    assert.equal(await element('.event').count(), 2)
    assert.equal(await element('.plot [data-record]').count(), 2)
    await menu.getByRole('button', { name: 'Инструменты по названию' }).click()
    await checkbox('exec_command').check()
    assert.equal(await checkbox('Инструменты').evaluate((el) => el.indeterminate), true)
    assert.equal(await element('.event.tool').count(), 2)
    await shot('types')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await search.fill('status:error')
    assert.equal(await element('.event').count(), 1)
    await types.click()
    await checkbox('Токены').uncheck()
    await page.keyboard.press('Escape')
    assert.equal(await search.inputValue(), 'status:error')
    await search.fill('')
    await element('[aria-label=Обновить]').click()
    await element('[aria-label=Обновить]:enabled .refreshDone').waitFor()
    await element('[aria-label=Обновить] .lucide-refresh-cw').waitFor()
    assert.equal(await element('.event').count(), 2)
    await types.click()
    await menu.getByText('Выбрать всё').click()
    assert.equal(await menu.locator('input:not(:checked)').count(), 0)
    await search.click()
    assert.ok(await menu.isHidden())
    assert.equal(await types.getAttribute('data-active'), 'false')
    await tool.click()
    await frame.getByText('Result', { exact: true }).first().click()
    await duration.click()
    assert.equal(await duration.getAttribute('aria-pressed'), 'false')
    const viewport = element('.timeViewport')
    const pinch = async (dy) =>
      viewport.evaluate((el, deltaY) => {
        const b = el.getBoundingClientRect()
        return !el.dispatchEvent(
          new WheelEvent('wheel', {
            ctrlKey: true,
            clientX: b.x + b.width / 3,
            deltaY,
            cancelable: true,
            bubbles: true,
          }),
        )
      }, dy)
    assert.ok(await pinch(-100))
    const reset = element('[aria-label="Показать всю шкалу"]')
    await element('.zoomControls button:enabled').nth(2).waitFor()
    const position = () =>
      viewport.evaluate((el) => ({ x: el.scrollLeft, w: el.clientWidth, total: el.scrollWidth }))
    const zoomed = await position()
    assert.ok(zoomed.total > 2 * zoomed.w)
    assert.ok(Math.abs(zoomed.x - (zoomed.total - zoomed.w) / 3) < 4)
    await viewport.hover()
    await page.mouse.wheel(110, 0)
    for (let n = 0; n < 30 && (await position()).x <= zoomed.x; n++) await page.waitForTimeout(20)
    assert.ok((await position()).x > zoomed.x)
    assert.ok(await pinch(200))
    await element('.zoomControls button:disabled').first().waitFor()
    assert.equal((await position()).x, 0)
    await element('[aria-label="Приблизить"]').click()
    const bounds = await viewport.boundingBox()
    await page.mouse.move(bounds.x + 10, bounds.y + 30)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width * 0.35, bounds.y + 30, { steps: 10 })
    await page.mouse.up()
    await element('.brush').waitFor()
    const beforeReset = await element('.brush').evaluate((el) => el.style.left)
    assert.ok(parseFloat(beforeReset) > 23)
    await reset.click()
    assert.equal(await element('.brush').evaluate((el) => el.style.left), beforeReset)
    assert.equal((await position()).x, 0)
    console.log('Timeline: pointer-anchored pinch, horizontal scroll, selection and reset OK')
    const range = frame.getByRole('button', { name: /^Сбросить диапазон/ })
    const clear = frame.getByRole('button', { name: 'Очистить поиск' })
    assert.match(await range.textContent(), /^№ \d+–\d+$/)
    await search.fill('tool:exec_command')
    await clear.click()
    assert.equal(await search.inputValue(), '')
    assert.ok(await search.evaluate((el) => document.activeElement === el))
    assert.ok(await element('.brush').isVisible())
    await search.fill('tool:exec_command')
    await range.click()
    assert.equal(await search.inputValue(), 'tool:exec_command')
    assert.ok(await element('.brush').isHidden())
    await clear.click()
    await duration.click()
    await page.mouse.move(bounds.x + bounds.width * 0.1, bounds.y + 10)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width * 0.7, bounds.y + 10, { steps: 5 })
    await page.mouse.up()
    await search.fill('tool:exec_command')
    assert.match(await range.textContent(), /^\d\d:\d\d:\d\d – \d\d:\d\d:\d\d$/)
    assert.equal(await listY(), listTop)
    await shot('range-search')
    for (const width of [601, 428, 320]) {
      await page.setViewportSize({ width, height: 740 })
      assert.ok(await element('.toolbar').evaluate((el) => el.scrollWidth <= el.clientWidth))
      assert.ok((await search.boundingBox()).width >= 48)
      if (width === 320) await shot('range-narrow')
    }
    await search.focus()
    await page.keyboard.press('Escape')
    assert.equal(await search.inputValue(), '')
    assert.ok(await range.isVisible())
    await page.keyboard.press('Escape')
    assert.ok(await range.isHidden())
    await page.setViewportSize({ width: 428, height: 780 })
    await frame.getByText('Result', { exact: true }).first().click()
    await element('.code')
      .getByText(/Expected 2/)
      .waitFor()
    await element('aside')
      .getByText(/exec_command · Ход 1/)
      .waitFor()
    await checkReadout()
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
    await element('aside [data-help=cached_input_tokens]').click({ modifiers: ['Alt'] })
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
    await checkReadout()
    await types.click()
    await checkIconGroups()
    await shot('types-narrow')
    assert.ok(
      await menu
        .locator('.typeRow label span')
        .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth)),
    )
    const menuBounds = await menu.boundingBox()
    assert.ok(
      menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= 325 && menuBounds.y + menuBounds.height <= 640,
    )
    await page.keyboard.press('Escape')
    assert.ok(await element('body').evaluate((el) => el.scrollWidth <= innerWidth))
    const grip = element('.grip')
    const dragTo = async (x, y) => {
      await grip.hover()
      await page.mouse.down()
      await page.mouse.move(x, y, { steps: 5 })
      await page.mouse.up()
    }
    const checkLayout = async (width, height) => {
      const expected = { width, height, tokensOpen: true }
      for (let n = 0; n < 60 && !saves.length; n++) await page.waitForTimeout(50)
      const saved = saves.shift()
      assert.equal(
        saved?.result?.state,
        'saved',
        JSON.stringify(saved) || 'No layout save, width ' + (await element('aside').boundingBox()).width,
      )
      assert.deepEqual(
        JSON.parse(await readFile(join(f.home, 'session-trajectory-layout.json'), 'utf8')),
        expected,
      )
    }
    await page.setViewportSize({ width: 1080, height: 740 })
    const users = element('.event.user')
    const activeTab = (name) => element('.tabs [aria-pressed=true]').filter({ hasText: name }).waitFor()
    await users.first().click()
    await element('aside').getByText('Files mentioned by the user', { exact: true }).waitFor()
    assert.equal(imageRequests, 0)
    await element('.tabs').getByText('Preview').click()
    const thumbnail = element('.thumbnail img')
    await thumbnail.waitFor()
    assert.equal(await element('aside').getByText('Показать файл с диска').count(), 0)
    assert.equal(
      await thumbnail.evaluate(async (img) => {
        await img.decode()
        return img.naturalWidth
      }),
      1,
    )
    assert.equal(imageRequests, 1)
    await thumbnail.click()
    await element('dialog[open]').waitFor()
    await page.keyboard.press('Escape')
    await element('dialog[open]').waitFor({ state: 'detached' })
    await activeTab('Preview')
    assert.doesNotMatch(await element('.messagePreview').innerText(), /Files mentioned/)
    await element('[aria-label="Исходный текст"]').click()
    assert.match(await element('.previewBlock pre').textContent(), /# Files mentioned by the user:/)
    await element('[aria-label="Исходный текст"]').click()
    await element('.event.assistant').last().click()
    await element('.markdown h2 strong').waitFor()
    await element('.markdown table').waitFor()
    await element('.markdown .hljs-keyword').waitFor()
    assert.equal(
      await element('.markdown img, .markdown script, .markdown a[href^="javascript:"]').count(),
      0,
    )
    await shot('markdown')
    await users.last().click()
    await activeTab('Preview')
    assert.match(await element('.messagePreview').textContent(), /Поправь фильтр/)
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
    await expanded.waitFor()
    const narrowY = await toolbarY()
    await tokens.focus()
    await page.keyboard.press('Enter')
    await expanded.waitFor({ state: 'hidden' })
    assert.equal(await toolbarY(), narrowY)
    await shot('compact-narrow')
    await tokens.click()
    await expanded.waitFor()
    for (let n = 0; n < 60 && saves.length < 2; n++) await page.waitForTimeout(50)
    assert.deepEqual(
      saves.splice(0).map((s) => s.args),
      [{ tokensOpen: false }, { tokensOpen: true }],
    )
    await element('.identity').click()
    assert.equal((await element('aside').boundingBox()).height, 270)
    await page.setViewportSize({ width: 1080, height: 740 })
    assert.equal((await element('aside').boundingBox()).width, 500)
    await users.first().click()
    await activeTab('Preview')
    assert.match(await element('.messagePreview').textContent(), /Почему поиск/)
    await element('.tabs').getByText('Summary').click()
    await element('.event.assistant').last().click()
    await element('.tabs').getByText('Preview').waitFor()
    await activeTab('Summary')
    await users.first().click()
    await element('aside').getByText('Files mentioned by the user', { exact: true }).waitFor()
    await element('.tabs').getByText('Preview').click()
    await types.click()
    await checkbox('Токены').uncheck()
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
      assert.match(await element('.messagePreview').textContent(), /Почему поиск/)
      assert.equal(await element('.search input').inputValue(), 'type:user')
      assert.equal(await types.getAttribute('data-active'), 'true')
      assert.equal(await element('.plot [data-help=usage]').count(), 0)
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
    await boot(longResult)
    const longEvents = longResult._meta.trajectory.data.events
    const last = longEvents.at(-1)
    const earlyTool = longEvents.find((e) => e.call === 'test-run')
    await element(`[data-key="${last.key}"]`).waitFor()
    await element('.list').evaluate((el) => (el.scrollTop = 60000))
    await page.waitForTimeout(100)
    const topRow = () =>
      element('.list').evaluate((el) => {
        const top = el.getBoundingClientRect().top
        const row = [...el.querySelectorAll('.event')].find((r) => r.getBoundingClientRect().top >= top)
        return [row.dataset.key, row.getBoundingClientRect().top - top]
      })
    const [firstKey, offset] = await topRow()
    await recordsButton.click()
    await page.waitForTimeout(100)
    const [rawKey, rawOffset] = await topRow()
    assert.equal(longResult._meta.trajectory.data.records[Number(rawKey.slice(1))].eventKey, firstKey)
    assert.equal(rawOffset, offset)
    await recordsButton.click()
    assert.equal(await frame.getByText(/Загрузить ещё/).count(), 0)
    await search.fill('tool:exec_command status:error')
    await element(`[data-key="${earlyTool.key}"]`).waitFor()
    await search.fill('')
    await element('.list').evaluate((el) => (el.scrollTop = 0))
    await element(`[data-key="${longEvents[0].key}"]`).waitFor()
    await types.click()
    await menu.getByText('Снять всё').click()
    await checkbox('Токены').check()
    await page.keyboard.press('Escape')
    await element('.event.usage').nth(1).waitFor()
    assert.equal(await element('.event').count(), 2)
    assert.equal(await element('.plot [data-record]').count(), 2)
    await recordsButton.click()
    assert.equal(await element('.event').count(), 2)
    assert.equal(await types.getAttribute('data-active'), 'true')
    const large = await rpc(OPEN, {}, { thread_id: id })
    large._meta.trajectory.layout = { ...large._meta.trajectory.layout, tokensOpen: true }
    large._meta.trajectory.data.tokens = {
      total_tokens: 31310000,
      input_tokens: 31200000,
      cached_input_tokens: 30117000,
      output_tokens: 110000,
      reasoning_output_tokens: 7400,
    }
    await boot(large)
    await expanded.waitFor()
    assert.equal(await recordsButton.getAttribute('aria-pressed'), 'false')
    assert.equal(await element('.event.tool .preview').first().textContent(), 'npm test -- search')
    assert.equal(await element('.tool:has(.lucide-file-search) .preview').textContent(), 'cat src/search.ts')
    assert.equal(await element('.tool .lineCounts').textContent(), '+2−1')
    const compact = element('.compactRow')
    await compact.click()
    await activeTab('Preview')
    assert.match(await compact.textContent(), /300 → 160.*−46,7%/)
    assert.equal(await weight('.compactLabel'), '500')
    assert.equal(await weight('.compactValues .delta'), '400')
    assert.deepEqual(await element('.compactInfo [data-help=cache_rate] td').allTextContents(), [
      '90.0%',
      '25.0%',
    ])
    await element('.messagePreview h2').filter({ hasText: 'Результат проверки' }).waitFor()
    await shot('compaction')
    for (const width of [1338, 820, 570, 465, 428, 325]) {
      await page.setViewportSize({ width, height: 740 })
      assert.ok(await element('.controls').evaluate((el) => el.scrollWidth <= el.clientWidth))
      await checkReadout()
      assert.ok(await compact.evaluate((el) => el.scrollWidth <= el.clientWidth))
      if (width === 428) await shot('compaction-narrow')
      if (width === 1338 || width === 428) await shot('tokens-' + width)
    }
    await page.setViewportSize({ width: 1080, height: 740 })
    const noCache = structuredClone(initial)
    noCache._meta.trajectory.data.tokens = {
      total_tokens: 1100,
      input_tokens: 1000,
      output_tokens: 100,
      cache_write_input_tokens: 0,
    }
    await boot(noCache)
    await tokens.click()
    await expanded.waitFor()
    assert.equal(await element('.cacheBar').count(), 0)
    assert.equal(await element('.tokenToggle [data-help=cache_rate] b').textContent(), '—')
    assert.equal(await element('.stats [data-help=cache_write_input_tokens]').count(), 0)
    await boot(missing)
    await element('#sessionId').fill(id)
    await frame.getByText('Открыть', { exact: true }).click()
    await element('.timeline').waitFor()
    const localPicture = join(testHome, 'Тестовый снимок.png')
    await cp('test-output/narrow.png', localPicture)
    const imageEvent = event(15000, 'item_completed', {
      item: { type: 'ImageView', id: 'picture', path: pathToFileURL(localPicture).href },
    })
    await appendFile(f.path, JSON.stringify(imageEvent) + '\n')
    await boot(await rpc(OPEN, {}, { thread_id: id }))
    const imageRow = element('.event.tool').filter({ hasText: 'Тестовый снимок.png' })
    await imageRow.waitFor()
    const beforeImage = imageRequests
    await imageRow.click()
    await activeTab('Preview')
    await element('.tabs').getByText('Payload').waitFor()
    await thumbnail.waitFor()
    assert.ok(imageRequests > beforeImage)
    assert.equal(await element('aside').getByText('Показать файл с диска').count(), 0)
    assert.equal(
      await thumbnail.evaluate(async (img) => {
        await img.decode()
        return img.naturalWidth
      }),
      428,
    )
    await shot('image-view')
    await thumbnail.click()
    await element('dialog[open]').waitFor()
    await page.keyboard.press('Escape')
    await element('dialog[open]').waitFor({ state: 'detached' })
    await element('.tabs').getByText('Payload').click()
    await rm(localPicture)
    await element('.tabs').getByText('Preview').click()
    await element('aside').getByText('Изображение недоступно').waitFor()
    const settings = {
      model: 'gpt-demo',
      reasoning_effort: 'medium',
      service_tier: 'default',
      approval_policy: 'on-request',
    }
    const extras = [
      event(15100, 'turn_started', { turn_id: 'third' }),
      event(15200, 'thread_settings_applied', { thread_settings: settings }),
      event(15300, 'thread_settings_applied', {
        thread_settings: { ...settings, service_tier: 'priority', reasoning_effort: 'high' },
      }),
      line(15400, 'world_state', {
        full: false,
        state: { host_skills: { added: ['browser'] }, tools: {}, top_level_tools: {} },
      }),
      line(15500, 'world_state', {
        full: false,
        state: { command_sessions: { sessions: { 215: { status: 'Running' } } } },
      }),
      event(15600, 'raw_response_completed', {
        guardian: { model: 'codex-auto-review', parent_turn_id: 'third' },
        response_id: 'review-01',
        token_usage: { input_tokens: 1600, cached_input_tokens: 1200, output_tokens: 52, total_tokens: 1652 },
      }),
      line(15700, 'response_item', {
        type: 'additional_tools',
        tools: ['functions', 'clock'].map((name) => ({
          type: 'namespace',
          name,
          tools: [
            {
              type: 'function',
              name: 'example',
              description: 'Проверка формата',
              parameters: { type: 'object' },
            },
          ],
        })),
      }),
      event(15800, 'raw_response_completed', { response_id: 'unknown' }),
    ]
    await appendFile(f.path, extras.map((r) => JSON.stringify(r) + '\n').join(''))
    await boot(await rpc(OPEN, {}, { thread_id: id }))
    await element('.event').first().waitFor()
    await element('.list').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await element('.event.settings').last().click()
    await element('.settingsTable').first().waitFor()
    assert.equal(await element('.settingsTable').first().locator('tbody tr').count(), 2)
    await shot('settings-preview')
    await element('.event.review').click()
    await element('aside').getByText('Токены проверки').waitFor()
    await shot('review-preview')
    await element('.event.environment').filter({ hasText: 'Доп. инструменты' }).click()
    await element('.eventDetails summary').filter({ hasText: 'functions' }).click()
    await element('.eventDetails details details summary').first().click()
    await element('.eventDetails pre').first().waitFor()
    await shot('tools-preview')
    await types.click()
    await menu.getByText('Снять всё').click()
    await menu.getByRole('button', { name: 'Окружение по типу' }).click()
    await checkbox('Навыки').check()
    await menu.locator('.typeChild').getByRole('checkbox', { name: 'Инструменты', exact: true }).check()
    assert.equal(await element('.event').count(), 1)
    assert.equal(await element('.plot [data-record]').count(), 1)
    await shot('event-filters')
    await page.keyboard.press('Escape')
    await element('.event.environment').click()
    await element('.eventDetails summary').filter({ hasText: 'Локальные навыки' }).click()
    await shot('environment-preview')
    await page.setViewportSize({ width: 325, height: 640 })
    await element('.eventDetails pre').first().waitFor()
    assert.ok(await element('.info').evaluate((el) => el.scrollWidth <= el.clientWidth))

    const fullAnswer =
      'Проверка длинного ответа\n' +
      'Одна строка с результатами проверки.\n'.repeat(5000) +
      'Последняя строка 🔎'
    const fullPayload = JSON.stringify({ query: 'word '.repeat(25000) + 'конец запроса 🔎' })
    const longRows = [
      event(15900, 'agent_message', { message: fullAnswer }),
      line(15910, 'response_item', {
        type: 'function_call',
        call_id: 'long-call',
        name: 'demo_long',
        arguments: fullPayload,
        input_schema: { type: 'object' },
      }),
      line(15920, 'response_item', {
        type: 'function_call_output',
        call_id: 'long-call',
        output: fullAnswer,
      }),
      line(15930, 'response_item', {
        type: 'function_call',
        call_id: 'only-request',
        name: 'demo_pending',
        arguments: fullPayload,
      }),
    ]
    await appendFile(f.path, longRows.map((r) => JSON.stringify(r) + '\n').join(''))
    await page.setViewportSize({ width: 1080, height: 740 })
    await boot(await rpc(OPEN, {}, { thread_id: id }))
    const tab = (name) => element('.tabs').getByRole('button', { name, exact: true }).click()
    const checkFull = async (selector, text) => {
      const block = element(selector)
      assert.ok((await block.textContent()) === text, 'Incomplete content in ' + selector)
      assert.ok(
        await block.evaluate(
          (el) =>
            getComputedStyle(el).maxHeight === 'none' &&
            el.scrollHeight <= el.clientHeight + 1 &&
            el.scrollWidth <= el.clientWidth + 1,
        ),
        'Clipped content in ' + selector,
      )
    }
    await search.fill('type:assistant длинного')
    await element('.event.assistant').click()
    await activeTab('Preview')
    await checkFull('.messagePreview pre', fullAnswer)
    await tab('Summary')
    await checkFull('section[data-help=preview] pre', fullAnswer)
    await shot('full-answer')
    await tab('Raw')
    assert.ok(JSON.parse(await element('.code pre').textContent()).payload.message === fullAnswer)
    await recordsButton.click()
    await element('.tabs[aria-label="Детали записи"]').waitFor()
    assert.ok(JSON.parse(await element('.code pre').textContent()).payload.message === fullAnswer)
    await recordsButton.click()
    await tab('Summary')
    await search.fill('tool:demo_long')
    await element('.event.tool').filter({ hasText: 'demo_long' }).click()
    await checkFull('section[data-help=result] pre', fullAnswer)
    assert.equal(await element('section[data-help=payload] .excerpt').count(), 1)
    await tab('Result')
    await checkFull('.code pre', fullAnswer)
    await tab('Payload')
    assert.ok(JSON.stringify(JSON.parse(await element('.code pre').textContent())) === fullPayload)
    await tab('Summary')
    await search.fill('tool:demo_pending')
    await element('.event.tool').filter({ hasText: 'demo_pending' }).click()
    await checkFull('section[data-help=payload] pre', fullPayload)
    assert.equal(
      await element('aside')
        .getByRole('button', { name: /Загрузить|Показать весь/ })
        .count(),
      0,
    )
    console.log('UI: full message, Raw, tool payload and last Summary field OK')

    const mcpEvent = (server, tool, args, result, duration_ms) =>
      event(16000 + duration_ms, 'item_completed', {
        item: {
          type: 'McpToolCall',
          id: tool,
          server,
          tool,
          arguments: args,
          result,
          status: 'completed',
          duration_ms,
        },
      })
    const content = (text) => ({ content: [{ type: 'text', text }] })
    const build = {
      buildResult: 'The project built successfully.',
      elapsedTime: 160.436,
      errors: [],
      fullLogPath: '/demo/BuildProject-Log.txt',
    }
    const code =
      '<?php\n\nfunction title(array $row): string {\n    return trim($row["title"] ?? "");\n}\n\n' +
      '// ' +
      'a'.repeat(320) +
      '\n' +
      '// sample\n'.repeat(3000) +
      '// End of file 🔎'
    const gapBody =
      '{"results": [{"id": 1, "text": "' +
      'Длинное сообщение. '.repeat(800) +
      '…82628 chars truncated…' +
      'Сохранённый конец. '.repeat(800) +
      '🔎"}]}'
    const broken = '{"content":[{"type":"text","text":' + JSON.stringify(gapBody) + '},"isError":false}'
    const messages = Array.from({ length: 240 }, (_, i) => ({
      id: i,
      text: 'message ' + i + ' ' + 'x'.repeat(500),
    }))
    const mcpRows = [
      mcpEvent(
        'demo',
        'large_array',
        {},
        content(JSON.stringify(Array.from({ length: 25000 }, (_, i) => i))),
        150,
      ),
      mcpEvent('telegram', 'list_messages', { limit: 240 }, content(broken), 170),
      mcpEvent('demo', 'all_rows', {}, content(JSON.stringify({ results: messages })), 180),
      mcpEvent(
        'demo',
        'all_blocks',
        {},
        { content: messages.slice(0, 50).map((row) => content(row.text).content[0]) },
        190,
      ),
      mcpEvent(
        'demo',
        'read_file',
        { file_path: 'data.json' },
        content(JSON.stringify(content('{"items": [1, 2,'))),
        300,
      ),
      mcpEvent(
        'gitlab',
        'get_merge_request_discussions',
        { project_id: 42, merge_request_iid: 101994 },
        content('## Обсуждения\n\nРешено **12 из 13**.'),
        800,
      ),
      mcpEvent('gitlab', 'get_repository_file_raw', { file_path: 'src/Example.php' }, content(code), 1250),
      mcpEvent(
        'jira',
        'get_issue',
        { issue_key: 'ME-123' },
        content('## Задача ME-123\n\nПроверить **заголовки**'),
        1400,
      ),
      mcpEvent(
        'demo',
        'search',
        { query: 'search' },
        content(
          JSON.stringify([
            { id: 1, name: 'One', tags: ['demo'] },
            { id: 2, name: 'Two', tags: [] },
          ]),
        ),
        1500,
      ),
      mcpEvent(
        'demo',
        'screenshot',
        {},
        { content: [{ type: 'image', mimeType: 'image/png', data: png.split(',')[1] }] },
        1700,
      ),
      line(18000, 'response_item', {
        type: 'function_call',
        call_id: 'BuildProject',
        name: 'BuildProject',
        namespace: 'mcp__xcode',
        arguments: '{"tabIdentifier":"windowtab1"}',
      }),
      mcpEvent(
        'xcode',
        'BuildProject',
        { tabIdentifier: 'windowtab1' },
        { ...content(JSON.stringify(build)), structuredContent: build },
        163727,
      ),
      line(182000, 'response_item', {
        type: 'function_call_output',
        call_id: 'BuildProject',
        output: 'Wall time: 166.2073 seconds\nOutput:\n' + JSON.stringify(build),
      }),
    ]
    await appendFile(f.path, mcpRows.map((r) => JSON.stringify(r) + '\n').join(''))
    await page.setViewportSize({ width: 1190, height: 760 })
    await boot(await rpc(OPEN, {}, { thread_id: id }))
    assert.equal(await element('head title').textContent(), 'Codex Session Trajectory')
    await search.fill('type:mcp')
    const mcpRow = (name) => element('.event.mcp').filter({ hasText: name })
    await mcpRow('BuildProject').click()
    await activeTab('Preview')
    assert.equal(await mcpRow('BuildProject').locator('.recordCount').textContent(), '3')
    await element('.mcpStatus').filter({ hasText: 'Всего 2 мин 46 с' }).waitFor()
    assert.equal(await element('.messagePreview .mcpPair').count(), 4)
    assert.equal(await mcpRow('BuildProject').locator('.mcpServer').textContent(), 'xcode')
    assert.match(await mcpRow('get_merge_request_discussions').locator('.preview').textContent(), /!101994/)
    await shot('mcp-build')
    await element('.mcpArgs').click()
    assert.equal(await element('.mcpPair').filter({ hasText: 'windowtab1' }).count(), 0)
    await element('.mcpArgs').click()
    await element('.mcpTextStats').click({ modifiers: ['Alt'] })
    await element('.popover').getByText('Текст ответа и оценка токенов').waitFor()
    await page.keyboard.press('Escape')
    await mcpRow('demo.search').click()
    await element('.mcpJson tbody').getByText('Two').waitFor()
    await element('.mcpViews').getByText('JSON').click()
    await element('.mcpBranch button').first().click()
    await element('.mcpPair').filter({ hasText: 'One' }).waitFor()
    await mcpRow('demo.read_file').click()
    await element('.messagePreview .language-json').waitFor()
    assert.equal((await element('.messagePreview pre').textContent()).trim(), '{"items": [1, 2,')
    await mcpRow('screenshot').click()
    await thumbnail.waitFor()
    await thumbnail.evaluate((img) => img.decode())
    await mcpRow('jira.get_issue').click()
    await element('.markdown strong').filter({ hasText: 'заголовки' }).waitFor()
    await mcpRow('telegram.list_messages').click()
    await element('.mcpTruncated').waitFor()
    assert.equal(await element('.mcpCut').textContent(), gapBody)
    assert.equal(await element('.mcpCut span').textContent(), '…82628 chars truncated…')
    assert.ok(await element('.mcpCut').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await element('.mcpCut span').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await shot('mcp-log-gap')
    await element('.tabs').getByText('Result').click()
    assert.equal(JSON.parse(await element('.code pre').textContent()).content[0].text, broken)
    await element('.tabs').getByText('Preview').click()
    await mcpRow('demo.large_array').click()
    await element('.messagePreview pre').filter({ hasText: '24999' }).waitFor()
    const largeValues = JSON.parse(await element('.messagePreview pre').textContent())
    assert.equal(largeValues.length, 25000)
    assert.ok(largeValues.every((value, i) => value === i))
    await mcpRow('demo.all_rows').click()
    await element('.mcpJson tbody tr')
      .last()
      .getByText(/message 239 /)
      .waitFor()
    assert.equal(await element('.mcpJson tbody tr').count(), messages.length)
    await mcpRow('demo.all_blocks').click()
    await element('.messagePreview pre')
      .last()
      .filter({ hasText: /message 49 / })
      .waitFor()
    assert.equal(await element('.messagePreview pre').count(), 50)
    await mcpRow('get_repository_file_raw').click()
    await element('.messagePreview')
      .getByText(/End of file/)
      .first()
      .waitFor()
    assert.ok((await element('.messagePreview .hljs-keyword').count()) > 0)
    await element('.messagePreview').evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (value) => {
            window.copied = value
          },
        },
      })
    })
    await element('.mcpHeading [aria-label="Скопировать"]').click()
    assert.equal(await element('.messagePreview').evaluate(() => window.copied), code)
    await element('.tabs').getByText('Result').click()
    assert.equal(JSON.parse(await element('.code pre').textContent()).content[0].text, code)
    await element('.tabs').getByText('Preview').click()
    assert.equal(await element('.mcpMore').count(), 0)
    await page.setViewportSize({ width: 428, height: 840 })
    await dragTo(210, 430)
    await page.evaluate(() =>
      document
        .querySelector('iframe')
        .contentWindow.postMessage(
          { jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'dark' } },
          '*',
        ),
    )
    await element('html[data-theme=dark]').waitFor()
    assert.ok(await element('.messagePreview pre').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await shot('mcp-code-narrow')
    await page.setViewportSize({ width: 325, height: 700 })
    assert.ok(await element('.info').evaluate((el) => el.scrollWidth <= el.clientWidth))
    console.log(
      'UI: MCP parameters, structured result, table, JSON, image, Markdown, full source and size OK',
    )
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
