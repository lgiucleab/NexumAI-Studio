/**
 * Delayed loading status: a spinner and label that appear only when loading takes a while.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useImperativeHandle, useState } from 'react'
import { cn } from '@/lib/utils'
import { LoadingSpinner } from './LoadingSpinner'

/** A live status region that shows a spinner and `label` only after `delayMs`, so quick loads
 *  never flash; `showNowRef` lets the caller reveal it early. */
export function DelayedLoadingStatus({
  label,
  delayMs = 200,
  showNowRef,
  className
}: {
  label: string
  delayMs?: number
  showNowRef?: React.Ref<() => void>
  className?: string
}): React.JSX.Element {
  const [visible, setVisible] = useState(false)
  useImperativeHandle(showNowRef, () => () => setVisible(true), [])
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), delayMs)
    return () => clearTimeout(timer)
  }, [delayMs])

  // Assistive technology needs the live region to exist before its text changes.
  return (
    <div
      role="status"
      className={cn('flex shrink-0 items-center gap-2 text-xs text-muted-foreground', className)}
    >
      {visible && (
        <>
          <LoadingSpinner className="size-4" />
          <span>{label}</span>
        </>
      )}
    </div>
  )
}
