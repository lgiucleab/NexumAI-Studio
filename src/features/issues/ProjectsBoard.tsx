/**
 * GitHub Projects on the Tasks page (Phase 4 §6.7.2, after Orca's project view): one board at a
 * time, a column for each status. A card opens its issue in the browser, and its menu moves it.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListTodo, MoreHorizontal } from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { EmptyState } from '../../components/ui/empty-state'
import {
  issuesBoard,
  issuesBoardMove,
  issuesBoards,
  openLink,
  type ApiError,
  type Board,
  type BoardCard
} from '../../lib/api'
import { toastError } from '../../lib/toast'
import { Failure, Pick, Work } from './parts'
import { Loading } from './TasksPage'
import { useReply } from './useReply'

/** The repository owner's projects, and the board of the one picked (the first at first). */
export function ProjectsBoard({ projectId, version }: { projectId: string; version: number }) {
  const { t } = useTranslation()
  const { data, error, reload } = useReply('boards', () => issuesBoards(projectId))
  const [picked, setPicked] = useState('')
  if (error) {
    return <Failure {...{ error, projectId }} source="github" onRetry={reload} />
  }
  if (!data) {
    return <Loading />
  }
  const number = picked || data[0]?.id
  if (!number) {
    return (
      <EmptyState
        icon={ListTodo}
        title={t('issues.noBoards')}
        description={t('issues.noBoardsBody')}
      />
    )
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-3">
      <Pick
        label={t('issues.board')}
        value={number}
        options={data.map((b) => ({ value: b.id, label: b.name }))}
        onChange={setPicked}
      />
      <Columns key={number} {...{ projectId, version }} number={Number(number)} />
    </div>
  )
}

/** One board's columns. */
function Columns(p: { projectId: string; number: number; version: number }) {
  const { projectId, number, version } = p
  const { t } = useTranslation()
  const { data, error, reload } = useReply('board', () => issuesBoard(projectId, number))
  useEffect(() => {
    if (version > 0) {
      reload()
    }
  }, [version, reload])
  if (error) {
    return <Failure {...{ error, projectId }} source="github" onRetry={reload} />
  }
  if (!data) {
    return <Loading />
  }
  /** Moves a card, then reads the board again. */
  const move = (card: BoardCard, column: string) =>
    issuesBoardMove(projectId, data.id, data.field, card.id, column).then(reload, (e: ApiError) =>
      toastError(e)
    )
  const none = data.cards.filter((c) => !data.columns.some((x) => x.name === c.column))
  const columns = [
    ...(none.length > 0 ? [{ id: '', name: t('issues.noStatus'), cards: none }] : []),
    ...data.columns.map((c) => ({ ...c, cards: data.cards.filter((x) => x.column === c.name) }))
  ]
  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
      {columns.map((c) => (
        <section
          key={c.id}
          aria-label={c.name}
          className="flex w-64 flex-none flex-col rounded-lg bg-default/40"
        >
          <h3 className="flex justify-between px-3 pt-2.5 pb-1.5 text-[12.5px] text-muted-foreground">
            <span className="truncate">{c.name}</span>
            <span className="tabular-nums">{c.cards.length}</span>
          </h3>
          <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto px-2 pb-2">
            {c.cards.map((card) => (
              <Card key={card.id} {...{ card }} columns={data.columns} onMove={move} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** One card. shortcut: it moves by its menu; add dragging if the menu turns out too slow. */
function Card({
  card,
  columns,
  onMove
}: {
  card: BoardCard
  columns: Board['columns']
  onMove: (card: BoardCard, column: string) => void
}) {
  const { t } = useTranslation()
  const { url } = card
  return (
    <li
      aria-label={card.title}
      className="rounded-md border border-border bg-background px-2.5 py-2 text-[13px]"
    >
      <div className="flex items-start gap-1">
        {url ? (
          <button
            type="button"
            className="min-w-0 flex-1 text-left break-words hover:underline"
            onClick={() => void openLink(url)}
          >
            {card.title}
          </button>
        ) : (
          <span className="min-w-0 flex-1 break-words">{card.title}</span>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost-muted" size="icon-xs" aria-label={t('issues.moveTo')}>
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t('issues.moveTo')}</DropdownMenuLabel>
            {columns
              .filter((c) => c.name !== card.column)
              .map((c) => (
                <DropdownMenuItem key={c.id} onSelect={() => onMove(card, c.id)}>
                  {c.name}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="mt-1 flex items-center gap-2 text-[12px] text-faint">
        {card.label}
        <Work url={url} />
      </div>
    </li>
  )
}
