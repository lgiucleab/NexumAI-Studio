/** The web pages a turn opened: one line under its answer, and one row for each page. */
import { Globe } from 'lucide-react'
import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { FollowLink } from '../weblinks/follow'
import { DOT } from './format'
import { StepRow } from './StepRow'
import type { Page } from './steps'

/** An address as people read it: without its scheme and last slash. */
const short = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '')

/** One page; a click opens it, where the app is around it. */
export function PageRow({ page }: { page: Page }) {
  const follow = useContext(FollowLink)
  const host = short(page.url).split('/')[0]
  return (
    <StepRow
      icon={Globe}
      title={page.title ? page.title + DOT + host : short(page.url)}
      hint={page.url}
      onClick={
        follow && /^https?:/.test(page.url)
          ? () => follow(new MouseEvent('click'), page.url)
          : undefined
      }
    />
  )
}

/** "Used 2 sources", which opens to them. */
export function Sources({ pages }: { pages: Page[] }) {
  const { t } = useTranslation()
  return (
    <StepRow icon={Globe} title={t('chat.sources', { count: pages.length })}>
      {pages.map((page) => (
        <PageRow key={page.url} page={page} />
      ))}
    </StepRow>
  )
}
