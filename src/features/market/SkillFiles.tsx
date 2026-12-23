/** What a shared skill holds, before it is sent or added (Phase 4 §6.7.7): every file, as text. */
import { useTranslation } from 'react-i18next'
import type { SkillPreview } from '../../lib/api'

/** The counts and the files; each opens to its text. */
export function SkillFiles({ skill }: { skill: SkillPreview }) {
  const { t } = useTranslation()
  const scripts = skill.files.filter((f) => f.script).length
  return (
    <div className="flex min-h-0 flex-col gap-2">
      {skill.description && <p className="text-sm break-words">{skill.description}</p>}
      <p className="flex gap-3 text-[13px] text-muted-foreground">
        <span>{t('market.share.files', { n: skill.files.length })}</span>
        <span className={scripts > 0 ? 'text-caution' : undefined}>
          {t('market.share.scripts', { n: scripts })}
        </span>
      </p>
      <div className="max-h-[40vh] overflow-y-auto rounded-lg border border-border px-3 py-1">
        {skill.files.map((file) => (
          <details key={file.path} className="py-1">
            <summary className="cursor-pointer font-mono text-[12.5px] break-all">
              {file.path}
              {file.script && (
                <span className="ml-2 font-sans text-[11.5px] text-caution">
                  {t('market.share.script')}
                </span>
              )}
            </summary>
            <pre className="mt-1 rounded-md bg-default p-2 font-mono text-[12px] break-words whitespace-pre-wrap">
              {file.text ?? t('market.share.notText')}
            </pre>
          </details>
        ))}
      </div>
    </div>
  )
}
