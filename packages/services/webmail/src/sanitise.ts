import type { Config, DOMPurify } from 'dompurify'
import { safeDecode } from './format.ts'

/**
 * Hostile-mail rendering (07 §8). The message HTML is sanitised with DOMPurify, then shown in an iframe with
 * `sandbox` (no scripts) whose document carries its own CSP; this module builds that document. Remote content is
 * blocked unless the reader allows it: DOMPurify removes the URLs here, and the frame CSP blocks anything missed.
 */
export interface SanitiseOptions {
  readonly allowRemote: boolean
  /** Resolves a `cid:` reference (RFC 2392) to a URL the frame may load (a `blob:` URL of the part). */
  readonly cid?: (contentId: string) => string | undefined
}

export interface SanitisedMessage {
  /** The complete `srcdoc` for the sandboxed frame. */
  readonly document: string
  /** Remote images, backgrounds and style URLs removed; 0 when `allowRemote`. */
  readonly remoteBlocked: number
  readonly missingCids: readonly string[]
}

/** The sandbox tokens for the message frame. Scripts never run; links open outside it. */
export const FRAME_SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'

const FORBID_TAGS = [
  'audio',
  'base',
  'button',
  'embed',
  'form',
  'frame',
  'frameset',
  'iframe',
  'input',
  'link',
  'meta',
  'object',
  'option',
  'select',
  'source',
  'textarea',
  'track',
  'video',
]

const CONFIG: Config = {
  USE_PROFILES: { html: true },
  WHOLE_DOCUMENT: true,
  FORBID_TAGS,
  FORBID_ATTR: ['srcset', 'ping', 'formaction', 'action'],
  ADD_ATTR: ['target'],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|cid):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
}

/**
 * Everything but `data:` and `blob:` (a resolved `cid:`) is fetched from a server: a remote URL. A pattern for
 * `https://` misses spellings browsers still load (`http:host/x`, `\\host/x`, a relative URL of this origin).
 */
const isRemote = (url: string): boolean => !/^\s*(?:data|blob):/i.test(url)
const CSS_URL = /url\(\s*(?=\S)(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^"'()\s]*))\s*\)/gi
const CSS_IMPORT = /@import\b[^;]*;?/gi

export function frameCsp(allowRemote: boolean): string {
  const img = allowRemote ? 'data: blob: https: http:' : 'data: blob:'
  return `default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'`
}

const FRAME_STYLE =
  'html{color-scheme:light}body{margin:0;padding:16px;font:14px/1.5 system-ui,sans-serif;color:#1d1d1f;background:#fff;' +
  'word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}' +
  'blockquote[type=cite]{margin:0 0 0 .5em;padding-left:.8em;border-left:2px solid #c7c7cc;color:#555}pre{white-space:pre-wrap}'

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

interface Pass {
  opts: SanitiseOptions
  blocked: number
  missing: string[]
}

export type Sanitiser = (html: string, opts: SanitiseOptions) => SanitisedMessage

/** Binds the hooks to one DOMPurify instance: `DOMPurify(window)` in the browser, a jsdom window in tests. */
export function createSanitiser(purify: DOMPurify): Sanitiser {
  let pass: Pass | undefined

  const cleanCss = (css: string, p: Pass): string =>
    css
      .replace(CSS_IMPORT, () => {
        p.blocked += 1
        return ''
      })
      .replace(CSS_URL, (whole, dq?: string, sq?: string, bare?: string) => {
        if (p.opts.allowRemote || !isRemote(dq ?? sq ?? bare ?? '')) return whole
        p.blocked += 1
        return 'none'
      })

  purify.addHook('uponSanitizeElement', (node, data) => {
    if (pass === undefined || data.tagName !== 'style') return
    node.textContent = cleanCss(String(node.textContent), pass)
  })

  purify.addHook('afterSanitizeAttributes', (node) => {
    const p = pass
    if (p === undefined) return
    for (const attr of ['src', 'background', 'poster']) {
      const value = node.getAttribute(attr)
      if (value === null) continue
      if (/^cid:/i.test(value)) {
        const id = safeDecode(value.slice(4)).replace(/^<|>$/g, '')
        const url = p.opts.cid?.(id)
        if (url === undefined) {
          node.removeAttribute(attr)
          p.missing.push(id)
        } else node.setAttribute(attr, url)
      } else if (isRemote(value) && !p.opts.allowRemote) {
        node.removeAttribute(attr)
        node.setAttribute(`data-remote-${attr}`, value)
        p.blocked += 1
      }
    }
    const style = node.getAttribute('style')
    if (style !== null) node.setAttribute('style', cleanCss(style, p))
    if (node.tagName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    } else if (node.hasAttribute('target')) node.removeAttribute('target')
  })

  return (html, opts) => {
    const p: Pass = { opts, blocked: 0, missing: [] }
    pass = p
    let doc: string
    try {
      doc = purify.sanitize(html, CONFIG) as string
    } finally {
      pass = undefined
    }
    // WHOLE_DOCUMENT output always has a head and a body.
    const head = (/<head>([\s\S]*?)<\/head>/i.exec(doc) as RegExpExecArray)[1] as string
    const styles = head.match(/<style[\s\S]*?<\/style>/gi)?.join('') ?? ''
    const body = (/<body[^>]*>([\s\S]*)<\/body>/i.exec(doc) as RegExpExecArray)[1] as string
    return {
      document: frameDocument(`${styles}`, body, opts.allowRemote),
      remoteBlocked: p.blocked,
      missingCids: p.missing,
    }
  }
}

/** A frame document: the CSP meta comes first, so it governs everything after it. */
export function frameDocument(headHtml: string, bodyHtml: string, allowRemote: boolean): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(frameCsp(allowRemote))}">` +
    `<base target="_blank"><style>${FRAME_STYLE}</style>${headHtml}</head><body>${bodyHtml}</body></html>`
  )
}

const COMPOSE_CONFIG: Config = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: [...FORBID_TAGS, 'style', 'script'],
  FORBID_ATTR: ['srcset', 'ping', 'formaction', 'action', 'id', 'class'],
  ALLOWED_URI_REGEXP: CONFIG.ALLOWED_URI_REGEXP,
}

/**
 * The rich-text editor's HTML before it is saved or sent: what the user typed or pasted, without active content,
 * forms, embedded frames or page styling.
 */
export function cleanComposeHtml(purify: DOMPurify, html: string): string {
  return purify.sanitize(html, COMPOSE_CONFIG) as string
}
