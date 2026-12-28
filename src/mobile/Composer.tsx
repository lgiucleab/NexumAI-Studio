/** The phone's message box: text, photos, the chat's model and mode, and send or stop. */
import { useEffect, useRef, useState } from 'react'
import { ImageIcon, SquareIcon, XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { displayModel } from '../features/chat/modelName'
import { modeKey } from '../features/chat/modes'
import type { ClientKind, ModelList } from '../lib/api'
import { writingSender } from '../lib/writing'
import { useAnswer, type AskComputer } from './computer'
import { shrink } from './photo'
import { BottomSheet, BOX, Foot, IconButton, SendButton } from './ui'

/** Most photos in one message, as on the computer. */
const PHOTOS_MAX = 10
const CHIP =
  'flex h-8 max-w-[60%] items-center gap-1.5 truncate rounded-full border border-border px-3 text-[13px] text-muted-foreground active:bg-default disabled:opacity-60'

/** What the computer says about one chat, besides what was said in it. */
export type ChatFacts = {
  account: string
  model: string | null
  mode: string | null
  /** The modes this phone may choose. */
  modes: (string | null)[]
  queue: { id: string; text: string; photos: number }[]
  paused: boolean
}

/** What is written and not sent yet. */
export type Unsent = { text: string; photos: string[] }

/** A mode's name; one only the agent knows keeps its own. */
const useModeName = () => {
  const { t } = useTranslation()
  return (mode: string | null, client: ClientKind) =>
    t(modeKey(mode, client), { defaultValue: mode ?? '' })
}

/** The box. `facts` is there when the computer answers questions: only then the extras show. */
export function Composer(p: {
  client: ClientKind
  facts?: ChatFacts
  /** Whether what is written can go, now or later. */
  open: boolean
  busy: boolean
  draft: Unsent
  onDraft: (draft: Unsent) => void
  onSend: () => void
  onStop: () => void
  onOptions: () => void
  /** Told when writing starts, goes on, and ends. */
  onWriting: (on: boolean) => void
  onError: (code: string) => void
}) {
  const { t } = useTranslation()
  const modeName = useModeName()
  const { draft, facts } = p
  const files = useRef<HTMLInputElement>(null)
  // The newest draft: reading a photo takes a moment, and writing goes on.
  const latest = useRef(p)
  latest.current = p
  const [typed] = useState(() => writingSender((on) => latest.current.onWriting(on)))
  useEffect(() => typed(draft.text), [typed, draft.text])

  const add = async (picked: File[]) => {
    const read = await Promise.allSettled(picked.map(shrink))
    const good = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    const now = latest.current.draft
    const photos = [...now.photos, ...good]
    p.onDraft({ ...now, photos: photos.slice(0, PHOTOS_MAX) })
    if (good.length < picked.length) {
      p.onError('attachment.type')
    } else if (photos.length > PHOTOS_MAX) {
      p.onError('attachment.too_many')
    }
  }

  const empty = !draft.text.trim() && draft.photos.length === 0
  const label = t(facts && p.busy ? 'mobile.toQueue' : 'mobile.message', {
    client: t(`clients.${p.client}`)
  })
  return (
    <Foot>
      {(facts || draft.photos.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {facts && (
            <>
              <button type="button" className={CHIP} disabled={p.busy} onClick={p.onOptions}>
                {displayModel(facts.model)}
              </button>
              <button type="button" className={CHIP} disabled={p.busy} onClick={p.onOptions}>
                {modeName(facts.mode, p.client)}
              </button>
            </>
          )}
          {draft.photos.map((photo, i) => (
            <span key={photo.slice(-60) + i} className="relative">
              <img
                src={`data:image/jpeg;base64,${photo}`}
                alt={t('mobile.photo', { n: i + 1 })}
                className="size-14 rounded-xl object-cover"
              />
              <button
                type="button"
                aria-label={t('mobile.removePhoto', { n: i + 1 })}
                onClick={() =>
                  p.onDraft({ ...draft, photos: draft.photos.filter((_, j) => j !== i) })
                }
                className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full border border-border bg-background [&_svg]:size-4"
              >
                <XIcon />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        {facts && (
          <>
            <IconButton label={t('mobile.addPhoto')} onClick={() => files.current?.click()}>
              <ImageIcon />
            </IconButton>
            <input
              ref={files}
              type="file"
              accept="image/*"
              multiple
              hidden
              data-testid="photos"
              onChange={(e) => {
                void add([...(e.target.files ?? [])])
                // The same photo can be picked again after it was removed.
                e.target.value = ''
              }}
            />
          </>
        )}
        <textarea
          rows={1}
          value={draft.text}
          onChange={(e) => p.onDraft({ ...draft, text: e.target.value })}
          placeholder={label}
          aria-label={label}
          className={`${BOX} field-sizing-content max-h-32 min-h-11 flex-1 rounded-[22px]`}
        />
        {facts && p.busy && empty ? (
          <SendButton label={t('mobile.stop')} onClick={p.onStop}>
            <SquareIcon className="size-4 fill-current" />
          </SendButton>
        ) : (
          <SendButton label={t('mobile.send')} disabled={!p.open || empty} onClick={p.onSend} />
        )}
      </div>
    </Foot>
  )
}

/** The chat's model and mode. The computer refuses a mode that asks less, so none is offered. */
export function ChatOptions(p: {
  client: ClientKind
  facts: ChatFacts
  ask: AskComputer
  onSet: (set: { model: string | null; mode: string | null }) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const modeName = useModeName()
  const { model, mode, account, modes } = p.facts
  const list = useAnswer<ModelList>(p.ask, 'models', { account })
  const models = [...new Set([null, model, ...(list?.main ?? []), ...(list?.more ?? [])])]
  return (
    <BottomSheet title={t('mobile.thisChat')} onClose={p.onClose}>
      <Choices
        label={t('chat.options.model')}
        all={models}
        now={model}
        name={(m) => displayModel(m)}
        onPick={(m) => p.onSet({ model: m, mode })}
      />
      <Choices
        label={t('chat.options.mode')}
        all={modes}
        now={mode}
        name={(m) => modeName(m, p.client)}
        onPick={(m) => p.onSet({ model, mode: m })}
      />
      <p className="text-[12px] text-muted-foreground">{t('mobile.asksLess')}</p>
    </BottomSheet>
  )
}

/** One of several, as rows a finger hits. */
function Choices(p: {
  label: string
  all: (string | null)[]
  now: string | null
  name: (x: string | null) => string
  onPick: (x: string | null) => void
}) {
  return (
    <fieldset>
      <legend className="pb-1 text-[12px] text-muted-foreground">{p.label}</legend>
      {p.all.map((x) => (
        <label
          key={x}
          className="flex min-h-11 items-center gap-3 rounded-xl px-2 has-focus-visible:ring-2 has-focus-visible:ring-ring active:bg-default"
        >
          <span className="flex-1">{p.name(x)}</span>
          <input
            type="radio"
            name={p.label}
            checked={x === p.now}
            onChange={() => p.onPick(x)}
            className="size-4 accent-attention"
          />
        </label>
      ))}
    </fieldset>
  )
}
