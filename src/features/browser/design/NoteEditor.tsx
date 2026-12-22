/**
 * The row below a page while an element is picked: what it is, a wider or narrower pick, and
 * what should change about it.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { ChevronDownIcon, ChevronUpIcon, PlusIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { Textarea } from '../../../components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '../../../components/ui/toggle-group'
import { modHeld } from '../../../lib/platform'
import { INTENTS, type Intent } from './markdown'
import { addNote, change, letGo, MAX_NOTES, step, useDesignOf } from './store'

/** The note on what is picked in tab `tab`'s page; nothing while nothing is. */
export function NoteEditor({ tab }: { tab: string }) {
  const { t } = useTranslation()
  const { mode, picked, comment, intent, notes } = useDesignOf(tab)
  const box = useRef<HTMLTextAreaElement>(null)
  const [busy, setBusy] = useState(false)
  const open = mode === 'annotate' && picked.length > 0
  // A click in the page picked something: what comes next is the note.
  useEffect(() => {
    if (open) {
      box.current?.focus()
    }
  }, [open])
  if (!open) {
    return null
  }
  const last = picked.at(-1)!
  const full = notes.length >= MAX_NOTES
  const ready = !!comment.trim() && !busy && !full

  /** Keeps the note. */
  async function add() {
    setBusy(true)
    await addNote(tab)
    setBusy(false)
  }

  return (
    <form
      aria-label={t('browser.design.note')}
      className="flex flex-none flex-col gap-1.5 border-t border-border px-2 py-2"
      onSubmit={(e) => {
        e.preventDefault()
        void add()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.stopPropagation()
          letGo(tab)
        } else if (e.key === 'Enter' && modHeld(e) && ready) {
          e.preventDefault()
          void add()
        }
      }}
    >
      <div className="flex items-center gap-1.5 text-[12px]">
        <code className="max-w-[40%] truncate font-mono" title={last.selector}>
          {last.selector}
        </code>
        {picked.length > 1 && (
          <span className="flex-none text-muted-foreground">
            {t('browser.design.more', { n: picked.length })}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-faint">
          {last.source}
        </span>
        <Button size="xs" variant="ghost" onClick={() => void step(tab, 'parent')}>
          <ChevronUpIcon aria-hidden />
          {t('browser.design.parent')}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => void step(tab, 'child')}>
          <ChevronDownIcon aria-hidden />
          {t('browser.design.child')}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => void step(tab, 'more')}>
          <PlusIcon aria-hidden />
          {t('browser.design.element')}
        </Button>
      </div>
      <Textarea
        ref={box}
        aria-label={t('browser.design.what')}
        placeholder={t('browser.design.what')}
        value={comment}
        maxLength={2000}
        rows={2}
        onChange={(e) => change(tab, { comment: e.target.value })}
        className="max-h-32 min-h-14 text-[13px]"
      />
      <div className="flex items-center gap-2">
        <ToggleGroup
          type="single"
          variant="segmented-card"
          className="flex w-fit flex-none bg-panel-field"
          aria-label={t('browser.design.kind')}
          value={intent}
          onValueChange={(v) => v && change(tab, { intent: v as Intent })}
        >
          {INTENTS.map((k) => (
            <ToggleGroupItem key={k} value={k} className="text-[12.5px]">
              {t(`browser.design.${k}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="min-w-0 flex-1 truncate text-[12px] text-faint">
          {full && t('browser.design.full', { n: MAX_NOTES })}
        </span>
        <Button size="xs" variant="ghost" onClick={() => letGo(tab)}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" size="xs" disabled={!ready}>
          {t('browser.design.add')}
        </Button>
      </div>
    </form>
  )
}
