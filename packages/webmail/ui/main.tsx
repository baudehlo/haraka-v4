import { render } from 'preact'
import { useState } from 'preact/hooks'
import { AuthClient } from '../src/auth.ts'
import type { RuntimeConfig } from '../src/runtime-config.ts'
import { JmapClient } from '../src/jmap/client.ts'
import { MailModel } from '../src/state/mail.ts'
import { App } from './app.tsx'
import { Login } from './login.tsx'
import { applyTheme } from './theme.ts'
import './styles.css'

function Root({ config, auth, signedIn }: { config: RuntimeConfig; auth: AuthClient; signedIn: boolean }) {
  const [model, setModel] = useState<MailModel | null>(() => (signedIn ? newModel() : null))
  function newModel(): MailModel {
    const client = new JmapClient({
      sessionUrl: config.sessionUrl,
      headers: auth.headers,
      onUnauthenticated: () => setModel(null),
    })
    return new MailModel(client)
  }
  if (model === null) return <Login auth={auth} title={config.title} onDone={() => setModel(newModel())} />
  return (
    <App
      key={String(auth.current?.username)}
      model={model}
      auth={auth}
      config={config}
      onSignOut={() => {
        auth.logout().finally(() => setModel(null))
      }}
    />
  )
}

async function boot(): Promise<void> {
  applyTheme()
  const root = document.getElementById('app') as HTMLElement
  try {
    const config = (await (await fetch('./config.json', { credentials: 'same-origin' })).json()) as RuntimeConfig
    document.title = config.title
    const auth = new AuthClient(config.authUrl, { mode: config.auth, sessionUrl: config.sessionUrl })
    const session = await auth.session()
    root.textContent = ''
    render(<Root config={config} auth={auth} signedIn={session !== null} />, root)
  } catch (err) {
    root.textContent = `The webmail could not start: ${(err as Error).message}`
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { type: 'module' }).catch(() => {})

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { type: 'module' }).catch(() => {})

boot()
