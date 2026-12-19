/** Tests for turning a dropped HEIC/HEIF or TIFF into a JPEG before it attaches. */
import { expect, test } from 'vitest'
import { convertForAgent, ConvertError } from './convert'

const TIFF = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]
const PNG = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer

/** A dropped file with these first bytes. */
const file = (name: string, bytes: number[]) => new File([new Uint8Array(bytes)], name)

test('a PNG or a PDF attaches as it is, without converting', async () => {
  const never = async () => {
    throw new Error('converted')
  }
  const png = file('a.png', PNG)
  expect(await convertForAgent(png, never)).toBe(png)
  const doc = file('spec.pdf', [37, 80, 68, 70])
  expect(await convertForAgent(doc, never)).toBe(doc)
})

test('a TIFF becomes a JPEG of the same name', async () => {
  const out = await convertForAgent(file('Scan 1.TIFF', TIFF), async () => JPEG)
  expect(out.name).toBe('Scan 1.jpg')
  expect(out.type).toBe('image/jpeg')
  expect(new Uint8Array(await out.arrayBuffer())).toEqual(new Uint8Array(JPEG))
})

test('a multi-page TIFF and an image that fails to decode are refused with their reason', async () => {
  await expect(
    convertForAgent(file('pages.tif', TIFF), async () => {
      throw new ConvertError('pages')
    })
  ).rejects.toMatchObject({ reason: 'pages' })
  await expect(
    convertForAgent(file('broken.heic', TIFF), async () => {
      throw new Error('decoder')
    })
  ).rejects.toMatchObject({ reason: 'failed' })
})

test('one conversion at a time: the second waits for the first', async () => {
  const order: string[] = []
  let release = () => {}
  const first = convertForAgent(file('one.tif', TIFF), async () => {
    order.push('one start')
    await new Promise<void>((r) => (release = r))
    order.push('one end')
    return JPEG
  })
  const second = convertForAgent(file('two.tif', TIFF), async () => {
    order.push('two start')
    return JPEG
  })
  await new Promise((r) => setTimeout(r, 10))
  release()
  await Promise.all([first, second])
  expect(order).toEqual(['one start', 'one end', 'two start'])
})
