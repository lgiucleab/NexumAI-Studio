/**
 * Design Mode, one state per browser tab: what is picked in its page, the notes and drawing made
 * so far, and handing them to a chat. The page is asked what is picked several times a second,
 * only while Design Mode is on and its tab is on screen. Notes live in memory only.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import {
  attachmentsStage,
  browserDesign,
  browserPicture,
  type ApiError,
  type DesignElement,
  type DesignStep
} from '../../../lib/api'
import { copyText, toastError } from '../../../lib/toast'
import { useApp } from '../../../stores/app'
import { chatFor, intoComposer } from '../../chat/addToChat'
import { MAX_ATTACHMENTS } from '../../chat/Attachments'
import { asMarkdown, elementMarkdown, type Intent, type Note } from './markdown'
import { cropped, drawn, type Shape } from './picture'

/** How often the page is asked what is picked. */
export const POLL_MS = 120
/** Most notes in a tab (the backend's limit for pins). */
export const MAX_NOTES = 20

/** What a click in the page does; Draw covers the page with a picture of it. */
export const DESIGN_MODES = ['annotate', 'grab', 'draw'] as const
export type Mode = (typeof DESIGN_MODES)[number]

/** Design Mode in one tab. */
export type Design = {
  on: boolean
  mode: Mode
  /** The page and its visible size, as last told; `seq` changes with what is picked. */
  view: { url: string; width: number; height: number; seq: number } | null
  picked: DesignElement[]
  /** The note being written. */
  comment: string
  intent: Intent
  notes: Note[]
  /** A picture of the page and what is drawn over it. */
  drawing: { url: string; png: Blob; shapes: Shape[] } | null
}

/** Design Mode as it starts. */
const START: Design = {
  on: false,
  mode: 'annotate',
  view: null,
  picked: [],
  comment: '',
  intent: 'change',
  notes: [],
  drawing: null
}

/** Every tab's Design Mode, and whether what is sent has the styles and HTML of each element. */
export const useDesign = create<{ tabs: Record<string, Design>; details: boolean }>()(() => ({
  tabs: {},
  details: true
}))

/** `tab`'s Design Mode. */
export const designOf = (tab: string): Design => useDesign.getState().tabs[tab] ?? START
/** The same, for a component. */
export const useDesignOf = (tab: string): Design => useDesign((d) => d.tabs[tab] ?? START)

/** Changes `tab`'s Design Mode. */
export function change(tab: string, to: Partial<Design>) {
  useDesign.setState((d) => ({ tabs: { ...d.tabs, [tab]: { ...(d.tabs[tab] ?? START), ...to } } }))
}

/** Each tab's steps run one after the other, so a late look can't start again what a stop ended. */
const queues = new Map<string, Promise<unknown>>()

/** Asks `tab`'s page for `step` and keeps its answer; `fresh` asks again for what is known. */
function ask(tab: string, step: DesignStep, fresh = false): Promise<boolean> {
  const next = (queues.get(tab) ?? Promise.resolve()).then(async () => {
    const { on, view, notes } = designOf(tab)
    if (!on && step !== 'stop') {
      return false
    }
    // A note on another page keeps its number, without a pin here.
    const pins = notes.map((n) => (n.url === view?.url ? (n.elements[0]?.selector ?? '') : ''))
    const told = await browserDesign(tab, step, fresh ? null : (view?.seq ?? null), pins)
    if (!told || !designOf(tab).on) {
      return false
    }
    const { url, width, height, seq } = told
    const same = view?.url === url && view.seq === seq && view.width === width
    if (!same || view.height !== height || told.elements) {
      change(tab, {
        view: { url, width, height, seq },
        picked: told.elements ?? designOf(tab).picked
      })
    }
    if (told.escaped) {
      escape(tab)
    }
    return true
  })
  // The next step must run whatever became of this one.
  const settled = next.catch(() => {})
  queues.set(tab, settled)
  void settled.then(() => queues.get(tab) === settled && queues.delete(tab))
  return next
}

/** Asks `tab`'s page for `step`; a failure ends Design Mode and says so. */
export async function step(tab: string, what: DesignStep) {
  try {
    await ask(tab, what)
  } catch (e) {
    change(tab, { on: false })
    toastError(e as ApiError)
  }
}

/** Asks what is picked until stopped. In Grab, what is picked is copied at once. */
export function follow(tab: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let over = false
  const look = async () => {
    await step(tab, 'look')
    const { on, mode, picked, view } = designOf(tab)
    if (over || !on) {
      return
    }
    if (mode === 'grab' && view && picked.length > 0) {
      const text = picked.map((el) => elementMarkdown(view.url, el)).join('\n\n')
      await copyText(text).catch((e: ApiError) => toastError(e))
      await step(tab, 'clear')
    }
    if (!over) {
      timer = setTimeout(() => void look(), POLL_MS)
    }
  }
  void look()
  return () => {
    over = true
    clearTimeout(timer)
  }
}

/** Turns Design Mode off; its notes stay for the next time. */
export function finish(tab: string) {
  change(tab, { on: false, mode: 'annotate', view: null, picked: [], comment: '' })
  void step(tab, 'stop')
}

/** Esc: lets go of what is picked, or with nothing picked turns Design Mode off. */
export function escape(tab: string) {
  if (designOf(tab).picked.length > 0) {
    letGo(tab)
  } else {
    finish(tab)
  }
}

/** Picks nothing and empties the note being written. */
export function letGo(tab: string) {
  change(tab, { picked: [], comment: '' })
  void step(tab, 'clear')
}

/** Changes what a click does. Draw first takes a picture of the page, unless one is drawn on. */
export async function setMode(tab: string, mode: Mode) {
  const { view, drawing } = designOf(tab)
  if (mode === 'draw' && !drawing?.shapes.length) {
    try {
      const png = new Blob([await browserPicture(tab)], { type: 'image/png' })
      change(tab, { drawing: { url: view?.url ?? '', png, shapes: [] } })
    } catch (e) {
      return void toastError(e as ApiError)
    }
  }
  if (designOf(tab).on) {
    change(tab, { mode })
    letGo(tab)
  }
}

/** Keeps the note being written, with a picture of its elements. */
export async function addNote(tab: string) {
  // The page may have scrolled since the click: where the elements are now.
  await ask(tab, 'look', true).catch(() => {})
  const { view, picked, comment, intent, notes } = designOf(tab)
  if (!view || picked.length === 0 || !comment.trim() || notes.length >= MAX_NOTES) {
    return
  }
  const id = Math.max(0, ...notes.map((n) => n.id)) + 1
  const rects = picked.map((e) => e.rect)
  // Without its picture a note still says where and what.
  const picture = await browserPicture(tab)
    .then((png) => cropped(png, rects, view, `note-${id}`))
    .catch(() => null)
  const note: Note = {
    id,
    url: view.url,
    comment: comment.trim(),
    intent,
    elements: picked,
    picture
  }
  change(tab, { notes: [...designOf(tab).notes, note] })
  letGo(tab)
}

/** Whether there is anything to hand over. */
export const hasWork = (d: Design) => d.notes.length > 0 || !!d.drawing?.shapes.length

/** Keeps a note still being written, and gives the text and pictures of everything. */
async function collect(tab: string): Promise<{ text: string; pictures: File[] }> {
  if (designOf(tab).picked.length > 0) {
    await addNote(tab)
  }
  const { notes, drawing } = designOf(tab)
  const over = drawing?.shapes.length
    ? await drawn(drawing.png, drawing.shapes, 'page-drawing')
    : null
  const room = MAX_ATTACHMENTS - (over ? 1 : 0)
  const withPicture = notes.filter((n) => n.picture).slice(0, room)
  const sent = notes.map((n) => (withPicture.includes(n) ? n : { ...n, picture: null }))
  const lines = [asMarkdown(sent, useDesign.getState().details)]
  if (over && drawing) {
    lines.push(`**Drawing over ${drawing.url || 'the page'}:** \`${over.name}\``)
  }
  return {
    text: lines.filter(Boolean).join('\n\n'),
    pictures: [...(over ? [over] : []), ...withPicture.flatMap((n) => n.picture ?? [])]
  }
}

/** Copies the notes as text. */
export async function copyNotes(tab: string) {
  try {
    await copyText((await collect(tab)).text)
  } catch (e) {
    toastError(e as ApiError)
  }
}

/** Puts the notes and pictures in the message box of the open chat, or of a new one, and goes there. */
export async function sendNotes(tab: string, to: 'chat' | 'new') {
  const app = useApp.getState()
  const project = app.activeProject
  const chat = to === 'chat' ? chatFor(app) : undefined
  if (!project) {
    return
  }
  try {
    const { text, pictures } = await collect(tab)
    const paths = await Promise.all(
      pictures.map(async (p) => attachmentsStage(p.name, new Uint8Array(await p.arrayBuffer())))
    )
    intoComposer(chat?.kind === 'session' ? chat.id : project, `${text}\n`, paths)
    change(tab, { notes: [], drawing: null })
    finish(tab)
    await app.open(chat?.kind === 'session' ? chat : { kind: 'draft', projectId: project })
  } catch (e) {
    toastError(e as ApiError)
  }
}

/** Drops Design Mode of the tabs that are gone: only `tabs` are left. */
export function forgetDesign(tabs: Set<string>) {
  const all = Object.entries(useDesign.getState().tabs)
  const left = all.filter(([tab]) => tabs.has(tab))
  if (left.length < all.length) {
    useDesign.setState({ tabs: Object.fromEntries(left) })
  }
}
