/**
 * The pet (spec 4.6, Orca's floating pet): the Nexum mark floating over the app, animated by what
 * the agents are doing, dragged anywhere, and a status-bar menu to hide it and size it. Off by
 * default (Settings → Appearance). Orca's mascot art is not used.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NexumMark } from '../../components/NexumMark'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Slider } from '../../components/ui/slider'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { petMood } from './mood'
import { PET_MAX, PET_MIN, POSITION_KEY, setPet, usePet } from './settings'

/** A press that moves less than this is a click, not a drag. */
const DRAG_THRESHOLD = 4

/** The saved place, else Orca's default: bottom right, clear of the status bar. */
function startPosition(size: number): { x: number; y: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(POSITION_KEY) ?? 'null')
    if (typeof saved?.x === 'number' && typeof saved?.y === 'number') {
      return saved
    }
  } catch {
    // An unreadable place falls back to the default.
  }
  return { x: window.innerWidth - size - 64, y: window.innerHeight - size - 16 }
}

/** Keeps the whole pet inside the window. */
function clamp(p: { x: number; y: number }, size: number) {
  return {
    x: Math.min(Math.max(0, p.x), Math.max(0, window.innerWidth - size)),
    y: Math.min(Math.max(0, p.y), Math.max(0, window.innerHeight - size))
  }
}

/** The floating pet; renders nothing while off or hidden. */
export function Pet() {
  const { t } = useTranslation()
  const { enabled, hidden, size } = usePet()
  const mood = useApp(petMood)
  const [pos, setPos] = useState(() => startPosition(size))
  const drag = useRef<{
    x: number
    y: number
    from: { x: number; y: number }
    moved: boolean
  } | null>(null)
  if (!enabled || hidden) {
    return null
  }
  const place = clamp(pos, size)

  const down = (e: PointerEvent) => {
    if (e.button !== 0) {
      return
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, from: place, moved: false }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) {
      return
    }
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) {
      return
    }
    d.moved = true
    setPos({ x: d.from.x + dx, y: d.from.y + dy })
  }
  const up = (e: PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (d?.moved) {
      const end = clamp({ x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y }, size)
      setPos(end)
      localStorage.setItem(POSITION_KEY, JSON.stringify(end))
    }
  }

  return (
    <div
      className="fixed z-40 select-none"
      style={{ left: place.x, top: place.y, width: size, height: size }}
    >
      <div
        role="img"
        aria-label={t('pet.label')}
        data-mood={mood}
        title={t(`pet.moods.${mood}`)}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        className="pet size-full cursor-grab touch-none active:cursor-grabbing"
      >
        <NexumMark size={size} />
      </div>
    </div>
  )
}

/** The status bar's pet menu: Hide or Show, the size, and the pet's settings. */
export function PetStatusSegment() {
  const { t } = useTranslation()
  const { enabled, hidden, size } = usePet()
  if (!enabled) {
    return null
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('pet.menu')}
        className="flex items-center rounded-sm px-1 hover:text-foreground"
      >
        <NexumMark size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-56">
        <DropdownMenuItem onSelect={() => setPet({ hidden: !hidden })}>
          {hidden ? t('pet.show') : t('pet.hide')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex justify-between text-xs font-normal text-muted-foreground">
          <span>{t('pet.size')}</span>
          <span className="tabular-nums">{size}</span>
        </DropdownMenuLabel>
        <div className="px-2 pt-1 pb-2">
          <Slider
            min={PET_MIN}
            max={PET_MAX}
            step={10}
            value={[size]}
            thumbLabels={[t('pet.size')]}
            onValueChange={([v]) => setPet({ size: v })}
          />
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => useSettings.getState().show('appearance')}>
          {t('pet.settings')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
