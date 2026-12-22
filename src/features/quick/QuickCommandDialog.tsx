/**
 * Adds or changes a quick command (Orca's dialog): its name, a command line or an agent prompt,
 * and whether it shows in one project or in all. Mounted once, in `App`.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import { Switch } from '../../components/ui/switch'
import { Textarea } from '../../components/ui/textarea'
import type { ClientKind, SavedCommand } from '../../lib/api'
import { useApp } from '../../stores/app'
import { Segmented } from '../settings/rows'
import { useQuickDialog } from './dialog'

/** Closes the dialog. */
const close = () => useQuickDialog.setState({ open: false })

/** The dialog, while open. */
export function QuickCommandDialog() {
  const { t } = useTranslation()
  const { open, command } = useQuickDialog()
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="w-[460px]" aria-describedby={undefined}>
        <DialogTitle>{t(command ? 'quick.editTitle' : 'quick.addTitle')}</DialogTitle>
        <Form command={command} />
      </DialogContent>
    </Dialog>
  )
}

/** The fields, filled in from `command` when it is being changed. */
function Form({ command }: { command: SavedCommand | null }) {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const active = useApp((s) => s.activeProject)
  // One of another project keeps it; "this project" means the one it belongs to.
  const home = command?.projectId ?? active
  const homeName = useApp((s) => s.projects.find((p) => p.id === home)?.name)
  const clients = [...new Set(accounts.map((a) => a.client))]
  const [name, setName] = useState(command?.label ?? '')
  const [text, setText] = useState(command?.command ?? '')
  const [action, setAction] = useState<'terminal' | 'agent'>(command?.agent ? 'agent' : 'terminal')
  const [agent, setAgent] = useState<ClientKind | undefined>(command?.agent ?? clients[0])
  const [enter, setEnter] = useState(command?.appendEnter ?? true)
  const [scope, setScope] = useState<'all' | 'project'>(
    home && (!command || command.projectId) ? 'project' : 'all'
  )
  const [busy, setBusy] = useState(false)
  const id = useId()
  const prompt = action === 'agent'
  const ready = !!text.trim() && (!prompt || !!agent) && !busy

  /** Saves and closes; a refusal keeps the dialog and what was typed. */
  async function save() {
    if (!ready) {
      return
    }
    setBusy(true)
    const saved = await useApp.getState().saveCommand(
      {
        projectId: scope === 'project' ? home : null,
        label: name.trim(),
        command: text.trim(),
        agent: prompt ? (agent ?? null) : null,
        appendEnter: prompt || enter
      },
      command?.id
    )
    setBusy(false)
    if (saved) {
      close()
    }
  }

  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <Field label={t('quick.name')} htmlFor={`${id}-name`}>
        <Input
          id={`${id}-name`}
          autoFocus
          value={name}
          placeholder={t('quick.namePlaceholder')}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label={t('quick.action')}>
        <Segmented
          label={t('quick.action')}
          value={action}
          options={[
            { value: 'terminal', label: t('quick.terminalCommand') },
            { value: 'agent', label: t('quick.agentPrompt') }
          ]}
          onChange={setAction}
        />
      </Field>
      {prompt ? (
        <>
          <Field label={t('quick.agent')}>
            {clients.length > 0 ? (
              <Select value={agent} onValueChange={(v) => setAgent(v as ClientKind)}>
                <SelectTrigger aria-label={t('quick.agent')} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([...clients, ...(agent ? [agent] : [])])].map((c) => (
                    <SelectItem key={c} value={c}>
                      <ClientBadge client={c} size={14} />
                      {t(`clients.${c}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="text-[12.5px] text-muted-foreground">
                {t('errors.command.no_account')}
              </p>
            )}
          </Field>
          <Field label={t('quick.prompt')} htmlFor={`${id}-text`}>
            <Textarea
              id={`${id}-text`}
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label={t('quick.command')} htmlFor={`${id}-text`}>
            <Input
              id={`${id}-text`}
              value={text}
              placeholder={t('sidebar.commandPlaceholder')}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className="font-mono text-[13px]"
            />
          </Field>
          <label className="flex items-center justify-between gap-4 text-[13px]">
            {t('quick.enter')}
            <Switch aria-label={t('quick.enter')} checked={enter} onCheckedChange={setEnter} />
          </label>
        </>
      )}
      {home && (
        <Field label={t('quick.showIn')}>
          <Segmented
            label={t('quick.showIn')}
            value={scope}
            options={[
              { value: 'all', label: t('quick.allProjects') },
              { value: 'project', label: homeName ?? '' }
            ]}
            onChange={setScope}
          />
        </Field>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={close}>
          {t('quick.cancel')}
        </Button>
        <Button type="submit" disabled={!ready}>
          {t('quick.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** A field under its label. */
function Field(p: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <label htmlFor={p.htmlFor} className="text-[12.5px] text-muted-foreground">
        {p.label}
      </label>
      {p.children}
    </div>
  )
}
