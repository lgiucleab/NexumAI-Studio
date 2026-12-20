/**
 * The popover a plain click on a terminal link opens at the pointer (Orca's
 * link actions, spec Phase 3 item 12): open in the built-in browser, in the
 * system browser, or copy the link. ⌘-click and ⇧⌘-click skip it.
 */
import { CopyIcon, ExternalLinkIcon, GlobeIcon } from 'lucide-react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent } from '../../components/ui/popover'
import { Button } from '../../components/ui/button'
import { isMac } from '../../lib/platform'

/** A clicked link and where the click was. */
export type LinkClick = { uri: string; x: number; y: number }

/** Props: the click (null when closed), the two ways to open it, copy, and closing. */
type Props = {
  link: LinkClick | null
  onBuiltin: (uri: string) => void
  onSystem: (uri: string) => void
  onCopy: (uri: string) => void
  onClose: () => void
}

/** The link popover. */
export function LinkPopover({ link, onBuiltin, onSystem, onCopy, onClose }: Props) {
  const { t } = useTranslation()
  const mod = isMac ? '⌘' : 'Ctrl+'
  const shift = isMac ? '⇧⌘' : 'Ctrl+Shift+'
  /** One row: runs `act` on the link and closes. */
  const row = (label: string, icon: React.ReactNode, act: (uri: string) => void, keys?: string) => (
    <Button
      variant="ghost"
      // The shortcut is a hint, not part of the name.
      aria-label={label}
      className="h-8 w-full justify-start gap-2 px-1.5 text-[13px] font-normal"
      onClick={() => {
        onClose()
        if (link) {
          act(link.uri)
        }
      }}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {keys && <kbd className="text-[11px] text-muted-foreground">{keys}</kbd>}
    </Button>
  )
  return (
    <Popover open={!!link} onOpenChange={(open) => !open && onClose()}>
      <PopoverPrimitive.Anchor
        virtualRef={{
          current: { getBoundingClientRect: () => new DOMRect(link?.x ?? 0, link?.y ?? 0, 0, 0) }
        }}
      />
      <PopoverContent align="start" className="w-72 p-1">
        <p className="truncate px-1.5 pb-1 font-mono text-[11.5px] text-faint" title={link?.uri}>
          {link?.uri}
        </p>
        {row(
          t('terminal.link.builtin'),
          <GlobeIcon className="size-3.5" />,
          onBuiltin,
          `${mod}Click`
        )}
        {row(
          t('terminal.link.system'),
          <ExternalLinkIcon className="size-3.5" />,
          onSystem,
          `${shift}Click`
        )}
        {row(t('terminal.link.copy'), <CopyIcon className="size-3.5" />, onCopy)}
      </PopoverContent>
    </Popover>
  )
}
