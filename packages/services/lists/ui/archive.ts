import { createSanitiser } from '@haraka/webmail/sanitise'
import DOMPurify from 'dompurify'
import { obscure } from '../src/archive-render.ts'

/** The webmail's frame sandbox less `allow-same-origin`: the archive resolves no `cid:` parts through blob URLs. */
const SANDBOX = 'allow-popups allow-popups-to-escape-sandbox'

const purify = DOMPurify(window)
// The server shortened the addresses in the source; these catch the ones the HTML parser decodes from entities.
purify.addHook('uponSanitizeAttribute', (_node, data) => {
  data.attrValue = obscure(data.attrValue)
})
purify.addHook('beforeSanitizeElements', (node) => {
  if (node.nodeType === Node.TEXT_NODE) node.textContent = obscure(node.textContent ?? '')
})
const sanitise = createSanitiser(purify)

for (const post of document.querySelectorAll<HTMLElement>('div.post[data-html]')) {
  const frame = document.createElement('iframe')
  frame.className = 'html'
  frame.setAttribute('sandbox', SANDBOX)
  frame.title = 'Message'
  frame.srcdoc = sanitise(post.dataset.html ?? '', { allowRemote: false }).document
  post.replaceChildren(frame)
}
