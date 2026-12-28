/**
 * The 🔌 segment (Orca's `PortsStatusSegment`): how many servers your
 * projects run, and nothing while there is none (nor a connected host); its popover lists them by project, then the rest under
 * a folded "External Ports". A row opens its address in a browser tab of the
 * active project, or copies it. Below them, the ports of the connected SSH hosts.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  LoaderCircle,
  Plug,
  Square
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { portsStop, type ApiError, type Port } from '../../lib/api'
import { copyText, toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { isOn, useHosts } from '../../stores/hosts'
import { HostPorts } from '../ssh/HostPorts'
import { scanPorts, usePorts } from './portScan'

/** The address without its scheme, as Orca shows and copies it. */
const address = (p: Port) => p.url.replace(/^https?:\/\//, '')

/** Opens `url` in a new browser tab of the active project. */
function openInBrowser(url: string) {
  useApp.getState().openBrowser(url)
}

/** Ends the program behind `p`, and reads the list again either way. */
async function stop(p: Port) {
  await portsStop(p.port, p.pid!).catch((e: ApiError) => toastError(e))
  await scanPorts(true)
}

/** The segment and its popover. */
export function PortsSegment() {
  const { t } = useTranslation()
  const { scan, busy } = usePorts()
  const hosts = useHosts((s) => s.list)
  const [open, setOpen] = useState(false)
  const [external, setExternal] = useState(false)
  // The row whose Stop asks if it is meant.
  const [asking, setAsking] = useState<string | null>(null)
  const ports = scan?.ports ?? []
  const mine = ports.filter((p) => p.owner)
  const others = ports.filter((p) => !p.owner)
  const groups = new Map<string, Port[]>()
  for (const p of mine) {
    const label = p.owner?.label ?? ''
    groups.set(label, [...(groups.get(label) ?? []), p])
  }
  const tooltip = t(others.length ? 'statusBar.ports.tooltipExternal' : 'statusBar.ports.tooltip', {
    n: mine.length,
    m: others.length
  })
  // The hosts' ports are listed below, so a connected one keeps the way in.
  if (!mine.length && !open && !hosts?.some(isOn)) {
    return null
  }
  /** The program's name, or its number. */
  const program = (p: Port) =>
    p.process ?? (p.pid ? t('statusBar.ports.pid', { pid: p.pid }) : t('statusBar.ports.unknown'))
  /** The question in place of a row: stopping can't be undone. */
  const question = (p: Port) => (
    <div key={p.id} role="alert" className="flex items-center gap-2 bg-accent/60 px-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          {t('statusBar.ports.stopTitle', { name: program(p), port: p.port })}
        </span>
        <span className="block text-[11px] text-muted-foreground">
          {t('statusBar.ports.stopNote')}
        </span>
      </span>
      <Button type="button" size="xs" variant="ghost" autoFocus onClick={() => setAsking(null)}>
        {t('statusBar.ports.stopCancel')}
      </Button>
      <Button
        type="button"
        size="xs"
        variant="destructive"
        onClick={() => {
          setAsking(null)
          void stop(p)
        }}
      >
        {t('statusBar.ports.stopNow')}
      </Button>
    </div>
  )
  /** One port's row, with Open, Copy and (a project's) Stop on hover. */
  const row = (p: Port) => (
    <div key={p.id} className="group grid grid-cols-[56px_1fr_auto] items-center gap-2 px-3 py-1.5">
      <span className="font-mono font-semibold">{p.port}</span>
      <span className="min-w-0">
        <span className="block truncate">{program(p)}</span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {p.owner ? address(p) : t('statusBar.ports.externalKind')}
        </span>
      </span>
      <span className="flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          aria-label={t('statusBar.ports.open')}
          title={t('statusBar.ports.open')}
          className="grid size-6 place-items-center rounded hover:bg-accent"
          onClick={() => {
            openInBrowser(p.url)
            setOpen(false)
          }}
        >
          <ExternalLink className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={t('statusBar.ports.copy')}
          title={t('statusBar.ports.copy')}
          className="grid size-6 place-items-center rounded hover:bg-accent"
          onClick={() => void copyText(address(p))}
        >
          <Copy className="size-3.5" />
        </button>
        {p.owner && p.pid && (
          <button
            type="button"
            aria-label={t('statusBar.ports.stop')}
            title={t('statusBar.ports.stop')}
            className="grid size-6 place-items-center rounded hover:bg-accent"
            onClick={() => setAsking(p.id)}
          >
            <Square className="size-3" />
          </button>
        )}
      </span>
    </div>
  )
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        setAsking(null)
        if (o) {
          void scanPorts()
        }
      }}
    >
      <PopoverTrigger
        data-bar-exempt
        aria-label={t('statusBar.ports.aria', { n: mine.length })}
        title={tooltip}
        className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-1 hover:bg-accent/70"
      >
        {busy ? (
          <LoaderCircle className="size-3 animate-spin" />
        ) : (
          <Plug className="-mx-0.5 size-3" />
        )}
        {mine.length
          ? t('statusBar.ports.running', { count: mine.length })
          : t('statusBar.ports.title')}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-[24rem] p-0 text-xs"
        data-bar-exempt
      >
        <div className="flex items-center gap-1.5 border-b border-border px-3 py-1.5 text-[11px]">
          <Plug className="size-3" />
          {t('statusBar.ports.title')}
          <span className="ml-auto text-muted-foreground">
            {t('statusBar.ports.counts', { n: mine.length, m: others.length })}
          </span>
        </div>
        {scan?.unavailable && (
          <p className="px-3 py-2 text-[11px] text-muted-foreground">
            {scan.unavailable === 'timeout'
              ? t('statusBar.ports.timeout')
              : t('statusBar.ports.failed')}
          </p>
        )}
        <div className="max-h-[28rem] overflow-y-auto">
          {mine.length === 0 && (
            <p className="px-3 py-3 text-muted-foreground">
              {busy || !scan ? t('statusBar.ports.scanning') : t('statusBar.ports.none')}
            </p>
          )}
          {[...groups].map(([label, list]) => (
            <div key={label}>
              <div className="sticky top-0 flex justify-between bg-popover px-3 pt-2 pb-1 text-[11px] font-medium">
                {label}
                <span className="font-mono text-muted-foreground">{list.length}</span>
              </div>
              {list.map((p) => (p.id === asking ? question(p) : row(p)))}
            </div>
          ))}
          <button
            type="button"
            onClick={() => setExternal(!external)}
            className="sticky top-0 flex w-full items-center gap-1 border-t border-border bg-popover px-3 py-1.5 text-[11px] text-muted-foreground"
          >
            {external ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            {t('statusBar.ports.external')}
            <span className="ml-auto font-mono">{others.length}</span>
          </button>
          {external &&
            (others.length ? (
              others.map(row)
            ) : (
              <p className="px-3 py-2 text-muted-foreground">{t('statusBar.ports.noExternal')}</p>
            ))}
          {hosts?.filter(isOn).map((h) => (
            <HostPorts
              key={h.host.id}
              host={h.host}
              onOpen={(url) => {
                openInBrowser(url)
                setOpen(false)
              }}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
