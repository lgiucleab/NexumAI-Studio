/** How Compare names an account: its agent and its name, as in "Claude · Work". */
import { useTranslation } from 'react-i18next'
import type { Account } from '../../lib/api'
import { DOT } from '../chat/format'

/** The function that names one; an account called like its agent is named once. */
export function useAccountLabel() {
  const { t } = useTranslation()
  return ({ client, name }: Account) => [...new Set([t(`clients.${client}`), name])].join(DOT)
}
