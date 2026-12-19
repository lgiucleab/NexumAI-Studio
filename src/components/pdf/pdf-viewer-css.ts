/**
 * pdf.js's own viewer stylesheet, added to the page once, as written. It is loaded raw because
 * lightningcss refuses its relative url()s inside custom properties; those icons are pointed at the
 * `pdfjs-images/` folder the build ships (config/pdfjs-assets.ts).
 */
import css from 'pdfjs-dist/web/pdf_viewer.css?raw'

let added = false

/** Adds the stylesheet the first time a PDF is shown. */
export function addPdfViewerCss() {
  if (added) {
    return
  }
  added = true
  const icons = new URL('pdfjs-images/', document.baseURI).href
  const style = document.createElement('style')
  style.dataset.pdfjsViewer = ''
  style.textContent = css.replace(/url\((["']?)images\//g, `url($1${icons}`)
  document.head.append(style)
}
