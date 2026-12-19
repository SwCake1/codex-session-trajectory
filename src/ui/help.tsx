import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpen, ExternalLink, X } from 'lucide-react'
import { visit } from './bridge'

const src = 'https://github.com/openai/codex/blob/main/codex-rs/'
const docs = {
  session: [src + 'history/src/rollout_payload.rs', 'Формат журнала Codex'],
  protocol: [src + 'protocol/src/protocol.rs', 'События и счётчики Codex'],
  file: [src + 'rollout/src/lib.rs', 'Чтение журналов Codex'],
  mcp: ['https://developers.openai.com/plugins/build/extensions', 'Расширения MCP Apps'],
  search: [
    'https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-trajectory',
    'Как устроена Trajectory',
  ],
} as const
type Topic = [string, string, (keyof typeof docs)?]
const topics: Record<string, Topic> = {
  help: [
    'Как читать сессию',
    'Начните с сообщения пользователя и проследите ход до ответа. Выберите строку, чтобы увидеть запись. Удерживайте Option на Mac или Alt и нажмите на интересующую область, включая поле JSON. С клавиатуры нажмите ? на элементе в фокусе. Esc закрывает справку.',
    'mcp',
  ],
  cmd: [
    'Команда',
    'Строка, которую инструмент получил для запуска в оболочке. Её вывод и код завершения могут записываться отдельно. Сам просмотр команду не выполняет.',
    'protocol',
  ],
  session: [
    'Диалог Codex',
    'В одном диалоге бывает много ходов. ID связывает открытую панель с заголовком session_meta локального журнала. Архив и активные сессии хранятся отдельно.',
    'file',
  ],
  id: [
    'Идентификатор',
    'ID различает диалоги и отдельные объекты. Для открытия нужен полный ID диалога из session_meta.id. Название проекта и время обновления не определяют текущий диалог.',
    'protocol',
  ],
  turn: [
    'Ход',
    'Один запрос пользователя может вызвать несколько обращений к модели и инструментам. Границы задают события начала и завершения и turn_id. Номер в ленте служит для навигации.',
    'protocol',
  ],
  turns: [
    'Свернуть ходы',
    'Оставляет запрос и сводку каждого хода. Раскройте отдельный ход стрелкой рядом с его номером. Поиск временно показывает совпадения и в свёрнутых группах.',
  ],
  calls: [
    'Свернуть вызовы',
    'Скрывает строки инструментов внутри ходов. Вызов и его результат образуют одну строку, если их связывает идентификатор.',
    'protocol',
  ],
  subcalls: [
    'Вложенные вызовы',
    'Родительский инструмент иногда запускает другой. Вложенность показывается только при явной ссылке на родителя. Соседние по времени события могут быть независимыми.',
  ],
  user: [
    'Сообщение пользователя',
    'Сохранённый ввод в диалоге. При повторной записи того же сообщения в разных форматах одна строка может иметь несколько источников.',
    'session',
  ],
  assistant: [
    'Сообщение ассистента',
    'Промежуточное сообщение или ответ модели. Его завершение ещё не означает, что все вызовы закончились или ход закрыт.',
    'protocol',
  ],
  model: [
    'Модель',
    'Название берётся из записанного контекста хода или данных запроса. В одном диалоге модель может меняться. Провайдер сам по себе не определяет модель.',
    'protocol',
  ],
  reasoning: [
    'Рассуждения',
    'Здесь доступно только записанное резюме. Счётчик reasoning_output_tokens измеряет объём токенов рассуждения, но не раскрывает их содержимое.',
    'protocol',
  ],
  effort: [
    'Усилие рассуждения',
    'Настройка модели для этого хода. По ней нельзя определить фактическое время вычислений или количество потраченных токенов.',
    'protocol',
  ],
  context: [
    'Контекст хода',
    'Запись turn_context может содержать модель, рабочую директорию, режим доступа, настройки согласования и рассуждения. Эти параметры могут меняться между ходами.',
    'protocol',
  ],
  system: [
    'Системная запись',
    'Метаданные и настройки среды помогают восстановить условия запуска. Начальные инструкции и зашифрованное содержимое отфильтрованы.',
    'session',
  ],
  compaction: [
    'Сжатие контекста',
    'Часть истории, доступной модели, могла быть заменена более коротким представлением. Событие само по себе не сообщает, сколько токенов сэкономлено.',
    'session',
  ],
  agent: [
    'Субагент',
    'Отдельный агент может работать в собственном диалоге. Его события и расход не добавляются к этому журналу автоматически.',
    'protocol',
  ],
  tool: [
    'Вызов инструмента',
    'Модель запросила операцию. В журнале аргументы и ответ могут лежать в разных строках. Панель связывает их по call_id или ID элемента. Просмотр ничего не запускает.',
    'protocol',
  ],
  call_id: [
    'ID вызова',
    'Связывает запрос и результат инструмента даже при параллельном выполнении. Порядок соседних строк для этого ненадёжен.',
    'protocol',
  ],
  status: [
    'Статус',
    'Берётся из статуса события, сигнала ошибки или кода выхода. «Есть ответ» означает только наличие результата. Без финальной записи нельзя утверждать, что процесс ещё работает.',
    'protocol',
  ],
  error: [
    'Ошибка',
    'Ошибка зафиксирована событием, результатом или кодом выхода. Она относится к конкретной операции и не обязательно означает неудачу всего хода.',
    'protocol',
  ],
  exit_code: [
    'Код выхода',
    'Ноль обычно означает успешное завершение команды. Смысл других кодов зависит от программы. Например, grep возвращает 1, если совпадений нет.',
  ],
  payload: [
    'Аргументы',
    'Данные, переданные инструменту перед выполнением. Это может быть объект JSON, команда или текст патча. Вывод отображается как текст.',
    'protocol',
  ],
  result: [
    'Результат',
    'Сохранённый ответ инструмента. Codex мог сократить его до записи в журнал. Исходный вывод процесса и текст, который увидела модель, могут различаться.',
    'protocol',
  ],
  schema: [
    'Схема вызова',
    'Описывает допустимые параметры инструмента. Панель использует только записанную схему вызова или соответствующую запись каталога инструментов. По одному примеру её не восстановить.',
    'session',
  ],
  timing: [
    'Длительность',
    'Приоритет у сохранённой длительности. При наличии двух границ можно измерить интервал между записями, включая ожидание. Сумма параллельных вызовов может превышать длительность хода.',
    'protocol',
  ],
  interval: [
    'Интервал по меткам',
    'Разность времени окончания и начала события. Сюда может входить ожидание. Если известна только одна метка, длительность не вычисляется.',
    'protocol',
  ],
  timestamp: [
    'Время события',
    'Лента показывает местное время. Метка записи журнала может отличаться от фактического начала операции. В Source можно найти исходную строку.',
    'session',
  ],
  ttft: [
    'До первого токена',
    'Время ожидания первого токена в рамках хода. Это поле time_to_first_token_ms из события завершения. Оно не измеряет скорость дальнейшей генерации.',
    'protocol',
  ],
  usage: [
    'Токены',
    'Модель обрабатывает текст частями — токенами. У сессии, хода и отдельного запроса разные счётчики. В заголовке показан последний сохранённый итог диалога.',
    'protocol',
  ],
  total_tokens: [
    'Всего токенов',
    'Записанный итог для указанного уровня. Снимки накопительного счётчика нельзя суммировать. Кэшированные токены уже входят во входные, рассуждения — в выходные.',
    'protocol',
  ],
  input_tokens: [
    'Входные токены',
    'Объём входа модели, включая контекст и повторно использованные токены. Один и тот же текст может участвовать в нескольких запросах.',
    'protocol',
  ],
  cached_input_tokens: [
    'Чтение из кэша',
    'Часть входных токенов, которую удалось повторно использовать. Это подмножество input_tokens. Отсутствующее значение не равно нулю.',
    'protocol',
  ],
  output_tokens: [
    'Выходные токены',
    'Счётчик токенов, сгенерированных моделью. Может включать рассуждения и структурированные вызовы помимо видимого текста ответа.',
    'protocol',
  ],
  reasoning_output_tokens: [
    'Токены рассуждения',
    'Часть выходных токенов, потраченная на рассуждение. При подсчёте общего объёма их не нужно добавлять второй раз.',
    'protocol',
  ],
  counters: [
    'Откуда взялось число',
    'usage и last_token_usage описывают запрос. turn_token_usage относится к ходу. thread_token_usage и total_token_usage — накопительные. Δ означает разность двух записанных снимков.',
    'protocol',
  ],
  timeline: [
    'Шкала событий',
    'На трёх дорожках показаны ввод, модель и инструменты. Нажмите маркер для перехода или протяните мышью по диапазону. Все пересекающиеся операции останутся в ленте.',
    'search',
  ],
  duration: [
    'Масштаб времени',
    'При включении ширина соответствует известному интервалу, паузы сохраняются. Точки отмечают события без измеренной протяжённости. При выключении каждая операция занимает одно деление.',
  ],
  laneModel: [
    'Активность модели',
    'Полосы строятся по записанным границам сообщений модели. Отдельные метки показывают события без длительности. Промежутки между вызовами не считаются временем генерации.',
  ],
  laneInput: [
    'Ввод и контекст',
    'Сообщения пользователя, изменения контекста, границы ходов и системные события в порядке журнала.',
  ],
  search: [
    'Поиск в ленте',
    'Ищет по загруженным кратким записям, включая свёрнутые. Сочетайте слова и фильтры, например tool:exec_command duration:>1s, status:error или turn:2. Полные ответы не подгружаются для поиска.',
  ],
  raw: [
    'Исходная запись',
    'Данные JSON из локального файла с форматированием, ограничением длины и исключением скрытых полей. Нажмите на имя поля с Option или Alt, чтобы узнать о нём больше.',
    'session',
  ],
  source: [
    'Источник',
    'Имя файла, физическая строка, порядковый номер ordinal при наличии и тип записи. Одна строка интерфейса может объединять несколько событий журнала.',
    'file',
  ],
  summary: [
    'Сводка',
    'Основные поля выбранного события. Прочерк означает отсутствие проверяемого значения. Исходные поля доступны на других вкладках.',
  ],
  preview: [
    'Содержимое',
    'Записанный текст для чтения. Панель не исполняет код и не загружает внешние изображения.',
  ],
  other: [
    'Поле журнала',
    'Сохранено в исходной записи Codex. Для этого поля нет отдельного описания. Проверьте тип события в Source и определение в протоколе.',
    'protocol',
  ],
  cwd: [
    'Рабочая директория',
    'Каталог, в котором начиналась сессия или выполнялась операция. Он может меняться внутри одного диалога.',
    'protocol',
  ],
  cli_version: [
    'Версия Codex',
    'Версия клиента, записавшего метаданные сессии. От версии зависит формат журнала.',
    'protocol',
  ],
  span: [
    'Период истории',
    'Между первой и последней метками могут быть длинные паузы. Это диапазон доступных событий, включая ожидание пользователя.',
  ],
  update: [
    'Обновление Explorer',
    'Применить загружает новую локальную сборку интерфейса и заново читает диалог. Кнопка со стрелкой в шапке обновляет только данные. При изменении самого подключения MCP требуется перезапуск Codex.',
  ],
  refresh: [
    'Обновление',
    'Заново читает выбранный локальный журнал. Новые события появятся после того, как Codex запишет их на диск.',
  ],
}
const alias: Record<string, string> = {
  turn_id: 'turn',
  session_id: 'id',
  thread_id: 'id',
  parent_call_id: 'subcalls',
  arguments: 'payload',
  input_schema: 'schema',
  output: 'result',
  started_at_ms: 'timestamp',
  completed_at_ms: 'timestamp',
  duration_ms: 'timing',
  time_to_first_token_ms: 'ttft',
  thread_token_usage: 'counters',
  turn_token_usage: 'counters',
  last_token_usage: 'counters',
  total_token_usage: 'counters',
  reasoning_effort: 'effort',
  model_provider: 'model',
  ordinal: 'source',
  type: 'raw',
  command: 'cmd',
}
export const modifier = /Mac/.test(navigator.platform) ? '⌥ Option' : 'Alt'
type Hint = { topic: string; x: number; y: number; anchor: HTMLElement }
export function Help({ children }: { children: ReactNode }) {
  const [hint, set] = useState<Hint>()
  const [fallback, setFallback] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  function show(element: HTMLElement, x?: number, y?: number) {
    const anchor = element.closest<HTMLElement>('[data-help]') ?? element
    const rect = anchor.getBoundingClientRect()
    setFallback(false)
    set({ topic: anchor.dataset.help ?? 'help', x: x ?? rect.left, y: y ?? rect.bottom, anchor })
  }
  function close() {
    hint?.anchor.closest<HTMLElement>('button,input,[tabindex]')?.focus({ preventScroll: true })
    set(undefined)
  }
  useLayoutEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Alt') document.body.classList.toggle('explain', ev.type === 'keydown')
      if (ev.type === 'keyup') return
      if (ev.key === 'Escape' && hint) {
        ev.preventDefault()
        ev.stopPropagation()
        close()
        return
      }
      const el = document.activeElement as HTMLElement
      if (
        ((ev.key === '?' || (ev.shiftKey && ev.code === 'Slash')) && el.tagName !== 'INPUT') ||
        ev.key === 'F1' ||
        (ev.altKey && ev.key === 'Enter')
      ) {
        ev.preventDefault()
        ev.stopPropagation()
        if (hint) close()
        else show(el)
      }
    }
    const reset = () => document.body.classList.remove('explain')
    const away = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) set(undefined)
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', key, true)
    window.addEventListener('blur', reset)
    window.addEventListener('pointerdown', away, true)
    if (hint && panel.current) {
      const p = panel.current
      p.style.left = Math.max(8, Math.min(innerWidth - p.offsetWidth - 8, hint.x - 22)) + 'px'
      p.style.top =
        Math.max(8, hint.y + p.offsetHeight + 20 > innerHeight ? hint.y - p.offsetHeight - 12 : hint.y + 12) +
        'px'
      p.focus({ preventScroll: true })
    }
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
      window.removeEventListener('blur', reset)
      window.removeEventListener('pointerdown', away, true)
    }
  }, [hint, fallback])
  const topic = hint?.topic ?? 'help'
  const [name, text, ref] =
    topics[Object.hasOwn(alias, topic) ? alias[topic] : Object.hasOwn(topics, topic) ? topic : 'other']
  const link = ref ? docs[ref] : null
  return (
    <div
      className="helpHost"
      onPointerDownCapture={(e) => {
        if (e.altKey) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onClickCapture={(e) => {
        const el = e.target as HTMLElement
        if (!panel.current?.contains(el) && (e.altKey || el.closest('[data-guide]'))) {
          e.stopPropagation()
          e.preventDefault()
          show(el, e.detail ? e.clientX : undefined, e.detail ? e.clientY : undefined)
        }
      }}
    >
      {children}
      {hint && (
        <div role="dialog" aria-label="Пояснение" tabIndex={-1} className="popover" ref={panel}>
          <header>
            <BookOpen size={16} />
            <strong>{name}</strong>
            <button aria-label="Закрыть пояснение" onClick={close}>
              <X size={15} />
            </button>
          </header>
          <p>{text}</p>
          {link &&
            (fallback ? (
              <code>{link[0]}</code>
            ) : (
              <button className="doc" onClick={() => visit(link[0]).catch(() => setFallback(true))}>
                {link[1]}
                <ExternalLink size={13} />
              </button>
            ))}
        </div>
      )}
    </div>
  )
}
