/// <reference path="../types/jsdom.d.ts" />
import type { Sanitiser } from '@haraka/webmail/sanitise'
import type { ArchivedBody } from './archive.ts'
import { html, obscure, textHtml } from './archive-render.ts'

let sanitiser: Promise<Sanitiser> | undefined

/**
 * The webmail's sanitiser on a jsdom window, loaded on the first HTML post (jsdom is large; most list mail is text).
 * Its hooks obscure addresses in every text node and attribute (`mailto:` links included).
 */
async function load(): Promise<Sanitiser> {
  const [{ JSDOM }, { default: createPurify }, { createSanitiser }] = await Promise.all([
    import('jsdom'),
    import('dompurify'),
    import('@haraka/webmail/sanitise'),
  ])
  const purify = createPurify(new JSDOM('').window as unknown as Parameters<typeof createPurify>[0])
  purify.addHook('uponSanitizeAttribute', (_node, data) => {
    data.attrValue = obscure(data.attrValue)
  })
  purify.addHook('beforeSanitizeElements', (node) => {
    if (node.nodeType === 3) node.textContent = obscure(node.textContent ?? '')
  })
  return createSanitiser(purify)
}

/** The webmail's frame sandbox less `allow-same-origin`: the archive resolves no `cid:` parts through blob URLs. */
const SANDBOX = 'allow-popups allow-popups-to-escape-sandbox'

/**
 * A message body: text parts inline, HTML parts sanitised into a sandboxed frame document with its own CSP (no
 * scripts, no remote images), as the webmail shows them.
 */
export async function bodyHtml(body: ArchivedBody): Promise<string> {
  let out = ''
  for (const part of body.parts) {
    if (part.type === 'text') out += textHtml(part.text)
    else {
      sanitiser ??= load()
      const { document } = (await sanitiser)(part.text, { allowRemote: false })
      out += `<iframe class="html" sandbox="${SANDBOX}" title="Message" srcdoc="${html(document)}"></iframe>`
    }
    if (part.truncated) out += '<p class="muted">This part is cut short here; the month’s mbox has all of it.</p>'
  }
  if (body.attachments.length)
    out += `<ul class="files">${body.attachments
      .map((a) => `<li>${html(obscure(a.name ?? 'unnamed'))} (${html(a.type)}, ${Math.ceil(a.size / 1024)} KB)</li>`)
      .join('')}</ul>`
  return out
}
