/**
 * A code or diff block in the mockup's style: a bar with the file name or
 * language and a copy button, then the code. A diff's body is drawn by the diff view.
 */
import { copyText as copy } from '../../lib/toast'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckIcon, CopyIcon } from '../../components/icons'
import { DiffView } from '../../components/diff'
import { diffCounts } from './transcript'

/** Props: what the bar says, the raw text to copy, the rendered body, and whether it is preformatted text. */
type Props = {
  label: string
  extra?: string
  copyText: string
  children: ReactNode
  pre?: boolean
}

/** The framed block. */
export function CodeBlock({ label, extra, copyText, children, pre = true }: Props) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <div className="overflow-hidden rounded-[9px] border border-input bg-code font-mono text-(length:--chat-code-font-size) leading-[1.5]">
      <div className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-1 text-[12px] text-faint">
        <span className="truncate">{label}</span>
        <span className="flex items-center gap-2">
          {extra}
          <button
            type="button"
            aria-label={t(copied ? 'chat.copied' : 'chat.copy')}
            onClick={() => void copy(copyText).then(() => setCopied(true))}
            className="-my-1 -mr-1.5 grid size-6 place-items-center rounded hover:bg-default hover:text-foreground"
          >
            {copied ? <CheckIcon className="text-green" /> : <CopyIcon />}
          </button>
        </span>
      </div>
      {pre ? <pre className="overflow-x-auto px-2.5 py-2 select-text">{children}</pre> : children}
    </div>
  )
}

/** One file's edit diff, with +/− counts in the bar. */
export function DiffCard({ path, unified }: { path: string; unified: string }) {
  const { added, removed } = diffCounts(unified)
  return (
    <CodeBlock label={path} extra={`+${added} −${removed}`} copyText={unified} pre={false}>
      <DiffView path={path} patch={unified} className="py-1" />
    </CodeBlock>
  )
}
