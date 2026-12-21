/**
 * Renders the installer artwork from its SVG sources: the macOS DMG background (PNG at 2×, marked
 * 144 dpi so Finder shows it at 660 × 400) and the Windows installer images (24-bit BMP, which NSIS
 * and WiX need). Run with `bun run art:installer` after editing an SVG; the outputs are committed.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'

/** One image to render: SVG source, output, CSS size and pixel scale. */
type Job = { svg: string; out: string; width: number; height: number; scale: number }

const ROOT = join(import.meta.dirname, '..', 'src-tauri')
const JOBS: Job[] = [
  {
    svg: 'macos/dmg-background.svg',
    out: 'macos/dmg-background.png',
    width: 660,
    height: 400,
    scale: 2
  },
  {
    svg: 'windows/nsis-header.svg',
    out: 'windows/nsis-header.bmp',
    width: 150,
    height: 57,
    scale: 1
  },
  {
    svg: 'windows/wix-banner.svg',
    out: 'windows/wix-banner.bmp',
    width: 493,
    height: 58,
    scale: 1
  },
  {
    svg: 'windows/wix-dialog.svg',
    out: 'windows/wix-dialog.bmp',
    width: 493,
    height: 312,
    scale: 1
  }
]

/** RGBA pixels (top row first) as an uncompressed, bottom-up 24-bit BMP; alpha is dropped. */
export function bmp24(width: number, height: number, rgba: Uint8Array): Buffer {
  // Each row is padded to a multiple of 4 bytes.
  const row = Math.ceil((width * 3) / 4) * 4
  const out = Buffer.alloc(54 + row * height)
  out.write('BM', 0, 'latin1')
  out.writeUInt32LE(out.length, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18)
  out.writeInt32LE(height, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(row * height, 34)
  // 72 dpi in pixels per metre.
  out.writeInt32LE(2835, 38)
  out.writeInt32LE(2835, 42)
  for (let y = 0; y < height; y++) {
    const at = 54 + (height - 1 - y) * row
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      out[at + x * 3] = rgba[i + 2]
      out[at + x * 3 + 1] = rgba[i + 1]
      out[at + x * 3 + 2] = rgba[i]
    }
  }
  return out
}

/** The PNG with a pHYs chunk after IHDR saying `dpi`, so macOS sizes a 2× image in points. */
export function withDpi(png: Buffer, dpi: number): Buffer {
  const ppm = Math.round(dpi / 0.0254)
  const body = Buffer.alloc(13)
  body.write('pHYs', 0, 'latin1')
  body.writeUInt32BE(ppm, 4)
  body.writeUInt32BE(ppm, 8)
  body[12] = 1
  const chunk = Buffer.alloc(21)
  chunk.writeUInt32BE(9, 0)
  body.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(body), 17)
  // Signature (8) + IHDR chunk (4 length + 4 type + 13 data + 4 CRC) = 33.
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)])
}

/** Renders every job in Chromium (Playwright), with Geist loaded so the text matches the app. */
async function main(): Promise<void> {
  const { chromium } = await import('@playwright/test')
  const font = readFileSync(
    join(
      import.meta.dirname,
      '..',
      'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'
    )
  ).toString('base64')
  const browser = await chromium.launch()
  for (const job of JOBS) {
    const page = await browser.newPage({
      viewport: { width: job.width, height: job.height },
      deviceScaleFactor: job.scale
    })
    const svg = readFileSync(join(ROOT, job.svg), 'utf8')
    await page.setContent(
      `<style>@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${font}) format('woff2')}` +
        `html,body{margin:0}svg{display:block}</style>${svg}`
    )
    await page.evaluate(() => document.fonts.ready)
    const png = await page.screenshot({ type: 'png' })
    if (job.out.endsWith('.png')) {
      writeFileSync(join(ROOT, job.out), job.scale > 1 ? withDpi(png, 72 * job.scale) : png)
    } else {
      // Decode the screenshot in the page to get its pixels.
      const rgba = await page.evaluate(async (b64) => {
        const img = new Image()
        img.src = `data:image/png;base64,${b64}`
        await img.decode()
        const c = document.createElement('canvas')
        c.width = img.width
        c.height = img.height
        const g = c.getContext('2d')!
        g.drawImage(img, 0, 0)
        return Array.from(g.getImageData(0, 0, c.width, c.height).data)
      }, png.toString('base64'))
      writeFileSync(join(ROOT, job.out), bmp24(job.width, job.height, Uint8Array.from(rgba)))
    }
    await page.close()
    console.log(`wrote ${job.out}`)
  }
  await browser.close()
}

if (import.meta.main) {
  await main()
}
