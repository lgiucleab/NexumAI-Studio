/**
 * Settings → Notifications: a switch and a sound per kind of native notification, when they stay
 * quiet, and which computers' agents may send them. Saved on this device as it changes.
 */
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../../components/ui/dropdown-menu'
import { Slider } from '../../../components/ui/slider'
import { Switch } from '../../../components/ui/switch'
import { soundPick, type ApiError } from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { useHosts } from '../../../stores/hosts'
import {
  flip,
  HERE,
  NOTE_KINDS,
  loadPrefs,
  savePrefs,
  usePrefs,
  type NoteKind,
  type Prefs
} from '../../notifications/notify'
import { FILE, play, SOUNDS } from '../../notifications/sounds'
import { FoldRow, MoreOptions, ROWS, SettingRow } from '../rows'

/** Changes some of the settings, keeping what another window just saved. */
const change = (patch: Partial<Prefs>) => savePrefs({ ...loadPrefs(), ...patch })
/** Gives a kind its sound. */
const setSound = (kind: NoteKind, sound: string) =>
  change({ sounds: { ...loadPrefs().sounds, [kind]: sound } })
/** Says why a sound can't be played or picked. */
const failed = (e: unknown) =>
  toastError((e as ApiError).code ? (e as ApiError) : { code: 'sound.failed', message: String(e) })

/** The kinds always shown; the others are under More options. */
const COMMON = ['permission', 'reply', 'failure', 'terminal'] as const
const LESS = ['near', 'queued'] as const

/** A menu with the sounds there are, and a button to hear the one chosen; null shows they differ. */
function Sound(p: {
  value: string | null
  volume: number
  /** The menu's and the button's names. */
  label: (sound: string) => string
  playLabel: string
  onPick: (sound: string) => void
}) {
  const { t } = useTranslation()
  const { value, volume } = p
  const file = value?.startsWith(FILE)
  const name = (s: string) =>
    s.startsWith(FILE) ? (s.split(/[\\/]/).at(-1) ?? s) : t(`notify.sounds.${s}`)
  const shown = value === null ? t('notify.soundMixed') : name(value)
  /** Asks for a file; it is heard at once. */
  const pick = async () => {
    const path = await soundPick()
    if (path) {
      await play(FILE + path, volume)
      p.onPick(FILE + path)
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" aria-label={p.label(shown)}>
            <span className="max-w-32 truncate">{shown}</span>
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={value ?? ''} onValueChange={p.onPick}>
            {[...SOUNDS, ...(file ? [value!] : [])].map((s) => (
              <DropdownMenuRadioItem key={s} value={s}>
                {name(s)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void pick().catch(failed)}>
            {t('notify.chooseFile')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        size="sm"
        variant="outline"
        // The system plays its own, with a notification.
        disabled={value === null || value === 'system' || value === 'none'}
        aria-label={p.playLabel}
        onClick={() => value !== null && void play(value, volume).catch(failed)}
      >
        {t('notify.play')}
      </Button>
    </>
  )
}

/** The Notifications page. */
export function NotificationsSection() {
  const { t } = useTranslation()
  const prefs = usePrefs()
  const hosts = useHosts((s) => s.list) ?? []
  const percent = Math.round(prefs.volume * 100)
  /** A setting that is only on or off. */
  const toggle = (
    id: 'quietViewed' | 'quietInFront' | 'dockBadge',
    title: string,
    description: string
  ) => (
    <SettingRow id={id} title={title} description={description}>
      <Switch
        aria-label={title}
        checked={prefs[id]}
        onCheckedChange={(on) => change({ [id]: on })}
      />
    </SettingRow>
  )
  /** The sound of a kind. */
  const soundOf = (k: NoteKind) => prefs.sounds[k] ?? 'system'
  const used = new Set(NOTE_KINDS.map(soundOf))
  const kind = (k: NoteKind) => (
    <SettingRow key={k} id={k} title={t(`notify.${k}`)} description={t(`notify.${k}Hint`)}>
      <Switch
        aria-label={t(`notify.${k}`)}
        checked={prefs[k]}
        onCheckedChange={(on) => change({ [k]: on })}
      />
    </SettingRow>
  )
  return (
    <>
      <div className={ROWS}>
        {COMMON.map(kind)}
        <SettingRow id="sound" title={t('notify.sound')}>
          <Sound
            value={used.size === 1 ? [...used][0] : null}
            volume={prefs.volume}
            label={(sound) => `${t('notify.sound')}: ${sound}`}
            playLabel={t('notify.playOf', { name: t('notify.sound') })}
            onPick={(sound) =>
              change({ sounds: Object.fromEntries(NOTE_KINDS.map((k) => [k, sound])) })
            }
          />
        </SettingRow>
        <FoldRow id="soundEach" title={t('notify.soundEach')}>
          <div className={ROWS}>
            {NOTE_KINDS.map((k) => {
              const name = t(`notify.${k}`)
              return (
                <SettingRow key={k} title={name}>
                  <Sound
                    value={soundOf(k)}
                    volume={prefs.volume}
                    label={(sound) => t('notify.soundOf', { name, sound })}
                    playLabel={t('notify.playOf', { name })}
                    onPick={(sound) => setSound(k, sound)}
                  />
                </SettingRow>
              )
            })}
          </div>
        </FoldRow>
        <FoldRow id="computers" title={t('notify.computers')}>
          <div className={ROWS}>
            {[
              { id: HERE, name: t('ssh.here'), hint: '' },
              ...hosts.map((h) => ({
                id: h.host.id,
                name: h.host.name,
                hint: t('notify.hostHint')
              }))
            ].map((c) => (
              <SettingRow key={c.id} title={c.name} description={c.hint}>
                <Switch
                  aria-label={c.name}
                  checked={!prefs.quiet.includes(c.id)}
                  onCheckedChange={() => flip('quiet', c.id)}
                />
              </SettingRow>
            ))}
          </div>
        </FoldRow>
      </div>
      <p className="text-settings-detail text-muted-foreground">{t('notify.clickNote')}</p>
      <MoreOptions>
        <SettingRow id="volume" title={t('notify.volume')} description={t('notify.volumeHint')}>
          <Slider
            className="w-32"
            min={0}
            max={100}
            step={5}
            value={[percent]}
            thumbLabels={[t('notify.volume')]}
            onValueChange={([v]) => change({ volume: v / 100 })}
          />
          <span className="w-10 text-right text-[13px] tabular-nums">
            {t('notify.percent', { n: percent })}
          </span>
        </SettingRow>
        {LESS.map(kind)}
        {toggle('quietViewed', t('notify.quietViewed'), t('notify.quietViewedHint'))}
        {toggle('quietInFront', t('notify.quietInFront'), t('notify.quietInFrontHint'))}
        {toggle('dockBadge', t('activity.dockBadge'), t('activity.dockBadgeDescription'))}
      </MoreOptions>
    </>
  )
}
