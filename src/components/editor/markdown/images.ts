/**
 * Where a Markdown image comes from, for the Markdown view (spec step 2.10): a path inside the
 * project, read through the backend. Remote images are never fetched (privacy; the CSP blocks
 * them too) and show their alt text instead.
 */

/**
 * The project-relative path of image `src` in the Markdown file at `filePath` (both `/`-separated
 * and relative to the project), or null when it is remote, a URL of any other kind, or would
 * leave the project. A leading `/` means the project's root, as on GitHub.
 */
export function imagePath(filePath: string, src: string): string | null {
  // Any scheme (http:, file:, data:...) or a protocol-relative URL: not a project file.
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) {
    return null
  }
  let decoded: string
  try {
    decoded = decodeURI(src.split(/[?#]/)[0])
  } catch {
    return null
  }
  const base = decoded.startsWith('/') ? [] : filePath.split('/').slice(0, -1)
  const parts = [...base]
  for (const part of decoded.split('/')) {
    if (part === '..') {
      if (!parts.length) {
        return null
      }
      parts.pop()
    } else if (part && part !== '.') {
      parts.push(part)
    }
  }
  return parts.length ? parts.join('/') : null
}

/** The MIME type the webview needs to show an image's bytes, by extension. */
export function imageType(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  const types: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    svg: 'image/svg+xml',
    ico: 'image/x-icon'
  }
  return types[ext] ?? `image/${ext}`
}
