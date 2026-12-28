/**
 * Chat attachments in the browser: the composer's pending files (checked
 * against the same limits as the backend, so a refusal shows at once) and the
 * chips that show them, before sending and in sent messages.
 */
import { Pencil } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileIcon, XIcon } from '../../components/icons'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import * as api from '../../lib/api'
import { fileSize } from '../../lib/format'
import { toastError } from '../../lib/toast'

const MB = 1024 * 1024
/** Files with a type of their own and its size limit (as in `attachments.rs`); any other is text, or
 * stays where it is for the agent to open. */
const KINDS: Record<string, { mime: string; limit: number; label: string }> = {
  png: { mime: 'image/png', limit: 5 * MB, label: '5 MB' },
  jpg: { mime: 'image/jpeg', limit: 5 * MB, label: '5 MB' },
  jpeg: { mime: 'image/jpeg', limit: 5 * MB, label: '5 MB' },
  gif: { mime: 'image/gif', limit: 5 * MB, label: '5 MB' },
  webp: { mime: 'image/webp', limit: 5 * MB, label: '5 MB' },
  md: { mime: 'text/markdown', limit: 1 * MB, label: '1 MB' },
  pdf: { mime: 'application/pdf', limit: 32 * MB, label: '32 MB' }
}
/** Most attachments in one message. */
export const MAX_ATTACHMENTS = 100
/** Chips shown before "and N more". */
const FIRST = 8
/** What a file without a type of its own is called until the backend looks at it. */
const TEXT = { mime: 'text/plain', limit: MB }

/** A file waiting in the composer. `preview` is an object URL for pasted or dropped images. */
export type Pending = {
  name: string
  mime: string
  source: api.AttachmentSource
  preview?: string
  /** Its size in bytes, when it was pasted or dropped just now. */
  size?: number
}

/** The file a long pasted text becomes. */
export const PASTED = 'pasted-text.md'

/** Lets go of the pictures shown for files the composer no longer holds. */
export const freePreviews = (files: Pending[]) =>
  files.forEach((a) => a.preview && URL.revokeObjectURL(a.preview))

/** The file name at the end of a path (either separator). */
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** The kind of a file name, if it has one of its own. */
const kindOf = (name: string): { mime: string; limit: number; label: string } | undefined =>
  KINDS[name.split('.').pop()?.toLowerCase() ?? '']

/**
 * Turns a pasted or dropped file into a pending attachment (a HEIC/HEIF or TIFF
 * photo converted to JPEG first), or the reason it can't be one (an i18n key
 * with its values).
 */
export async function fromFile(
  file: File,
  stage: (name: string, bytes: Uint8Array) => Promise<string>
): Promise<Pending | { error: string; values?: Record<string, string> }> {
  // A HEIC/HEIF or TIFF photo becomes a JPEG first: the CLIs can't read those formats.
  // Loaded with the first dropped or pasted file.
  const { ConvertError, convertForAgent } = await import('./image-convert/convert')
  try {
    file = await convertForAgent(file)
  } catch (e) {
    const reason = e instanceof ConvertError ? e.reason : 'failed'
    const key = { pages: 'pages', tooBig: 'convertTooBig', failed: 'convertFailed' }[reason]
    return { error: `chat.attach.${key}`, values: { name: file.name } }
  }
  const own = kindOf(file.name)
  const kind = own ?? TEXT
  if (file.size > kind.limit) {
    // Only its bytes came, not where it is: one that is no text can't be opened there.
    return own
      ? { error: 'chat.attach.tooBig', values: { name: file.name, limit: own.label } }
      : { error: 'chat.attach.type' }
  }
  let path: string
  try {
    path = await stage(file.name, new Uint8Array(await file.arrayBuffer()))
  } catch (e) {
    // The backend's reason (e.g. the contents don't match the name).
    const code = (e as { code?: string }).code
    return { error: code ? `errors.${code}` : 'chat.attach.type' }
  }
  const preview = kind.mime.startsWith('image/') ? URL.createObjectURL(file) : undefined
  return { name: file.name, mime: kind.mime, source: { path }, preview, size: file.size }
}

/** A picked file from disk (the backend checks it on send). */
export function fromPath(path: string): Pending {
  const name = baseName(path)
  return { name, mime: (kindOf(name) ?? TEXT).mime, source: { path } }
}

/** Loads a saved image for display; undefined until loaded or when it can't be read. */
function useSavedImage(path: string | undefined, mime: string) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!path || !mime.startsWith('image/')) {
      return
    }
    let live = true
    let made: string | undefined
    api
      .attachmentsRead(path)
      .then((buf) => {
        made = URL.createObjectURL(new Blob([buf], { type: mime }))
        if (live) {
          setUrl(made)
        }
      })
      .catch(() => {})
    return () => {
      live = false
      if (made) {
        URL.revokeObjectURL(made)
      }
    }
  }, [path, mime])
  return url
}

/** One chip: a thumbnail for an image that can be shown, otherwise an icon and the name. */
function Chip(p: {
  name: string
  mime: string
  image?: string
  /** Saved on another device: no local copy to show. */
  elsewhere?: boolean
  onRemove?: () => void
  /** Opens the picture to put notes on it. */
  onAnnotate?: () => void
  /** Opens it. */
  onOpen?: () => void
  /** Beside the name: its size, or that it stays where it is. */
  note?: string
}) {
  const { t } = useTranslation()
  const remove = p.onRemove && (
    <button
      type="button"
      aria-label={t('chat.attach.remove', { name: p.name })}
      onClick={p.onRemove}
      className="-my-1 ml-0.5 -mr-1 grid size-6 flex-none place-items-center rounded text-faint hover:text-foreground"
    >
      <XIcon width={11} height={11} />
    </button>
  )
  if (p.image) {
    const img = (
      <img
        src={p.image}
        alt={p.name}
        title={p.name}
        className="h-16 w-16 rounded-md border border-input object-cover"
      />
    )
    return (
      <span className="group relative inline-flex">
        {p.onAnnotate ? (
          <button
            type="button"
            aria-label={t('chat.annotate.open', { name: p.name })}
            onClick={p.onAnnotate}
            className="relative rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {img}
            <span className="absolute bottom-0.5 left-0.5 grid size-5 place-items-center rounded bg-surface/90 text-muted-foreground group-hover:text-foreground">
              <Pencil aria-hidden className="size-3" />
            </span>
          </button>
        ) : (
          img
        )}
        {remove && (
          <span className="absolute top-0.5 right-0.5 rounded bg-surface/90 px-0.5">{remove}</span>
        )}
      </span>
    )
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-input bg-default px-2 py-1 text-[13px]">
      {p.onOpen ? (
        <button
          type="button"
          onClick={p.onOpen}
          className="flex items-center gap-1.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <FileIcon className="shrink-0 text-muted-foreground" />
          {p.name} {p.note && <span className="text-muted-foreground">{p.note}</span>}
        </button>
      ) : (
        <>
          <FileIcon className="shrink-0 text-muted-foreground" />
          <span className="max-w-48 shrink-0 truncate">{p.name}</span>
          {p.note && (
            <span title={t('chat.attach.inPlaceHint')} className="truncate text-muted-foreground">
              {p.note}
            </span>
          )}
        </>
      )}
      {p.elsewhere && <span className="truncate text-faint">{t('chat.attach.elsewhere')}</span>}
      {remove}
    </span>
  )
}

/** A sent attachment: a 96 px thumbnail that opens larger when there is a local copy. */
function SavedChip({ a }: { a: api.AttachmentRef }) {
  const { t } = useTranslation()
  const image = useSavedImage(a.path, a.mime)
  const [open, setOpen] = useState(false)
  if (!image) {
    return <Chip name={a.name} mime={a.mime} elsewhere={!a.path} />
  }
  return (
    <>
      <button
        type="button"
        aria-label={t('chat.attach.open')}
        onClick={() => setOpen(true)}
        className="rounded-md"
      >
        <img
          src={image}
          alt={a.name}
          title={a.name}
          className="h-24 w-24 rounded-md border border-input object-cover"
        />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-auto max-w-[90vw]">
          <DialogTitle>{a.name}</DialogTitle>
          <img src={image} alt={a.name} className="max-h-[80vh] max-w-full rounded-md" />
        </DialogContent>
      </Dialog>
    </>
  )
}

/** A long pasted text: its chip, which opens the text to read it or put it back in the message. */
function PastedChip(p: {
  path: string
  size?: number
  onRemove: () => void
  onText: (text: string) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState<string | null>(null)
  const open = () =>
    void api
      .attachmentsRead(p.path)
      .then((buf) => setText(new TextDecoder().decode(buf)), toastError)
  return (
    <>
      <Chip
        name={t('chat.pasted.name')}
        mime="text/markdown"
        note={p.size === undefined ? undefined : fileSize(p.size)}
        onOpen={open}
        onRemove={p.onRemove}
      />
      <Dialog open={text !== null} onOpenChange={(on) => !on && setText(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogTitle>{t('chat.pasted.name')}</DialogTitle>
          <pre className="max-h-[60vh] overflow-auto rounded-md bg-default p-3 font-mono text-[12px] whitespace-pre-wrap">
            {text}
          </pre>
          <DialogFooter>
            <Button
              onClick={() => {
                p.onText(text ?? '')
                setText(null)
              }}
            >
              {t('chat.pasted.use')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** A pending file's chip; a picture that came without a preview is read from its file. */
function PendingChip(p: { a: Pending; onRemove: () => void; onAnnotate: (url: string) => void }) {
  const { t } = useTranslation()
  const { a } = p
  const path = 'path' in a.source && a.mime === TEXT.mime ? a.source.path : undefined
  const [inPlace, setInPlace] = useState(false)
  useEffect(() => {
    if (path) {
      // One that can't be read says so when it is sent.
      api.attachmentsInPlace(path).then(setInPlace, () => {})
    }
  }, [path])
  const saved = useSavedImage(!a.preview && 'path' in a.source ? a.source.path : undefined, a.mime)
  const image = a.preview ?? saved
  return (
    <Chip
      name={a.name}
      mime={a.mime}
      image={image}
      note={inPlace ? t('chat.attach.inPlace') : undefined}
      onRemove={p.onRemove}
      onAnnotate={image ? () => p.onAnnotate(image) : undefined}
    />
  )
}

/** The chips of the composer's pending files. */
export function PendingChips(p: {
  items: Pending[]
  onRemove: (index: number) => void
  /** Puts a pasted text in the message, in place of its file. */
  onText: (index: number, text: string) => void
  /** Opens a picture (its URL) to put notes on it. */
  onAnnotate: (index: number, url: string) => void
}) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  if (p.items.length === 0) {
    return null
  }
  const shown = all ? p.items : p.items.slice(0, FIRST)
  return (
    <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto pb-1.5">
      {shown.map((a, i) =>
        a.name === PASTED && 'path' in a.source ? (
          <PastedChip
            key={`${i}-${a.name}`}
            path={a.source.path}
            size={a.size}
            onRemove={() => p.onRemove(i)}
            onText={(text) => p.onText(i, text)}
          />
        ) : (
          <PendingChip
            key={`${i}-${a.name}`}
            a={a}
            onRemove={() => p.onRemove(i)}
            onAnnotate={(url) => p.onAnnotate(i, url)}
          />
        )
      )}
      {p.items.length > shown.length && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          {t('chat.attach.more', { n: p.items.length - shown.length })}
        </Button>
      )}
    </div>
  )
}

/** The chips under a sent message. */
export function SentChips({ items }: { items: api.AttachmentRef[] }) {
  if (items.length === 0) {
    return null
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-start justify-end gap-1.5">
      {items.map((a, i) => (
        <SavedChip key={`${i}-${a.name}`} a={a} />
      ))}
    </div>
  )
}
