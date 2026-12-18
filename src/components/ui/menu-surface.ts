/**
 * The shared surface (border, fill, radius, shadow) of dropdown menus, context menus and menu-toned popovers.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
/** Solid --popover so plugin themes tint every menu; blur let busy content muddy the rows. */
export const MENU_SURFACE_CLASS =
  'rounded-[12px] border border-menu-border bg-popover p-[6px] text-popover-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.08)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)]'
