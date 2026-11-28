const line = 'The quick brown fox jumps over the lazy dog. 0123456789 abcdefghijklmnop'

/** a 2 KB-class text message up to 4 KiB, above that multipart with a base64 attachment (05 §1) */
export function makeMessage(bytes: number, id = Math.random().toString(36).slice(2)): Buffer {
  const hdr = [
    'From: Sender <sender@example.net>',
    'To: Rcpt <user@example.com>',
    `Subject: bench ${bytes}`,
    'Date: Sat, 28 Nov 2026 12:00:00 +0000',
    `Message-ID: <${id}@example.net>`,
    'MIME-Version: 1.0',
  ]
  if (bytes <= 4096) {
    hdr.push('Content-Type: text/plain; charset=utf-8', '')
    const body: string[] = []
    let n = hdr.join('\r\n').length
    while (n < bytes) {
      body.push(line)
      n += line.length + 2
    }
    return Buffer.from(`${hdr.join('\r\n')}\r\n${body.join('\r\n')}\r\n`)
  }
  const b = 'BOUNDARY-bench-0001'
  hdr.push(`Content-Type: multipart/mixed; boundary="${b}"`, '')
  const textPart = [`--${b}`, 'Content-Type: text/plain; charset=utf-8', '', 'See attached.', '']
  const raw = Buffer.alloc(Math.floor(bytes * 0.73))
  for (let i = 0; i < raw.length; i++) raw[i] = Math.imul(i, 2654435761) >>> 24
  const b64 = raw.toString('base64').match(/.{1,76}/g) ?? []
  const att = [
    `--${b}`,
    'Content-Type: application/octet-stream; name="data.bin"',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="data.bin"',
    '',
    ...b64,
    `--${b}--`,
    '',
  ]
  return Buffer.from([...hdr, ...textPart, ...att].join('\r\n'))
}
