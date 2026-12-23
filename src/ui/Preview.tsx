import { Component, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { ImageIcon, Paperclip, X } from 'lucide-react'
import Markdown, { type Components } from 'react-markdown'
import gfm from 'remark-gfm'
import highlight from 'rehype-highlight'
import { IMAGE, type Detail, type PreviewPart } from '../model'
import { call, visit } from './bridge'
import './preview.css'

class SafeText extends Component<{ text: string; children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <pre>{this.props.text}</pre> : this.props.children
  }
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const [failed, setFailed] = useState(false)
  if (!href || !/^https?:\/\//i.test(href)) return <span title={href}>{children}</span>
  return (
    <>
      <a
        href={href}
        title={href}
        rel="noreferrer"
        onClick={(event) => {
          event.preventDefault()
          void visit(href).catch(() => setFailed(true))
        }}
      >
        {children}
      </a>
      {failed && <code>{href}</code>}
    </>
  )
}

const components: Components = {
  a: Link,
  img: ({ alt, src }) => (
    <span className="imageLabel" title={src}>
      <ImageIcon size={14} />
      {alt || 'Изображение по ссылке'}
    </span>
  ),
  table: ({ children }) => (
    <div className="mdTable">
      <table>{children}</table>
    </div>
  ),
}
export const RichText = memo(function RichText({ text }: { text: string }) {
  // Avoid a costly Markdown parse for large messages without shortening the text.
  if (text.length > 160000) return <pre>{text}</pre>
  return (
    <SafeText text={text}>
      <div className="markdown">
        <Markdown remarkPlugins={[gfm]} rehypePlugins={[highlight]} components={components}>
          {text}
        </Markdown>
      </div>
    </SafeText>
  )
})

type ImagePart = Extract<PreviewPart, { type: 'image' }>
export function Picture({
  part,
  handle,
  eventKey,
  autoLoadLocal,
}: {
  part: ImagePart
  handle: string
  eventKey: string
  autoLoadLocal: boolean
}) {
  const [load, request] = useState(part.source === 'embedded' || (autoLoadLocal && part.source === 'local'))
  const [url, setUrl] = useState('')
  const [failed, fail] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!load) return
    let active = true
    async function read() {
      let result = ''
      while (active) {
        const reply = await call(IMAGE, {
          handle,
          key: eventKey,
          index: part.index,
          offset: result.length,
          local: part.source === 'local',
        })
        if (reply.state !== 'image' || !reply.chunk) throw Error()
        result += reply.chunk
        if (!reply.more) {
          if (!/^data:image\/(png|jpeg|gif|webp);base64,/i.test(result)) throw Error()
          if (active) setUrl(result)
          return
        }
      }
    }
    read().catch(() => {
      if (active) fail(true)
    })
    return () => {
      active = false
    }
  }, [load, part, handle, eventKey])
  return (
    <figure className="picture">
      <figcaption>
        <ImageIcon size={14} />
        {part.name}
      </figcaption>
      {failed || part.source === 'missing' ? (
        'Изображение недоступно'
      ) : !load ? (
        <button className="link" onClick={() => request(true)}>
          Показать файл с диска
        </button>
      ) : !url ? (
        'Загрузка…'
      ) : (
        <>
          <button
            className="thumbnail"
            aria-label={'Увеличить ' + part.name}
            onClick={() => dialog.current?.showModal()}
          >
            <img src={url} alt={part.name} onError={() => fail(true)} />
          </button>
          <dialog
            ref={dialog}
            aria-label={part.name}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={() => dialog.current?.close()}
          >
            <button aria-label="Закрыть изображение">
              <X size={18} />
            </button>
            <img src={url} alt={part.name} />
          </dialog>
        </>
      )}
    </figure>
  )
}

export function Preview({
  detail,
  handle,
  eventKey,
  names,
  autoLoadLocal = false,
}: {
  detail: Detail
  handle: string
  eventKey: string
  names?: string[]
  autoLoadLocal?: boolean
}) {
  const parts = detail.parts ?? [{ type: 'text' as const, text: detail.request ?? detail.preview ?? '' }]
  const pictured = new Set(parts.flatMap((p) => (p.type === 'image' ? [p.name] : [])))
  return (
    <div className="messagePreview">
      {parts.map((part, i) =>
        part.type === 'text' ? (
          <RichText key={i} text={part.text} />
        ) : (
          <Picture key={i} part={part} handle={handle} eventKey={eventKey} autoLoadLocal={autoLoadLocal} />
        ),
      )}
      {names
        ?.filter((n) => !pictured.has(n))
        .map((name, i) => (
          <div key={i} className="imageLabel">
            <Paperclip size={14} />
            {name}
          </div>
        ))}
    </div>
  )
}
