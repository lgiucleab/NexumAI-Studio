/** The file panel's viewers for files that aren't text: PDFs, pictures, sound, video, big tables. */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CsvTable } from '../../components/editor/csv/CsvTable'
import { imageType } from '../../components/editor/markdown/images'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'
import * as api from '../../lib/api'
import type { GitTarget } from '../../lib/api'
import { hostOfTarget, useApp } from '../../stores/app'
import { toastError } from '../../lib/toast'
import { isPicture } from '../review/Pictures'

/** pdf.js and its viewer load with the first PDF shown. */
const PdfViewer = lazy(() => import('../../components/pdf/PdfViewer'))

/** Whether a path is a PDF (drawn by pdf.js, changed or not: a binary diff shows nothing). */
const isPdf = (path: string) => /\.pdf$/i.test(path)

/** Whether a changed file is a picture, compared as one (an SVG is text). */
export const drawn = (path: string) => isPicture(path) && !/\.svg$/i.test(path)

/** Whether a path is a sound file. */
const isSound = (path: string) => /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba)$/i.test(path)

/** Whether a path is a video. */
const isVideo = (path: string) => /\.(mp4|m4v|mov|webm|ogv)$/i.test(path)

/** Whether a path is a table (comma or tab separated). */
export const isTable = (path: string) => /\.(csv|tsv)$/i.test(path)

/** Whether a path is a Jupyter notebook. */
export const isNotebook = (path: string) => /\.ipynb$/i.test(path)

/** Notebooks bring Monaco and the Markdown preview: loaded when one opens. */
export const NotebookView = lazy(() => import('../../components/editor/notebook/NotebookView'))

/** Which viewer a file that isn't text has, by its name; null for a text file. */
export const viewerOf = (path: string) =>
  isPdf(path) ? 'pdf' : isSound(path) || isVideo(path) ? 'media' : drawn(path) ? 'picture' : null

/** Props of a viewer: the folder and the file in it. */
type Props = { target: GitTarget; path: string }

/** A file that isn't text, in its viewer. */
export function Viewer(p: Props & { kind: NonNullable<ReturnType<typeof viewerOf>> }) {
  const File = { pdf: PdfFile, media: MediaFile, picture: PictureFile }[p.kind]
  return <File target={p.target} path={p.path} />
}

/** A PDF, drawn by pdf.js. */
function PdfFile({ target, path }: Props) {
  const bytes = useRead(() => api.filesReadPdf(target, path).then((b) => new Uint8Array(b)), path)
  return bytes ? (
    <div className="min-h-0 flex-1">
      <Suspense fallback={<Loading />}>
        <PdfViewer name={path.split('/').pop() ?? path} bytes={bytes} />
      </Suspense>
    </div>
  ) : (
    <Plain missing={bytes === null} />
  )
}

/** Bytes as a URL the webview can show, let go when they are no longer on screen. */
function useUrl(bytes: ArrayBuffer | null | undefined, type: string): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!bytes) {
      return
    }
    const made = URL.createObjectURL(new Blob([bytes], { type }))
    setUrl(made)
    return () => {
      setUrl(null)
      URL.revokeObjectURL(made)
    }
  }, [bytes, type])
  return url
}

/** A picture. */
function PictureFile({ target, path }: Props) {
  const bytes = useRead(() => api.filesReadImage(target, path), path)
  const url = useUrl(bytes, imageType(path))
  return url ? (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
      <img src={url} alt={path} className="max-h-full max-w-full object-contain" />
    </div>
  ) : (
    <Plain missing={bytes === null} />
  )
}

/** What the webview calls the kinds whose name isn't their extension. */
const MEDIA_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  weba: 'audio/webm',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  ogv: 'video/ogg'
}

/** A sound or a video, with the system's controls. */
function MediaFile({ target, path }: Props) {
  const { t } = useTranslation()
  const there = useApp((s) => hostOfTarget(s, target))
  const [failed, setFailed] = useState(false)
  const bytes = useRead(() => api.filesReadData(target, path), path)
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  const sound = isSound(path)
  const url = useUrl(bytes, MEDIA_TYPES[ext] ?? `${sound ? 'audio' : 'video'}/${ext}`)
  const player = {
    src: url ?? undefined,
    controls: true,
    'aria-label': path,
    onError: () => setFailed(true)
  }
  return (
    <>
      {!there && (
        <div className="flex justify-end border-b border-border px-2 py-1.5">
          <button
            type="button"
            onClick={() => void api.openProjectFile(target, path).catch(toastError)}
            className="rounded-md border border-border bg-default px-2 py-0.5 text-[12.5px] hover:text-foreground"
          >
            {t('changes.openFile')}
          </button>
        </div>
      )}
      {failed || bytes === null ? (
        <p role="alert" className="p-3.5 text-[13px] text-muted-foreground">
          {t(failed ? 'media.failed' : 'changes.noPreview')}
        </p>
      ) : url ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-4">
          {/* A project's own file: there are no captions to offer. */}
          {sound ? (
            // oxlint-disable-next-line jsx-a11y/media-has-caption
            <audio {...player} className="w-full max-w-lg" />
          ) : (
            // oxlint-disable-next-line jsx-a11y/media-has-caption
            <video {...player} playsInline className="max-h-full max-w-full" />
          )}
        </div>
      ) : (
        <Plain missing={false} />
      )}
    </>
  )
}

/** A table or a notebook that can't be edited: too big, or not in UTF-8. */
export function BigFile({ target, path }: Props) {
  const { t } = useTranslation()
  const bytes = useRead(() => api.filesReadData(target, path), path)
  const read = useMemo(() => {
    if (!bytes) {
      return null
    }
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), why: 'csv.tooBig' }
    } catch {
      // What spreadsheets on Windows write.
      return { text: new TextDecoder('windows-1252').decode(bytes), why: 'csv.encoding' }
    }
  }, [bytes])
  return read ? (
    <div className="min-h-0 flex-1">
      {isTable(path) ? (
        <CsvTable path={path} value={read.text} readOnly={t(read.why)} />
      ) : (
        <Suspense fallback={<Loading />}>
          <NotebookView target={target} path={path} value={read.text} readOnly={t(read.why)} />
        </Suspense>
      )}
    </div>
  ) : (
    <Plain missing={bytes === null} />
  )
}

/** Loading, or that there is no preview. */
export function Plain({ missing }: { missing: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="min-h-0 flex-1 p-2">
      {missing ? (
        <p className="px-1.5 text-[13px] text-muted-foreground">{t('changes.noPreview')}</p>
      ) : (
        <Loading />
      )}
    </div>
  )
}

/** Reads something, again when `when` changes; undefined at first, null when it can't be read. */
export function useRead<T>(read: () => Promise<T>, when: unknown): T | null | undefined {
  const [got, setGot] = useState<T | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    read().then(
      (v) => live && setGot(() => v),
      () => live && setGot(null)
    )
    return () => {
      live = false
    }
    // `read` is a new function each time; `when` says when it reads something else.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [when])
  return got
}

/** Shown while the file or the editor loads. */
export function Loading() {
  const { t } = useTranslation()
  return <DelayedLoadingStatus label={t('chat.mention.loading')} className="p-2 px-3.5" />
}
