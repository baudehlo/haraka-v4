import { parse as parseYaml } from 'yaml'

import type { ConfigFormat, ConfigIssue } from './snapshot.ts'

const SECTION = /^\s*\[([^\]]*)\]\s*$/
const PARAM = /^\s*([\w@:._+\-/[\]]+)\s*(?:=\s*(.*?)\s*)?$/
const COMMENT = /^\s*[;#]/
const CONTINUATION = /\\[ \t]*$/
/** `[policy]` keys are `finding=value` (00 §9.2): `mfrom=fail = reject 550 5.7.23`. */
const POLICY_RULE = /^\s*([\w@:._+\-/]+=[^\s=]+)\s+=\s*(.*?)\s*$/
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype'])

export interface ParseResult {
  readonly value: unknown
  readonly issues: readonly ConfigIssue[]
}

/**
 * haraka-config's ini dialect: `[section]`, `key = value`, `key[] = v` appends, `\` continues a line, keys before
 * the first section go to `main`. Values stay strings: the schema coerces them (a bare `key` is `undefined`).
 */
export function parseIni(file: string, text: string): ParseResult {
  const result: Record<string, Record<string, unknown>> = { main: {} }
  const issues: ConfigIssue[] = []
  let section = result.main as Record<string, unknown>
  let sectionName = 'main'
  let pre = ''
  for (const [i, raw] of text.split(/\r\n|\r|\n/).entries()) {
    if (COMMENT.test(raw) || raw.trim() === '') continue
    const head = SECTION.exec(raw)
    if (head) {
      sectionName = (head[1] as string).trim()
      if (UNSAFE.has(sectionName)) {
        issues.push({ file, path: [sectionName], line: i + 1, message: 'unsafe section name ignored' })
        section = {}
        continue
      }
      section = result[sectionName] ?? {}
      result[sectionName] = section
      continue
    }
    if (CONTINUATION.test(raw)) {
      pre += raw.replace(CONTINUATION, '')
      continue
    }
    const line = `${pre}${raw}`
    pre = ''
    const m = (sectionName === 'policy' ? POLICY_RULE.exec(line) : null) ?? PARAM.exec(line)
    if (!m) {
      issues.push({ file, path: [sectionName], line: i + 1, message: `invalid line: ${line.trim()}` })
      continue
    }
    const key = m[1] as string
    const isArray = key.endsWith('[]')
    const base = isArray ? key.slice(0, -2) : key
    if (UNSAFE.has(base)) {
      issues.push({ file, path: [sectionName, base], line: i + 1, message: 'unsafe key ignored' })
      continue
    }
    if (!isArray) {
      section[base] = m[2]
      continue
    }
    const list = Array.isArray(section[base]) ? (section[base] as unknown[]) : []
    list.push(m[2])
    section[base] = list
  }
  return { value: result, issues }
}

/** One entry per line; `#` and `;` lines and blank lines are skipped (haraka-config `list`). */
export const parseList = (text: string): string[] =>
  text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !COMMENT.test(l))

export function formatOf(file: string): ConfigFormat {
  if (file.endsWith('.ini')) return 'ini'
  if (file.endsWith('.json')) return 'json'
  if (file.endsWith('.yaml') || file.endsWith('.yml')) return 'yaml'
  return 'value'
}

export function parse(file: string, format: ConfigFormat, bytes: Buffer): ParseResult {
  if (format === 'binary') return { value: bytes, issues: [] }
  const text = bytes.toString('utf8')
  if (format === 'ini') return parseIni(file, text)
  if (format === 'list') return { value: parseList(text), issues: [] }
  if (format === 'value') return { value: parseList(text)[0] ?? null, issues: [] }
  try {
    return { value: format === 'json' ? JSON.parse(text) : (parseYaml(text) ?? {}), issues: [] }
  } catch (err) {
    return { value: undefined, issues: [{ file, path: [], message: (err as Error).message }] }
  }
}
