/**
 * The first screen of a signed-out build: start without an account, or sign in for sync and the
 * phone. `SignInOptions` (also in Settings → Sync) holds "Continue with GitHub" and "Continue with
 * Google", which open the browser straight to that provider and wait for it, with Cancel; email
 * sign-in below them stays in the app. App shows the screen until one of them is chosen.
 */
import { Button } from '../../components/ui/button'
import { ButtonGroup } from '../../components/ui/button-group'
import { Trans, useTranslation } from 'react-i18next'
import { siGithub } from 'simple-icons'
import googleLogo from '../../assets/logos/google.svg'
import * as api from '../../lib/api'
import { useSync } from '../../stores/sync'
import { EmailSignIn } from './EmailSignIn'
import { NexumMark } from '../../components/NexumMark'

/** The sign-in buttons' shared look: full-width, as in the mockup. */
const optionClass =
  'mb-2.5 flex h-[42px] w-full items-center justify-center gap-2.5 rounded-[10px] border border-border bg-default text-[15px] font-medium text-foreground outline-none hover:bg-input focus-visible:ring-[3px] focus-visible:ring-ring/50'

/** The full-window first screen. */
export function SignInScreen() {
  const { t } = useTranslation()
  const startLocal = useSync((s) => s.startLocal)
  const waiting = useSync((s) => !!s.signingIn)
  return (
    <div className="relative flex h-full flex-col items-center justify-center overflow-y-auto bg-background px-4 pb-10 text-foreground">
      {/* The macOS overlay title bar has no strip of its own here: this keeps the window draggable. */}
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 h-10" />
      <div className="mb-5">
        <NexumMark size={44} />
      </div>
      <h1 className="text-center text-[20px] font-medium">{t('signin.headline')}</h1>
      <p className="mt-1 mb-6 text-center text-muted-foreground">{t('signin.tagline')}</p>
      <div className="w-[340px] max-w-full">
        {!waiting && (
          <Button className="mb-2.5 h-10 w-full" onClick={startLocal}>
            {t('signin.local')}
          </Button>
        )}
        <SignInOptions />
      </div>
      <p className="mt-4 max-w-[400px] text-center text-[13px] text-muted-foreground">
        {t('signin.localNote')}
      </p>
      <p className="mt-2 max-w-[400px] text-center text-[12px] text-muted-foreground">
        {t('signin.footer')}
      </p>
    </div>
  )
}

/** The ways to sign in, or the wait for the browser; what went wrong last time above them. */
export function SignInOptions() {
  const { t, i18n } = useTranslation()
  const signingIn = useSync((s) => s.signingIn)
  const notice = useSync((s) => s.signInNotice)
  const syncUrl = useSync((s) => s.status?.syncUrl)
  const signIn = useSync((s) => s.signIn)
  const cancelSignIn = useSync((s) => s.cancelSignIn)
  const noticeKey =
    notice && i18n.exists(`errors.${notice}`) ? `errors.${notice}` : 'errors.unknown'
  if (signingIn) {
    return (
      <div className="flex flex-col items-center gap-3 pt-[18px] pb-2 text-center text-muted-foreground">
        <span
          role="status"
          aria-label={t('signin.waiting')}
          className="h-[22px] w-[22px] animate-spin rounded-full border-2 border-input border-t-attention"
        />
        <b className="text-[15px] font-medium text-foreground">{t('signin.waitTitle')}</b>
        <span>{t('signin.waitBody', { provider: t(`signin.providers.${signingIn}`) })}</span>
        <button
          type="button"
          onClick={() => void cancelSignIn()}
          className="rounded underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t('signin.cancel')}
        </button>
      </div>
    )
  }
  return (
    <>
      {notice && (
        <p role="alert" className="mb-3 text-center text-[13px] text-red-text">
          {t(noticeKey)}
        </p>
      )}
      {/* The two providers are one button group. */}
      <ButtonGroup orientation="vertical" className="mb-2.5 w-full">
        <Button variant="secondary" className="h-10 w-full" onClick={() => void signIn('github')}>
          <GitHubMark />
          {t('signin.github')}
        </Button>
        <Button variant="secondary" className="h-10 w-full" onClick={() => void signIn('google')}>
          <GoogleMark />
          {t('signin.google')}
        </Button>
      </ButtonGroup>
      <EmailSignIn buttonClass={optionClass} />
      <p className="mt-2.5 text-center text-[12px] text-muted-foreground">
        <Trans
          i18nKey="signin.legal"
          components={{
            privacy: (
              <button
                type="button"
                // Without a server URL the link has nowhere to go; the gate never shows then.
                disabled={!syncUrl}
                onClick={() => void api.openLink(`${syncUrl}/privacy`)}
                className="rounded text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            )
          }}
        />
      </p>
    </>
  )
}

/** GitHub's mark (Simple Icons), in the text colour. */
function GitHubMark() {
  return (
    <svg aria-hidden width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
      <path d={siGithub.path} />
    </svg>
  )
}

/** Google's four-colour mark (Lobe Icons). */
function GoogleMark() {
  return <img aria-hidden alt="" src={googleLogo} width={17} height={17} />
}
