import { useState, useEffect } from 'react'
import {
  ArrowRight,
  Store,
  MapPin,
  PackageCheck,
  Navigation,
  Radio,
  Clock3,
  ChevronRight,
  Power,
  Pause,
  Play
} from 'lucide-react'
import {
  type Order,
  type Actions,
  accountFor,
  api,
  stage,
  active,
  short,
  kitchen,
  kitchenIndex,
  changeStatus,
  clock,
  address,
  price
} from './model'
import { catalog, riderStart } from '../src/catalog'
import { Workspace } from './Workspace'
import { LiveMap } from './LiveMap'
import type { Driver } from './useDriver'
import { Empty, Photo } from './ui'

function Metrics({ data }: { data: [string, number | string][] }) {
  return (
    <div className="metrics">
      {data.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <h2>{value}</h2>
        </div>
      ))}
    </div>
  )
}
function Ticket({ a, o, driver }: { a: Actions; o: Order; driver?: Driver }) {
  const k = kitchenIndex(a.session, o.restaurant_id)
  const account = driver ? a.actor : accountFor(a.session, 'Restaurant', k)
  const action = {
    PLACED: 'Accept order',
    ACCEPTED: 'Mark ready',
    READY: 'Confirm pickup',
    PICKED_UP: 'Mark delivered',
    CANCELLED: '',
    DELIVERED: ''
  }[o.status]
  const advance = (status: string) =>
    a.run(async () => {
      const point = status === 'DELIVERED' ? o.dropoff : catalog[k]
      if (driver && driver.online && !driver.device)
        await driver.move({ lat: point.lat, lng: point.lng })
      await changeStatus(o, account, status)
      a.notify('Order ' + short(o.id) + ' · ' + status.toLowerCase().replace('_', ' '))
    })
  return (
    <article className="ticket">
      <div className="row between">
        <b>
          {short(o.id)} · {clock(o.created_at)}
        </b>
        <span className="state">{stage(o)}</span>
      </div>
      <h3 className="row">
        <Store size={18} />
        {catalog[k].name}
      </h3>
      <p className="muted fine">{catalog[k].area}</p>
      <div className="ticket-items">
        {o.items.map((i) => (
          <p className="row between" key={i.name}>
            <b>
              {i.quantity} × {i.name}
            </b>
            <span>{price(i.unit_price * i.quantity)}</span>
          </p>
        ))}
      </div>
      <div className="row between">
        <b>{price(o.total)}</b>
        <strong className={o.paid ? 'green' : 'muted'}>{o.paid ? 'Paid' : 'Unpaid'}</strong>
      </div>
      <p className="muted fine row">
        <MapPin size={16} />
        {address(o)}
      </p>
      {active(o) && (
        <div className="ticket-actions">
          {driver && !driver.device && o.status === 'PICKED_UP' && (
            <button
              className="chip"
              disabled={!driver.online || (!!driver.ride && driver.ride.id !== o.id)}
              onClick={() => driver.start(o)}
            >
              {driver.ride?.id === o.id ? (
                <>
                  <Pause />
                  Pause trip
                </>
              ) : (
                <>
                  <Play />
                  Start demo trip
                </>
              )}
            </button>
          )}
          {driver && a.session.guest && o.status === 'PICKED_UP' && (
            <button
              className="link"
              onClick={() => {
                a.switchRole('Customer')
                a.track(o.id)
              }}
            >
              Track as customer <ArrowRight size={16} />
            </button>
          )}
          {(driver || o.status === 'PLACED' || o.status === 'ACCEPTED') && (
            <button
              className="primary"
              disabled={a.busy || !o.paid || (!!driver && !driver.online)}
              onClick={() =>
                advance(
                  (
                    {
                      PLACED: 'ACCEPTED',
                      ACCEPTED: 'READY',
                      READY: 'PICKED_UP',
                      PICKED_UP: 'DELIVERED'
                    } as Record<string, string>
                  )[o.status]
                )
              }
            >
              {action} <ArrowRight />
            </button>
          )}
          {!driver && a.session.guest && o.status === 'READY' && (
            <button className="primary" onClick={() => a.switchRole('Rider')}>
              Open rider dashboard <ArrowRight />
            </button>
          )}
          {!driver && o.status !== 'PICKED_UP' && (
            <button
              disabled={a.busy}
              className="link"
              onClick={() => {
                if (window.confirm('Cancel order ' + short(o.id) + '?')) advance('CANCELLED')
              }}
            >
              Cancel order
            </button>
          )}
        </div>
      )}
    </article>
  )
}
export function Restaurant(a: Actions) {
  const [shop, setShop] = useState(-1)
  const [tab, setTab] = useState('Active')
  const orders = a.board.orders.filter(
    (o) => shop < 0 || o.restaurant_id === a.session.restaurants[shop].id
  )
  const shown = orders.filter((o) =>
    tab === 'Active'
      ? active(o)
      : tab === 'History'
        ? !active(o)
        : tab === 'New'
          ? o.status === 'PLACED'
          : o.status === 'ACCEPTED'
  )
  return (
    <section className="desk">
      <div className="row between wrap">
        <div>
          <p className="overline">Restaurant dashboard</p>
          <h1>Kitchen orders</h1>
        </div>
        {a.session.portal ? (
          <b className="row">
            <Store size={18} />
            {kitchen(a.session, a.actor.id).name}
          </b>
        ) : (
          <select aria-label="Restaurant" value={shop} onChange={(e) => setShop(+e.target.value)}>
            <option value={-1}>All restaurants</option>
            {catalog.map((k, i) => (
              <option key={i} value={i}>
                {k.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <Metrics
        data={['PLACED', 'ACCEPTED', 'READY', 'DELIVERED'].map((s, i) => [
          ['New orders', 'Preparing', 'Ready for pickup', 'Recent deliveries'][i],
          orders.filter((o) => o.status === s).length
        ])}
      />
      <div className="tabs">
        {['Active', 'New', 'Preparing', 'History'].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="tickets">
        {shown.map((o) => (
          <Ticket key={o.id} o={o} a={a} />
        ))}
      </div>
      {!shown.length && (
        <Empty title="No orders in this view">
          {a.session.portal ? (
            <p>Incoming tickets appear here automatically.</p>
          ) : (
            <button className="link" onClick={() => a.switchRole('Customer')}>
              Open customer storefront
            </button>
          )}
        </Empty>
      )}
    </section>
  )
}
type Route = { steps: { order_id: string; action: string; remaining_m: number }[]; batched: boolean }
function Countdown({ time }: { time: string }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])
  return (
    <b className="red row">
      <Clock3 size={16} />
      {Math.max(0, Math.ceil((Date.parse(time) - now) / 1000))}s
    </b>
  )
}
export function Rider({ a, d }: { a: Actions; d: Driver }) {
  const { orders, offers = [], fleet } = a.board
  const current = orders.filter((o) => active(o) && o.rider_id === a.actor.id)
  const [route, setRoute] = useState<Route>()
  const who = a.actor
  useEffect(() => {
    let alive = true
    if (d.online)
      api<Route>('riders/' + who.id + '/route', who)
        .then((r) => {
          if (alive) setRoute(r)
        })
        .catch(() => {
          if (alive) setRoute(undefined)
        })
    return () => {
      alive = false
    }
  }, [who, d.online, orders])
  const first = current.find((o) => o.id === route?.steps[0]?.order_id) ?? current[0]
  const target = first
    ? kitchen(a.session, first.restaurant_id)
    : offers[0]
      ? kitchen(a.session, offers[0].restaurant_id)
      : undefined
  return (
    <section className="desk">
      <div className="row between wrap">
        <div>
          <p className="overline">Rider dashboard</p>
          <h1>Delivery hub</h1>
        </div>
        <button
          className={'primary auto ' + (d.online ? 'dark' : '')}
          disabled={a.busy}
          onClick={() => a.run(d.toggle)}
        >
          <Power size={18} />
          {d.online ? 'Go offline' : 'Go online'}
        </button>
      </div>
      <div className="row wrap rider-state">
        {a.session.portal && (
          <select
            className="input source"
            aria-label="Location source"
            disabled={a.busy || d.online}
            value={d.device ? 'device' : 'pin'}
            onChange={(e) => d.selectDevice(e.target.value === 'device')}
          >
            <option value="pin">Test pin</option>
            <option value="device">Device GPS</option>
          </select>
        )}
        <span className={d.online ? 'green row' : 'muted row'}>
          <Radio size={18} />
          {d.warning
            ? 'Location interrupted'
            : d.online
              ? 'Online · Sharing every 5s'
              : 'Location sharing off'}
        </span>
        <span>
          {fleet?.reserved ?? 0} / {fleet?.capacity ?? 2} slots reserved
        </span>
        <span>{orders.filter((o) => o.status === 'DELIVERED').length} recent deliveries</span>
      </div>
      {d.warning && (
        <p className="error" role="alert">
          {d.warning}
        </p>
      )}
      {!d.online && current.length > 0 && (
        <p className="fine muted spaced">Go online to continue your assigned deliveries.</p>
      )}
      <div className="rider-layout">
        <div>
          <h2>Delivery offers</h2>
          {offers.map((f) => {
            const k = kitchen(a.session, f.restaurant_id)
            return (
              <div className="ticket" key={f.offer_id}>
                <div className="row between">
                  <b>{short(f.order_id)}</b>
                  <Countdown time={f.expires_at} />
                </div>
                <h3>{k.name}</h3>
                <p className="muted">
                  {k.area} · {(f.distance_m / 1000).toFixed(1)} km to pickup
                </p>
                <button
                  disabled={a.busy || !d.online}
                  className="primary"
                  onClick={() =>
                    a.run(async () => {
                      await api('riders/' + who.id + '/offers/' + f.offer_id + '/accept', who, {})
                      a.notify('Delivery accepted')
                    })
                  }
                >
                  Accept delivery <ArrowRight />
                </button>
              </div>
            )
          })}
          {!offers.length && (
            <div className="placeholder">
              {!d.online
                ? 'Go online to receive nearby offers.'
                : current.length
                  ? 'No other offers right now.'
                  : 'Waiting for a ready order. Expired offers have a 60-second cooldown.'}
            </div>
          )}
          <h2>Active deliveries</h2>
          {current.map((o) => (
            <Ticket key={o.id} a={a} o={o} driver={d} />
          ))}
          {!current.length && (
            <div className="placeholder">
              <PackageCheck size={20} /> Accepted deliveries appear here.
            </div>
          )}
        </div>
        <div className="mapbox">
          <div className="row between">
            <h3>Rider location</h3>
            {d.online && !d.device ? (
              <button className="link" onClick={() => a.run(() => d.move(riderStart))}>
                <Navigation size={16} /> Reset pin
              </button>
            ) : (
              <Navigation size={19} />
            )}
          </div>
          <LiveMap
            rider={d.device && !d.online ? null : d.position}
            pickup={target}
            drop={first?.dropoff}
            picked={first?.status === 'PICKED_UP'}
            move={d.online && !d.device ? (p) => a.run(() => d.move(p)) : undefined}
          />
          <p className="muted fine">
            {d.device
              ? d.online
                ? 'Sharing this device’s GPS. Go offline to stop.'
                : 'Going online shares this device’s location with dispatch and assigned customers. Offers require proximity to Bengaluru kitchens.'
              : d.online
                ? 'Test pin · Tap the map to move. Pickup and delivery move the pin to that stop.'
                : 'Test pin · Go online to share this location. A silent rider goes offline after 60 seconds.'}
          </p>
          {d.ride && <p className="green">Demo trip running · 30 seconds</p>}
          {d.online && route?.steps.length ? (
            <div className="block">
              <h3>{route.batched ? 'Paired delivery route' : 'Next stops'}</h3>
              {route.steps.map((s, i) => (
                <div className="row between" key={i}>
                  <b>
                    {i + 1}. {s.action === 'pickup' ? 'Pick up' : 'Drop off'} {short(s.order_id)}
                  </b>
                  <span>{s.remaining_m} m</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
export function Admin(a: Actions) {
  const { orders, riders = [] } = a.board
  const [selectedRider, setSelectedRider] = useState('')
  const fleet = riders.find((r) => r.id === selectedRider) ?? riders[0]
  const online = riders.filter((r) => r.online).length
  const capacity = riders.reduce((n, r) => n + r.capacity, 0)
  const reserved = riders.reduce((n, r) => n + r.reserved, 0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All statuses')
  const totals = a.board.totals
  const shown = orders.filter(
    (o) =>
      (filter === 'All statuses' || o.status === filter) &&
      (o.id + ' ' + kitchen(a.session, o.restaurant_id).name)
        .toLowerCase()
        .includes(query.toLowerCase().replace('#', '').trim())
  )
  return (
    <section className="desk">
      <div className="row between wrap">
        <div>
          <p className="overline">Admin dashboard</p>
          <h1>Dispatch overview</h1>
        </div>
        <span className="state row">
          <Radio size={17} />
          {online} of {riders.length} riders online · {reserved} / {capacity} reserved
        </span>
      </div>
      <Metrics
        data={[
          ['Active orders', orders.filter(active).length],
          ['Awaiting rider', orders.filter((o) => o.status === 'READY' && !o.rider_id).length],
          ['Delivered', totals?.delivered ?? '–'],
          ['Delivered value', totals ? price(totals.value) : '–']
        ]}
      />
      {a.session.portal && <Workspace {...a} />}
      <div className="row between wrap">
        <h2>Order activity</h2>
        <div className="row wrap">
          <input
            className="input"
            placeholder="Order ID or restaurant"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Status filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {['All statuses', 'PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              )
            )}
          </select>
        </div>
      </div>
      {a.session.portal && riders.length > 0 && (
        <div className="fleet-controls row wrap">
          <b>Fleet</b>
          <select
            className="input"
            aria-label="Inspect rider"
            value={selectedRider}
            onChange={(e) => setSelectedRider(e.target.value)}
          >
            <option value="">Follow an online rider</option>
            {riders.map((r) => (
              <option value={r.id} key={r.id}>
                {r.username} · {r.online ? 'Online' : 'Offline'} · {r.reserved}/{r.capacity} reserved
              </option>
            ))}
          </select>
          {!fleet?.online && (
            <span className="muted fine">
              {selectedRider ? 'This rider is offline.' : 'No riders sharing a location.'}
            </span>
          )}
        </div>
      )}
      {fleet?.online && (
        <div className="admin-map">
          <LiveMap rider={fleet} />
          <p className="muted fine">
            {fleet.username ?? 'Rider'} · Last ping at{' '}
            {new Date(fleet.seen_at!).toLocaleTimeString('en-IN')}
          </p>
        </div>
      )}
      <p className="muted fine spaced">
        All active orders and up to 200 recent closed orders. Select an order for tracking, offer history
        and delay evidence.
      </p>
      <div className="table">
        {shown.map((o) => (
          <button className="admin-row" key={o.id} onClick={() => a.track(o.id)}>
            <span className="row">
              <Photo i={kitchenIndex(a.session, o.restaurant_id)} />
              <b>{kitchen(a.session, o.restaurant_id).name}</b>
            </span>
            <span>
              {short(o.id)} · {clock(o.created_at)}
            </span>
            <span className="state">{stage(o)}</span>
            <b>{price(o.total)}</b>
            <ChevronRight size={17} />
          </button>
        ))}
      </div>
      {!shown.length && <Empty title="No matching orders" />}
    </section>
  )
}
