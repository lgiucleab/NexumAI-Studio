/** Makes a photo small enough to send: at most 1600 px on its long side, as JPEG. */

const SIDE = 1600

/** The base64 of `file` as a JPEG; rejects when the browser can't read it. */
export async function shrink(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file)
  const scale = Math.min(1, SIDE / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(picture.width * scale)
  canvas.height = Math.round(picture.height * scale)
  const paper = canvas.getContext('2d')
  if (!paper) {
    throw new Error('no canvas')
  }
  // JPEG has no see-through: a picture that has would get a black background.
  paper.fillStyle = 'white'
  paper.fillRect(0, 0, canvas.width, canvas.height)
  paper.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}
