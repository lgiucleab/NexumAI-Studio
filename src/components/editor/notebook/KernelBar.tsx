/** A notebook's toolbar: running all of it, stopping, starting over, and the Python that runs it. */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import * as api from '../../../lib/api'
import type { ApiError, GitTarget, Python } from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { Button } from '../../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../ui/dropdown-menu'
import { choosePython, findPythons, interrupt, restart, useSession } from './kernel'

/** A Python as the picker names it: ".venv · 3.12". */
export const pythonName = (p: Python) =>
  [p.name, p.version?.split('.').slice(0, 2).join('.')].filter(Boolean).join(' · ')

/** Lets the user choose a Python that isn't in the list, for the notebook `id`. */
export async function pickPython(id: string): Promise<void> {
  try {
    const python = await api.notebookPickPython()
    if (python) {
      choosePython(id, python)
    }
  } catch (e) {
    toastError(e as ApiError)
  }
}

/** Props: the open notebook, and what the buttons do to its cells. */
type Props = {
  id: string
  target: GitTarget
  path: string
  onRunAll: () => void
  onClear: () => void
}

/** The toolbar of a notebook that can run. */
export function KernelBar({ id, target, path, onRunAll, onClear }: Props) {
  const { t } = useTranslation()
  const { state, queue, python } = useSession(id)
  const [list, setList] = useState<Python[]>([])
  const find = useCallback(
    () => void findPythons(target, path).then(setList, toastError),
    // `target` is the same folder while `id` is.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [id]
  )
  useEffect(find, [find])
  const running = state === 'on' && queue.length > 0
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5">
      <Button size="xs" variant="outline" onClick={onRunAll}>
        {t('notebook.runAll')}
      </Button>
      <Button size="xs" variant="ghost" disabled={!running} onClick={() => interrupt(id)}>
        {t('notebook.interrupt')}
      </Button>
      <Button size="xs" variant="ghost" disabled={state !== 'on'} onClick={() => restart(id)}>
        {t('notebook.restart')}
      </Button>
      <Button size="xs" variant="ghost" onClick={onClear}>
        {t('notebook.clearOutputs')}
      </Button>
      <span role="status" className="ml-auto text-[12px] text-faint">
        {state === 'starting' ? t('notebook.starting') : running && t('notebook.running')}
      </span>
      <DropdownMenu onOpenChange={(open) => open && find()}>
        <DropdownMenuTrigger asChild>
          <Button size="xs" variant="outline" aria-label={t('notebook.python')}>
            {python ? pythonName(python) : t('notebook.python')}
            <ChevronDownIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-[420px]">
          {list.map((p) => (
            <DropdownMenuItem key={p.path} onSelect={() => choosePython(id, p)}>
              <CheckIcon aria-hidden className={p.path === python?.path ? '' : 'invisible'} />
              <span className="flex-none">{pythonName(p)}</span>
              <span className="truncate text-[12px] text-faint" title={p.path}>
                {p.path}
              </span>
            </DropdownMenuItem>
          ))}
          {list.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => void pickPython(id)}>
            {t('notebook.choosePython')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
