/** How many agents and terminals run, in words. */
import { useTranslation } from 'react-i18next'
import type { Work } from '../../lib/api'

/** Gives the text of a count: "2 agents · 3 terminals", without what there is none of. */
export function useCountText(): (count: Work['all']) => string {
  const { t } = useTranslation()
  return ({ agents, terminals }) =>
    [
      agents > 0 && t('quit.agents', { count: agents }),
      terminals > 0 && t('quit.terminals', { count: terminals })
    ]
      .filter(Boolean)
      .join(' · ')
}
