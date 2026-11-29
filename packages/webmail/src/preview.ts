/** Attachments the reader shows inline. Raster images only (an SVG can carry script); PDF opens in the browser's viewer. */
const IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])

export const PREVIEW_MAX_BYTES = 10 * 1024 * 1024

export function previewKind(type: string, size: number): 'image' | 'pdf' | null {
  const t = type.toLowerCase().split(';')[0]?.trim() ?? ''
  if (size > PREVIEW_MAX_BYTES) return null
  if (IMAGES.has(t)) return 'image'
  if (t === 'application/pdf') return 'pdf'
  return null
}
