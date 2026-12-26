/**
 * Vite config for the Tauri webview: React + Tailwind plugins, lightningcss for
 * CSS, a fixed dev port that Tauri expects, and Vitest settings.
 */
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import process from 'node:process'
import { resolve } from 'node:path'
import browserslist from 'browserslist'
import { browserslistToTargets, Features } from 'lightningcss'
import {
  createPierreDiffsShikiStubPlugin,
  createPierreHighlightsCoreAliasPlugin
} from './config/pierre-plugins'
import { createPdfjsViewerAssetsPlugin } from './config/pdfjs-assets'

const host = process.env.TAURI_DEV_HOST

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
      // The ligatures addon's ES module imports node:diagnostics_channel, which a webview lacks;
      // its browser build doesn't (as Orca pins it).
      '@xterm/addon-ligatures': resolve(
        import.meta.dirname,
        'node_modules/@xterm/addon-ligatures/lib/addon-ligatures.js'
      )
    }
  },
  plugins: [
    react(),
    tailwindcss(),
    createPierreHighlightsCoreAliasPlugin(),
    createPierreDiffsShikiStubPlugin(),
    createPdfjsViewerAssetsPlugin()
  ],
  // Tree-sitter isn't reachable from the app's imports until go-to-definition lands (spec §5.5), so
  // the dev server would find it late and reload the page; prebundle it from the start.
  // pdf.js and the image converter's decoders likewise: found late, they would reload the page.
  optimizeDeps: {
    include: [
      '@vscode/tree-sitter-wasm',
      'monaco-vim',
      'pdfjs-dist',
      'pdfjs-dist/web/pdf_viewer.mjs',
      'utif2',
      'heic-to/csp'
    ]
  },
  // Keep Rust compiler errors visible in the terminal.
  clearScreen: false,
  // CSS goes through lightningcss (as Orca's renderer does), lowered for the oldest
  // webviews in package.json's browserslist. Lowering :dir() to :lang() would break
  // direction set by markup, so that feature stays as written.
  css: {
    transformer: 'lightningcss',
    lightningcss: {
      targets: browserslistToTargets(browserslist()),
      exclude: Features.DirSelector
    }
  },
  // Logos stay real files (not data: URLs) so <img src> names them.
  build: {
    cssMinify: 'lightningcss',
    assetsInlineLimit: (file) => (file.endsWith('.svg') ? false : undefined)
  },
  server: {
    // Tauri's devUrl points at this port; fail instead of silently moving.
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    // The Rust side is rebuilt by Tauri, not by Vite.
    watch: { ignored: ['**/src-tauri/**'] }
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    // Components need a DOM; the plain-logic tests run in it just as well.
    environment: 'happy-dom',
    // CI's machines are several times slower than a laptop.
    testTimeout: 20_000,
    setupFiles: ['src/test/setup.ts']
  }
})
