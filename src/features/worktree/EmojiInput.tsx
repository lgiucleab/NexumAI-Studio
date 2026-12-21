/**
 * A text field that turns `:rocket:` into 🚀 (Phase 4 §6.1.10, Orca's workspace emoji): typing a
 * shortcode lists matching emoji, arrows move, Enter or Tab takes one. The button starts one.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SmileIcon } from 'lucide-react'
import { Input } from '../../components/ui/input'
import { cn } from '../../lib/cn'
import {
  completeEmoji,
  insertEmoji,
  loadEmoji,
  openShortcode,
  searchEmoji,
  type EmojiName
} from './names'

/** Props: the field's label, hint and controlled text. */
type Props = {
  label: string
  value: string
  placeholder?: string
  onChange: (value: string) => void
}

/** An emoji's name as it is typed. */
const shortcode = ({ code }: EmojiName) => `:${code}:`

/** The field and its suggestions. */
export function EmojiInput({ label, value, placeholder, onChange }: Props) {
  const { t } = useTranslation()
  const list = useId()
  const input = useRef<HTMLInputElement>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const [selected, setSelected] = useState(0)
  const [ready, setReady] = useState(false)
  useEffect(() => void loadEmoji().then(() => setReady(true)), [])
  // Where the cursor belongs after the text was replaced: React puts it at the end.
  const moveTo = useRef<number | null>(null)
  useEffect(() => {
    if (moveTo.current !== null) {
      input.current?.setSelectionRange(moveTo.current, moveTo.current)
      moveTo.current = null
    }
  }, [value])

  const code = ready && cursor !== null ? openShortcode(value, cursor) : null
  const rows = code === null ? [] : searchEmoji(code)
  const at = Math.min(selected, rows.length - 1)

  /** Puts a replaced text in the field. */
  const replace = (next: { value: string; cursor: number }) => {
    moveTo.current = next.cursor
    setCursor(null)
    onChange(next.value)
    input.current?.focus()
  }
  const pick = (emoji: string) =>
    code !== null && cursor !== null && replace(insertEmoji(value, cursor, code, emoji))

  const onKeyDown = (e: KeyboardEvent) => {
    if (rows.length === 0 || e.nativeEvent.isComposing) {
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      setSelected((at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length)
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      pick(rows[at].emoji)
    } else if (e.key === 'Escape') {
      // Closes the suggestions only, not the popover around the field.
      e.stopPropagation()
      setCursor(null)
    } else {
      return
    }
    e.preventDefault()
  }

  return (
    <div className="relative">
      <Input
        ref={input}
        aria-label={label}
        aria-controls={rows.length > 0 ? list : undefined}
        aria-activedescendant={rows.length > 0 ? `${list}-${at}` : undefined}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          const end = e.target.selectionStart ?? e.target.value.length
          const done = completeEmoji(e.target.value, end)
          if (done) {
            replace(done)
            return
          }
          setSelected(0)
          setCursor(end)
          onChange(e.target.value)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setCursor(null)}
        className="h-8 pr-8 text-[13px]"
      />
      <button
        type="button"
        aria-label={t('branchFrom.addEmoji')}
        // The field keeps the focus, so its suggestions stay open.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const text = `${value}${value === '' || value.endsWith(' ') ? '' : ' '}:`
          onChange(text)
          setSelected(0)
          setCursor(text.length)
          moveTo.current = text.length
          input.current?.focus()
        }}
        className="absolute top-1 right-1 grid size-6 place-items-center rounded text-faint hover:text-foreground"
      >
        <SmileIcon aria-hidden size={14} />
      </button>
      {rows.length > 0 && (
        <ul
          id={list}
          role="listbox"
          aria-label={t('branchFrom.emoji')}
          className="absolute top-full right-0 left-0 z-10 mt-1 rounded-md border border-input bg-surface p-1 shadow-floating"
        >
          {rows.map((r, i) => (
            // Keys are the field's (aria-activedescendant); the mouse picks here.
            <li
              key={r.emoji}
              id={`${list}-${i}`}
              role="option"
              aria-selected={i === at}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(r.emoji)
              }}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px]',
                i === at && 'bg-default'
              )}
            >
              <span aria-hidden>{r.emoji}</span>
              <span className="truncate font-mono text-[12px] text-muted-foreground">
                {shortcode(r)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
