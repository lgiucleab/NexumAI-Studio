/**
 * Collapsible: shadcn/ui new-york-v4 on Radix Collapsible.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import * as CollapsiblePrimitive from 'radix-ui/collapsible'

/** A section that shows or hides its content. */
function Collapsible({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Root>): React.JSX.Element {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />
}

/** A full-width disclosure row. */
const collapsibleRowClass =
  'group flex w-full cursor-pointer items-center justify-between gap-4 bg-transparent py-2 text-left text-sm font-medium outline-none hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50'

/** Trigger looks: bare, a row, an edge-to-edge row, or a settings summary. */
const collapsibleTriggerVariants = cva('', {
  variants: {
    variant: {
      default: '',
      row: `${collapsibleRowClass} rounded-md focus-visible:ring-[3px] focus-visible:ring-ring/50`,
      'full-bleed-row': `${collapsibleRowClass} focus-visible:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring`,
      // A one-line summary of settings inside a bordered box, opening to edit them.
      summary:
        'group flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-muted-foreground outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50'
    }
  },
  defaultVariants: { variant: 'default' }
})

/** The control that opens and closes the section. */
function CollapsibleTrigger({
  className,
  variant,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Trigger> &
  VariantProps<typeof collapsibleTriggerVariants>): React.JSX.Element {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      className={cn(collapsibleTriggerVariants({ variant }), className)}
      {...props}
    />
  )
}

/** Content animations: none or a fade. */
const collapsibleContentVariants = cva('', {
  variants: {
    animation: {
      none: '',
      fade: 'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-150 motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none'
    }
  },
  defaultVariants: { animation: 'none' }
})

/** What the trigger shows and hides. */
function CollapsibleContent({
  className,
  animation,
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Content> &
  VariantProps<typeof collapsibleContentVariants>): React.JSX.Element {
  return (
    <CollapsiblePrimitive.Content
      data-slot="collapsible-content"
      className={cn(collapsibleContentVariants({ animation }), className)}
      {...props}
    />
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
