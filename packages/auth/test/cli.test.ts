import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { runAuthCli } from '@haraka/auth'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-auth-cli-'))
fs.mkdirSync(path.join(root, 'config'))
fs.writeFileSync(path.join(root, 'config', 'auth.ini'), '[main]\nscrypt_cost=10\nscram_iterations=4096\n')
after(() => fs.rmSync(root, { recursive: true, force: true }))

async function cli(args: string, stdin = '') {
  let out = ''
  let err = ''
  const code = await runAuthCli(['-c', root, ...args.split(' ').filter(Boolean)], {
    out: (t) => {
      out += t
    },
    err: (t) => {
      err += t
    },
    stdin: async () => stdin,
  })
  return { code, out, err }
}

test('domains, users, passwords, aliases, app passwords, resolve', async () => {
  assert.equal((await cli('domain add example.com')).code, 0)
  assert.equal((await cli('domain add example.net --alias-of example.com')).code, 0)
  assert.equal((await cli('domain list')).out, 'example.com\tlocal\nexample.net\talias\texample.com\n')
  const added = await cli(
    'user add alice@example.com --password-stdin --operator --display-name Alice',
    'pencil-pencil\n',
  )
  assert.equal(added.code, 0, added.err)
  assert.deepEqual(JSON.parse(added.out).roles, ['operator'])
  assert.deepEqual(JSON.parse((await cli('user add bob --email bob@example.com --tenant-admin')).out).roles, [
    'tenant-admin',
  ])
  assert.equal((await cli('user add carol --email carol@example.com')).code, 0)
  assert.equal((await cli('user passwd carol --password-stdin', 'carol-password')).code, 0)
  assert.equal((await cli('user passwd carol')).code, 2)
  assert.equal((await cli('user passwd carol --password-stdin', '')).code, 1)
  assert.equal((await cli('user disable carol')).code, 0)
  assert.equal(
    (await cli('user list')).out,
    'alice@example.com\tindividual\tenabled\talice@example.com\nbob\tindividual\tenabled\tbob@example.com\ncarol\tindividual\tdisabled\tcarol@example.com\n',
  )
  assert.equal((await cli('user enable carol')).code, 0)
  assert.equal(
    (await cli('alias add sales@example.com carol@example.com x@remote.example')).out,
    'sales@example.com -> carol@example.com, x@remote.example\n',
  )
  assert.deepEqual(JSON.parse((await cli('resolve sales@example.net')).out), {
    type: 'alias',
    targets: ['carol@example.com', 'x@remote.example'],
  })
  assert.equal((await cli('alias del sales@example.com')).code, 0)
  const app = await cli('app-password carol --label phone --scope imap --scope smtp')
  assert.match(app.out, /^[a-z2-7]{4}(-[a-z2-7]{4}){5}\tc[a-z2-7]+\timap,smtp\n$/)
  assert.match((await cli('app-password carol')).out, /\tall protocols\n$/)
  assert.equal((await cli('user del carol')).code, 0)
  assert.equal((await cli('user del carol')).err, 'no principal carol\n')
  assert.equal((await cli('user list --tenant none')).out, '')
})

test('usage errors exit 2', async () => {
  for (const bad of [
    '',
    'nope',
    'user add',
    'alias add a@example.com',
    'resolve',
    'domain add',
    'user passwd',
    'user enable',
    'user del',
    'alias del',
    'app-password',
  ]) {
    const r = await cli(bad)
    assert.equal(r.code, 2, bad)
    assert.match(r.err, /usage: haraka-auth/)
  }
})

test('a read-only directory refuses writes', async () => {
  const ro = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-auth-cli-ldap-'))
  fs.writeFileSync(
    path.join(ro, 'auth.ini'),
    '[directory]\nbackend=ldap\n[ldap]\nurl=ldap://127.0.0.1:1\nbind_dn=cn=x\nbind_password=x\nbase_dn=dc=x\ndomains=example.com\n',
  )
  let err = ''
  const code = await runAuthCli(['-c', ro, 'domain', 'list'], {
    out: () => {},
    err: (t) => {
      err += t
    },
    stdin: async () => '',
  })
  assert.equal(code, 1)
  assert.match(err, /read-only/)
  fs.rmSync(ro, { recursive: true, force: true })
})

test('the default io writes to stdout and stderr', async () => {
  assert.equal(await runAuthCli(['-c', root, 'domain', 'list']), 0)
  assert.equal(await runAuthCli(['-c', root, 'bogus']), 2)
})
