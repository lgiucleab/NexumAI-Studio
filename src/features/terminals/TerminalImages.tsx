/**
 * A terminal's recent-image chips, in its footer (Orca's recent images, spec
 * Phase 3 item 12): images dropped on it or pasted into it, newest first.
 * Hover shows a preview with the name and size; a click shows it full size.
 */
import { ImageIcon } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../../components/ui/hover-card'
import { termImages, type TermImage } from './images'

/** A byte count for people: "312 KB". */
function bytes(n: number): string {
  return n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1024 ** 2).toFixed(1)} MB`
}

/** The chips of terminal `termKey`; nothing when it has no recent image. */
export function TerminalImages({ termKey }: { termKey: string }) {
  const images = useSyncExternalStore(termImages.subscribe, () => termImages.list(termKey))
  const [open, setOpen] = useState<TermImage | null>(null)
  if (images.length === 0) {
    return null
  }
  return (
    <div className="ml-auto flex min-w-0 items-center gap-1 overflow-x-auto">
      {images.map((image) => (
        <Chip key={image.path} image={image} onOpen={() => setOpen(image)} />
      ))}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-[80vw]">
          <DialogTitle className="truncate">{open?.name}</DialogTitle>
          {open && (
            <img src={open.url} alt={open.name} className="max-h-[70vh] w-full object-contain" />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** One chip: its name ("Pasted image" for a paste), a preview on hover. */
function Chip({ image, onOpen }: { image: TermImage; onOpen: () => void }) {
  const { t } = useTranslation()
  const name = image.pasted ? t('terminal.images.pasted') : image.name
  return (
    <HoverCard openDelay={500} closeDelay={200}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          onClick={onOpen}
          className="flex h-5 max-w-32 min-w-0 items-center gap-1 rounded-[5px] bg-default px-1.5 text-[11.5px] text-foreground hover:bg-muted"
        >
          <ImageIcon className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{name}</span>
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="end" className="w-52 p-2">
        <img src={image.url} alt="" className="mb-1.5 max-h-28 w-full rounded object-contain" />
        <p className="truncate text-[12px]">{name}</p>
        <p className="text-[11px] text-faint">{bytes(image.size)}</p>
      </HoverCardContent>
    </HoverCard>
  )
}
