import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  classify,
  parseDuration,
  parseSchedule,
  permanentStatus,
  planRetry,
} from '../src/index.ts'

const reply = (code: number, enhanced: string | undefined, text: string) =>
  ({ code, ...(enhanced && { enhanced }), lines: [text] }) as never

describe('classify', () => {
  it('reads the class from the reply', () => {
    assert.equal(classify(reply(550, '5.1.1', 'no such user')), 'permanent')
    assert.equal(classify(reply(450, '4.2.0', 'Greylisted, see http://postgrey')), 'greylist')
    assert.equal(classify(reply(451, '4.7.1', 'Please try again in 300 seconds')), 'greylist')
    assert.equal(classify(reply(421, '4.7.0', 'Too many connections')), 'throttle')
    assert.equal(classify(reply(451, '4.7.28', 'rate')), 'throttle')
    assert.equal(classify(reply(452, '4.5.3', 'Too many recipients')), 'throttle')
    assert.equal(classify(reply(451, '4.4.3', 'DNS')), 'dns')
    assert.equal(classify(reply(421, '4.4.1', 'connect failed')), 'throttle')
    assert.equal(classify(reply(451, '4.4.1', 'connect failed')), 'connection')
    assert.equal(classify(reply(451, '4.4.2', 'timeout')), 'timeout')
    assert.equal(classify(reply(451, '4.7.10', 'tls')), 'tls')
    assert.equal(classify(reply(451, '4.5.0', 'protocol')), 'protocol')
    assert.equal(classify(reply(451, undefined, 'local error')), 'transient')
  })

  it('takes operator rules', () => {
    assert.equal(classify(reply(451, '4.3.0', 'over quota'), [{ class: 'permanent', text: /quota/ }]), 'permanent')
  })
})

describe('planRetry', () => {
  const base = { scheduleMs: [60_000, 300_000], queuedAt: 0, maxAgeMs: 3_600_000, now: 1000, random: () => 0.5 }

  it('takes the schedule delay for the attempt', () => {
    assert.equal(planRetry({ ...base, attempt: 1, cls: 'transient' }).nextAttemptAt, 61_000)
    assert.equal(planRetry({ ...base, attempt: 2, cls: 'connection' }).nextAttemptAt, 301_000)
  })

  it('jitters by up to 10%', () => {
    assert.equal(planRetry({ ...base, attempt: 1, cls: 'transient', random: () => 0 }).nextAttemptAt, 55_000)
    assert.equal(planRetry({ ...base, attempt: 1, cls: 'transient', random: () => 1 }).nextAttemptAt, 67_000)
  })

  it('waits at least the class minimum', () => {
    assert.equal(planRetry({ ...base, attempt: 1, cls: 'greylist' }).nextAttemptAt, 301_000)
    assert.equal(planRetry({ ...base, attempt: 1, cls: 'throttle' }).nextAttemptAt, 601_000)
  })

  it('gives up past the schedule or the maximum age', () => {
    assert.equal(planRetry({ ...base, attempt: 3, cls: 'transient' }).nextAttemptAt, null)
    assert.equal(planRetry({ ...base, attempt: 1, cls: 'transient', maxAgeMs: 30_000 }).nextAttemptAt, null)
    assert.equal(planRetry({ ...base, attempt: 1, cls: 'transient', random: undefined }).nextAttemptAt !== null, true)
  })
})

describe('schedule parsing', () => {
  it('parses durations', () => {
    assert.equal(parseDuration('250ms'), 250)
    assert.equal(parseDuration('30'), 30_000)
    assert.equal(parseDuration('5m'), 300_000)
    assert.equal(parseDuration('2h'), 7_200_000)
    assert.equal(parseDuration('1d'), 86_400_000)
    assert.ok(Number.isNaN(parseDuration('soon')))
  })

  it('expands repeats', () => {
    assert.deepEqual(parseSchedule(['1m', '5m*2', ' 1h '], parseDuration), [60_000, 300_000, 300_000, 3_600_000])
    assert.throws(() => parseSchedule(['1m*0'], parseDuration), /bad retry schedule/)
    assert.throws(() => parseSchedule(['later'], parseDuration), /bad retry schedule/)
  })

  it('turns a temporary status into a permanent one for a failure DSN', () => {
    assert.equal(permanentStatus('4.4.1', '5.0.0'), '5.4.1')
    assert.equal(permanentStatus('5.1.1', '5.0.0'), '5.1.1')
    assert.equal(permanentStatus(undefined, '5.0.0'), '5.0.0')
  })
})
