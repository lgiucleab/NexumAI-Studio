/**
 * One part of the window on its own: a crash inside it shows a short message with "Try again"
 * in its place, and the rest of the app goes on. While its code loads it shows grey lines.
 */
import { Component, Suspense, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import i18n from '../i18n'
import { copyText } from '../lib/toast'
import { Button } from './ui/button'

/** Props: `quiet` parts (overlays) leave the screen with a toast instead of showing a box. */
type Props = {
  children: ReactNode
  quiet?: boolean
  /** What it shows. After a crash, another one is tried at once; without a crash nothing is rebuilt. */
  of?: string
  /** This part is the whole window: nothing else is left to go on. */
  whole?: boolean
}

/** The crash, if any, and what was shown then. */
type State = { error: Error | null; of?: string }

/** Catches what its children throw while rendering. */
export class Part extends Component<Props, State> {
  state: State = { error: null, of: this.props.of }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  /** Forgets the crash when it is to show something else. */
  static getDerivedStateFromProps(props: Props, state: State) {
    return props.of === state.of ? null : { of: props.of, error: null }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('part crashed', error, info.componentStack)
    if (this.props.quiet) {
      toast.error(i18n.t('part.title'), {
        id: 'part',
        duration: 8000,
        action: { label: i18n.t('part.retry'), onClick: () => this.setState({ error: null }) }
      })
    }
  }

  render() {
    const { error } = this.state
    if (error) {
      return this.props.quiet ? null : (
        <Crashed
          error={error}
          whole={this.props.whole}
          onRetry={() => this.setState({ error: null })}
        />
      )
    }
    return (
      <Suspense fallback={this.props.quiet ? null : <LoadingPart />}>
        {this.props.children}
      </Suspense>
    )
  }
}

/** What stands in for a crashed part. */
function Crashed({
  error,
  whole,
  onRetry
}: {
  error: Error
  whole?: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation()
  return (
    <div
      role="alert"
      className="flex h-full min-h-0 flex-1 flex-col items-center justify-center p-6 text-center"
    >
      <b className="text-[15px] font-medium">{t('part.title')}</b>
      {!whole && <p className="mt-1 text-muted-foreground">{t('part.body')}</p>}
      <div className="mt-3.5 flex flex-wrap justify-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void copyText(error.stack ?? error.message)}
        >
          {t('part.copy')}
        </Button>
        <Button size="sm" onClick={onRetry}>
          {t('part.retry')}
        </Button>
      </div>
    </div>
  )
}

/** Grey lines where a part's text will be; they wait a moment, so a quick load doesn't flash. */
export function LoadingPart() {
  const { t } = useTranslation()
  return (
    <div role="status" className="loading-part flex flex-1 flex-col gap-3.5 p-6">
      <span className="sr-only">{t('part.loading')}</span>
      {['w-2/3', 'w-1/2', 'w-3/4', 'w-2/5'].map((width) => (
        <div
          key={width}
          aria-hidden
          className={`h-3.5 animate-pulse rounded-md bg-default motion-reduce:animate-none ${width}`}
        />
      ))}
    </div>
  )
}
