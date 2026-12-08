#!/usr/bin/env node
import { runCli } from 'haraka/extension'
import { suite } from './extension.ts'

/** The `haraka` CLI with the suite (`haraka`'s own bin hands over to this one when haraka-suite is installed). */
export function run(): void {
  runCli([suite])
}

// the CLI entry runs only as its own process, which the coverage run does not measure
/* node:coverage ignore next */
if (import.meta.main) run()
