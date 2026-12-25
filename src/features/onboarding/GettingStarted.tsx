/**
 * Getting started (approved UI audit 2): a sidebar row with a progress ring and count that opens
 * the checklist, the checklist itself (four steps, each with its button), and Settings' row.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import i18n from '../../i18n'
import { notify } from '../../lib/api'
import { cn } from '../../lib/cn'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { loadPrefs, savePrefs } from '../notifications/notify'
import {
  hideChecklistRow,
  markNotified,
  useChecklist,
  useChecklistHidden,
  type Step,
  type StepId
} from './checklist'

/** Orca's 20 px ring: a faint track and the done share drawn over it. */
export function ProgressRing({ done, total }: { done: number; total: number }) {
  const { t } = useTranslation()
  const r = 7
  const length = 2 * Math.PI * r
  return (
    <svg
      viewBox="0 0 20 20"
      role="img"
      aria-label={t('onboarding.progress', { done, total })}
      className="size-4 flex-none -rotate-90"
    >
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        opacity={0.25}
      />
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - (total ? done / total : 0))}
      />
    </svg>
  )
}

/** Does a step, or opens the place where it is done. */
function run(id: StepId) {
  const app = useApp.getState()
  switch (id) {
    case 'signIn':
      return useSettings.getState().show('accounts')
    case 'project':
      return void app.addProject()
    case 'chat': {
      const projectId = app.activeProject ?? app.projects[0]?.id
      useSettings.getState().close()
      return void (projectId ? app.open({ kind: 'draft', projectId }) : app.addProject())
    }
    case 'notifications':
      savePrefs({ ...loadPrefs(), permission: true })
      markNotified()
      // A real one: the system asks for its own permission now, not in the middle of some work.
      return void notify(
        i18n.t('onboarding.notified.title'),
        i18n.t('onboarding.notified.body'),
        true
      ).catch(toastError)
  }
}

/** The steps, one per row: done, or with its button; the first one left has the bright one. */
export function Checklist({ steps, onLeave }: { steps: Step[]; onLeave?: () => void }) {
  const { t } = useTranslation()
  const next = steps.find((s) => !s.done)?.id
  return (
    <ul className="flex flex-col">
      {steps.map(({ id, done }) => (
        <li
          key={id}
          className="flex min-h-14 items-center gap-3 border-b border-border py-2.5 last:border-0"
        >
          <span
            aria-hidden
            className={cn(
              'grid size-5 flex-none place-items-center rounded-full border',
              done ? 'border-transparent bg-foreground text-background' : 'border-input'
            )}
          >
            {done && <Check className="size-3" strokeWidth={3} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm">{t(`onboarding.steps.${id}.title`)}</div>
            {id === 'notifications' && !done && (
              <div className="text-[13px] text-muted-foreground">
                {t('onboarding.steps.notifications.body')}
              </div>
            )}
          </div>
          {done ? (
            <span className="text-[13px] text-green">{t('onboarding.done')}</span>
          ) : (
            <Button
              size="sm"
              variant={id === next ? 'default' : 'outline'}
              onClick={() => {
                run(id)
                if (id !== 'notifications') {
                  onLeave?.()
                }
              }}
            >
              {t(`onboarding.actions.${id}`)}
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** The sidebar row: ring, "Getting started", the count and Hide; gone once hidden or all done. */
export function GettingStartedRow() {
  const { t } = useTranslation()
  const steps = useChecklist()
  const hidden = useChecklistHidden()
  const [open, setOpen] = useState(false)
  const done = steps.filter((s) => s.done).length
  if (hidden || done === steps.length) {
    return null
  }
  return (
    <>
      <div className="mx-2 flex items-center gap-1 rounded-md hover:bg-default/60">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-[13px] font-medium"
        >
          <ProgressRing done={done} total={steps.length} />
          <span className="truncate">{t('onboarding.title')}</span>
          <span className="ml-auto text-[12px] font-normal text-muted-foreground tabular-nums">
            {t('onboarding.count', { done, total: steps.length })}
          </span>
        </button>
        <Button
          variant="ghost"
          size="xs"
          onClick={hideChecklistRow}
          className="mr-1 text-muted-foreground"
        >
          {t('onboarding.hide')}
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>{t('onboarding.title')}</DialogTitle>
          <DialogDescription>
            {t('onboarding.progress', { done, total: steps.length })}
          </DialogDescription>
          <Checklist steps={steps} onLeave={() => setOpen(false)} />
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => {
              setOpen(false)
              hideChecklistRow()
            }}
          >
            {t('onboarding.hideList')}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Settings' row under its section list: ring, "Getting started" and the count. */
export function GettingStartedFooter({
  onOpen,
  current = false
}: {
  onOpen: () => void
  current?: boolean
}) {
  const { t } = useTranslation()
  const steps = useChecklist()
  const done = steps.filter((s) => s.done).length
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      onClick={onOpen}
      className={cn(
        'flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[14px] text-foreground hover:bg-default/60',
        current && 'bg-default'
      )}
    >
      <ProgressRing done={done} total={steps.length} />
      <span className="flex-1">{t('onboarding.title')}</span>
      <span className="text-[12px] text-muted-foreground tabular-nums">
        {t('onboarding.count', { done, total: steps.length })}
      </span>
    </button>
  )
}

/** Settings → Getting started: how far it is, and the steps. */
export function GettingStartedSection() {
  const { t } = useTranslation()
  const steps = useChecklist()
  const done = steps.filter((s) => s.done).length
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {t('onboarding.progress', { done, total: steps.length })}
      </p>
      <Checklist steps={steps} />
    </div>
  )
}
