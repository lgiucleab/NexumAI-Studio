/**
 * The chat header's gear menu (Orca's chat settings button): the chat text size with Increase,
 * Decrease and Reset, which keep the menu open, and the width.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { MinusIcon, PlusIcon, RotateCcwIcon, SettingsIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import {
  FONT_SIZE,
  setChatAppearance,
  stepChatFontSize,
  useChatAppearance,
  type ChatWidth
} from '../../lib/chat-appearance'
import { isMac, modLabel } from '../../lib/platform'

/** A zoom key as the menu shows it: "⌘ =" on a Mac, "Ctrl+=" elsewhere. */
const combo = (k: string) => `${modLabel}${isMac ? ' ' : ''}${k}`

/** The gear button and its menu. */
export function ChatSettingsMenu() {
  const { t } = useTranslation()
  const a = useChatAppearance()
  const matching = a.matchTerminal
  /** Steps the size and keeps the menu open, as Orca. */
  const step = (direction: 'in' | 'out' | 'reset') => (e: Event) => {
    e.preventDefault()
    stepChatFontSize(direction)
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('chat.settings')}
          title={t('chat.settings')}
          className="grid size-7 flex-none place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground"
        >
          <SettingsIcon aria-hidden size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        <DropdownMenuLabel className="flex items-center justify-between gap-4">
          <span>{t('settings.chat.textSize')}</span>
          <span className="font-normal text-muted-foreground tabular-nums">
            {t('settings.chat.pxValue', { n: matching ? 13 : a.fontSize })}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuItem disabled={matching || a.fontSize >= FONT_SIZE.max} onSelect={step('in')}>
          <PlusIcon aria-hidden className="size-3.5" />
          {t('settings.chat.increase')}
          <DropdownMenuShortcut>{combo('=')}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={matching || a.fontSize <= FONT_SIZE.min} onSelect={step('out')}>
          <MinusIcon aria-hidden className="size-3.5" />
          {t('settings.chat.decrease')}
          <DropdownMenuShortcut>{combo('−')}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={matching || a.fontSize === FONT_SIZE.default}
          onSelect={step('reset')}
        >
          <RotateCcwIcon aria-hidden className="size-3.5" />
          {t('settings.chat.reset')}
          <DropdownMenuShortcut>{combo('0')}</DropdownMenuShortcut>
        </DropdownMenuItem>
        {matching && (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {t('settings.chat.terminalControlled')}
          </p>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t('settings.chat.width')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={a.width}
          onValueChange={(width) => setChatAppearance({ width: width as ChatWidth })}
        >
          {(['comfortable', 'wide', 'full'] as ChatWidth[]).map((w) => (
            <DropdownMenuRadioItem key={w} value={w}>
              {t(`settings.chat.${w}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
