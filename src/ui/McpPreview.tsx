import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, ChevronRight, CircleDashed, XCircle } from 'lucide-react'
import type { Detail, Entry, JsonMap } from '../model'
import { decodeMcp, omittedText, parseObject } from '../mcp'
import { bytes, failed, fmt, ms, status, success } from './format'
import { Code, CopyButton } from './Code'
import { Picture, RichText } from './Preview'
import './mcp.css'

const object = (v: unknown): v is JsonMap => !!v && typeof v === 'object'
const count = (v: JsonMap) => (Array.isArray(v) ? v.length : Object.keys(v).length)
const size = (v: JsonMap) => (Array.isArray(v) ? '[' + count(v) + ']' : '{' + count(v) + '}')

function Branch({ name, value }: { name: string; value: unknown }) {
  const [open, expand] = useState(name === 'results' && Array.isArray(value))
  if (object(value) && count(value))
    return (
      <div className="mcpBranch">
        <button aria-expanded={open} onClick={() => expand(!open)}>
          <ChevronRight size={13} />
          {name} <span>{size(value)}</span>
        </button>
        {open && <JsonView value={value} />}
      </div>
    )
  return (
    <div className="mcpPair">
      <span>{name}</span>
      <span className={typeof value === 'string' ? undefined : 'literal'}>
        {object(value) ? (Array.isArray(value) ? '[]' : '{}') : value === '' ? '""' : String(value)}
      </span>
    </div>
  )
}

function JsonView({ value }: { value: JsonMap }) {
  const [tree, setTree] = useState(false)
  const total = count(value)
  if (!total) return <code>{Array.isArray(value) ? '[]' : '{}'}</code>
  // Keep the entire response readable without mounting thousands of React branches.
  if (total > 2000) return <pre>{JSON.stringify(value, null, 2)}</pre>
  const rows = Array.isArray(value) ? value : []
  const columns =
    rows.length && rows.every((row) => object(row) && !Array.isArray(row))
      ? [...new Set(rows.flatMap((r) => Object.keys(r)))]
      : []
  const table = columns.length > 0 && columns.length <= 20
  if (table && total * columns.length > 12000) return <pre>{JSON.stringify(value, null, 2)}</pre>
  return (
    <div className="mcpJson">
      {table && (
        <div className="mcpViews">
          <button aria-pressed={!tree} onClick={() => setTree(false)}>
            Таблица
          </button>
          <button aria-pressed={tree} onClick={() => setTree(true)}>
            JSON
          </button>
          <span>Строк · {fmt(total)}</span>
        </div>
      )}
      {table && !tree ? (
        <div className="mdTable">
          <table>
            <thead>
              <tr>
                {columns.map((key) => (
                  <th key={key}>{key}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {columns.map((key) => {
                    const cell = Object.hasOwn(row, key) ? row[key] : undefined
                    return (
                      <td key={key}>
                        {cell === undefined ? (
                          '—'
                        ) : object(cell) ? (
                          <Branch name={key} value={cell} />
                        ) : (
                          String(cell)
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        Object.entries(value).map(([name, v]) => <Branch key={name} name={name} value={v} />)
      )}
    </div>
  )
}

function language(payload: unknown, text: string) {
  if (/^\s*```/.test(text)) return
  // The journal itself may contain incomplete JSON.
  if (/^\s*(?:\{\s*"|\[\s*\{)/.test(text)) return 'json'
  if (/^<\?php/.test(text)) return 'php'
  if (/^(?:import (?:SwiftUI|Foundation|UIKit)|(?:public )?func \w+\()/.test(text)) return 'swift'
  if (/^(?:export (?:default )?)?(?:const |function |import .+ from )/.test(text)) return 'js'
  if (/^(?:def \w+\(|from \w+ import )/.test(text)) return 'py'
  if (!object(payload)) return
  const file = payload.filePath ?? payload.file_path ?? payload.path
  const ext = typeof file === 'string' && file.match(/\.(\w+)$/)?.[1].toLowerCase()
  if (
    ext &&
    /^(swift|php|ts|tsx|js|jsx|py|go|rs|rb|kt|java|sh|c|cpp|h|m|css|html|xml|sql|yml|yaml|diff)$/.test(ext)
  )
    return ext
}

function Content({ text, payload }: { text: string; payload: unknown }) {
  const parsed = useMemo(() => parseObject(text), [text])
  // A cut can join unrelated pieces into seemingly valid JSON. Keep the gap visible.
  const gap = omittedText.exec(text)
  if (gap)
    return (
      <pre className="mcpCut">
        {text.slice(0, gap.index)}
        <span>{gap[0]}</span>
        {text.slice(gap.index + gap[0].length)}
      </pre>
    )
  if (object(parsed)) return <JsonView value={parsed} />
  if (!text) return <small>Пустая строка</small>
  // Limit highlighting and Markdown work, never the amount of readable text.
  if (text.length > 160000) return <pre>{text}</pre>
  const lang = language(payload, text)
  if (lang) {
    const fence = '~'.repeat(1 + Math.max(2, ...(text.match(/^~+/gm) ?? []).map((s) => s.length)))
    return <RichText text={fence + lang + '\n' + text + '\n' + fence} />
  }
  return /(^|\n)\s*(?:#{1,6} |[-*+] |\d+\. |>|\||```)|\*\*|`[^\n]+`|\]\(/.test(text) ? (
    <RichText text={text} />
  ) : (
    <pre>{text}</pre>
  )
}

function Size({ amount }: { amount?: number }) {
  return amount == null ? null : (
    <span
      data-help="mcpSize"
      title={fmt(amount) + ' Б · UTF-8'}
      className={amount >= 24000 ? 'large' : undefined}
    >
      {bytes(amount)}
    </span>
  )
}

function TextStats({ detail }: { detail: Detail }) {
  const { textBytes, characters, truncated } = detail.mcp!
  return (
    <>
      {characters != null && (
        <div
          className="mcpTextStats"
          data-help="mcpTokens"
          title="Грубая оценка по длине текста · 4 символа на токен"
        >
          <span>Текст</span>
          <Size amount={textBytes} />
          <span>{fmt(characters)} симв.</span>
          <span>≈ {fmt(Math.ceil(characters / 4))} ток.</span>
        </div>
      )}
      {truncated && <div className="mcpTruncated">В журнале уже сохранён сокращённый ответ.</div>}
    </>
  )
}

export function McpSection({ field, detail }: { field: 'payload' | 'result'; detail: Detail }) {
  const result = field === 'result'
  return (
    <div className="mcpDetail">
      <div className="mcpHeading">
        <strong>{result ? 'Ответ в журнале' : 'Параметры'}</strong>
        <Size amount={result ? detail.mcp?.resultBytes : detail.mcp?.payloadBytes} />
      </div>
      {result && <TextStats detail={detail} />}
      <Code text={detail[field] ?? ''} />
    </div>
  )
}

export function McpPreview({ entry, detail, handle }: { entry: Entry; detail: Detail; handle: string }) {
  const { payload, result } = detail
  const info = detail.mcp!
  const body = useRef<HTMLDivElement>(null)
  const args = useMemo(() => parseObject(payload), [payload])
  const parts = useMemo(() => (result === undefined ? [] : decodeMcp(result).parts), [result])
  const text = useMemo(
    () => parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n'),
    [parts],
  )
  const [showArgs, toggleArgs] = useState(!result || (payload?.length ?? 0) < 500)
  const Icon = failed(entry) ? XCircle : success(entry) ? CheckCircle2 : CircleDashed
  return (
    <div className="mcpDetail">
      <div className="mcpStatus">
        <span data-help="status" className={failed(entry) ? 'bad' : success(entry) ? 'ok' : undefined}>
          <Icon size={14} />
          {status(entry.status)}
        </span>
        {entry.duration != null && (
          <span data-help={entry.basis === 'interval' ? 'interval' : 'timing'}>
            {entry.basis === 'recorded' ? 'MCP' : 'Интервал'} {ms(entry.duration)}
          </span>
        )}
        {info.wallMs != null && <span data-help="wallTime">Всего {ms(info.wallMs)}</span>}
      </div>
      {payload !== undefined && (
        <section data-help="payload">
          <div className="mcpHeading">
            <button className="mcpArgs" aria-expanded={showArgs} onClick={() => toggleArgs(!showArgs)}>
              <ChevronRight size={13} />
              <strong>Параметры</strong>
            </button>
            <Size amount={info.payloadBytes} />
          </div>
          {showArgs &&
            (object(args) ? (
              count(args) ? (
                <JsonView value={args} />
              ) : (
                <span className="muted">Без параметров</span>
              )
            ) : (
              <pre>{payload}</pre>
            ))}
        </section>
      )}
      <section data-help="result">
        <div className="mcpHeading">
          <strong>Результат</strong>
          <Size amount={info.resultBytes} />
          {text && <CopyButton block={body} text={text} />}
        </div>
        <TextStats detail={detail} />
        <div ref={body} className="messagePreview">
          {parts.length > 1000 && parts.every((part) => part.type === 'text') ? (
            <pre>{text}</pre>
          ) : (
            parts.map((part, i) =>
              part.type === 'text' ? (
                <Content key={i} payload={args} text={part.text} />
              ) : (
                <Picture key={i} part={part} handle={handle} eventKey={entry.key} autoLoadLocal={false} />
              ),
            )
          )}
          {!parts.length && (
            <span className="muted">{result === undefined ? 'Ответ не записан' : 'Пустой ответ'}</span>
          )}
        </div>
      </section>
    </div>
  )
}
