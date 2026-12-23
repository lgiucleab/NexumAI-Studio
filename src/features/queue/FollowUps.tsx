/**
 * The follow-up queue above the composer (Phase 4 §6.2.2): one card per waiting message, to drag,
 * send now, edit in the composer or delete, and what the composer needs to queue.
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Paperclip, Pencil, X } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../../components/ui/button'
import { Tip } from '../../components/ui/tooltip'
import type { FollowUp, Session } from '../../lib/api'
import { useChatPrefs } from '../../lib/chat-prefs'
import { cn } from '../../lib/cn'
import { quoteOf } from '../chat/reply'
import {
  useDragAccessibility,
  useDragSensors,
  verticalInViewport,
  type DragLabel
} from '../../lib/dnd'
import { hostOfTarget, useApp } from '../../stores/app'
import { useFollowUps, waiting } from '../../stores/followUps'
import { useAway } from '../../stores/hosts'
import { useSetup } from '../../stores/setup'
import type { ComposerProps } from '../chat/Composer'

/** What the composer needs to queue for `session`; undefined without one. */
export function useComposerQueue(session: Session | undefined): ComposerProps['followUps'] {
  const queues = useChatPrefs((s) => s.queueFollowUps)
  const steers = useSetup((s) => session && s.agents[session.client]?.steers !== false) ?? true
  const list = useFollowUps((s) => s.list)
  const open = useFollowUps((s) => s.editing)
  const id = session?.id
  const away = !!useAway(useApp((s) => (id ? hostOfTarget(s, { sessionId: id }) : null)))
  return useMemo(() => {
    if (!id) {
      return undefined
    }
    const mine = waiting(list, id)
    const { add, save, edit, send } = useFollowUps.getState()
    return {
      queues,
      steers,
      away,
      editing: mine.find((f) => f.id === open) ?? null,
      onQueue: (text, attachments) => add(id, text, attachments),
      onSave: (item, text, attachments) => save(item, text, attachments),
      onCancelEdit: () => edit(null),
      onSteerFirst: () => {
        if (mine[0]) {
          void send(id, [mine[0].id])
        }
      }
    }
  }, [id, list, open, queues, steers, away])
}

/** The queue of one chat; nothing when it is empty. */
export function FollowUpList({ session }: { session: Session }) {
  const { t } = useTranslation()
  const items = useFollowUps(useShallow((s) => waiting(s.list, session.id)))
  const editing = useFollowUps((s) => s.editing)
  const { send, resume, reorder } = useFollowUps.getState()
  const steers = useSetup((s) => s.agents[session.client]?.steers !== false)
  const running = session.status === 'running'
  const away = !!useAway(useApp((s) => hostOfTarget(s, { sessionId: session.id })))
  const sensors = useDragSensors()
  const accessibility = useDragAccessibility()
  if (items.length === 0) {
    return null
  }
  const ids = items.map((f) => f.id)
  /** Moves the dragged card to where it was dropped. */
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const [from, to] = [ids.indexOf(String(active.id)), ids.indexOf(String(over?.id))]
    if (to !== -1 && from !== to) {
      void reorder(session.id, arrayMove(ids, from, to))
    }
  }
  return (
    <section
      aria-label={t('followUps.list')}
      className="mx-auto mb-2 w-[calc(100%-36px)] max-w-(--chat-content-max-width) rounded-[12px] border border-input bg-background-secondary px-2 py-1.5"
    >
      <div className="flex min-h-7 items-center gap-2 px-1 text-[12.5px] text-muted-foreground">
        <span>{t('followUps.count', { n: items.length })}</span>
        {items[0].paused && (
          <>
            <span className="text-caution">{t('followUps.paused')}</span>
            <Button variant="outline" size="xs" onClick={() => void resume(session.id)}>
              {t('followUps.resume')}
            </Button>
          </>
        )}
        {items.length > 1 && (
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto"
            // The one being changed would go out as it was.
            disabled={away || items.some((f) => f.id === editing)}
            onClick={() => void send(session.id, ids)}
          >
            {t('followUps.sendAll')}
          </Button>
        )}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[verticalInViewport]}
        accessibility={accessibility}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="max-h-48 overflow-y-auto">
            {items.map((f) => (
              <Card
                key={f.id}
                item={f}
                away={away}
                action={!running ? 'send' : steers ? 'steer' : 'interrupt'}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </section>
  )
}

/** One waiting message. `action`: what sending it now does; not while its host is `away`. */
function Card({
  item,
  action,
  away
}: {
  item: FollowUp
  action: 'send' | 'steer' | 'interrupt'
  away: boolean
}) {
  const { t } = useTranslation()
  const editing = useFollowUps((s) => s.editing === item.id)
  const { send, edit, remove } = useFollowUps.getState()
  const words = quoteOf(item.text)?.rest ?? item.text
  const name = words || item.attachments.map((a) => a.name).join(', ')
  const data: DragLabel = { label: name }
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition } =
    useSortable({ id: item.id, data, attributes: { roleDescription: t('dnd.sortable') } })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'group flex items-center gap-1.5 rounded-md px-1 py-1 text-[13px] hover:bg-default',
        editing && 'opacity-50'
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={t('followUps.move')}
        className="grid size-5 flex-none cursor-grab place-items-center rounded text-faint hover:text-foreground"
      >
        <GripVertical aria-hidden className="size-3.5" />
      </button>
      <span className="min-w-0 flex-1 truncate" title={words}>
        {name}
      </span>
      {item.text && item.attachments.length > 0 && (
        <span className="flex flex-none items-center gap-0.5 text-[12px] text-faint">
          <Paperclip aria-hidden className="size-3" />
          {item.attachments.length}
        </span>
      )}
      <Tip label={t(`followUps.${action}Hint`)}>
        <Button
          variant="outline"
          size="xs"
          disabled={editing || away}
          onClick={() => void send(item.sessionId, [item.id])}
        >
          {t(`followUps.${action}`)}
        </Button>
      </Tip>
      <Tip label={t('followUps.edit')}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t('followUps.edit')}
          disabled={editing}
          onClick={() => edit(item.id)}
        >
          <Pencil />
        </Button>
      </Tip>
      <Tip label={t('followUps.delete')}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t('followUps.delete')}
          onClick={() => void remove(item.id)}
        >
          <X />
        </Button>
      </Tip>
    </li>
  )
}
