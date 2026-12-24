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
import { ROWS, SettingRow } from '../rows'

/** Changes some of the settings, keeping what another window just saved. */
const change = (patch: Partial<Prefs>) => savePrefs({ ...loadPrefs(), ...patch })
/** Gives a kind its sound. */
const setSound = (kind: NoteKind, sound: string) =>
  change({ sounds: { ...loadPrefs().sounds, [kind]: sound } })
/** Says why a sound can't be played or picked. */
const failed = (e: unknown) =>
  toastError((e as ApiError).code ? (e as ApiError) : { code: 'sound.failed', message: String(e) })

/** A kind's sound: a menu with the ones there are, and a button to hear it. */
function Sound({ kind, value, volume }: { kind: NoteKind; value: string; volume: number }) {
  const { t } = useTranslation()
  const file = value.startsWith(FILE)
  const name = (s: string) =>
    s.startsWith(FILE) ? s.split(/[\\/]/).at(-1) : t(`notify.sounds.${s}`)
  /** Asks for a file; it is heard at once. */
  const pick = async () => {
    const path = await soundPick()
    if (path) {
      await play(FILE + path, volume)
      setSound(kind, FILE + path)
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="xs"
            variant="outline"
            aria-label={t('notify.soundOf', { name: t(`notify.${kind}`), sound: name(value) })}
          >
            <span className="max-w-32 truncate">{name(value)}</span>
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={value} onValueChange={(s) => setSound(kind, s)}>
            {[...SOUNDS, ...(file ? [value] : [])].map((s) => (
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
        size="xs"
        variant="outline"
        // The system plays its own, with a notification.
        disabled={value === 'system' || value === 'none'}
        aria-label={t('notify.playOf', { name: t(`notify.${kind}`) })}
        onClick={() => void play(value, volume).catch(failed)}
      >
        {t('notify.play')}
      </Button>
    </>
  )
}

/** The Notifications section. */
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
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted-foreground">{t('notify.body')}</p>
      <div className={ROWS}>
        {NOTE_KINDS.map((k) => (
          <SettingRow key={k} id={k} title={t(`notify.${k}`)} description={t(`notify.${k}Hint`)}>
            <Sound kind={k} value={prefs.sounds[k] ?? 'system'} volume={prefs.volume} />
            <Switch
              aria-label={t(`notify.${k}`)}
              checked={prefs[k]}
              onCheckedChange={(on) => change({ [k]: on })}
            />
          </SettingRow>
        ))}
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
        {toggle('quietViewed', t('notify.quietViewed'), t('notify.quietViewedHint'))}
        {toggle('quietInFront', t('notify.quietInFront'), t('notify.quietInFrontHint'))}
        {toggle('dockBadge', t('activity.dockBadge'), t('activity.dockBadgeDescription'))}
      </div>
      <h3 className="mt-4 text-sm font-medium">{t('notify.computers')}</h3>
      <div className={ROWS}>
        {[
          { id: HERE, name: t('ssh.here'), hint: '' },
          ...hosts.map((h) => ({ id: h.host.id, name: h.host.name, hint: t('notify.hostHint') }))
        ].map((c, i) => (
          <SettingRow
            key={c.id}
            id={i === 0 ? 'computers' : undefined}
            title={c.name}
            description={c.hint}
          >
            <Switch
              aria-label={c.name}
              checked={!prefs.quiet.includes(c.id)}
              onCheckedChange={() => flip('quiet', c.id)}
            />
          </SettingRow>
        ))}
      </div>
      <p className="text-[13px] text-faint">{t('notify.clickNote')}</p>
    </div>
  )
}
