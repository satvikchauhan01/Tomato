import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Bike,
  BookOpen,
  ChevronRight,
  LayoutDashboard,
  MapPin,
  Moon,
  ShoppingBag,
  Store,
  Sun
} from 'lucide-react'
import { api, getSession, read, roles, save, type Role, type Session } from './model'
import { catalog } from '../src/catalog'
import { Drawer } from './ui'
import './access.css'

const icons = [ShoppingBag, Store, Bike, LayoutDashboard]
const captions = [
  'Order food and track your rider',
  'Accept orders and manage prep',
  'Pick up and deliver orders',
  'Manage access and dispatch'
]
const path = location.pathname
const portalRole = roles.find((r) => path === '/' + r.toLowerCase())
const guest =
  path === '/guest' || (path === '/' && roles.some((r) => location.hash === '#' + r.toLowerCase()))
const tokenKey = (role: Role) => 'tomato.session.' + role
type Profile = {
  account: { role: string; id: string; username: string; workspace: string; claimed: boolean }
  token?: string
  maps: Session['maps']
  restaurants: Session['restaurants']
}
function signedIn(profile: Profile, role: Role, token = profile.token): Session {
  if (!token || profile.account.role !== role.toLowerCase())
    throw new Error('Use the link for your assigned portal.')
  try {
    sessionStorage.setItem(tokenKey(role), token)
  } catch {
    /* In-memory session only. */
  }
  history.replaceState(null, '', '/' + role.toLowerCase())
  return {
    portal: { ...profile.account, role, token },
    maps: profile.maps,
    restaurants: profile.restaurants
  }
}
function removeSession(role: Role) {
  try {
    sessionStorage.removeItem(tokenKey(role))
  } catch {
    /* Already unavailable. */
  }
}

function Gate({ children }: { children: ReactNode }) {
  const [night, setNight] = useState(() => read('dark', false))
  return (
    <div className={'app entry' + (night ? ' night' : '')}>
      <header>
        <div className="shell nav">
          <a href="/" className="logo" aria-label="Tomato home">
            tomato
          </a>
          <span className="city row muted">
            <MapPin size={17} /> Bengaluru
          </span>
          <div className="grow" />
          <a className="row docs-link" href="/docs" target="_blank" rel="noopener">
            <BookOpen size={18} /> API docs <ArrowUpRight size={15} />
          </a>
          <button
            className="theme"
            aria-label={night ? 'Light mode' : 'Dark mode'}
            onClick={() => {
              save('dark', !night)
              setNight(!night)
            }}
          >
            {night ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <main className="shell">{children}</main>
    </div>
  )
}
export function Landing() {
  return (
    <Gate>
      <section className="gate-banner">
        <div className="rays" />
        <div className="gate-copy">
          <p className="eyebrow">GUEST MODE</p>
          <h1>
            Follow an order
            <br />
            from <em>start to finish.</em>
          </h1>
          <p>
            Order a meal, run the kitchen and deliver it yourself. Switch between all four roles without
            signing in.
          </p>
          <a href="/guest#customer" className="primary auto">
            Start guest walkthrough <ArrowRight />
          </a>
        </div>
        <div className="hero-art">
          <img src="/store/hero.webp" alt="Chicken burger with fries and cola" />
        </div>
      </section>
      <section className="portal-choices">
        <div className="row between wrap">
          <div>
            <p className="overline">Full app</p>
            <h2>Choose your portal</h2>
          </div>
          <a className="primary auto" href="/portals">
            Create workspace <ArrowRight />
          </a>
        </div>
        <p className="muted">
          New here? Create a workspace as admin, then open the other portals in separate tabs to share
          orders.
        </p>
        <div className="portal-grid">
          {roles.map((role, i) => {
            const Icon = icons[i]
            return (
              <a key={role} className="portal-link" href={'/' + role.toLowerCase()}>
                <div className="row between">
                  <span className="role-badge">
                    <Icon size={23} />
                  </span>
                  <ChevronRight size={20} />
                </div>
                <h3>{role}</h3>
                <p>{captions[i]}</p>
              </a>
            )
          })}
        </div>
        <p className="fine muted">
          Both modes use mock payments. Guest orders stay separate from your workspace.
        </p>
      </section>
    </Gate>
  )
}

function SignIn({
  role,
  initial,
  onStart
}: {
  role: Role
  initial: string
  onStart: (s: Session) => void
}) {
  const [error, setError] = useState(initial)
  const creating = location.pathname === '/portals'
  const [busy, setBusy] = useState(false)
  const Icon = icons[roles.indexOf(role)]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const data = new FormData(e.currentTarget)
    const workspace = String(data.get('workspace')).trim()
    const password = data.get('password')
    const username = role === 'Admin' ? 'admin' : String(data.get('username')).trim()
    setBusy(true)
    setError('')
    try {
      const profile = await api<Profile>(
        creating ? 'portal/create' : 'portal/login',
        undefined,
        creating ? { workspace, password } : { workspace, password, role: role.toLowerCase(), username }
      )
      onStart(signedIn(profile, role))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Gate>
      <div className="auth-grid">
        <section className="auth-picture">
          <p className="eyebrow">TOMATO LIVE</p>
          <h1>{creating ? 'One workspace. Four portals.' : captions[roles.indexOf(role)] + '.'}</h1>
          <img src="/store/hero.webp" alt="" />
        </section>
        <section className="auth-panel">
          <a className="link" href="/">
            ← All modes
          </a>
          <h2 className="row">
            <Icon />
            {creating ? 'Create workspace' : role + ' sign in'}
          </h2>
          <p className="muted">
            {creating
              ? 'You’ll be the admin for nine kitchens, two customers and two riders. Choose a unique workspace name and save your password.'
              : role === 'Admin'
                ? 'Manage orders and portal access with your workspace name and admin password.'
                : 'For your first visit, use a private link from your workspace admin. Returning users can sign in below.'}
          </p>
          <form onSubmit={submit} className="access-form">
            <label>
              Workspace name
              <input
                className="input"
                name="workspace"
                required
                pattern={'[a-zA-Z0-9][a-zA-Z0-9_\\-]{2,31}'}
                maxLength={32}
                placeholder="e.g. indiranagar-24"
                autoCapitalize="none"
                autoComplete="off"
                title="Use 3–32 letters, digits, underscores or hyphens. Start with a letter or digit."
              />
            </label>
            {role === 'Restaurant' ? (
              <label>
                Restaurant
                <select className="input" name="username">
                  {catalog.map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : role !== 'Admin' ? (
              <label>
                Username
                <input
                  name="username"
                  className="input"
                  required
                  autoComplete="username"
                  maxLength={32}
                  placeholder={role.toLowerCase() + '1'}
                />
              </label>
            ) : null}
            <label>
              {creating ? 'Admin password' : 'Password'}
              <input
                type="password"
                name="password"
                className="input"
                autoComplete={creating ? 'new-password' : 'current-password'}
                required
                minLength={10}
                maxLength={128}
                placeholder="At least 10 characters"
              />
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button disabled={busy} className="primary">
              {busy ? 'Please wait…' : creating ? 'Create workspace' : 'Sign in'} <ArrowRight />
            </button>
          </form>
          {role === 'Admin' && (
            <a className="link" href={creating ? '/admin' : '/portals'}>
              {creating ? 'Sign in to an existing workspace' : 'Create a workspace'}
            </a>
          )}
        </section>
      </div>
    </Gate>
  )
}

export function SetPassword({
  session,
  close,
  saved
}: {
  session: Session
  close: () => void
  saved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const portal = session.portal!
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    if (fields.get('password') !== fields.get('repeat')) return setProblem('The passwords must match.')
    setBusy(true)
    try {
      await api('portal/password', portal, { password: fields.get('password') })
      saved()
      close()
    } catch (err) {
      setProblem((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Drawer
      title="Set password"
      close={() => {
        if (!busy) close()
      }}
    >
      <p>
        Sign in again as <b>{portal.username}</b> in <b>{portal.workspace}</b>. Setting a password
        disables one-time links for this account and signs out its other sessions.
      </p>
      <form className="access-form" onSubmit={submit}>
        <label>
          New password
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={128}
            name="password"
          />
        </label>
        <label>
          Repeat password
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={128}
            name="repeat"
          />
        </label>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <button className="primary" disabled={busy}>
          Save password
        </button>
      </form>
    </Drawer>
  )
}

export function Access({
  children
}: {
  children: (session: Session, logout: () => Promise<void>) => ReactNode
}) {
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    async function restore() {
      if (guest) return setSession(await getSession())
      if (!portalRole) return
      if (location.hash.startsWith('#access=')) {
        const code = location.hash.slice(8)
        history.replaceState(null, '', path)
        const data = await api<Profile>('portal/redeem', undefined, {
          code,
          role: portalRole.toLowerCase()
        })
        setSession(signedIn(data, portalRole))
        return
      }
      let token: string | null
      try {
        token = sessionStorage.getItem(tokenKey(portalRole))
      } catch {
        return
      }
      if (token) {
        const data = await api<Profile>('portal/me', { id: '', token })
        setSession(signedIn(data, portalRole, token))
      }
    }
    restore()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => {
    function expired(event: Event) {
      if (!session) return
      if (session.portal) {
        if ((event as CustomEvent).detail !== session.portal.token) return
        removeSession(session.portal.role)
      }
      setSession(undefined)
      setError(
        guest
          ? 'Your guest session ended. Reload to continue.'
          : 'Your session ended. Please sign in again.'
      )
    }
    window.addEventListener('session-expired', expired)
    return () => window.removeEventListener('session-expired', expired)
  }, [session])
  async function logout() {
    if (!session?.portal) return
    await api('portal/logout', session.portal, {})
    removeSession(session.portal.role)
    location.replace('/' + session.portal.role.toLowerCase())
  }
  if (session) return children(session, logout)
  if (!guest && !portalRole && path !== '/portals') return <Landing />
  if (!loading && !guest)
    return <SignIn role={portalRole ?? 'Admin'} initial={error} onStart={setSession} />
  return (
    <div className="loading">
      <div className="logo">tomato</div>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button className="primary auto" onClick={() => location.reload()}>
            Try again
          </button>
          <a href="/">All modes</a>
        </>
      ) : (
        <div className="loader" />
      )}
    </div>
  )
}
