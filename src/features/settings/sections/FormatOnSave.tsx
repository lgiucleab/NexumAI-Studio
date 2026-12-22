/**
 * The "Format on save" part of a project's Settings page (Phase 4 §6.5.3): the command that
 * formats its files. Only what is typed here runs, never a command found in the repository.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import type { FormatSettings, HookSettings } from '../../../lib/api'
import { ROWS, SettingRow } from '../rows'

/** Examples of the two fields: commands and patterns, the same in every language. */
const EXAMPLES = { command: 'bunx oxfmt --stdin-filepath ${file}', files: '*.ts, *.tsx' }

/** The switch, and the command and its files while it is on. */
export function FormatOnSave(p: {
  format: FormatSettings
  onSave: (s: Partial<HookSettings>) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const save = (change: Partial<FormatSettings>) =>
    void p.onSave({ format: { ...p.format, ...change } })
  return (
    <section role="group" aria-label={t('formatOnSave.title')} className="mt-2">
      <div className={ROWS}>
        <SettingRow
          id="formatOnSave"
          title={t('formatOnSave.title')}
          description={t('formatOnSave.hint')}
        >
          <Switch
            aria-label={t('formatOnSave.title')}
            checked={p.format.on}
            onCheckedChange={(on) => save({ on })}
          />
        </SettingRow>
        {p.format.on &&
          (['command', 'files'] as const).map((field) => (
            <SettingRow
              key={field}
              title={t(`formatOnSave.${field}`)}
              description={t(`formatOnSave.${field}Hint`)}
            >
              <Field
                key={p.format[field]}
                label={t(`formatOnSave.${field}`)}
                example={EXAMPLES[field]}
                value={p.format[field]}
                onSave={(value) => save({ [field]: value })}
              />
            </SettingRow>
          ))}
      </div>
    </section>
  )
}

/** A field that is saved when it is left. */
function Field(p: {
  label: string
  example: string
  value: string
  onSave: (value: string) => void
}) {
  const [text, setText] = useState(p.value)
  return (
    <Input
      aria-label={p.label}
      placeholder={p.example}
      value={text}
      spellCheck={false}
      className="w-72 font-mono text-[12.5px]"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== p.value && p.onSave(text)}
    />
  )
}
