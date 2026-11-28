import { TextDecoder } from 'node:util'

const decoders = new Map<string, TextDecoder | null>()

function decoderFor(charset: string): TextDecoder | null {
  const label = charset.trim().toLowerCase()
  let d = decoders.get(label)
  if (d === undefined) {
    try {
      d = new TextDecoder(label === 'us-ascii' || label === 'ascii' ? 'windows-1252' : label)
    } catch {
      d = null
    }
    decoders.set(label, d)
  }
  return d
}

export function knownCharset(charset: string): boolean {
  return decoderFor(charset) !== null
}

/** Decodes text in a MIME charset; an unknown charset is read as UTF-8 with replacement characters. */
export function decodeCharset(bytes: Uint8Array, charset: string): string {
  return (decoderFor(charset) ?? (decoderFor('utf-8') as TextDecoder)).decode(bytes)
}
