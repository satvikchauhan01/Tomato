import { useState, useEffect, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Moon,
  Sun,
  Search,
  ChevronDown,
  MapPin,
  ShoppingBag,
  ClipboardList,
  Store,
  Bike,
  LayoutDashboard,
  UserRound,
  Check,
  X,
  House,
  ChevronRight
} from 'lucide-react'
import '@fontsource-variable/dm-sans/wght.css'
import { areas } from '../src/catalog'
import {
  accountFor,
  initialCart,
  personal,
  type Session,
  type Cart,
  type Role,
  type Actions,
  roles,
  read,
  save,
  useBoard
} from './model'
import { Shop } from './Shop'
import { Admin, Restaurant, Rider } from './Desks'
import { useDriver } from './useDriver'
import { TrackingDrawer } from './Live'
import { MapSettings } from './LiveMap'
import { bill, Drawer } from './ui'
import './style.css'
import { Access, SetPassword } from './Access'

const roleIcons = [UserRound, Store, Bike, LayoutDashboard]
function hashRole() {
  return roles.find((role) => role.toLowerCase() === location.hash.slice(1)) ?? 'Customer'
}
function Main({ session, logout }: { session: Session; logout: () => Promise<void> }) {
  const portal = session.portal
  const [claimed, setClaimed] = useState(portal?.claimed)
  const [role, setRole] = useState<Role>(() => portal?.role ?? hashRole())
  const [dark, setDark] = useState(() => read('dark', false))
  const [area, moveArea] = useState(() => {
    const index = read<number>(personal(session, 'area'), 0)
    return Number.isInteger(index) && areas[index] ? index : 0
  })
  const [cart, replaceCart] = useState<Cart | null>(() => initialCart(session))
  const [search, setSearch] = useState('')
  const [drawer, setDrawer] = useState('')
  const [menu, showMenu] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [reset, setReset] = useState(0)
  const menuEl = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const timeout = useRef(0)
  const notify = useCallback((m: string) => {
    clearTimeout(timeout.current)
    setMessage(m)
    timeout.current = window.setTimeout(() => setMessage(''), 4000)
  }, [])
  const customer = role === 'Customer'
  const actor = accountFor(session, role)
  const { board, refresh, error } = useBoard(actor)
  const driver = useDriver(session, notify, refresh)
  const setCart = (c: Cart | null) => {
    save(personal(session, 'cart'), c)
    replaceCart(c)
  }
  const setArea = (i: number) => {
    moveArea(i)
    save(personal(session, 'area'), i)
    if (cart) setCart({ ...cart, key: crypto.randomUUID() })
  }
  function switchRole(r: Role) {
    if (portal) return
    const next = '#' + r.toLowerCase()
    if (location.hash !== next) history.pushState({}, '', next)
    setRole(r)
    setDrawer('')
    showMenu(false)
    setSearch('')
    setReset((n) => n + 1)
    refresh()
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const outside = (e: Event) => {
      if (!menuEl.current?.contains(e.target as Node)) showMenu(false)
    }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') showMenu(false)
      if (e.key === '/' && !drawer && input.current && document.activeElement !== input.current) {
        e.preventDefault()
        input.current.focus()
      }
    }
    const back = () => {
      if (portal) return
      setRole(hashRole())
      setDrawer('')
      setSearch('')
      showMenu(false)
      window.scrollTo(0, 0)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', keys)
    window.addEventListener('hashchange', back)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', keys)
      window.removeEventListener('hashchange', back)
    }
  }, [drawer])
  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  const actions: Actions = {
    session,
    actor,
    board,
    refresh,
    busy,
    notify,
    run,
    switchRole,
    track: (id) => setDrawer('track' + id)
  }
  const Icon = roleIcons[roles.indexOf(role)]
  return (
    <div className={'app' + (dark ? ' night' : '')}>
      <header>
        <div className="shell nav">
          <a className="logo" aria-label="Tomato home" href="/">
            tomato
          </a>
          <div className="sep" />
          {customer ? (
            <button className="location" onClick={() => setDrawer('area')}>
              <MapPin className="pin" size={24} fill="currentColor" />
              <div>
                <b>
                  {areas[area].name} <ChevronDown size={15} strokeWidth={2.6} />
                </b>
                <span>Bengaluru, Karnataka</span>
              </div>
            </button>
          ) : portal ? (
            <span className="workspace-name">{portal.workspace}</span>
          ) : (
            <button className="backhome row" onClick={() => switchRole('Customer')}>
              <House size={19} />
              Storefront
            </button>
          )}
          {customer ? (
            <label className="search">
              <Search size={21} />
              <input
                ref={input}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search for restaurants or dishes"
                aria-label="Search restaurants or dishes"
              />
              {search ? (
                <button aria-label="Clear search" onClick={() => setSearch('')}>
                  <X size={18} />
                </button>
              ) : (
                <kbd>/</kbd>
              )}
            </label>
          ) : (
            <div className="grow" />
          )}
          <div className="toolbar">
            <button
              className="theme"
              aria-label={dark ? 'Light mode' : 'Dark mode'}
              title={dark ? 'Light mode' : 'Dark mode'}
              onClick={() => {
                setDark(!dark)
                save('dark', !dark)
              }}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
            <div className="role" ref={menuEl}>
              <button
                className="role-btn"
                aria-label={role + (portal ? ' · Account' : ' · Switch role')}
                aria-expanded={menu}
                onClick={() => showMenu(!menu)}
              >
                <Icon size={21} />
                <span>{role}</span>
                <ChevronDown size={15} />
              </button>
              {menu && (
                <div className="switch">
                  {customer && (
                    <button
                      onClick={() => {
                        showMenu(false)
                        setDrawer('orders')
                      }}
                    >
                      <ClipboardList size={18} />
                      My orders <ChevronRight size={16} />
                    </button>
                  )}
                  {portal ? (
                    <>
                      <div className="overline">{role} account</div>
                      <p className="account-name">
                        {portal.username} · {portal.workspace}
                      </p>
                      {!claimed && (
                        <button
                          onClick={() => {
                            showMenu(false)
                            setDrawer('password')
                          }}
                        >
                          Set password
                        </button>
                      )}
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            if (driver.online) await driver.toggle()
                            await logout()
                          })
                        }
                      >
                        Sign out
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="overline">Guest · Switch role</div>
                      {roles.map((r, i) => {
                        const Symbol = roleIcons[i]
                        return (
                          <button key={r} onClick={() => switchRole(r)} aria-pressed={r === role}>
                            <Symbol size={19} />
                            {r}
                            {r === role && <Check size={17} />}
                          </button>
                        )
                      })}
                    </>
                  )}
                  <a className="mode-link" href="/">
                    All modes <ChevronRight size={16} />
                  </a>
                </div>
              )}
            </div>
            {customer && (
              <button className="bag" onClick={() => setDrawer('cart')} aria-label="Cart">
                <ShoppingBag size={20} />
                <span>Cart</span>
                {cart && <b>{bill(cart).count}</b>}
              </button>
            )}
          </div>
        </div>
      </header>
      <MapSettings value={{ maps: session.maps, dark }}>
        <main className="shell">
          {error && (
            <div className="error row between" role="alert">
              {error}
              <button className="link" onClick={refresh}>
                Retry
              </button>
            </div>
          )}
          {customer ? (
            <Shop
              key={reset}
              {...actions}
              {...{ cart, area, setArea, setCart, drawer, setDrawer, search, setSearch }}
            />
          ) : role === 'Restaurant' ? (
            <Restaurant {...actions} />
          ) : role === 'Rider' ? (
            <Rider a={actions} d={driver} />
          ) : (
            <Admin {...actions} />
          )}
          {drawer === 'password' && portal && (
            <SetPassword
              session={session}
              close={() => setDrawer('')}
              saved={() => {
                setClaimed(true)
                notify('Password saved')
              }}
            />
          )}
          {drawer === 'area' && (
            <Drawer title="Deliver to" close={() => setDrawer('')}>
              <p className="muted">Choose your delivery area in Bengaluru.</p>
              {areas.map((s, i) => (
                <button
                  key={i}
                  className="option"
                  onClick={() => {
                    setArea(i)
                    setDrawer('')
                  }}
                >
                  <MapPin />
                  <div>
                    <b>{s.name}</b>
                    <p className="muted fine">{s.street}</p>
                  </div>
                  {i === area && <Check className="red" />}
                </button>
              ))}
            </Drawer>
          )}
          {drawer.startsWith('track') && (
            <TrackingDrawer
              key={drawer}
              id={drawer.slice(5)}
              a={actions}
              close={() => setDrawer('')}
              admin={role === 'Admin'}
            />
          )}
        </main>
      </MapSettings>
      <footer className="shell row between wrap">
        <div>
          <strong>tomato</strong> · {portal ? portal.workspace + ' · ' + role : 'Guest mode'} · Bengaluru
        </div>
        <div className="row wrap">
          <a href="/">All modes</a>
          {!portal &&
            roles.map((r) => (
              <button key={r} onClick={() => switchRole(r)}>
                {r}
              </button>
            ))}
          <a href="/docs">API docs</a>
        </div>
      </footer>
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <Access>{(session, logout) => <Main session={session} logout={logout} />}</Access>
)
