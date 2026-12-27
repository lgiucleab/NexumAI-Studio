/**
 * The screens of a phone that is not in yet: how to pair it, with a box for the pairing link (a
 * page opened from an iPhone's Home Screen does not have the key Safari got), and the wait for
 * "Allow" on the computer, with the number both screens show.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../components/ui/button'

/** A screen with its content in the middle. */
function Middle({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex h-full max-w-[440px] flex-col items-center justify-center gap-3 p-7 text-center">
      {children}
    </main>
  )
}

/** Pairing help; `onPair` takes the pasted link and says whether it was one. */
export function Unpaired({ onPair }: { onPair?: (link: string) => Promise<boolean> }) {
  const { t } = useTranslation()
  const [link, setLink] = useState('')
  const [bad, setBad] = useState(false)
  return (
    <Middle>
      <h1 className="text-[20px] font-medium">{t('mobile.pairTitle')}</h1>
      <p className="text-muted-foreground">{t('mobile.pairBody')}</p>
      <form
        className="flex w-full flex-col gap-3 text-left"
        onSubmit={async (e) => {
          e.preventDefault()
          setBad(!(await onPair?.(link)))
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] text-muted-foreground">{t('mobile.link')}</span>
          <textarea
            rows={3}
            value={link}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setLink(e.target.value)}
            className="resize-none rounded-xl border border-input bg-transparent px-3 py-2.5 text-[16px] outline-none focus:border-attention"
          />
        </label>
        {bad && (
          <p role="alert" className="text-red">
            {t('mobile.badLink')}
          </p>
        )}
        <Button type="submit" disabled={!link.trim()} className="h-11 rounded-xl">
          {t('mobile.connect')}
        </Button>
      </form>
    </Middle>
  )
}

/** The wait for "Allow", with the `number` the computer shows next to it. */
export function Waiting({ number }: { number?: string }) {
  const { t } = useTranslation()
  return (
    <Middle>
      <h1 className="text-[20px] font-medium">{t('mobile.waitTitle')}</h1>
      <output className="font-mono text-[20px] tabular-nums">{number}</output>
      <p className="text-muted-foreground">{t('mobile.waitBody')}</p>
    </Middle>
  )
}
