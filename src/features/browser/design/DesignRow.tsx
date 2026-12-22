/**
 * The row above a page while Design Mode is on: what a click does, the notes made so far, and
 * where they go. In a row and not floating: a page's native view would hide it.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { ChevronDownIcon, CrosshairIcon, PenToolIcon, PencilIcon, XIcon } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../../components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '../../../components/ui/toggle-group'
import { findSession, useApp } from '../../../stores/app'
import { chatFor } from '../../chat/addToChat'
import type { Note } from './markdown'
import {
  change,
  copyNotes,
  escape,
  finish,
  follow,
  hasWork,
  DESIGN_MODES,
  sendNotes,
  setMode,
  useDesign,
  useDesignOf,
  type Mode
} from './store'

/** An element and its file, in a word each. */
const whereOf = ({ elements: [el] }: Note) =>
  [el.tag, el.source.split('/').pop()].filter(Boolean).join(' · ')

const ICONS = { annotate: PencilIcon, grab: CrosshairIcon, draw: PenToolIcon }

/** The row of tab `tab`. */
export function DesignRow({ tab }: { tab: string }) {
  const { t } = useTranslation()
  const design = useDesignOf(tab)
  const { mode, notes } = design
  const drawing = mode === 'draw'
  useEffect(() => (drawing ? undefined : follow(tab)), [tab, drawing])

  return (
    <div
      role="toolbar"
      aria-label={t('browser.design.title')}
      className="flex flex-wrap items-center gap-2 border-b border-border px-2 py-1"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          escape(tab)
        }
      }}
    >
      <ToggleGroup
        type="single"
        variant="segmented-card"
        className="flex w-fit flex-none bg-panel-field"
        aria-label={t('browser.design.click')}
        value={mode}
        onValueChange={(m) => m && void setMode(tab, m as Mode)}
      >
        {DESIGN_MODES.map((way) => {
          const Icon = ICONS[way]
          return (
            <ToggleGroupItem key={way} value={way} className="gap-1.5 text-[12.5px]">
              <Icon aria-hidden className="size-3.5" />
              {t(`browser.design.${way}`)}
            </ToggleGroupItem>
          )
        })}
      </ToggleGroup>
      <span className="min-w-0 flex-1 truncate text-[12px] text-faint">
        {t(`browser.design.${mode}Hint`)}
      </span>
      {notes.length > 0 && <Notes tab={tab} />}
      <Send tab={tab} ready={hasWork(design) || (!!design.comment.trim() && !!design.picked[0])} />
      <Button size="xs" variant="ghost" onClick={() => finish(tab)}>
        {t('browser.design.done')}
      </Button>
    </div>
  )
}

/** The notes made so far. */
function Notes({ tab }: { tab: string }) {
  const { t } = useTranslation()
  const { notes } = useDesignOf(tab)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost">
          {t('browser.design.notes', { n: notes.length })}
          <ChevronDownIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center gap-1 border-b border-border px-3 py-1.5">
          <span className="flex-1 text-[13px] font-medium">
            {t('browser.design.notes', { n: notes.length })}
          </span>
          <Button size="xs" variant="ghost" onClick={() => void copyNotes(tab)}>
            {t('browser.design.copy')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => change(tab, { notes: [] })}>
            {t('browser.design.clear')}
          </Button>
        </div>
        <ol className="max-h-72 divide-y divide-border overflow-y-auto">
          {notes.map((note, i) => (
            <li key={note.id} className="flex items-start gap-2 px-3 py-2 text-[13px]">
              <span className="grid size-5 flex-none place-items-center rounded-full bg-default text-[11px] font-semibold">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block break-words">{note.comment}</span>
                <span className="block truncate font-mono text-[11px] text-faint">
                  {whereOf(note)}
                </span>
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t('browser.design.remove', { n: i + 1 })}
                onClick={() => change(tab, { notes: notes.filter((n) => n.id !== note.id) })}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  )
}

/** Where the notes go. */
function Send({ tab, ready }: { tab: string; ready: boolean }) {
  const { t } = useTranslation()
  const details = useDesign((d) => d.details)
  // The open chat's title, when there is one to send to.
  const title = useApp((s) => {
    const chat = chatFor(s)
    return chat?.kind === 'session' ? findSession(s, chat.id)?.title : undefined
  })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" disabled={!ready}>
          {t('browser.design.send')}
          <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-80">
        {title !== undefined && (
          <DropdownMenuItem onSelect={() => void sendNotes(tab, 'chat')}>
            <span className="truncate">{t('browser.design.toChat', { title })}</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => void sendNotes(tab, 'new')}>
          {t('browser.design.toNew')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyNotes(tab)}>
          {t('browser.design.copy')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={details}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={(on) => useDesign.setState({ details: on })}
        >
          {t('browser.design.details')}
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
