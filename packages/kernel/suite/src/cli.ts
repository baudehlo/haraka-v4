#!/usr/bin/env node
import { runCli } from 'haraka/extension'
import { suite } from './extension.ts'

/**
 * The `haraka` CLI with the suite, as the `haraka-suite` bin, or as `haraka` when haraka's own bin hands over to this
 * one; `command` is the name usage texts show.
 */
export function run(command = 'haraka-suite'): void {
  runCli([suite], command)
}

// the CLI entry runs only as its own process, which the coverage run does not measure
/* node:coverage ignore next */
if (import.meta.main) run()
