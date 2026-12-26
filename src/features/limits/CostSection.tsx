/** The end of the Usage page: what the same work would cost through the API, only to compare. */
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import type { Account, AccountUsage } from '../../lib/api'
import { money } from '../../lib/numbers'
import { useAccountName } from './LimitsScreen'
import { euroRate, type Period } from './math'

/** The times to choose from; the usual one first. */
const PERIODS: Period[] = ['week', 'today', 'month']

/** The total, then each account that cost something, the dearest first. */
export function CostSection(p: {
  accounts: Account[]
  data: AccountUsage[]
  period: Period
  onPeriod: (period: Period) => void
}) {
  const { t, i18n } = useTranslation()
  const nameOf = useAccountName()
  const rate = euroRate()
  const costs = p.accounts
    .map((a) => ({
      id: a.id,
      name: nameOf(a),
      cost: (p.data.find((d) => d.accountId === a.id)?.costUsd ?? 0) * rate
    }))
    .filter((c) => c.cost > 0)
    .toSorted((a, b) => b.cost - a.cost)
  const total = costs.reduce((sum, c) => sum + c.cost, 0)
  return (
    <section aria-labelledby="usage-cost" className="mt-6">
      <div className="flex items-center justify-between gap-3">
        <h3 id="usage-cost" className="text-[15px] font-medium">
          {t('limits.cost')}
        </h3>
        <Select value={p.period} onValueChange={(v) => p.onPeriod(v as Period)}>
          <SelectTrigger size="sm" aria-label={t('limits.periodLabel')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PERIODS.map((x) => (
              <SelectItem key={x} value={x}>
                {t(`limits.period.${x}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="text-[13px] text-muted-foreground">{t('limits.costHint')}</p>
      <dl className="mt-2 text-sm">
        {[{ id: 'all', name: t('limits.all'), cost: total }, ...costs].map((c, i) => (
          <div
            key={c.id}
            className="flex justify-between gap-4 border-b border-border py-2.5 last:border-0"
          >
            <dt className="truncate">{c.name}</dt>
            <dd className={i ? 'tabular-nums' : 'font-medium tabular-nums'}>
              {money(c.cost, 'EUR', i18n.language)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
