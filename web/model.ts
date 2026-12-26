import { useCallback, useEffect, useState } from 'react'
import { catalog, areas } from '../src/catalog'
import type { Point } from './mapRoute'
export type { Point } from './mapRoute'

export const roles = ['Customer', 'Restaurant', 'Rider', 'Admin'] as const
export type Role = (typeof roles)[number]
export type Account = { id: string; token: string }
type Guest = {
  customer: Account
  restaurants: Account[]
  rider: Account
  admin: Account
}
export type Portal = Account & { role: Role; workspace: string; username: string; claimed: boolean }
export type Session = {
  restaurants: { id: string }[]
  guest?: Guest
  portal?: Portal
  maps: { apiKey: string; mapId: string } | null
}
export function accountFor(session: Session, role: Role, kitchen = 0) {
  if (session.portal?.role === role) return session.portal
  const guest = session.guest
  if (!guest) throw new Error('Sign in to the correct portal.')
  if (role === 'Restaurant') return guest.restaurants[kitchen]
  if (role === 'Customer') return guest.customer
  return role === 'Rider' ? guest.rider : guest.admin
}
export function personal(session: Session, key: string) {
  return session.portal ? session.portal.id + '.' + key : key
}
export type Line = { name: string; unit_price: number; quantity: number }
export type Order = {
  id: string
  restaurant_id: string
  customer_id: string
  rider_id: string | null
  items: Line[]
  status: 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'CANCELLED' | 'DELIVERED'
  total: number
  paid: boolean
  dropoff: Point
  delivery_note?: string
  created_at: string
  status_at: string
  pending_until?: string
}
export type Tracking = Order & {
  eta_seconds: number | null
  offer_expires_at: string | null
  online: boolean
  rider_location: (Point & { seen_at: string }) | null
}
export type FleetRider = {
  id: string
  username?: string
  online: boolean
  reserved: number
  capacity: number
  seen_at: string | null
  lat: number
  lng: number
}
export type Board = {
  orders: Order[]
  totals?: { delivered: number; value: number }
  offers?: {
    order_id: string
    offer_id: string
    restaurant_id: string
    distance_m: number
    expires_at: string
  }[]
  fleet?: FleetRider
  riders?: FleetRider[]
}
export type Cart = { k: number; counts: Record<number, number>; key: string }
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('tomato.' + key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function save(key: string, value: unknown) {
  try {
    localStorage.setItem('tomato.' + key, JSON.stringify(value))
  } catch {
    /* This tab still works without persistent storage. */
  }
}
export const price = (v: number) => '₹' + (v / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
export const short = (id: string) => '#' + id.slice(-6).toUpperCase()
export const clock = (value: string) =>
  new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
export const active = (o: Order) => o.status !== 'CANCELLED' && o.status !== 'DELIVERED'
export function stage(o: Order) {
  if (!o.paid && o.status === 'PLACED') return 'Awaiting payment'
  if (o.status === 'READY' && o.rider_id) return 'Rider assigned'
  return {
    PLACED: 'Order placed',
    ACCEPTED: 'Preparing',
    READY: 'Ready for pickup',
    PICKED_UP: 'On the way',
    DELIVERED: 'Delivered',
    CANCELLED: 'Cancelled'
  }[o.status]
}
export function kitchenIndex(s: Session, id: string) {
  return s.restaurants.findIndex((r) => r.id === id)
}
export function kitchen(s: Session, id: string) {
  return catalog[kitchenIndex(s, id)]
}
export function address(o: Order) {
  return (
    [o.delivery_note, areas.find((a) => a.lat === o.dropoff.lat && a.lng === o.dropoff.lng)?.street]
      .filter(Boolean)
      .join(', ') || 'Bengaluru'
  )
}
export function distance(a: Point, b: Point) {
  return Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 108.5)
}
export async function api<T>(
  path: string,
  who?: Account,
  body?: object,
  key?: string,
  signal?: AbortSignal
): Promise<T> {
  const res = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(who ? { Authorization: 'Bearer ' + who.token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ?? AbortSignal.timeout(12000),
    cache: 'no-store'
  })
  if (res.status === 401 && who) {
    window.dispatchEvent(new CustomEvent('session-expired', { detail: who.token }))
    throw new Error('Your session expired. Sign in again.')
  }
  const json = await res.json()
  if (!res.ok) throw new Error(json.error?.message || 'Please retry in a moment.')
  return json
}
export async function getSession(): Promise<Session> {
  const saved = read<string>('device', '')
  const key = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(saved) ? saved : crypto.randomUUID()
  save('device', key)
  const { maps, ...guest } = await api<Guest & Pick<Session, 'maps'>>('store/session', undefined, {
    key
  })
  return { maps, restaurants: guest.restaurants, guest }
}
export function initialCart(s: Session) {
  const cart = read<Cart | null>(personal(s, 'cart'), null)
  if (
    !cart ||
    !Number.isInteger(cart.k) ||
    !catalog[cart.k] ||
    !cart.counts ||
    typeof cart.key !== 'string' ||
    !cart.key
  )
    return null
  const entries = Object.entries(cart.counts)
  return entries.length &&
    entries.every(
      ([i, n]) => /^\d+$/.test(i) && catalog[cart.k].items[+i] && Number.isInteger(n) && n > 0 && n <= 20
    )
    ? cart
    : null
}
export function useBoard(who: Account) {
  const [last, setBoard] = useState<{ who: Account; result: Board }>()
  const board = last?.who === who ? last.result : { orders: [] }
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion((n) => n + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    async function poll() {
      try {
        const result = await api<Board>(
          'store/board',
          who,
          undefined,
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
        )
        if (!controller.signal.aborted) {
          setBoard({ who, result })
          setError('')
        }
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message)
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 2500)
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [who, version])
  return { board, refresh, error }
}
export type Actions = {
  session: Session
  actor: Account
  board: Board
  refresh: () => void
  busy: boolean
  run: (fn: () => Promise<void>) => void
  notify: (message: string) => void
  switchRole: (role: Role) => void
  track: (id: string) => void
}
export async function changeStatus(order: Order, actor: Account, status: string) {
  return api<Order>('orders/' + order.id + '/status', actor, { status })
}
