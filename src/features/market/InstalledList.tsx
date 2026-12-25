/**
 * What is installed for one CLI, as Claude-style setting rows grouped into
 * Connectors, Plugins and Skills: logo, name, description, Remove and an
 * on/off switch. Clicking a name opens the detail panel (update, set up,
 * open folder). Below, plugins from the user's other computers that aren't
 * here yet, each with Install. Every string is untrusted and rendered as text.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import { cn } from '../../lib/cn'
import { Switch } from '../../components/ui/switch'
import type { MarketItem, SyncedPlugin } from '../../lib/api'
import { DOT } from '../chat/format'
import { ServiceLogo } from './ServiceLogo'

/** The groups, in the order shown. */
const GROUPS = ['connectors', 'plugins', 'skills'] as const
type Group = (typeof GROUPS)[number]

/** Which group an item goes in: a plugin may also bring skills or a connector. */
function groupOf(item: MarketItem): Group {
  if (item.kinds.plugin) {
    return 'plugins'
  }
  if (item.kinds.connector) {
    return 'connectors'
  }
  return 'skills'
}

/** The group heading. */
function Heading({ children }: { children: string }) {
  return <h3 className="mt-5 mb-0.5 text-[13px] font-medium text-muted-foreground">{children}</h3>
}

/** A connector that didn't answer or has no sign-in: its row says so in amber, with "See why". */
const isBroken = (item: MarketItem) => item.health === 'failed' || item.health === 'needsSignIn'

/** An item's key; module-level so the windowed list sees the same function every render. */
const itemKey = (item: MarketItem) => item.id

/** The grouped rows; given its scroller, a long group is windowed. */
export function InstalledList({
  items,
  elsewhere,
  busy,
  onOpen,
  onToggle,
  onRemove,
  onInstall,
  plain = false,
  scrollElement = null
}: {
  items: MarketItem[]
  /** The scroller holding the list, for windowing long groups. */
  scrollElement?: HTMLDivElement | null
  /** Plugins on the user's other computers that aren't installed here. */
  elsewhere: SyncedPlugin[]
  busy: boolean
  onOpen: (item: MarketItem) => void
  onToggle: (item: MarketItem) => void
  onRemove: (item: MarketItem) => void
  onInstall: (plugin: SyncedPlugin) => void
  /** One kind of thing: no group headings. */
  plain?: boolean
}) {
  const { t } = useTranslation()
  // Each group's rows, memoized so the windowed list keeps them until the items change.
  const grouped = useMemo(
    () => GROUPS.map((g) => [g, items.filter((i) => groupOf(i) === g)] as const),
    [items]
  )
  return (
    <div>
      {grouped.map(([g, rows]) => {
        if (rows.length === 0) {
          return null
        }
        return (
          <section key={g}>
            {!plain && <Heading>{t(`market.groups.${g}`)}</Heading>}
            <div className="flex flex-col">
              <VirtualizedList
                rows={rows}
                getRowKey={itemKey}
                scrollElement={scrollElement}
                estimateRowHeightPx={60}
                renderRow={(item) => {
                  const removable =
                    item.verbs.includes('uninstall') || item.verbs.includes('remove')
                  const toggles = item.verbs.includes('enable') || item.verbs.includes('disable')
                  return (
                    // Its own rule above (not divide-y): a windowed row sits in a wrapper div.
                    <div
                      key={item.id}
                      className={cn(
                        'flex items-center gap-3 py-[11px]',
                        item.id !== rows[0].id && 'border-t border-border'
                      )}
                    >
                      <ServiceLogo name={item.name} />
                      <button
                        type="button"
                        onClick={() => onOpen(item)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="block truncate">{item.name}</span>
                        <span
                          className={cn(
                            'block truncate text-[13px] text-muted-foreground',
                            isBroken(item) && 'text-caution'
                          )}
                        >
                          {/* How a connector runs, or where a skill is, waits in its details. */}
                          {g === 'connectors'
                            ? [t('market.connector'), item.health && t(`mcp.health.${item.health}`)]
                                .filter(Boolean)
                                .join(DOT)
                            : item.description || (g === 'plugins' && item.source)}
                        </span>
                      </button>
                      {item.hooks && (
                        <span
                          data-testid="hooks-flag"
                          title={t('market.hooksTip')}
                          className="flex-none rounded-[5px] bg-caution/10 px-1.5 text-[12px] text-caution"
                        >
                          {t('market.hooks')}
                        </span>
                      )}
                      {isBroken(item) && (
                        <Button variant="outline" size="toolbar" onClick={() => onOpen(item)}>
                          {t('market.seeWhy')}
                        </Button>
                      )}
                      {removable && (
                        <Button
                          variant="ghost-muted"
                          size="toolbar"
                          type="button"
                          disabled={busy}
                          onClick={() => onRemove(item)}
                        >
                          {t('market.remove')}
                        </Button>
                      )}
                      {toggles && (
                        <Switch
                          aria-label={t('market.enabledLabel', { name: item.name })}
                          checked={item.enabled !== false}
                          disabled={busy}
                          onCheckedChange={() => onToggle(item)}
                        />
                      )}
                    </div>
                  )
                }}
              />
            </div>
          </section>
        )
      })}
      {elsewhere.length > 0 && (
        <section>
          <Heading>{t('market.groups.elsewhere')}</Heading>
          <div className="flex flex-col divide-y divide-border">
            {elsewhere.map((p) => (
              <div key={p.itemId} className="flex items-center gap-3 py-[11px]">
                <ServiceLogo name={p.name} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <Button
                  variant="ghost-muted"
                  size="toolbar"
                  type="button"
                  disabled={busy}
                  onClick={() => onInstall(p)}
                >
                  {t('market.install')}
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
