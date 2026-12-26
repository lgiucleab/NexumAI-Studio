/**
 * Settings → Shortcuts: every shortcut of the app with its keys, which can be recorded, removed or
 * set back, and the file they are saved in. The most used are shown; the others are folded by
 * what they are for, until something is searched.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { keysOpen, type ApiError } from '../../../lib/api'
import {
  accelText,
  isTaken,
  KEY_GROUPS,
  keyCaps,
  keysFrom,
  keysOf,
  loadKeys,
  sameKeys,
  saveKeys,
  setKeys,
  SHORTCUTS,
  useKeys,
  type KeyId
} from '../../../lib/keyboard/shortcuts'
import type { SavedCommand } from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { commandName, useApp } from '../../../stores/app'
import { MoreOptions, ROWS, SettingRow } from '../rows'

/** Shows why something about the keys failed. */
const failed = (e: unknown) => toastError(e as ApiError)

/** While `on`, no shortcut runs, so that its keys can be typed. */
function useNoShortcuts(on: boolean) {
  useEffect(() => {
    if (on) {
      useKeys.setState({ recording: true })
      return () => useKeys.setState({ recording: false })
    }
  }, [on])
}

/** The Shortcuts section. */
export function ShortcutsSection() {
  const { t } = useTranslation()
  const changed = useKeys((s) => s.changed)
  const broken = useKeys((s) => s.broken)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [recording, setRecording] = useState<KeyId | null>(null)
  useNoShortcuts(searching || recording !== null)
  useEffect(() => void loadKeys().catch(failed), [])
  const q = query.trim().toLowerCase()
  const shown = SHORTCUTS.filter(({ id }) => {
    const keys = keysOf(id, changed)
    return (
      t(`keys.name.${id}`).toLowerCase().includes(q) ||
      (keys !== null && accelText(keys).toLowerCase().includes(q))
    )
  })
  const saved = useApp((s) => s.commands)
  const projects = useApp((s) => s.projects)
  const every = Object.values(saved).flat()
  const commands = every.filter((c) => {
    const keys = keysOf(`quick:${c.id}`, changed)
    return [c.label, c.command, keys && accelText(keys)].join('\n').toLowerCase().includes(q)
  })
  /** A quick command's row. */
  const quickRow = (c: SavedCommand) => (
    <Row
      key={c.id}
      id={`quick:${c.id}`}
      name={commandName(c)}
      about={[projects.find((p) => p.id === c.projectId)?.name, c.label && c.command]}
      others={every.filter((o) => o.id !== c.id)}
      recording={recording === `quick:${c.id}`}
      onRecord={(on) => setRecording(on ? `quick:${c.id}` : null)}
    />
  )
  /** The rows of `list`. */
  const rowsOf = (list: typeof SHORTCUTS) =>
    list.map(({ id }) => (
      <Row
        key={id}
        id={id}
        name={t(`keys.name.${id}`)}
        recording={recording === id}
        onRecord={(on) => setRecording(on ? id : null)}
      />
    ))
  return (
    <div>
      <div data-setting="shortcuts" className="flex flex-wrap items-center gap-2 pt-1 pb-3">
        <Input
          value={query}
          placeholder={t('keys.search')}
          aria-label={t('keys.search')}
          className="min-w-40 flex-1"
          onFocus={() => setSearching(true)}
          onBlur={() => setSearching(false)}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const keys = keysFrom(e.nativeEvent)
            // Copying, pasting and undoing still work in the field.
            if (keys && !isTaken(keys)) {
              e.preventDefault()
              setQuery(accelText(keys))
            }
          }}
        />
      </div>
      {broken && (
        <p role="alert" className="pb-3 text-settings-detail text-red">
          {t('keys.broken')}
        </p>
      )}
      {shown.length + commands.length === 0 && (
        <p className="text-settings-detail text-muted-foreground">{t('keys.none')}</p>
      )}
      {q ? (
        <div className={ROWS}>
          {rowsOf(shown)}
          {commands.map(quickRow)}
        </div>
      ) : (
        KEY_GROUPS.map((group) => {
          const rows = rowsOf(SHORTCUTS.filter((s) => s.group === group))
          const title = t(`keys.group.${group}`)
          return group === 'most' ? (
            <section key={group} aria-label={title}>
              <h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>
              <div className={ROWS}>{rows}</div>
            </section>
          ) : (
            <MoreOptions key={group} title={title}>
              {rows}
            </MoreOptions>
          )
        })
      )}
      {!q && commands.length > 0 && (
        <MoreOptions title={t('keys.group.quick')}>{commands.map(quickRow)}</MoreOptions>
      )}
      <p className="mt-3 text-settings-detail text-muted-foreground">{t('keys.stay')}</p>
      <MoreOptions>
        <SettingRow id="keysFile" title={t('keys.file')}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void keysOpen().catch(failed)}
          >
            {t('keys.openFile')}
          </Button>
        </SettingRow>
        <SettingRow id="keysReset" title={t('keys.resetAll')}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!broken && Object.keys(changed).length === 0}
            onClick={() => void saveKeys({}).catch(failed)}
          >
            {t('keys.resetAll')}
          </Button>
        </SettingRow>
      </MoreOptions>
    </div>
  )
}

/** One shortcut: its name, what to know about its keys, and the keys. */
function Row(p: {
  id: KeyId
  name: string
  /** What else to say about it. */
  about?: (string | undefined)[]
  /** Quick commands that could have the same keys. */
  others?: SavedCommand[]
  recording: boolean
  onRecord: (on: boolean) => void
}) {
  const { t } = useTranslation()
  const changed = useKeys((s) => s.changed)
  const keys = keysOf(p.id, changed)
  const quick = p.id.startsWith('quick:')
  const mine = !quick && p.id in changed
  const others = [
    ...sameKeys(p.id, changed).map((o) => t(`keys.name.${o}`)),
    ...(p.others ?? [])
      .filter((o) => keys !== null && keysOf(`quick:${o.id}`, changed) === keys)
      .map(commandName)
  ]
  const { name } = p
  const [taken, setTaken] = useState(false)
  const { recording, onRecord } = p
  /** Saves new keys (undefined: the standard ones). */
  const save = (to: string | null | undefined) => void setKeys(p.id, to).catch(failed)

  /** Takes the next keys pressed; Esc leaves it as it was. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!recording) {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      return onRecord(false)
    }
    const typed = keysFrom(e.nativeEvent)
    if (!typed) {
      return
    }
    // Any digit stands for all nine.
    const next = p.id === 'openChat' ? typed.replace(/[1-9]$/, '1') : typed
    if (isTaken(next) || (p.id === 'openChat' && !next.endsWith('+1'))) {
      return setTaken(true)
    }
    save(next)
    onRecord(false)
  }
  const note = [
    ...(p.about ?? []),
    mine && t('keys.changed'),
    others.length > 0 && t('keys.also', { names: others.join(', ') })
  ].filter(Boolean)
  return (
    <SettingRow title={name} description={note.length > 0 ? note.join(' · ') : undefined}>
      {mine && !recording && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t('keys.resetOf', { name })}
          onClick={() => save(undefined)}
        >
          {t('keys.reset')}
        </Button>
      )}
      {keys && !recording && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t('keys.removeOf', { name })}
          onClick={() => save(null)}
        >
          {t('keys.remove')}
        </Button>
      )}
      <button
        type="button"
        aria-label={t('keys.changeOf', { name })}
        data-recording={recording ? '' : undefined}
        onClick={(e) => {
          // WebKit gives a clicked button no focus, and the keys must come here.
          e.currentTarget.focus()
          setTaken(false)
          onRecord(true)
        }}
        onBlur={() => recording && onRecord(false)}
        onKeyDown={onKeyDown}
        className="rounded-md border border-input px-2 py-1 text-[13px] text-muted-foreground hover:bg-accent"
      >
        {recording ? (
          <span role="status">{t(taken ? 'keys.taken' : 'keys.press')}</span>
        ) : keys ? (
          <ShortcutKeyCombo keys={capsOf(p.id, keys)} size="compact" />
        ) : (
          t(quick ? 'keys.add' : 'keys.notSet')
        )}
      </button>
    </SettingRow>
  )
}

/** The key caps of `id`: "1–9" for the chats' digits. */
function capsOf(id: KeyId, keys: string): string[] {
  const caps = keyCaps(keys)
  return id === 'openChat' ? [...caps.slice(0, -1), '1–9'] : caps
}
