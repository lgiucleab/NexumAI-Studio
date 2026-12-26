/** A password's field, hidden until the user asks to see it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { Field } from '../../../components/Field'
import { Input } from '../../../components/ui/input'

/** The field with its Show button; `onShow` runs before it is shown the first time. */
export function PasswordField(props: {
  value: string
  onChange?: (value: string) => void
  onShow?: () => Promise<void>
  hint?: string
}) {
  const { value, onChange, onShow } = props
  const { t } = useTranslation()
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <Field label={t('browser.login.password')} htmlFor={id} hint={props.hint}>
      <div className="flex items-center gap-2">
        <Input
          type={shown ? 'text' : 'password'}
          id={id}
          aria-describedby={props.hint && `${id}-hint`}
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
    </Field>
  )
}
