/**
 * Label: shadcn/ui new-york-v4 on Radix Label.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import * as React from 'react'
import * as LabelPrimitive from 'radix-ui/label'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/** Label looks: default, settings, dialog fields and control captions. */
const labelVariants = cva('', {
  variants: {
    variant: {
      default: '',
      settings: 'text-xs text-muted-foreground',
      // Unified dialogs: a field label, a checkbox choice, and a quiet opt-out like "Don’t ask again".
      'dialog-field': 'text-[13px]',
      dialog: 'text-[13px] leading-snug font-normal',
      'dialog-muted': 'text-[13px] leading-snug font-normal text-muted-foreground',
      // Beside a size-4 Checkbox or RadioGroupItem with mt-0.5: a 20px line centres the text on the control.
      control: 'leading-5'
    }
  },
  defaultVariants: { variant: 'default' }
})

/** A form label (Radix): clicking it focuses or toggles its control. */
function Label({
  className,
  variant,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root> & VariantProps<typeof labelVariants>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        'flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        labelVariants({ variant }),
        className
      )}
      {...props}
    />
  )
}

export { Label }
