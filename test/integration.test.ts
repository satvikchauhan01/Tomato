import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHmac } from 'node:crypto'
import { Pool } from 'pg'
import { buildApp } from '../src/app.js'
import { migrate } from '../src/migrate.js'
import { dispatchOne } from '../src/dispatch.js'
import { required, transaction } from '../src/db.js'
import { classify } from '../src/support.js'

const schema = 'test_' + randomUUID().replaceAll('-', '')
const pool = new Pool({
  connectionString: required('DATABASE_URL'),
  options: `-c search_path=${schema},public`,
  max: 24
})
const app = await buildApp(pool, true, true)
let base: string
type Person = { id: string; token: string }
type Point = { lat: number; lng: number }
const near = { lat: 13, lng: 77 }
const admin = { id: randomUUID(), token: app.jwt.sign({ sub: randomUUID(), role: 'admin' }) }

before(async () => {
  await pool.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
  await migrate(pool)
  base = await app.listen({ host: '127.0.0.1', port: 0 })
})
after(async () => {
  await app.close()
  await pool.query(`DROP SCHEMA ${schema} CASCADE`)
  await pool.end()
})

async function request(url: string, user?: Person, body?: object, headers: Record<string, string> = {}) {
  return app.inject({
    url,
    method: body ? 'POST' : 'GET',
    headers: { ...headers, ...(user ? { authorization: 'Bearer ' + user.token } : {}) },
    payload: body
  })
}
async function actors(riders = 2, capacity = 2, location: Point = near) {
  const r = await request('/api/eval/actors', undefined, {
    riders,
    customers: 2,
    restaurants: 2,
    near: location,
    rider_capacity: capacity
  })
  assert.equal(r.statusCode, 200, r.statusCode === 200 ? '' : r.body)
  const data = r.json()
  return {
    c: data.customers[0] as Person,
    c2: data.customers[1] as Person,
    k: data.restaurants[0] as Person,
    k2: data.restaurants[1] as Person,
    riders: data.riders as Person[]
  }
}
type Group = Awaited<ReturnType<typeof actors>>
function create(g: Group, key: string = randomUUID(), total = 1250) {
  return request(
    '/api/orders',
    g.c,
    { restaurant_id: g.k.id, total, dropoff: { lat: 13.02, lng: 77 } },
    { 'idempotency-key': key }
  )
}
function status(id: string, person: Person, value: string) {
  return request(`/api/orders/${id}/status`, person, { status: value })
}
function payment(id: string, event: string = randomUUID(), amount = 1250, age = 0, tamper = false) {
  const t = Math.floor(Date.now() / 1000) - age
  const body = JSON.stringify(
    { id: event, type: 'payment.succeeded', data: { order_id: id, amount } },
    null,
    2
  )
  const mac = createHmac('sha256', required('WEBHOOK_SECRET'))
    .update(t + '.' + body)
    .digest('hex')
  return app.inject({
    method: 'POST',
    url: '/api/payments/webhook',
    payload: body + (tamper ? ' ' : ''),
    headers: { 'content-type': 'application/json', 'x-signature': `t=${t},v1=${mac}` }
  })
}
async function ready(g: Group) {
  const res = await create(g)
  assert.equal(res.statusCode, 201, res.body)
  const id = res.json().id
  assert.equal((await payment(id)).statusCode, 200)
  for (const s of ['ACCEPTED', 'READY']) assert.equal((await status(id, g.k, s)).statusCode, 200)
  return id as string
}
const ping = (r: Person, location: Point) => request(`/api/riders/${r.id}/location`, r, location)
const offers = async (r: Person) => (await request(`/api/riders/${r.id}/offers`, r)).json().offers
const accept = (r: Person, id: string) => request(`/api/riders/${r.id}/offers/${id}/accept`, r, {})
const ask = (id: string, c: Person, question: string) =>
  request('/api/support/ask', c, { order_id: id, question })

test('storefront checkout uses menu prices, isolated rider fleets and restricted admin access', async () => {
  const key = randomUUID()
  const session = async (k: string) =>
    (await request('/api/store/session', undefined, { key: k })).json()
  const a = await session(key),
    b = await session(randomUUID())
  assert.ok(a.customer?.id)
  const browserKey = process.env.GOOGLE_MAPS_API_KEY?.trim()
  if (browserKey) {
    assert.ok(a.maps?.apiKey === browserKey)
    assert.ok(a.maps?.mapId === (process.env.GOOGLE_MAPS_MAP_ID?.trim() || 'DEMO_MAP_ID'))
  } else assert.ok(a.maps === null)
  assert.equal((await session(key)).customer.id, a.customer.id)
  const restaurant = a.restaurants[0]
  const order = (amount: number) =>
    request(
      '/api/orders',
      a.customer,
      {
        restaurant_id: restaurant.id,
        total: amount,
        items: [{ name: 'Hyderabadi Chicken Biryani', unit_price: amount, quantity: 1 }]
      },
      { 'idempotency-key': randomUUID() }
    )
  assert.equal((await order(1)).statusCode, 400)
  const { id } = (await order(19900)).json()
  assert.ok(id)
  const payUrl = '/api/store/orders/' + id + '/pay'
  assert.equal((await request(payUrl, b.customer, {})).statusCode, 403)
  assert.equal((await request(payUrl, a.customer, {})).json().paid, true)
  assert.equal((await request(payUrl, a.customer, {})).json().paid, true)
  assert.equal((await request('/api/store/board', a.admin)).json().orders[0].id, id)
  assert.equal((await request('/api/store/board', b.admin)).json().orders.length, 0)
  assert.equal((await request('/api/admin/orders/' + id + '/diagnostics', b.admin)).statusCode, 403)
  assert.equal((await status(id, b.admin, 'CANCELLED')).statusCode, 403)
  assert.equal((await status(id, restaurant, 'ACCEPTED')).statusCode, 200)
  assert.equal((await status(id, restaurant, 'READY')).statusCode, 200)
  await ping(b.rider, { lat: 12.9322, lng: 77.6288 })
  await ping(a.rider, { lat: 12.934, lng: 77.617 })
  await dispatchOne(pool, 5000)
  assert.equal((await offers(b.rider)).length, 0)
  const f = (await request('/api/store/board', a.rider)).json().offers[0]
  assert.equal(f.order_id, id)
  assert.equal((await accept(a.rider, f.offer_id)).statusCode, 200)
  assert.equal((await status(id, a.rider, 'PICKED_UP')).statusCode, 200)
  assert.equal((await status(id, a.rider, 'DELIVERED')).statusCode, 200)
  assert.equal((await request('/api/store/board', a.customer)).json().orders[0].status, 'DELIVERED')
  assert.equal((await request('/api/store/offline', a.rider, {})).json().online, false)
})

test('OpenAPI, evaluation flag, missing auth, invalid inputs and ownership', async () => {
  const docs = await request('/docs/json')
  assert.equal(docs.statusCode, 200)
  assert.ok(docs.json().paths['/api/orders/{id}/track'])
  assert.equal((await request('/health')).statusCode, 200)
  const disabled = await buildApp(pool, false)
  assert.equal(
    (await disabled.inject({ method: 'POST', url: '/api/eval/actors', payload: {} })).statusCode,
    404
  )
  await disabled.close()
  const g = await actors(1)
  const r = g.riders[0]!
  const invalid = await request('/api/orders', undefined, {})
  assert.equal(invalid.statusCode, 401)
  assert.equal(invalid.json().error.code, 'UNAUTHORIZED')
  assert.equal((await request('/api/orders', { id: 'x', token: 'bad' }, {})).statusCode, 401)
  assert.equal((await request('/api/orders', g.c, { restaurant_id: g.k.id, total: 1 })).statusCode, 400)
  assert.equal((await create(g, randomUUID(), -2)).statusCode, 400)
  assert.equal((await ping(r, { lat: 91, lng: 0 })).statusCode, 400)
  assert.equal((await request(`/api/riders/${r.id}/offers`, g.c)).statusCode, 403)
  const id = (await create(g)).json().id
  assert.equal((await request('/api/orders/' + id, g.c2)).statusCode, 403)
  assert.equal((await request('/api/orders/' + id + '/track', g.c2)).statusCode, 403)
  assert.equal((await status(id, g.k2, 'ACCEPTED')).statusCode, 403)
  assert.equal((await request('/api/admin/orders/' + id + '/diagnostics', g.c)).statusCode, 403)
  assert.equal((await request('/api/orders/' + randomUUID(), g.c)).statusCode, 404)
})

test('concurrent retries are customer-scoped and cannot replace an order', async () => {
  const g = await actors(0)
  const key = randomUUID()
  const results = await Promise.all(Array.from({ length: 20 }, () => create(g, key)))
  assert.equal(results.filter((r) => r.statusCode === 201).length, 1)
  assert.equal(results.filter((r) => r.statusCode === 200).length, 19)
  assert.equal(new Set(results.map((r) => r.json().id)).size, 1)
  assert.equal((await create(g, key, 1200)).statusCode, 409)
  assert.equal((await create({ ...g, c: g.c2 }, key)).statusCode, 201)
})

test('payment checks exact bytes, age, amount, unique events and state machine', async () => {
  const g = await actors(0)
  const id = (await create(g)).json().id
  assert.equal((await status(id, g.k, 'ACCEPTED')).statusCode, 409)
  assert.equal((await status(id, g.k, 'READY')).statusCode, 409)
  assert.equal((await payment(id, randomUUID(), 1250, 0, true)).statusCode, 401)
  assert.equal((await payment(id, randomUUID(), 1250, 301)).statusCode, 401)
  assert.equal((await payment(id, randomUUID(), 1250, -301)).statusCode, 401)
  assert.equal((await payment(id, randomUUID(), 1)).statusCode, 400)
  const event = randomUUID()
  const results = await Promise.all([payment(id, event), payment(id, event), payment(id, event)])
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409, 409])
  const other = (await create(g)).json().id
  assert.equal((await payment(other, event)).statusCode, 409)
  assert.equal((await status(other, g.c, 'CANCELLED')).statusCode, 200)
  assert.equal((await payment(other)).statusCode, 409)
  assert.equal((await status(id, g.c, 'ACCEPTED')).statusCode, 403)
  assert.equal((await status(id, g.k, 'ACCEPTED')).statusCode, 200)
  assert.equal((await status(id, g.c, 'CANCELLED')).statusCode, 409)
  assert.equal((await status(id, g.k, 'CANCELLED')).statusCode, 200)
  assert.equal((await status(id, g.k, 'READY')).statusCode, 409)
})

test('nearest eligible rider, strict late rejection before a worker runs and reassignment', async () => {
  const origin = { lat: 14, lng: 77 }
  const g = await actors(4, 1, origin)
  const [stale, first, second, far] = g.riders as [Person, Person, Person, Person]
  await pool.query("UPDATE positions SET seen_at=now()-interval '60 seconds' WHERE rider_id=$1", [
    stale.id
  ])
  await ping(first, { ...origin, lat: 14.001 })
  await ping(second, { ...origin, lat: 14.002 })
  await ping(far, near)
  const id = await ready(g)
  assert.deepEqual(await offers(first), [])
  await dispatchOne(pool, 5000)
  const f = (await offers(first))[0]
  assert.equal(f.order_id, id)
  assert.deepEqual(await offers(stale), [])
  assert.equal((await accept(second, f.offer_id)).statusCode, 404)
  await pool.query("UPDATE offers SET expires_at=clock_timestamp()-interval '1 ms' WHERE id=$1", [
    f.offer_id
  ])
  assert.equal((await accept(first, f.offer_id)).statusCode, 409)
  await pool.query('UPDATE dispatch_jobs SET run_at=now() WHERE order_id=$1', [id])
  await dispatchOne(pool, 5000)
  const replacement = (await offers(second))[0]
  assert.equal(replacement.order_id, id)
  assert.equal((await accept(first, f.offer_id)).statusCode, 409)
  const diag = (await request(`/api/admin/orders/${id}/diagnostics`, admin)).json()
  assert.equal(diag.delay.code, 'OFFER_TIMEOUT')
  assert.deepEqual(
    diag.offers.map((o: { state: string }) => o.state),
    ['EXPIRED', 'PENDING']
  )
  assert.equal((await status(id, g.k, 'CANCELLED')).statusCode, 200)
  assert.equal((await accept(second, replacement.offer_id)).statusCode, 409)
  assert.equal((await pool.query('SELECT sum(reserved)::int AS used FROM riders')).rows[0].used, 0)
})

test('12 workers contend for 8 orders and two slots, competing accepts and delivery release', async () => {
  const g = await actors(1, 2, { lat: 15, lng: 77 })
  const rider = g.riders[0]!
  const ids = await Promise.all(Array.from({ length: 8 }, () => ready(g)))
  await Promise.all(Array.from({ length: 12 }, () => dispatchOne(pool, 5000)))
  const inbox = await offers(rider)
  assert.equal(inbox.length, 2)
  assert.notEqual(inbox[0].order_id, inbox[1].order_id)
  for (const offer of inbox) {
    const race = await Promise.all(Array.from({ length: 12 }, () => accept(rider, offer.offer_id)))
    assert.equal(race.filter((r) => r.statusCode === 200).length, 1)
    assert.equal(race.filter((r) => r.statusCode === 409).length, 11)
  }
  assert.equal(
    (await pool.query('SELECT reserved FROM riders WHERE id=$1', [rider.id])).rows[0].reserved,
    2
  )
  const route = (await request('/api/riders/' + rider.id + '/route', rider)).json()
  assert.equal(route.batched, true)
  assert.deepEqual(
    route.steps.map((s: { action: string }) => s.action),
    ['pickup', 'pickup', 'dropoff', 'dropoff']
  )
  const support = await ask(inbox[0].order_id, g.c, 'where is my order?')
  assert.ok(!support.body.includes(inbox[1].order_id))
  assert.equal(
    support.json().eta_seconds,
    route.steps.find(
      (s: { action: string; order_id: string }) =>
        s.action === 'dropoff' && s.order_id === inbox[0].order_id
    ).eta_seconds
  )
  for (const id of ids) {
    if (inbox.some((o: { order_id: string }) => o.order_id === id)) {
      assert.equal((await status(id, rider, 'DELIVERED')).statusCode, 409)
      assert.equal((await status(id, rider, 'PICKED_UP')).statusCode, 200)
      assert.equal((await status(id, g.k, 'CANCELLED')).statusCode, 409)
      assert.equal((await status(id, rider, 'DELIVERED')).statusCode, 200)
    } else assert.equal((await status(id, g.k, 'CANCELLED')).statusCode, 200)
  }
  assert.equal(
    (await pool.query('SELECT reserved FROM riders WHERE id=$1', [rider.id])).rows[0].reserved,
    0
  )
  assert.equal((await pool.query('SELECT 1 FROM dispatch_jobs')).rowCount, 0)
})

test('live SSE updates GPS and ETA, reconnect snapshot, scoped support and offline evidence', async () => {
  const g = await actors(1, 1, { lat: 16, lng: 77 })
  const rider = g.riders[0]!
  const id = await ready(g)
  await dispatchOne(pool, 5000)
  await accept(rider, (await offers(rider))[0].offer_id)
  const stream = async () => {
    const res = await fetch(`${base}/api/orders/${id}/track`, {
      headers: { authorization: 'Bearer ' + g.c.token },
      signal: AbortSignal.timeout(5000)
    })
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/)
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    return {
      close: () => reader.cancel(),
      read: async () => {
        while (!buffer.includes('\n\n')) {
          const { done, value } = await reader.read()
          if (done) throw new Error('Stream closed early')
          buffer += value
        }
        const end = buffer.indexOf('\n\n')
        const event = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        return JSON.parse(event.split('data: ')[1]!)
      }
    }
  }
  const feed = await stream()
  assert.equal((await feed.read()).status, 'READY')
  await status(id, rider, 'PICKED_UP')
  const picked = await feed.read()
  assert.equal(picked.status, 'PICKED_UP')
  await ping(rider, { lat: 13.021, lng: 77 })
  const moved = await feed.read()
  assert.equal(moved.rider_location.lat, 13.021)
  assert.ok(moved.eta_seconds > 0 && moved.eta_seconds < picked.eta_seconds)
  await feed.close()
  const next = await stream()
  assert.equal((await next.read()).eta_seconds, moved.eta_seconds)
  const askWhere = (await ask(id, g.c, 'where is my order?')).json()
  assert.equal(askWhere.status, 'PICKED_UP')
  assert.equal(askWhere.eta_seconds, moved.eta_seconds)
  assert.ok(askWhere.tool_calls.includes('get_order_status'))
  assert.equal((await ask(id, g.c2, 'where is my order?')).statusCode, 403)
  assert.equal((await ask(id, g.c, 'why is it late?')).json().delay.code, 'UNCONFIRMED')
  await pool.query("UPDATE positions SET seen_at=now()-interval '61 seconds' WHERE rider_id=$1", [
    rider.id
  ])
  const late = (await ask(id, g.c, 'why is it late?')).json()
  assert.equal(late.delay.code, 'RIDER_OFFLINE')
  assert.equal(late.eta_seconds, null)
  await status(id, rider, 'DELIVERED')
  assert.equal((await next.read()).status, 'DELIVERED')
  await next.close()
})

test('normal radius holds at 19 jobs, surge assigns the nearby overflow rider at 20', async () => {
  const g = await actors(2, 1, { lat: 18, lng: 77 })
  const [overflow, far] = g.riders as [Person, Person]
  await ping(overflow, { lat: 18.055, lng: 77 })
  await ping(far, { lat: 18.08, lng: 77 })
  const ids = await Promise.all(Array.from({ length: 19 }, () => ready(g)))
  await dispatchOne(pool, 5000, 7500)
  assert.equal((await offers(overflow)).length, 0)
  ids.push(await ready(g))
  await dispatchOne(pool, 5000, 7500)
  const [f] = await offers(overflow)
  assert.ok(f)
  assert.equal((await offers(far)).length, 0)
  const diagnostics = (await request('/api/admin/orders/' + f.order_id + '/diagnostics', admin)).json()
  assert.equal(diagnostics.offers[0].surge, true)
  assert.ok(diagnostics.offers[0].distance_m > 5000 && diagnostics.offers[0].distance_m <= 7500)
  await Promise.all(ids.map((id) => status(id, g.k, 'CANCELLED')))
  assert.equal((await pool.query('SELECT 1 FROM dispatch_jobs')).rowCount, 0)
})

test('accept racing cancellation cannot leak a reservation', async () => {
  const g = await actors(1, 1, { lat: 19, lng: 77 })
  const rider = g.riders[0]!
  const id = await ready(g)
  await dispatchOne(pool, 5000)
  const [offer] = await offers(rider)
  const [claim, cancel] = await Promise.all([
    accept(rider, offer.offer_id),
    status(id, g.k, 'CANCELLED')
  ])
  assert.ok([200, 409].includes(claim.statusCode))
  assert.equal(cancel.statusCode, 200)
  assert.equal((await request('/api/orders/' + id, g.c)).json().status, 'CANCELLED')
  assert.equal(
    (await pool.query('SELECT reserved FROM riders WHERE id=$1', [rider.id])).rows[0].reserved,
    0
  )
})

test('intent routing and per-account throttling', async () => {
  assert.equal(classify('is my order delayed?'), 'delay')
  assert.equal(classify('where is my order?'), 'track')
  assert.equal(classify('why is it late?'), 'delay')
  const g = await actors(0)
  const id = (await create(g)).json().id
  for (let i = 0; i < 30; i++) assert.equal((await ask(id, g.c, 'where is my order?')).statusCode, 200)
  const limited = await ask(id, g.c, 'where is my order?')
  assert.equal(limited.statusCode, 429)
  assert.equal(limited.json().error.code, 'RATE_LIMITED')
  assert.equal((await ask(id, g.c2, 'where is my order?')).statusCode, 403)
})

test('failed transactions roll back, unavailable DB responds without leaking details', async () => {
  const id = randomUUID()
  await assert.rejects(
    transaction(pool, async (db) => {
      await db.query("INSERT INTO actors(id,role,lat,lng) VALUES ($1,'rider',0,0)", [id])
      await db.query('SELECT 1/0')
    })
  )
  assert.equal((await pool.query('SELECT id FROM actors WHERE id=$1', [id])).rowCount, 0)
  const offline = new Pool({ host: '127.0.0.1', port: 1, connectionTimeoutMillis: 500 })
  const unavailable = await buildApp(offline, false)
  const res = await unavailable.inject('/health')
  assert.equal(res.statusCode, 503)
  assert.equal(res.json().error.code, 'UNAVAILABLE')
  assert.ok(!res.body.includes('127.0.0.1'))
  await unavailable.close()
  await offline.end()
})
