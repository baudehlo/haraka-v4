import { defineCheck } from '@haraka/core'
export const c = defineCheck({
  name: 'c',
  phase: 'rcpt',
  needs: [],
  // @ts-expect-error unknown finding value
  defaults: { 'mfrom=bogus': 'reject' },
  run() {
    return { mfrom: 'fail' as 'pass' | 'fail' }
  },
})
