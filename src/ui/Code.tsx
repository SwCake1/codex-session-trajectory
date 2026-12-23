import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { Copy, Check, CodeXml } from 'lucide-react'

async function copyBlock(block: HTMLElement, fullText?: string) {
  const selection = window.getSelection()
  const partial =
    selection &&
    !selection.isCollapsed &&
    block.contains(selection.anchorNode) &&
    block.contains(selection.focusNode)
  const value = partial ? selection.toString() : (fullText ?? block.textContent ?? '')
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    // Embedded viewers may deny Clipboard API access but allow a native copy.
    if (!selection || !block.isConnected) return false
    const source = document.createElement('pre')
    if (!partial) {
      source.style.position = 'fixed'
      source.style.left = '-10000px'
      source.textContent = value
      document.body.append(source)
      selection.selectAllChildren(source)
    }
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      if (!partial) {
        selection.removeAllRanges()
        source.remove()
      }
    }
  }
}
export function CopyButton({ block, text }: { block: RefObject<HTMLElement>; text: string }) {
  const [copy, set] = useState('')
  return (
    <button
      title="Скопировать выделенный текст или весь блок"
      aria-label="Скопировать"
      onMouseDown={(event) => event.preventDefault()}
      onClick={async () => {
        if (!block.current) return
        set(
          (await copyBlock(block.current, text))
            ? 'ok'
            : /Mac/.test(navigator.platform)
              ? 'Нажмите ⌘C'
              : 'Нажмите Ctrl+C',
        )
        setTimeout(() => set(''), 1800)
      }}
    >
      {copy === 'ok' ? <Check size={14} /> : copy || <Copy size={14} />}
    </button>
  )
}
export function Code({ text, children }: { text: string; children?: ReactNode }) {
  const block = useRef<HTMLDivElement>(null)
  const [source, showSource] = useState(false)
  let shown = text
  if (!children && text.length < 200000 && /^[\s]*[\[{]/.test(text)) {
    try {
      shown = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* keep incomplete or plain text */
    }
  }
  return (
    <div className={children ? 'previewBlock' : 'code'}>
      <div className={children ? 'previewActions' : undefined}>
        {children && (
          <button
            aria-label="Исходный текст"
            aria-pressed={source}
            title={source ? 'Показать Markdown' : 'Исходный текст'}
            onClick={() => showSource(!source)}
          >
            <CodeXml size={16} />
          </button>
        )}
        <CopyButton block={block} text={shown} />
      </div>
      <div ref={block}>
        {children ? (
          source ? (
            <pre>{text}</pre>
          ) : (
            children
          )
        ) : shown.length > 200000 ? (
          <pre>{shown}</pre>
        ) : (
          <pre>
            {shown.split('\n').map((line, i) => {
              const m = /^(\s*)"([\w.-]+)"(\s*:\s*)(.*)$/.exec(line)
              return (
                <span key={i}>
                  {i > 0 && '\n'}
                  {m ? (
                    <span data-help={m[2]}>
                      {m[1]}
                      <b>"{m[2]}"</b>
                      {m[3]}
                      <span>{m[4]}</span>
                    </span>
                  ) : (
                    line
                  )}
                </span>
              )
            })}
          </pre>
        )}
      </div>
    </div>
  )
}
