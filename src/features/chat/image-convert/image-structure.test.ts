/**
 * Tests for the HEIC/HEIF and TIFF checks made before any decoder runs, and format sniffing.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { describe, expect, it } from 'vitest'
import {
  heicImageProperties,
  isoMediaBoxesComplete,
  tiffFirstPage,
  convertibleKind
} from './image-structure'

/** An ISO-BMFF box of `type` around `payload`; `declared` overrides its size field. */
function box(type: string, payload: Uint8Array = new Uint8Array(), declared?: number): Uint8Array {
  const out = new Uint8Array(8 + payload.length)
  new DataView(out.buffer).setUint32(0, declared ?? out.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(payload, 8)
  return out
}

/** The parts as one byte array. */
const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((part) => [...part]))

/** Big-endian 16- or 32-bit values as bytes. */
function words(...values: [number, 2 | 4][]): Uint8Array {
  return join(
    ...values.map(([value, size]) => {
      const out = new Uint8Array(size)
      new DataView(out.buffer)[size === 2 ? 'setUint16' : 'setUint32'](0, value)
      return out
    })
  )
}

/** A DataView over `bytes`. */
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/** A minimal HEIC with an image size and an nclx colour property. */
function heic(colourPrimaries: number, width = 4032, height = 3024): Uint8Array {
  const ispe = box('ispe', words([0, 4], [width, 4], [height, 4]))
  const colr = box('colr', join(new TextEncoder().encode('nclx'), words([colourPrimaries, 2])))
  const meta = box('meta', join(words([0, 4]), box('iprp', box('ipco', join(ispe, colr)))))
  return join(
    box('ftyp', new TextEncoder().encode('heicmif1')),
    meta,
    box('mdat', new Uint8Array(64))
  )
}

describe('agent image container structure', () => {
  it('reads the size and Display P3 colour of a HEIC, and refuses a truncated one', () => {
    expect(heicImageProperties(view(heic(12)))).toEqual({ pixels: 4032 * 3024, displayP3: true })
    expect(heicImageProperties(view(heic(1)))?.displayP3).toBe(false)
    const whole = heic(12)
    expect(isoMediaBoxesComplete(view(whole))).toBe(true)
    expect(isoMediaBoxesComplete(view(whole.subarray(0, -20)))).toBe(false)
  })

  it('reads a TIFF first page and refuses a directory that claims more data than the file', () => {
    // Big-endian header, first directory at 8 with one entry, then the next directory's offset.
    const tiff = (entry: Uint8Array, next: number) =>
      join(new TextEncoder().encode('MM'), words([42, 2], [8, 4], [1, 2]), entry, words([next, 4]))
    const compression = words([259, 2], [3, 2], [1, 4], [5 << 16, 4])
    expect(tiffFirstPage(view(tiff(compression, 0)))).toEqual({
      compression: 5,
      severalPages: false
    })
    expect(tiffFirstPage(view(tiff(compression, 26)))?.severalPages).toBe(true)
    // 100 million LONG strip offsets stored at offset 8: far past the end of a 26-byte file.
    const huge = words([273, 2], [4, 2], [100_000_000, 4], [8, 4])
    expect(tiffFirstPage(view(tiff(huge, 0)))).toBeNull()
  })
})

describe('convertible image kinds', () => {
  it('sniffs HEIC, HEIF and TIFF by content, and nothing a browser already reads', () => {
    expect(convertibleKind(heic(1))).toBe('heic')
    expect(convertibleKind(join(box('ftyp', new TextEncoder().encode('mif1heic'))))).toBe('heif')
    expect(convertibleKind(new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]))).toBe('tiff')
    expect(convertibleKind(new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8]))).toBe('tiff')
    expect(convertibleKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBeNull()
    // AVIF shares HEIF's container, and the webview draws it.
    expect(convertibleKind(join(box('ftyp', new TextEncoder().encode('avifmif1'))))).toBeNull()
  })
})
