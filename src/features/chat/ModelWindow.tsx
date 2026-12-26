/**
 * The model button's window: the accounts at the left, the models of the one looked at in the
 * middle (a search, and a star that puts one first), the effort at the right. Picking a model of
 * another account hands the chat to it. Narrow windows get `ModelMenu`'s menu instead.
 */
import { Star } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { EffortSlider } from '../../components/ui/effort-slider'
import { Input } from '../../components/ui/input'
import { cn } from '../../lib/cn'
import { modelsOf, toggleStar, useModels, useStars } from '../../stores/models'
import type { ModelMenuProps } from './ModelMenu'
import { defaultModel, displayModel } from './modelName'

/** The mark beside the model in use. */
const CHECK = '✓'
/** One row's look. */
const row =
  'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-default focus-visible:bg-default disabled:opacity-50 disabled:hover:bg-transparent'

/** Up and Down go between the search and the models. */
function moveFocus(e: KeyboardEvent<HTMLElement>) {
  const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, [data-model]:enabled')]
  const next = by && stops[stops.indexOf(document.activeElement as HTMLElement) + by]
  if (next) {
    e.preventDefault()
    next.focus()
  }
}

/** The window's three columns. */
export function ModelWindow(p: ModelMenuProps & { onClose: () => void }) {
  const { t } = useTranslation()
  const lists = useModels()
  const stars = useStars()
  const [find, setFind] = useState('')
  const [lookedAt, setLookedAt] = useState<string | null>(null)
  const other = p.targets.find((x) => x.account.id === lookedAt && x.state !== 'current')
  const list = other
    ? modelsOf(other.account.client, lists[other.account.id], stars)
    : { main: p.models, more: p.more ?? [] }
  const nameOf = (m: string | null) =>
    m === null ? defaultModel(other ? null : p.reported) : displayModel(m)
  const models = [...new Set([null, ...list.main, ...list.more])].filter((m) =>
    nameOf(m).toLowerCase().includes(find.trim().toLowerCase())
  )
  const pick = (m: string | null) => {
    if (other) {
      if (!p.onSwitch) {
        return
      }
      p.onSwitch(other.account.id, m)
    } else {
      p.onModel(m)
    }
    p.onClose()
  }
  return (
    <div className="flex h-[330px] divide-x divide-border text-[13px]">
      {p.targets.length > 0 && (
        <div className="w-[176px] flex-none overflow-y-auto p-2">
          <h4 className="px-2 pb-1 text-xs text-muted-foreground">
            {t('chat.modelWindow.account')}
          </h4>
          {p.targets.map(({ account, state, pct }) => {
            const provider = t(`clients.${account.client}`)
            const on = other ? account.id === other.account.id : state === 'current'
            return (
              <button
                key={account.id}
                type="button"
                aria-pressed={on}
                disabled={state === 'signedOut'}
                onClick={() => setLookedAt(account.id)}
                className={cn(row, on && 'bg-default')}
              >
                <ClientBadge client={account.client} size={14} />
                <span className="min-w-0">
                  <span className="block truncate">
                    {t('chat.switchRow', { provider, name: account.name })}
                  </span>
                  {(state === 'signedOut' || pct !== null) && (
                    <span
                      className={cn(
                        'block text-xs text-muted-foreground',
                        pct !== null && pct >= 90 && 'text-warn-text'
                      )}
                    >
                      {state === 'signedOut'
                        ? t('accounts.signedOut')
                        : t('chat.switchUsed', { pct: Math.round(pct!) })}
                    </span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}
      <div
        className="flex w-[232px] flex-none flex-col p-2"
        onKeyDown={(e) => {
          moveFocus(e)
          const i = Number(e.key) - 1
          // A digit picks, until something is being searched for.
          if (/^[1-9]$/.test(e.key) && !other && !find && i < models.length) {
            e.preventDefault()
            pick(models[i])
          }
        }}
      >
        <Input
          autoFocus
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && find && models.length > 0) {
              e.preventDefault()
              pick(models[0])
            }
          }}
          placeholder={t('chat.modelWindow.search')}
          aria-label={t('chat.modelWindow.search')}
          className="mb-1.5 h-8 flex-none"
        />
        {other && (
          <p className="px-2 pb-1.5 text-xs text-muted-foreground">{t('chat.switchHint')}</p>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {models.map((m, i) => {
            const used = !other && m === p.model
            const name = nameOf(m)
            return (
              <div key={m ?? ''} className="flex items-center">
                <button
                  type="button"
                  data-model
                  aria-pressed={used}
                  disabled={!!other && !p.onSwitch}
                  onClick={() => pick(m)}
                  className={cn(row, used && 'bg-default')}
                >
                  <span className="truncate">{name}</span>
                  <span aria-hidden className="ml-auto text-xs text-faint">
                    {used ? CHECK : !other && !find && i < 9 ? i + 1 : ''}
                  </span>
                </button>
                {m === null ? (
                  <span className="w-6 flex-none" />
                ) : (
                  <button
                    type="button"
                    aria-pressed={stars.includes(m)}
                    aria-label={t('chat.modelWindow.star', { name })}
                    onClick={() => toggleStar(m)}
                    className="grid size-6 flex-none place-items-center rounded-md text-faint hover:bg-default hover:text-foreground aria-pressed:text-attention"
                  >
                    <Star
                      aria-hidden
                      className={cn('size-3.5', stars.includes(m) && 'fill-current')}
                    />
                  </button>
                )}
              </div>
            )
          })}
          {models.length === 0 && (
            <p className="px-2 py-1.5 text-muted-foreground">{t('chat.modelWindow.none')}</p>
          )}
        </div>
      </div>
      {p.stops && !other && (
        <div className="flex-none p-2">
          <EffortSlider
            accent={p.accent}
            levels={p.stops.ids.map((id) => ({ id, label: t(`effort.levels.${id}`) }))}
            recommended={p.stops.recommended}
            value={p.effort}
            onValueInput={p.onEffortInput}
            onValueChange={p.onEffortCommit}
          />
        </div>
      )}
    </div>
  )
}
