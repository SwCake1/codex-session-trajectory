import {
  Activity,
  AlertCircle,
  Bot,
  Coins,
  Compass,
  FilePenLine,
  FileSearch,
  FileText,
  FolderArchive,
  Info,
  Hourglass,
  Image,
  Layers,
  Plug,
  Search,
  Settings2,
  Shield,
  SlidersHorizontal,
  SquareTerminal,
  UserRound,
  Workflow,
} from 'lucide-react'
import type { Entry } from '../model'

const icons = {
  tool: SquareTerminal,
  mcp: Plug,
  review: Shield,
  settings: SlidersHorizontal,
  environment: Layers,
  user: UserRound,
  assistant: Bot,
  usage: Coins,
  reasoning: Compass,
  context: Info,
  turn: Activity,
  agent: Workflow,
  other: FileText,
  error: AlertCircle,
  system: Settings2,
  compaction: FolderArchive,
}

const toolIcons = {
  terminal: SquareTerminal,
  read: FileSearch,
  edit: FilePenLine,
  search: Search,
  image: Image,
  agent: Workflow,
  wait: Hourglass,
}

export function EventIcon({ kind, toolIcon }: Pick<Entry, 'kind' | 'toolIcon'>) {
  const Icon = toolIcon ? toolIcons[toolIcon] : icons[kind]
  return (
    <i className={'eventIcon ' + kind} aria-hidden="true">
      <Icon size={14} />
    </i>
  )
}
