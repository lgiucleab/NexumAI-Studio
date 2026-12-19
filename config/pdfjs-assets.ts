/**
 * Serves (dev) and copies (build) pdf.js's cMaps, standard fonts and wasm, so PDFs with CJK text or
 * unembedded fonts draw from files inside the app rather than a CDN.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { createReadStream, cpSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'

/** Served folder -> its source inside pdfjs-dist. `pdfjs-images` holds the viewer CSS's icons. */
export const PDFJS_VIEWER_ASSET_DIRS = {
  cmaps: 'cmaps',
  standard_fonts: 'standard_fonts',
  wasm: 'wasm',
  'pdfjs-images': 'web/images'
} as const

/** Types a browser needs to use a file (an icon sent as octet-stream doesn't draw). */
const CONTENT_TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.png': 'image/png'
}

/** Whether `value` is one of the asset folders. */
function isAssetDirectory(
  value: string | undefined
): value is keyof typeof PDFJS_VIEWER_ASSET_DIRS {
  return value !== undefined && Object.hasOwn(PDFJS_VIEWER_ASSET_DIRS, value)
}

/** The installed pdfjs-dist folder. */
function pdfjsRoot(): string {
  return dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
}

/** The file a dev request names inside an asset folder, or undefined (never outside it). */
function assetPath(root: string, pathname: string): string | undefined {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return undefined
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return undefined
  }
  const parts = decoded.split('/').filter(Boolean)
  const directory = parts[0]
  if (parts.length < 2 || !isAssetDirectory(directory)) {
    return undefined
  }
  if (parts.some((part) => part === '.' || part === '..' || part.includes('\\'))) {
    return undefined
  }
  const base = resolve(root, PDFJS_VIEWER_ASSET_DIRS[directory])
  const candidate = resolve(base, ...parts.slice(1))
  const withinBase = relative(base, candidate)
  if (withinBase.length === 0 || withinBase.startsWith('..') || isAbsolute(withinBase)) {
    return undefined
  }
  return candidate
}

/** Copies the asset folders next to the built app. */
function copyAssets(root: string, outputDir: string): void {
  for (const [directory, from] of Object.entries(PDFJS_VIEWER_ASSET_DIRS)) {
    const source = join(root, from)
    if (!existsSync(source)) {
      throw new Error(`[pdfjs-viewer-assets] missing ${source}`)
    }
    cpSync(source, join(outputDir, directory), {
      recursive: true,
      // Every Tauri webview supports WebAssembly; skip JS fallback bundles.
      filter: (src) => !src.endsWith('_nowasm_fallback.js')
    })
  }
}

/** The Vite plugin; `root` is the installed pdfjs-dist. */
export function createPdfjsViewerAssetsPlugin(root = pdfjsRoot()): Plugin {
  return {
    name: 'nexum-pdfjs-viewer-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        let pathname: string
        try {
          pathname = new URL(request.url ?? '/', 'http://localhost').pathname
        } catch {
          next()
          return
        }
        const filePath = assetPath(root, pathname)
        if (!filePath || (request.method !== 'GET' && request.method !== 'HEAD')) {
          next()
          return
        }
        let size: number
        try {
          size = statSync(filePath).size
        } catch {
          next()
          return
        }
        if (response.destroyed) {
          return
        }
        response.statusCode = 200
        response.setHeader('Content-Length', size)
        response.setHeader(
          'Content-Type',
          CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream'
        )
        if (request.method === 'HEAD') {
          response.end()
          return
        }
        const stream = createReadStream(filePath)
        const stopReading = (): void => {
          stream.destroy()
        }
        response.once('close', stopReading)
        response.once('error', stopReading)
        stream.once('close', () => {
          response.off('close', stopReading)
          response.off('error', stopReading)
        })
        stream.once('error', () => response.destroy())
        stream.pipe(response)
      })
    },
    writeBundle(options) {
      if (!options.dir) {
        throw new Error('[pdfjs-viewer-assets] output directory is required')
      }
      mkdirSync(options.dir, { recursive: true })
      copyAssets(root, options.dir)
    }
  }
}
