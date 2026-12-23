/** Where terminals wait while no pane shows them. */
let parking: HTMLDivElement | null = null

/**
 * Where detached terminals wait: off screen but laid out, so xterm keeps a
 * size to measure and output written meanwhile is not lost.
 */
export function park(): HTMLDivElement {
  if (!parking) {
    parking = document.createElement('div')
    parking.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px'
    parking.setAttribute('aria-hidden', 'true')
    document.body.appendChild(parking)
  }
  return parking
}
