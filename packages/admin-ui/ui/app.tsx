import type { JSX } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { allowed, home, sections } from '../src/nav.ts'
import { formatRoute, parseRoute, type Route } from '../src/routes.ts'
import type { AdminSession } from '../src/session.ts'
import { AccountDetail, Accounts } from './accounts.tsx'
import { Aliases } from './aliases.tsx'
import { Bans } from './bans.tsx'
import { Certificates } from './certificates.tsx'
import { Dashboard } from './dashboard.tsx'
import { DomainDetail, Domains, DomainWizard } from './domains.tsx'
import { GroupDetail, Groups } from './groups.tsx'
import { type AppContext, Ctx, useStore } from './hooks.ts'
import { Login, TotpStep } from './login.tsx'
import { Me } from './me.tsx'
import { Queue, QueueDetail } from './queue.tsx'
import { Tenants } from './tenants.tsx'

export function Root({ session, title }: { session: AdminSession; title: string }): JSX.Element {
  const status = useStore(session.store, (s) => s.status)
  const state = session.store.get()
  if (status === 'loading') return <div class="boot">Loading…</div>
  if (status === 'signed-out') return <Login session={session} title={title} />
  if (status === 'totp') return <TotpStep session={session} title={title} />
  return <Shell key={state.principal?.id} session={session} title={title} />
}

function useRoute(): Route | null {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return parseRoute(hash)
}

function Shell({ session, title }: { session: AdminSession; title: string }): JSX.Element {
  const principal = useStore(session.store, (s) => s.principal)
  const access = useStore(session.store, (s) => s.access)
  const route = useRoute()
  const [menu, setMenu] = useState(false)
  const [notice, setNotice] = useState('')
  const ctx = useMemo<AppContext | null>(
    () =>
      access === null
        ? null
        : {
            session,
            access,
            now: () => Date.now(),
            navigate: (hash) => {
              location.hash = hash
            },
            notify: (message) => {
              setNotice(message)
              setTimeout(() => setNotice((n) => (n === message ? '' : n)), 4000)
            },
          },
    [session, access],
  )
  const view = route?.view
  useEffect(() => {
    setMenu(false)
    document.getElementById('page-title')?.focus()
  }, [view, route?.id, route?.sub])
  if (ctx === null || principal === null) return <div class="boot">Loading…</div>
  const effective: Route = route ?? { view: home(ctx.access), id: null, sub: null }
  const nav = sections(ctx.access)
  return (
    <Ctx.Provider value={ctx}>
      <div class="shell" data-menu={menu ? 'open' : 'closed'}>
        <a class="skip" href="#main">
          Skip to content
        </a>
        <header class="topbar">
          <button
            type="button"
            class="menu-button"
            aria-expanded={menu}
            aria-controls="nav"
            onClick={() => setMenu(!menu)}
          >
            Menu
          </button>
          <span class="brand">{title}</span>
          <span class="who" title={principal.name}>
            {principal.displayName ?? principal.name}
          </span>
          <button type="button" class="small" onClick={() => session.signOut()}>
            Sign out
          </button>
        </header>
        <nav id="nav" class="nav" aria-label="Sections">
          <ul>
            {nav.map((s) => (
              <li key={s.view}>
                <a
                  href={formatRoute({ view: s.view })}
                  aria-current={effective.view === s.view ? 'page' : undefined}
                >
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" class="main">
          {allowed(effective.view, ctx.access) ? (
            <View route={effective} />
          ) : (
            <section class="page">
              <h1 id="page-title" tabIndex={-1}>
                Not available
              </h1>
              <p>Your account does not have access to this section.</p>
            </section>
          )}
        </main>
        <div class="toast" role="status" aria-live="polite">
          {notice}
        </div>
      </div>
    </Ctx.Provider>
  )
}

function View({ route }: { route: Route }): JSX.Element {
  switch (route.view) {
    case 'dashboard':
      return <Dashboard />
    case 'domains':
      if (route.id && route.sub === 'setup') return <DomainWizard key={route.id} domain={route.id} />
      if (route.id === 'new') return <DomainWizard key="new" domain={null} />
      return route.id ? <DomainDetail key={route.id} name={route.id} /> : <Domains />
    case 'accounts':
      return route.id ? <AccountDetail key={route.id} id={route.id} /> : <Accounts />
    case 'groups':
      return route.id ? <GroupDetail key={route.id} id={route.id} /> : <Groups />
    case 'aliases':
      return <Aliases />
    case 'tenants':
      return <Tenants />
    case 'queue':
      return route.id ? <QueueDetail key={route.id} id={route.id} explain={route.sub === 'explain'} /> : <Queue />
    case 'bans':
      return <Bans />
    case 'certificates':
      return <Certificates />
    case 'me':
      return <Me />
  }
}
