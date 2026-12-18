/**
 * DropdownMenu: shadcn/ui new-york-v4 on Radix DropdownMenu, with Orca's menu rows and surface.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import * as React from 'react'
import { cva } from 'class-variance-authority'
import { CheckIcon, ChevronRightIcon, CircleIcon, MinusIcon } from 'lucide-react'
import * as DropdownMenuPrimitive from 'radix-ui/dropdown-menu'
import { useControllableState } from 'radix-ui/internal'

import { cn } from '@/lib/utils'
import { handleOverlayCloseAutoFocus } from '@/lib/overlay-interaction/overlay-focus-ownership'
import { OverlayFocusScope, useOverlayFocusScope } from './use-overlay-focus-scope'
import { handleImeOverlayEscape } from '@/lib/text-input/ime/ime-overlay-escape'
import { keepItemFromStealingFocus } from './menu-item-focus-guard'
import { useMenuPointerHighlight } from './menu-pointer-highlight'
import { MENU_SURFACE_CLASS } from './menu-surface'
import {
  MENU_ITEM_INDICATOR_CLASS,
  MENU_LABEL_CLASS,
  MENU_SHORTCUT_CLASS,
  MENU_SUB_TRIGGER_CHEVRON_CLASS,
  MenuDensityProvider,
  menuIndicatorItemVariants,
  menuItemVariants,
  menuSeparatorVariants,
  menuSubTriggerVariants,
  useMenuDensity,
  type MenuDensity
} from './menu-item'
import { PortalContainerContext, usePortalContainer } from './portal-container-context'

/** Closes the menu from inside it (for rows that open something else first). */
const DropdownMenuCloseContext = React.createContext<() => void>(() => {})

/** The enclosing menu's close function. */
function useDropdownMenuClose() {
  return React.useContext(DropdownMenuCloseContext)
}

/** Menu root (Radix): `open` / `onOpenChange`, or uncontrolled. */
function DropdownMenu({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
    caller: 'DropdownMenu'
  })
  const close = React.useCallback(() => setOpen(false), [setOpen])
  return (
    <DropdownMenuCloseContext value={close}>
      <DropdownMenuPrimitive.Root
        data-slot="dropdown-menu"
        {...props}
        open={open}
        onOpenChange={setOpen}
      />
    </DropdownMenuCloseContext>
  )
}

/** Portals menu content. */
function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

/** The control that opens the menu; `asChild` makes your own button the trigger. */
function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

/** The floating list of items: arrow keys, typeahead, Escape. */
function DropdownMenuContent({
  className,
  sideOffset = 4,
  portalContainer,
  style,
  density = 'default',
  variant = 'default',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content> & {
  portalContainer?: HTMLElement | null
  /** Row density for every row in this menu; a row's own `density` overrides it. */
  density?: MenuDensity
  /** `picker`: flush content whose own rows run edge to edge. */
  variant?: 'default' | 'picker'
  // Radix consumes this at its opening focus scope but omits it from the public Menu props.
  onOpenAutoFocus?: (event: Event) => void
}) {
  const container = usePortalContainer(portalContainer)
  const pointerHighlight = useMenuPointerHighlight(props)
  const { ref: focusScopeRef, scope } = useOverlayFocusScope(pointerHighlight.ref)
  return (
    <PortalContainerContext value={container}>
      <DropdownMenuPrimitive.Portal container={container ?? undefined}>
        <OverlayFocusScope value={scope}>
          <MenuDensityProvider value={density}>
            <DropdownMenuPrimitive.Content
              data-slot="dropdown-menu-content"
              sideOffset={sideOffset}
              className={cn(
                'z-[70] max-h-(--radix-dropdown-menu-content-available-height) min-w-[11rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto',
                MENU_SURFACE_CLASS,
                dropdownMenuContentVariants({ density, variant }),
                'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none data-[state=open]:fade-in-0 data-[state=open]:duration-150 data-[state=open]:zoom-in-[0.98]',
                className
              )}
              // Disable native dragging: titlebar drag regions intercept menu clicks regardless of z-index.
              style={{ ...style, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              {...props}
              onCloseAutoFocus={(event) =>
                handleOverlayCloseAutoFocus(event, props.onCloseAutoFocus)
              }
              {...pointerHighlight}
              ref={focusScopeRef}
              onEscapeKeyDown={(event) => handleImeOverlayEscape(event, props.onEscapeKeyDown)}
            />
          </MenuDensityProvider>
        </OverlayFocusScope>
      </DropdownMenuPrimitive.Portal>
    </PortalContainerContext>
  )
}

/** One choice; `onSelect` runs when it is picked. */
function DropdownMenuItem({
  className,
  inset,
  variant = 'default',
  density,
  onPointerMove,
  onPointerLeave,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  /** `launch`: a 36px row with a medium-weight label.
   *  `sortable`: compact drag-handle rows that lift while `data-dragging` is set. */
  variant?: 'default' | 'destructive' | 'launch' | 'sortable'
  density?: MenuDensity
}) {
  const rowDensity = useMenuDensity(density)
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(menuItemVariants({ density: rowDensity, menu: 'dropdown' }), className)}
      onPointerMove={keepItemFromStealingFocus(onPointerMove)}
      onPointerLeave={keepItemFromStealingFocus(onPointerLeave)}
      {...props}
    />
  )
}

/** A row with a check mark. */
function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  density,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem> & {
  density?: MenuDensity
}) {
  const rowDensity = useMenuDensity(density)
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(menuIndicatorItemVariants({ density: rowDensity }), className)}
      checked={checked}
      {...props}
    >
      <span className={MENU_ITEM_INDICATOR_CLASS}>
        <DropdownMenuPrimitive.ItemIndicator>
          {checked === 'indeterminate' ? (
            <MinusIcon className="size-3.5" />
          ) : (
            <CheckIcon className="size-3.5" />
          )}
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

/** A set of radio rows. */
function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
}

/** One radio row (dot or check indicator). */
function DropdownMenuRadioItem({
  className,
  children,
  density,
  indicator = 'dot',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
  density?: MenuDensity
  indicator?: 'dot' | 'check'
}) {
  const rowDensity = useMenuDensity(density)
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(menuIndicatorItemVariants({ density: rowDensity }), className)}
      {...props}
    >
      <span className={MENU_ITEM_INDICATOR_CLASS}>
        <DropdownMenuPrimitive.ItemIndicator>
          {indicator === 'check' ? (
            <CheckIcon className="size-3.5" />
          ) : (
            <CircleIcon className="size-2 fill-current" />
          )}
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

/** A small heading inside the menu. */
function DropdownMenuLabel({
  className,
  inset,
  variant,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean
  /** `title`: the menu's own heading, in foreground text. */
  variant?: 'title'
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        MENU_LABEL_CLASS,
        variant === 'title' && 'pb-0 text-sm text-foreground',
        className
      )}
      {...props}
    />
  )
}

/** A thin line between groups of items. */
function DropdownMenuSeparator({
  className,
  density,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator> & {
  density?: MenuDensity
}) {
  const rowDensity = useMenuDensity(density)
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn(menuSeparatorVariants({ density: rowDensity }), className)}
      {...props}
    />
  )
}

/** The key hint at the right end of an item. */
function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(MENU_SHORTCUT_CLASS, className)}
      {...props}
    />
  )
}

/** A submenu root: its trigger item, then its content. */
function DropdownMenuSub({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

/** The item that opens a submenu, with a chevron at its right end. */
function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  hideChevron,
  variant = 'default',
  density,
  onPointerMove,
  onPointerLeave,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
  density?: MenuDensity
  // Why: collision-flipped submenus open leftward, where a right-pointing chevron misleads.
  hideChevron?: boolean
  variant?: 'default' | 'launch-row' | 'header-chip' | 'icon-row'
}) {
  const rowDensity = useMenuDensity(density)
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-variant={variant}
      data-inset={inset}
      className={cn(
        menuSubTriggerVariants({
          density: rowDensity,
          variant,
          menu: 'dropdown'
        }),
        className
      )}
      onPointerMove={keepItemFromStealingFocus(onPointerMove)}
      onPointerLeave={keepItemFromStealingFocus(onPointerLeave)}
      {...props}
    >
      {hideChevron ? (
        children
      ) : (
        <>
          {children}
          <ChevronRightIcon className={MENU_SUB_TRIGGER_CHEVRON_CLASS} />
        </>
      )}
    </DropdownMenuPrimitive.SubTrigger>
  )
}

/** Menu padding per density, and the flush picker variant. */
const dropdownMenuContentVariants = cva('', {
  variants: {
    density: { default: '', compact: '', comfortable: 'p-2' },
    variant: { default: '', picker: 'p-0' }
  },
  defaultVariants: { density: 'default', variant: 'default' }
})

/** A submenu's floating list. */
function DropdownMenuSubContent({
  className,
  portalContainer,
  style,
  alignOffset,
  scrollable = false,
  variant = 'default',
  density,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent> & {
  portalContainer?: HTMLElement | null
  /** Defaults to the parent menu's density. */
  density?: MenuDensity
  scrollable?: boolean
  variant?: 'default' | 'picker'
}) {
  const container = usePortalContainer(portalContainer)
  const pointerHighlight = useMenuPointerHighlight(props)
  const { ref: focusScopeRef, scope } = useOverlayFocusScope(pointerHighlight.ref)
  const subDensity = useMenuDensity(density)
  const resolvedAlignOffset = alignOffset ?? (subDensity === 'comfortable' ? -9 : -5)
  return (
    <PortalContainerContext value={container}>
      <DropdownMenuPrimitive.Portal container={container ?? undefined}>
        <OverlayFocusScope value={scope}>
          <MenuDensityProvider value={subDensity}>
            <DropdownMenuPrimitive.SubContent
              data-slot="dropdown-menu-sub-content"
              data-variant={variant}
              // Level the first submenu row with its trigger (border + padding).
              alignOffset={resolvedAlignOffset}
              className={cn(
                'z-[70] min-w-[11rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden',
                MENU_SURFACE_CLASS,
                'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none data-[state=open]:fade-in-0 data-[state=open]:duration-150 data-[state=open]:zoom-in-[0.98]',
                dropdownMenuContentVariants({ density: subDensity, variant }),
                scrollable &&
                  'max-h-(--radix-dropdown-menu-content-available-height) overflow-x-hidden overflow-y-auto',
                className
              )}
              // Disable native dragging where submenu content overlaps the titlebar.
              style={{ ...style, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              {...props}
              {...pointerHighlight}
              ref={focusScopeRef}
              onEscapeKeyDown={(event) => handleImeOverlayEscape(event, props.onEscapeKeyDown)}
            />
          </MenuDensityProvider>
        </OverlayFocusScope>
      </DropdownMenuPrimitive.Portal>
    </PortalContainerContext>
  )
}

export {
  DropdownMenu,
  useDropdownMenuClose,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent
}
