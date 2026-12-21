/** Tests for the installer artwork encoders: 24-bit BMP and the PNG DPI chunk. */
import { crc32 } from 'node:zlib'
import { expect, test } from 'vitest'
import { bmp24, withDpi } from './installer-art'

test('a 2×1 image becomes a bottom-up 24-bit BMP with padded rows', () => {
  // Red then blue, fully opaque.
  const out = bmp24(2, 1, Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 255]))
  expect(out.subarray(0, 2).toString('latin1')).toBe('BM')
  expect(out.readUInt32LE(2)).toBe(out.length)
  expect(out.readUInt32LE(10)).toBe(54)
  expect(out.readInt32LE(18)).toBe(2)
  expect(out.readInt32LE(22)).toBe(1)
  expect(out.readUInt16LE(28)).toBe(24)
  // BGR order, then 2 bytes of padding to a 4-byte row.
  expect([...out.subarray(54)]).toEqual([0, 0, 255, 255, 0, 0, 0, 0])
})

test('rows are written bottom first', () => {
  const white = [255, 255, 255, 255]
  const black = [0, 0, 0, 255]
  const out = bmp24(1, 2, Uint8Array.from([...white, ...black]))
  expect([...out.subarray(54, 57)]).toEqual([0, 0, 0])
  expect([...out.subarray(58, 61)]).toEqual([255, 255, 255])
})

test('withDpi puts a valid pHYs chunk right after IHDR', () => {
  // A minimal PNG: signature, IHDR (13 bytes of data), IEND.
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length)
    head.write(type, 4, 'latin1')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])))
    return Buffer.concat([head, data, crc])
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const png = Buffer.concat([sig, chunk('IHDR', Buffer.alloc(13)), chunk('IEND', Buffer.alloc(0))])
  const out = withDpi(png, 144)
  expect(out.subarray(33 + 4, 33 + 8).toString('latin1')).toBe('pHYs')
  // 144 dpi = 5669 pixels per metre, unit 1 (metre).
  expect(out.readUInt32BE(33 + 8)).toBe(5669)
  expect(out.readUInt32BE(33 + 12)).toBe(5669)
  expect(out[33 + 16]).toBe(1)
  const crc = crc32(out.subarray(33 + 4, 33 + 17))
  expect(out.readUInt32BE(33 + 17)).toBe(crc)
  expect(out.length).toBe(png.length + 21)
})
