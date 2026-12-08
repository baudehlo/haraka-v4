import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import { signedProfile } from '@haraka/autoconfig'
import { extension, generateCertKey, OID, oid, sequence } from '@haraka/onboard'
import { repo, target, tailnet, verifyProfile, writeConfig } from '../examples/clients/lib.ts'
import { testChain } from '../packages/services/autoconfig/test/support/chain.ts'

const run = promisify(execFile)
const NET = { host: 'mac.example.ts.net', addrs: '100.64.7.8,fd7a:115c:a1e0::7:8' }

/** Under the repository, as `dev:clients` writes it: the config's plugins resolve from the workspace's node_modules. */
function tmp(t: { after: (fn: () => void) => void }): string {
  fs.mkdirSync(path.join(repo, '.work'), { recursive: true })
  const dir = fs.mkdtempSync(path.join(repo, '.work', 'test-examples-clients-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('tailnet: the environment wins over local.env', (t) => {
  const file = path.join(tmp(t), 'local.env')
  fs.writeFileSync(file, 'HARAKA_CLIENTS_HOST=file.example.ts.net\nHARAKA_CLIENTS_ADDRS=100.64.0.9\n')
  assert.deepEqual(tailnet({}, file), { host: 'file.example.ts.net', addrs: '100.64.0.9' })
  assert.deepEqual(tailnet({ HARAKA_CLIENTS_HOST: NET.host, HARAKA_CLIENTS_ADDRS: NET.addrs }, file), NET)
})

test('tailnet: neither set names both variables and local.env', () => {
  assert.throws(() => tailnet({}, '/nonexistent/local.env'), /HARAKA_CLIENTS_HOST.*HARAKA_CLIENTS_ADDRS.*local\.env/s)
})

test('the generated tailnet config carries the given name and addresses and passes config check', async (t) => {
  const dir = tmp(t)
  const cfg = { ...target(false, NET), configDir: path.join(dir, 'config') }
  writeConfig(cfg)
  const read = (file: string) => fs.readFileSync(path.join(cfg.configDir, file), 'utf8')
  assert.equal(read('me').trim(), NET.host)
  assert.match(read('http.ini'), new RegExp(`^host=${NET.addrs}$`, 'm'))
  assert.match(read('imap.ini'), new RegExp(`^imaps=\\[${NET.addrs}\\]:58993$`, 'm'))
  assert.match(read('autoconfig.ini'), new RegExp(`^url=https://${NET.host}:58443/dav/$`, 'm'))
  assert.match(read('tls.ini'), new RegExp(`^cert=.*/\\.work/clients/tls/${NET.host}\\.crt$`, 'm'))
  const { stdout } = await run(process.execPath, [
    path.join(repo, 'packages/kernel/haraka/src/cli.ts'),
    'config',
    'check',
    '-c',
    dir,
  ])
  assert.match(stdout, /^config OK/)
})

test('the generated local config binds loopback and its own work directory', (t) => {
  const cfg = { ...target(true), configDir: path.join(tmp(t), 'config') }
  writeConfig(cfg)
  const read = (file: string) => fs.readFileSync(path.join(cfg.configDir, file), 'utf8')
  assert.match(read('smtp.ini'), /^host=127\.0\.0\.1,::1$/m)
  assert.match(read('queue.ini'), /^dir=\.\.\/\.\.\/\.work\/clients-local\/queue$/m)
})

test('verifyProfile: a profile signed by a TLS server certificate verifies to its root; another root fails', async (t) => {
  const dir = tmp(t)
  // Let's Encrypt and `tailscale cert` leaves carry serverAuth alone, as iOS accepts for a profile signer
  const serverAuth = extension(OID.extKeyUsage, false, sequence(oid(OID.serverAuth)))
  const chain = testChain(generateCertKey(), [serverAuth])
  const profile = '<plist version="1.0"><dict/></plist>\n'
  const file = path.join(dir, 'alice.mobileconfig')
  fs.writeFileSync(file, signedProfile(profile, { key: chain.keyPem, cert: chain.chainPem, names: [], notAfter: 0 }))
  const root = path.join(dir, 'root.pem')
  fs.writeFileSync(root, chain.rootPem)
  assert.equal(await verifyProfile({ mode: 'local', certFile: root }, file), profile)
  fs.writeFileSync(root, testChain().rootPem)
  await assert.rejects(verifyProfile({ mode: 'local', certFile: root }, file), /Verification failure/)
})
