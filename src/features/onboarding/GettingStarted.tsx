/**
 * Getting started (spec 4.6): a sidebar row with a progress ring and count that opens the
 * checklist, the checklist itself (steps left, the picked step's detail right), and Settings' row.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { useSetup } from '../../stores/setup'
import {
  hideChecklistRow,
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

/** The button a step offers, if any (milestones are done by doing them). */
function useStepAction(id: StepId): { label: string; run: () => void } | null {
  const { t } = useTranslation()
  const settings = (section: 'accounts' | 'sync') => () => useSettings.getState().show(section)
  switch (id) {
    case 'cli':
    case 'signIn':
      return { label: t('onboarding.actions.accounts'), run: settings('accounts') }
    case 'project':
      return {
        label: t('onboarding.actions.project'),
        run: () => void useApp.getState().addProject()
      }
    case 'sync':
      return { label: t('onboarding.actions.sync'), run: settings('sync') }
    case 'device':
      return { label: t('onboarding.actions.device'), run: () => useSetup.getState().show() }
    default:
      return null
  }
}

/** One section's heading and its steps. */
function Section({
  label,
  steps,
  numberFrom,
  picked,
  onPick
}: {
  label: string
  steps: Step[]
  numberFrom: number
  picked: StepId
  onPick: (id: StepId) => void
}) {
  const { t } = useTranslation()
  return (
    <div>
      <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-semibold tracking-[0.05em] text-muted-foreground uppercase">
        <span>{label}</span>
        <span className="tabular-nums">
          {t('onboarding.count', { done: steps.filter((s) => s.done).length, total: steps.length })}
        </span>
      </div>
      {steps.map((s, i) => (
        <button
          key={s.id}
          type="button"
          aria-current={s.id === picked ? 'step' : undefined}
          onClick={() => onPick(s.id)}
          className={cn(
            'flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-[13px]',
            s.id === picked ? 'bg-accent' : 'hover:bg-accent/60'
          )}
        >
          <span
            className={cn(
              'grid size-5 flex-none place-items-center rounded-full border text-[11px]',
              s.done ? 'border-transparent bg-foreground text-background' : 'border-input'
            )}
          >
            {s.done ? <Check aria-hidden className="size-3" strokeWidth={3} /> : numberFrom + i}
          </span>
          {t(`onboarding.steps.${s.id}.title`)}
        </button>
      ))}
    </div>
  )
}

/** The checklist: Setup and Milestones on the left, the picked step on the right. */
export function Checklist({ steps }: { steps: Step[] }) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<StepId>(() => (steps.find((s) => !s.done) ?? steps[0]).id)
  const step = steps.find((s) => s.id === picked) ?? steps[0]
  const action = useStepAction(step.id)
  const setup = steps.filter((s) => s.section === 'setup')
  const milestones = steps.filter((s) => s.section === 'milestones')
  return (
    <div className="grid min-h-[22rem] md:grid-cols-[minmax(190px,260px)_minmax(0,1fr)]">
      <div className="flex flex-col gap-2 border-border p-2.5 md:border-r">
        <Section
          label={t('onboarding.setup')}
          steps={setup}
          numberFrom={1}
          picked={picked}
          onPick={setPicked}
        />
        <Section
          label={t('onboarding.milestones')}
          steps={milestones}
          numberFrom={setup.length + 1}
          picked={picked}
          onPick={setPicked}
        />
      </div>
      <div className="p-7">
        <div className="flex items-center gap-2.5">
          <h3 className="text-xl font-semibold">{t(`onboarding.steps.${step.id}.title`)}</h3>
          {step.done && (
            <span className="inline-flex items-center gap-1 rounded-full bg-default px-2 py-0.5 text-xs text-muted-foreground">
              <Check aria-hidden className="size-3" />
              {t('onboarding.done')}
            </span>
          )}
        </div>
        <p className="mt-2 max-w-[30rem] text-sm leading-relaxed text-muted-foreground">
          {t(`onboarding.steps.${step.id}.body`)}
        </p>
        {action && !step.done && (
          <Button className="mt-4" onClick={action.run}>
            {action.label}
          </Button>
        )}
      </div>
    </div>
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
        <DialogContent className="w-[min(1080px,100vw-2rem)] max-w-none gap-0 p-0">
          <div className="border-b border-border px-7 pt-6 pb-4">
            <DialogTitle className="text-lg font-semibold">{t('onboarding.title')}</DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">
              {t('onboarding.description')}
            </DialogDescription>
          </div>
          <Checklist steps={steps} />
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

/** Settings → Getting started: the description and the checklist. */
export function GettingStartedSection() {
  const { t } = useTranslation()
  const steps = useChecklist()
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t('onboarding.description')}</p>
      <div className="rounded-lg border border-border">
        <Checklist steps={steps} />
      </div>
    </div>
  )
}
