/**
 * What a comparison adds around its panes: the bar on top (the question, Stop all, End
 * compare), and under them what each chat did (files, time, See changes, Keep this one) and one
 * box that writes to all. Ending it gives each pane its own box back.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '../../lib/cn'
import { accountOf, findSession, useApp, useAppQuiet } from '../../stores/app'
import { DOT, duration } from '../chat/format'
import { displayModel } from '../chat/modelName'
import { buildTranscript } from '../chat/transcript'
import { useTopRoom } from '../panes/topRoom'
import { useAccountLabel } from './useAccountLabel'

/** The bar on top: it is the window's top bar, so it drags the window. */
export function CompareHead() {
  const { t } = useTranslation()
  const state = useAppQuiet([])
  const room = useTopRoom()
  const ids = state.compare?.ids ?? []
  const running = ids.some((id) => findSession(state, id)?.status === 'running')
  return (
    <header
      data-tauri-drag-region
      className={cn(
        'flex h-app-header flex-none items-center gap-2 border-b border-border px-4',
        room
      )}
    >
      <h2 data-tauri-drag-region className="min-w-0 flex-1 truncate text-[14px] font-semibold">
        {findSession(state, ids[0] ?? '')?.title}
      </h2>
      {running && (
        <Button type="button" variant="outline" size="toolbar" onClick={() => void state.stopAll()}>
          {t('compare.stopAll')}
        </Button>
      )}
      <Button type="button" variant="ghost" size="toolbar" onClick={state.closeCompare}>
        {t('compare.close')}
      </Button>
    </header>
  )
}

/** What each chat did, and the box that writes to all. */
export function CompareBar() {
  const { t } = useTranslation()
  const ids = useApp((s) => s.compare?.ids)
  const sendAll = useApp((s) => s.sendAll)
  const [text, setText] = useState('')

  /** Sends the text to every chat and clears the box. */
  function send() {
    if (!text.trim()) {
      return
    }
    void sendAll(text.trim())
    setText('')
  }

  return (
    <div className="flex flex-none flex-col gap-3 border-t border-border p-3">
      <div className="grid max-h-[30vh] grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3 overflow-y-auto">
        {ids?.map((id) => (
          <Result key={id} id={id} />
        ))}
      </div>
      <div className="rounded-xl border border-input bg-surface px-3.5 py-2.5 focus-within:border-attention">
        <textarea
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          placeholder={t('compare.write')}
          aria-label={t('compare.write')}
          className="w-full resize-none bg-transparent text-[14px] outline-none placeholder:text-faint"
        />
        <div className="flex justify-end">
          <Button type="button" disabled={!text.trim()} onClick={send} size="toolbar">
            {t('compare.sendAll')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** One chat's side: whose it is, what it changed so far and how long it worked. */
function Result({ id }: { id: string }) {
  const { t } = useTranslation()
  const session = useApp((s) => findSession(s, id))
  const account = useApp((s) => accountOf(s, session?.accountId))
  const events = useApp((s) => s.events[id])
  const openReview = useApp((s) => s.openReview)
  const keep = useApp((s) => s.keepCompared)
  const label = useAccountLabel()
  const { files, ms } = useMemo(() => {
    const items = buildTranscript(events ?? [])
    return {
      files: new Set(items.flatMap((i) => (i.kind === 'changes' ? i.list.map((f) => f.path) : [])))
        .size,
      ms: items.reduce((n, i) => n + (i.kind === 'turn' ? (i.durationMs ?? 0) : 0), 0)
    }
  }, [events])
  // The same account may answer with several models.
  const name = [account && label(account), session?.model && displayModel(session.model)]
    .filter(Boolean)
    .join(DOT)
  const working = session?.status === 'running'
  return (
    <section
      aria-label={name}
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border px-3.5 py-2.5"
    >
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-[13px] font-medium">{name}</h3>
        <p className="truncate text-[12px] text-muted-foreground">
          {working ? (
            t('chat.step.other')
          ) : (
            <>
              <span>
                {files > 0 ? t('chat.changedFiles', { count: files }) : t('compare.noFiles')}
              </span>
              {ms > 0 && <span className="before:mx-1 before:content-['·']">{duration(ms)}</span>}
            </>
          )}
        </p>
      </div>
      <div className="flex flex-none items-center gap-2">
        {files > 0 && (
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            onClick={() => void openReview({ sessionId: id })}
          >
            {t('compare.changes')}
          </Button>
        )}
        <Button type="button" size="toolbar" disabled={working} onClick={() => void keep(id)}>
          {t('compare.keep')}
        </Button>
      </div>
    </section>
  )
}
