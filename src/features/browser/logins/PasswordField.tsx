/** A password's field, hidden until the user asks to see it. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'

/** The field with its Show button; `onShow` runs before it is shown the first time. */
export function PasswordField(props: {
  value: string
  onChange?: (value: string) => void
  onShow?: () => Promise<void>
  describedBy?: string
}) {
  const { value, onChange, onShow } = props
  const { t } = useTranslation()
  const [shown, setShown] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <Input
        type={shown ? 'text' : 'password'}
        aria-label={t('browser.login.password')}
        aria-describedby={props.describedBy}
        autoComplete="off"
        spellCheck={false}
        value={value}
        readOnly={!onChange}
        onChange={(e) => onChange?.(e.target.value)}
      />
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => void Promise.resolve(!shown && onShow?.()).then(() => setShown(!shown))}
      >
        {t(shown ? 'browser.login.conceal' : 'browser.login.reveal')}
      </Button>
    </div>
  )
}
