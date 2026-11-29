/** The header block of a message (up to the blank line), read from the start of a stream and capped. */
export async function readHeaderBlock(stream: ReadableStream<Uint8Array>, max = 256 * 1024): Promise<string> {
  const reader = stream.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      size += value.byteLength
      const text = Buffer.concat(chunks).toString('latin1')
      const end = text.search(/\r?\n\r?\n/)
      if (end >= 0) return text.slice(0, end)
      if (size >= max) return text
    }
    return Buffer.concat(chunks).toString('latin1')
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/** RFC 8689 §5: a `TLS-Required: No` field (case-insensitive, folding allowed). */
export const tlsRequiredNo = (headers: string): boolean =>
  /(^|\n)TLS-Required:[ \t]*(\r?\n[ \t]+)?No[ \t]*(\r?$|\r?\n)/im.test(headers)
