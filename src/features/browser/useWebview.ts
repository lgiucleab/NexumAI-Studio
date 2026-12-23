/**
 * Lays a browser tab's native view over its place in the tab, and hides it whenever something of
 * Nexum's is drawn there: a native view is always on top.
 */
import { useEffect, useState } from 'react'
import { zoomLevel } from '../../lib/zoom'
import { usePanel } from '../../stores/panel'
import { coverPage, leavePage, placePage, showPage } from './pages'
import { usePages } from './pageState'
import { placed, type ScreenSize } from './sizes'

/** What a native webview can't draw under: modal dialogs, and menus or popovers (checked for overlap). */
const MODALS = '[role="dialog"], [role="alertdialog"]'
const POPPERS = '[data-radix-popper-content-wrapper], [data-floating-terminal]'

/** Whether two rectangles overlap. */
function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** Whether anything Nexum draws would sit over `area` (the webview would hide it). */
function covered(area: DOMRect): boolean {
  if (document.querySelector(MODALS)) {
    return true
  }
  return [...document.querySelectorAll(POPPERS)].some((el) =>
    overlaps(el.getBoundingClientRect(), area)
  )
}

/** Where a page of `size` goes over the element, in the window's points: CSS pixels, but for the interface zoom. */
function placeOf(el: HTMLElement, size: ScreenSize | undefined) {
  const r = el.getBoundingClientRect()
  const by = 1.2 ** zoomLevel()
  return placed({ x: r.left * by, y: r.top * by, width: r.width * by, height: r.height * by }, size)
}

/**
 * Keeps tab `tabId`'s page over `area` showing `src`: loaded when it isn't there yet, moved
 * on every resize, hidden while something covers it and once the tab goes away.
 */
export function useWebview(
  area: React.RefObject<HTMLDivElement | null>,
  src: string | null,
  projectId: string,
  tabId: string,
  profile: string
) {
  const [hidden, setHidden] = useState(false)
  // A page freed just as its tab came back loads again.
  const asleep = usePages((p) => !!p.asleep[tabId])
  const size = usePages((p) => p.size[tabId])

  // Radix mounts dialogs, menus and popovers in portals under <body>.
  useEffect(() => {
    const check = () => setHidden(!!area.current && covered(area.current.getBoundingClientRect()))
    // A popper is placed a frame or two after it mounts: look again once it has moved.
    const observer = new MutationObserver(() => {
      check()
      requestAnimationFrame(() => requestAnimationFrame(check))
    })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      // The floating terminal moves without mounting anything.
      attributeFilter: ['data-floating-terminal']
    })
    check()
    return () => observer.disconnect()
  }, [area])

  const visible = !hidden && src !== null
  useEffect(() => {
    const el = area.current
    if (!visible || !el || !src) {
      return coverPage(tabId)
    }
    showPage(tabId, projectId, src, placeOf(el, size), profile)
    const place = () => placePage(tabId, placeOf(el, size))
    const observer = new ResizeObserver(place)
    observer.observe(el)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [visible, src, area, projectId, tabId, profile, asleep, size])

  // While the right panel's edge is dragged the area moves every frame, faster than a ResizeObserver
  // reports (and a move alone isn't reported at all): follow it frame by frame.
  const resizing = usePanel((s) => s.resizing)
  useEffect(() => {
    const el = area.current
    if (!visible || !resizing || !el) {
      return
    }
    let sent = ''
    let frame = requestAnimationFrame(function follow() {
      const place = placeOf(el, size)
      const { rect } = place
      const key = `${rect.x},${rect.y},${rect.width},${rect.height}`
      if (key !== sent) {
        sent = key
        placePage(tabId, place)
      }
      frame = requestAnimationFrame(follow)
    })
    return () => cancelAnimationFrame(frame)
  }, [visible, resizing, area, tabId, size])

  // Another tab shown, or another screen: the page must not linger on top.
  useEffect(() => () => leavePage(tabId), [tabId])
}
