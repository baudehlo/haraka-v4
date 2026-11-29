import DOMPurify from 'dompurify'
import type { JSX } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import { htmlToText } from '../src/format.ts'
import { cleanComposeHtml } from '../src/sanitise.ts'

const TOOLS: readonly (readonly [command: string, label: string, text: string, arg?: string])[] = [
  ['bold', 'Bold (Ctrl+B)', 'B'],
  ['italic', 'Italic (Ctrl+I)', 'I'],
  ['underline', 'Underline (Ctrl+U)', 'U'],
  ['insertUnorderedList', 'Bulleted list', '•'],
  ['insertOrderedList', 'Numbered list', '1.'],
  ['formatBlock', 'Quote', '❝', 'blockquote'],
  ['createLink', 'Link', '🔗'],
  ['removeFormat', 'Clear formatting', '⌫'],
]

/**
 * A contenteditable rich-text field. The DOM is the editing state; each change is sanitised and reported as HTML and
 * its text form, which go out as the text/html and text/plain parts.
 */
export function RichEditor({
  initial,
  onChange,
}: {
  initial: string
  onChange: (html: string, text: string) => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current !== null) ref.current.innerHTML = cleanComposeHtml(DOMPurify, initial)
  }, [])
  const changed = (): void => {
    const el = ref.current
    if (el === null) return
    const html = cleanComposeHtml(DOMPurify, el.innerHTML)
    onChange(html, htmlToText(html))
  }
  const run = (command: string, arg?: string): void => {
    if (command === 'createLink') {
      const url = window.prompt('Link address')?.trim()
      if (!url || !/^(https?:|mailto:)/i.test(url)) return
      document.execCommand('createLink', false, url)
    } else document.execCommand(command, false, arg)
    ref.current?.focus()
    changed()
  }
  return (
    <div class="rich">
      <div class="rich-tools" role="toolbar" aria-label="Formatting">
        {TOOLS.map(([command, label, text, arg]) => (
          <button
            key={command}
            type="button"
            class="icon-btn"
            title={label}
            aria-label={label}
            onMouseDown={(e) => {
              // Keep the selection in the editor.
              e.preventDefault()
              run(command, arg)
            }}
          >
            {text}
          </button>
        ))}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a rich-text field needs contenteditable; a textarea holds plain text only */}
      <div
        ref={ref}
        class="rich-body compose-body"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Message"
        tabIndex={0}
        onInput={changed}
      />
    </div>
  )
}
