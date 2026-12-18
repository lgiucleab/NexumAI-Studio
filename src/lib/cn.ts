/** Class-name helper used by the UI components. */
import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Custom theme sizes must be registered, or tailwind-merge takes `text-2xs` for a colour and
// drops it next to `text-muted-foreground` (and `shadow-floating` likewise).
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['2xs'], shadow: ['floating'] } }
})

/** Joins class names; later Tailwind classes win over earlier conflicting ones. */
export function cn(...classes: ClassValue[]): string {
  return twMerge(clsx(classes))
}
