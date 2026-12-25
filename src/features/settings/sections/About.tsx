/**
 * Settings → About: Nexum's version and licence, links to the docs, problem
 * reports, feedback and release notes, and the credits for the third-party work it includes.
 */
import { getVersion } from '@tauri-apps/api/app'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { openLink } from '../../../lib/api'
import { FoldRow } from '../rows'
import { CheckUpdates } from './Updates'

/** Nexum's repository: the docs (README), the issue tracker and the releases. */
const REPO = 'https://github.com/lgiucleab/NexumAI-Studio'

/** The help links, as [label key, URL]. */
const LINKS = [
  ['docs', `${REPO}#readme`],
  ['reportProblem', `${REPO}/issues/new`],
  ['feedback', `${REPO}/issues/new?title=Feedback%3A%20`],
  ['releaseNotes', `${REPO}/releases`]
] as const

/** Credit lines, in `settings.about`. */
const CREDITS = ['lumesec', 'lobe', 'simpleIcons', 'omp', 'magicUi', 'geist'] as const

/** The About section. */
export function AboutSection() {
  const { t } = useTranslation()
  // The app's own version, which the updater compares releases against.
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    getVersion().then(setVersion, () => {})
  }, [])
  return (
    <div className="flex flex-col gap-2 text-[14px]">
      {version && (
        <p className="text-[14px] font-medium">{t('settings.about.version', { version })}</p>
      )}
      <CheckUpdates />
      <div className="flex flex-wrap gap-2">
        {LINKS.map(([key, url]) => (
          <Button
            key={key}
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void openLink(url)}
          >
            {t(`profileMenu.${key}`)}
          </Button>
        ))}
      </div>
      <p className="text-muted-foreground">{t('settings.about.body')}</p>
      <FoldRow id="credits" title={t('settings.about.credits')}>
        <ul className="flex flex-col gap-1 text-muted-foreground">
          {CREDITS.map((c) => (
            <li key={c}>{t(`settings.about.${c}`)}</li>
          ))}
        </ul>
      </FoldRow>
    </div>
  )
}
