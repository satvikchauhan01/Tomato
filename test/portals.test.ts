import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { buildApp } from '../src/app.js'
import { migrate } from '../src/migrate.js'
import { required } from '../src/db.js'
import { dispatchOne } from '../src/dispatch.js'
import { catalog, areas, unitPrice } from '../src/catalog.js'

const schema = 'portal_' + randomUUID().replaceAll('-', '')
const pool = new Pool({
  connectionString: required('DATABASE_URL'),
  options: '-c search_path=' + schema + ',public'
})
const app = await buildApp(pool, true, true)
type Account = {
  token: string
  account: { id: string; role: string; username: string }
  restaurants: { id: string }[]
}
type Member = { id: string; username: string; role: string }
const password = randomBytes(20).toString('hex')
const workspace = 'city-' + randomUUID().slice(0, 8)
let admin: Account
let base: string
let other: Account
let members: Member[]
async function call(path: string, user?: Account, body?: object, key?: string) {
  return app.inject({
    url: '/api/' + path,
    method: body ? 'POST' : 'GET',
    payload: body,
    headers: {
      ...(user ? { authorization: 'Bearer ' + user.token } : {}),
      ...(key ? { 'idempotency-key': key } : {})
    }
  })
}
async function ok(path: string, user?: Account, body?: object, key?: string) {
  const res = await call(path, user, body, key)
  assert.ok(
    res.statusCode < 300,
    path + ' ' + res.statusCode + ' ' + (res.statusCode >= 400 ? res.json().error?.message : '')
  )
  return res.json()
}
const list = async (actor: Account) => await ok('store/board', actor)
async function access(username: string) {
  const member = members.find((m) => m.username === username)!
  const { code } = await ok('portal/access', admin, { actor_id: member.id })
  return { code, role: member.role }
}
async function signIn(username: string): Promise<Account> {
  return ok('portal/redeem', undefined, await access(username))
}
before(async () => {
  await pool.query('CREATE SCHEMA ' + schema)
  await migrate(pool)
  await migrate(pool)
  base = await app.listen({ host: '127.0.0.1', port: 0 })
  admin = await ok('portal/create', undefined, { workspace, password })
  other = await ok('portal/create', undefined, { workspace: workspace + 'b', password })
  members = (await ok('portal/members', admin)).members
})
after(async () => {
  await app.close()
  await pool.query('DROP SCHEMA ' + schema + ' CASCADE')
  await pool.end()
})
test('workspace ownership, role-bound login, single-use invitations, expiry and logout', async () => {
  assert.equal(admin.account.role, 'admin')
  assert.equal(admin.restaurants.length, 9)
  assert.ok(!admin.restaurants.some((r) => 'token' in r))
  assert.ok(!('customer' in admin))
  assert.equal(members.length, 13)
  assert.equal(
    (await call('portal/create', undefined, { workspace: workspace.toUpperCase(), password }))
      .statusCode,
    409
  )
  const login = { workspace, password, username: 'admin', role: 'admin' }
  assert.equal((await call('portal/login', undefined, { ...login, role: 'rider' })).statusCode, 401)
  assert.equal(
    (await call('portal/login', undefined, { ...login, password: password + '0' })).statusCode,
    401
  )
  const fresh = await ok('portal/login', undefined, login)
  assert.equal(fresh.account.id, admin.account.id)
  const link = await access('customer2')
  assert.equal((await call('portal/redeem', undefined, { ...link, role: 'admin' })).statusCode, 401)
  const responses = await Promise.all([1, 2].map(() => call('portal/redeem', undefined, link)))
  assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 401])
  const user = responses.find((r) => r.statusCode === 200)!.json()
  assert.equal((await call('portal/members', user)).statusCode, 403)
  assert.equal((await call('portal/access', other, { actor_id: user.account.id })).statusCode, 403)
  const second = await signIn('customer2')
  await ok('portal/password', user, { password })
  assert.equal((await call('portal/me', second)).statusCode, 401)
  assert.equal((await call('portal/access', admin, { actor_id: user.account.id })).statusCode, 403)
  assert.equal(
    (
      await ok('portal/login', undefined, {
        workspace,
        username: 'customer2',
        password,
        role: 'customer'
      })
    ).account.id,
    user.account.id
  )
  await ok('portal/logout', user, {})
  assert.equal((await call('store/board', user)).statusCode, 401)
  const replaced = await access('pizza')
  const expired = await access('pizza')
  assert.equal((await call('portal/redeem', undefined, replaced)).statusCode, 401)
  await pool.query("UPDATE access_links SET expires_at=now()-interval '1 second'")
  assert.equal((await call('portal/redeem', undefined, expired)).statusCode, 401)
  assert.equal(
    (await call('portal/members', admin, { username: 'guest1', role: 'admin' })).statusCode,
    400
  )
  await ok('portal/members', admin, { username: 'guest1', role: 'customer' })
  assert.equal(
    (await call('portal/members', admin, { username: 'GUEST1', role: 'rider' })).statusCode,
    409
  )
  members = (await ok('portal/members', admin)).members
})
test('independent portals share orders only with authorized participants, including dispatch handoff', async () => {
  await ok('portal/members', admin, { username: 'observer', role: 'customer' })
  members = (await ok('portal/members', admin)).members
  const buyer = await signIn('customer1'),
    stranger = await signIn('observer')
  const kitchen = await signIn('dum'),
    wrong = await signIn('pizza')
  const rider = await signIn('rider1'),
    next = await signIn('rider2')
  const guest = await ok('store/session', undefined, { key: randomUUID() })
  const menu = catalog[0]!,
    dish = menu.items[0]!,
    total = unitPrice(menu, dish)
  const body = {
    restaurant_id: kitchen.account.id,
    total,
    items: [{ name: dish.name, quantity: 1, unit_price: total }]
  }
  const key = randomUUID()
  assert.equal((await call('orders', guest.customer, body, key)).statusCode, 400)
  assert.equal(
    (
      await call(
        'orders',
        buyer,
        { ...body, items: [...body.items, ...body.items], total: 2 * total },
        key
      )
    ).statusCode,
    400
  )
  assert.equal(
    (
      await call(
        'orders',
        buyer,
        { ...body, items: [{ ...body.items[0], quantity: 21 }], total: 21 * total },
        key
      )
    ).statusCode,
    400
  )
  const { id } = await ok('orders', buyer, body, key)
  const path = 'orders/' + id
  const status = (a: Account, status: string) => ok(path + '/status', a, { status })
  await Promise.all([1, 2].map(() => ok('store/orders/' + id + '/pay', buyer, {})))
  assert.equal((await ok('orders', buyer, body, key)).id, id)
  for (const user of [other, wrong, stranger, rider, guest.admin]) {
    assert.equal((await list(user)).orders.length, 0)
    assert.equal((await call(path, user)).statusCode, 403)
  }
  assert.equal((await call(path + '/track', other)).statusCode, 403)
  assert.equal(
    (await call('support/ask', stranger, { order_id: id, question: 'Where is my order?' })).statusCode,
    403
  )
  assert.equal((await call('admin/orders/' + id + '/diagnostics', other)).statusCode, 403)
  assert.equal((await list(kitchen)).orders[0].id, id)
  assert.equal((await list(admin)).orders[0].id, id)
  await status(kitchen, 'ACCEPTED')
  await status(kitchen, 'READY')
  const endpoint = (a: Account) => 'riders/' + a.account.id
  await ok(endpoint(rider) + '/location', rider, { lat: menu.lat, lng: menu.lng })
  await ok(endpoint(next) + '/location', next, { lat: areas[0]!.lat, lng: areas[0]!.lng })
  await ok('riders/' + guest.rider.id + '/location', guest.rider, { lat: menu.lat, lng: menu.lng })
  assert.equal((await list(admin)).riders.filter((a: { online: boolean }) => a.online).length, 2)
  await dispatchOne(pool, 5000)
  const offer = (await list(rider)).offers[0]
  assert.equal(offer.order_id, id)
  await ok('store/offline', rider, {})
  assert.equal((await list(rider)).fleet.reserved, 0)
  await dispatchOne(pool, 5000)
  assert.equal(
    (await call(endpoint(rider) + '/offers/' + offer.offer_id + '/accept', rider, {})).statusCode,
    409
  )
  const f = (await list(next)).offers[0]
  await ok(endpoint(next) + '/offers/' + f.offer_id + '/accept', next, {})
  assert.equal((await list(next)).orders[0].id, id)
  assert.equal((await list(rider)).orders.length, 0)
  assert.equal((await list(buyer)).orders[0].rider_id, next.account.id)
  assert.equal((await ok('admin/orders/' + id + '/diagnostics', admin)).offers.length, 2)
  await status(next, 'PICKED_UP')
  await ok('portal/logout', next, {})
  const resumed = await signIn('rider2')
  const board = await list(resumed)
  assert.equal(board.fleet.online, false)
  assert.equal(board.fleet.reserved, 1)
  assert.equal(board.orders[0].status, 'PICKED_UP')
  await ok(endpoint(resumed) + '/location', resumed, { lat: menu.lat, lng: menu.lng })
  await status(resumed, 'DELIVERED')
  assert.equal((await list(buyer)).orders[0].status, 'DELIVERED')
  assert.equal((await list(resumed)).fleet.reserved, 0)
  assert.deepEqual((await list(admin)).totals, { delivered: 1, value: total })
  assert.deepEqual((await list(other)).totals, { delivered: 0, value: 0 })
  await ok('store/offline', resumed, {})
})
test('a new rider login retires the first device and logout races safely with dispatch', async () => {
  const first = await signIn('rider1')
  const endpoint = 'riders/' + first.account.id + '/location'
  const point = { lat: catalog[0]!.lat, lng: catalog[0]!.lng }
  await ok(endpoint, first, point)
  const rider = await signIn('rider1')
  assert.equal((await call(endpoint, first, point)).statusCode, 401)
  assert.equal((await list(rider)).fleet.online, false)
  await ok(endpoint, rider, point)
  const { rows } = await pool.query(
    `WITH ready AS (
      INSERT INTO orders(customer_id,restaurant_id,idempotency_key,fingerprint,total,drop_lat,drop_lng,store_group,status,paid_at)
      SELECT a.id,$2,'race-'||n,'test',1,12,77,a.store_group,'READY',now() FROM actors a CROSS JOIN generate_series(1,2) n WHERE a.id=$1
      RETURNING id)
      INSERT INTO dispatch_jobs(order_id) SELECT id FROM ready RETURNING order_id`,
    [members.find((m) => m.username === 'customer1')!.id, admin.restaurants[0]!.id]
  )
  await dispatchOne(pool, 5000)
  assert.equal((await list(rider)).fleet.reserved, 1)
  await Promise.all([dispatchOne(pool, 5000), ok('portal/logout', rider, {})])
  assert.equal((await call(endpoint, rider, point)).statusCode, 401)
  const fleet = (await list(admin)).riders.find((r: Member) => r.id === first.account.id)
  assert.equal(fleet.online, false)
  assert.equal(fleet.reserved, 0)
  for (const { order_id } of rows) {
    const jobs = await pool.query(
      "SELECT 1 FROM dispatch_jobs WHERE order_id=$1 AND run_at<=now()+interval '2 seconds'",
      [order_id]
    )
    assert.equal(jobs.rowCount, 1)
    await ok('orders/' + order_id + '/status', admin, { status: 'CANCELLED' })
  }
})
test('the active board keeps all 205 live tickets even with a history cap', async () => {
  const buyer = await signIn('customer1')
  const prior = (await list(admin)).totals
  await pool.query(
    `INSERT INTO orders(customer_id,restaurant_id,idempotency_key,fingerprint,total,drop_lat,drop_lng,store_group)
    SELECT a.id,$2,n::text,'test',1,12,77,a.store_group FROM actors a CROSS JOIN generate_series(1,205) n WHERE a.id=$1`,
    [buyer.account.id, buyer.restaurants[0]!.id]
  )
  assert.equal(
    (await list(admin)).orders.filter((o: { status: string }) => o.status === 'PLACED').length,
    205
  )
  await pool.query(
    `INSERT INTO orders(customer_id,restaurant_id,idempotency_key,fingerprint,total,drop_lat,drop_lng,store_group,paid_at,status,rider_id)
    SELECT a.id,$2,'done-'||n,'test',1,12,77,a.store_group,now(),'DELIVERED',$3 FROM actors a CROSS JOIN generate_series(1,207) n WHERE a.id=$1`,
    [buyer.account.id, buyer.restaurants[0]!.id, members.find((m) => m.username === 'rider1')!.id]
  )
  const board = await list(admin)
  assert.equal(board.orders.length, 405)
  assert.equal(board.orders.filter((o: { status: string }) => o.status === 'PLACED').length, 205)
  assert.deepEqual(board.totals, { delivered: prior.delivered + 207, value: prior.value + 207 })
  assert.equal((await list(other)).orders.length, 0)
})
test('logout closes an active tracking connection and denies reconnect', async () => {
  const buyer = await signIn('customer1')
  const menu = catalog[0]!,
    dish = menu.items[0]!,
    total = unitPrice(menu, dish)
  const { id } = await ok(
    'orders',
    buyer,
    {
      restaurant_id: buyer.restaurants[0]!.id,
      total,
      items: [{ name: dish.name, unit_price: total, quantity: 1 }]
    },
    randomUUID()
  )
  const path = 'orders/' + id + '/track'
  const response = await fetch(base + '/api/' + path, {
    headers: { authorization: 'Bearer ' + buyer.token },
    signal: AbortSignal.timeout(5000)
  })
  assert.equal(response.status, 200)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  try {
    const first = await reader.read()
    assert.match(first.value ?? '', /event: snapshot/)
    await ok('portal/logout', buyer, {})
    assert.equal((await reader.read()).done, true)
    assert.equal((await call(path, buyer)).statusCode, 401)
  } finally {
    await reader.cancel()
  }
})
