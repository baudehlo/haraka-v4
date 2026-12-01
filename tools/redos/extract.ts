import { readFileSync } from 'node:fs'

/** A regular expression literal in a source file. */
export interface RegexLiteral {
  readonly file: string
  readonly line: number
  readonly source: string
  readonly flags: string
}

/** After these keywords a `/` starts a regular expression; after any other word it divides. */
const KEYWORDS = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
])

const isWord = (c: string) => /[\w$]/.test(c)

/**
 * The regular expression literals in TypeScript or JavaScript source. A small tokenizer: it skips comments, strings
 * and template text (with `${}` nesting) and decides `/` by the previous token. A `/` after `)` or `}` is read as
 * division, so a regex literal that starts a statement after a block, or follows `if (…)`, is missed.
 */
export function regexLiterals(code: string, file = ''): RegexLiteral[] {
  const out: RegexLiteral[] = []
  /** Brace depth of each open `${` (the template resumes when its `}` closes). */
  const templates: number[] = []
  let depth = 0
  let prev = ''
  let line = 1
  let i = code.startsWith('#!') ? code.indexOf('\n') : 0
  const n = code.length

  const template = () => {
    // at the character after a backquote or a closing `}` of a substitution
    for (; i < n; i++) {
      const c = code[i] as string
      if (c === '\n') line++
      if (c === '\\') i++
      else if (c === '`') {
        i++
        prev = 'x'
        return
      } else if (c === '$' && code[i + 1] === '{') {
        i += 2
        templates.push(depth)
        prev = '('
        return
      }
    }
  }

  while (i < n) {
    const c = code[i] as string
    if (c === '\n') {
      line++
      i++
    } else if (c === ' ' || c === '\t' || c === '\r') i++
    else if (c === '/' && code[i + 1] === '/') {
      const end = code.indexOf('\n', i)
      i = end < 0 ? n : end
    } else if (c === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2)
      const stop = end < 0 ? n : end + 2
      for (let j = i; j < stop; j++) if (code[j] === '\n') line++
      i = stop
    } else if (c === '"' || c === "'") {
      for (i++; i < n && code[i] !== c; i++) if (code[i] === '\\') i++
      i++
      prev = 'x'
    } else if (c === '`') {
      i++
      template()
    } else if (c === '/') {
      const regexStart = prev === '' || (!isWord(prev.at(-1) as string) && !')]}'.includes(prev)) || KEYWORDS.has(prev)
      if (!regexStart) {
        i++
        prev = '/'
        continue
      }
      let j = i + 1
      let inClass = false
      for (; j < n; j++) {
        const d = code[j]
        if (d === '\\') j++
        else if (d === '[') inClass = true
        else if (d === ']') inClass = false
        else if (d === '/' && !inClass) break
        else if (d === '\n') break
      }
      const source = code.slice(i + 1, j)
      let k = j + 1
      while (k < n && /[a-z]/.test(code[k] as string)) k++
      out.push({ file, line, source, flags: code.slice(j + 1, k) })
      i = k
      prev = 'x'
    } else if (isWord(c)) {
      let j = i
      while (j < n && isWord(code[j] as string)) j++
      prev = code.slice(i, j)
      i = j
    } else {
      if (c === '{') depth++
      else if (c === '}') {
        if (templates.length && templates.at(-1) === depth) {
          templates.pop()
          i++
          template()
          continue
        }
        depth--
      }
      prev = c
      i++
    }
  }
  return out
}

export const fileRegexLiterals = (file: string): RegexLiteral[] => regexLiterals(readFileSync(file, 'utf8'), file)
