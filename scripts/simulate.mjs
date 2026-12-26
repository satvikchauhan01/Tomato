import { randomUUID, randomInt } from 'node:crypto'
import { api, pay, status } from './client.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'

const n = Number(process.argv[2] ?? 200)
assert.ok(Number.isInteger(n) && n >= 1 && n <= 300, 'Choose 1 to 300 orders')

const start = performance.now()
const elapsed = () => Math.round(performance.now() - start)
const near = { lat: randomInt(1000, 3000) / 100, lng: randomInt(7300, 8500) / 100 }
const orders = new Map()
const assigned = new Map()
const latencies = []
let peak = 0
let pingCount = 0
let retries = 0
let delivered = 0
let batches = 0

async function parallel(list, fn) {
  let index = 0
  await Promise.all(
    Array.from({ length: Math.min(list.length, 20) }, async () => {
      while (index < list.length) {
        const i = index++
        await fn(list[i], i)
      }
    })
  )
}

function ping(rider, point) {
  pingCount++
  return api(`riders/${rider.id}/location`, rider, point)
}
const { riders, customers, restaurants } = await api('eval/actors', null, {
  riders: 100,
  customers: 100,
  restaurants: 10,
  near,
  rider_capacity: 2
})
async function move(tick) {
  await parallel(riders, (r, i) =>
    ping(r, {
      lat: near.lat + 0.002 * Math.sin(i + tick / 12),
      lng: near.lng + 0.002 * Math.cos(i + tick / 12)
    })
  )
}
async function place(_, i) {
  const customer = customers[i % customers.length]
  const kitchen = restaurants[i % restaurants.length]
  const dropoff = { lat: near.lat + 0.003 + (i % 10) / 10000, lng: near.lng + 0.002 }
  const { id, total } = await api(
    'orders',
    customer,
    { restaurant_id: kitchen.id, total: 1200 + i, dropoff },
    { 'idempotency-key': randomUUID() }
  )
  await pay(id, total)
  await status(id, kitchen, 'ACCEPTED')
  orders.set(id, { customer, dropoff, at: elapsed() })
  await status(id, kitchen, 'READY')
}
async function collect(r, i) {
  const { offers } = await api(`riders/${r.id}/offers`, r)
  assert.ok(offers.length <= r.capacity, 'Pending offers exceed capacity')
  for (const { offer_id, order_id } of offers) {
    const record = orders.get(order_id)
    assert.ok(record, 'Unexpected order outside simulation')
    const path = `riders/${r.id}/offers/${offer_id}/accept`
    const attempts = i % 10 === 0 ? 2 : 1
    const results = await Promise.all(Array.from({ length: attempts }, () => api(path, r, {}, {}, true)))
    const wins = results.filter(Boolean)
    assert.equal(wins.length, 1, 'An offer must produce one successful accept')
    retries += attempts - 1
    assert.equal(wins[0].rider_id, r.id)
    assert.equal(wins[0].id, order_id)
    assert.ok(!assigned.has(order_id), 'Duplicate successful assignment')
    assigned.set(order_id, r.id)
    latencies.push(elapsed() - record.at)
    r.active.push(order_id)
    assert.ok(r.active.length <= r.capacity, 'Rider overloaded')
    peak = Math.max(peak, r.active.length)
  }
}
async function deliver(r) {
  if (!r.active.length) return
  await ping(r, near)
  const route = await api('riders/' + r.id + '/route', r)
  if (route.batched) batches++
  for (const { order_id: id, action } of route.steps) {
    assert.ok(r.active.includes(id))
    if (action === 'pickup') await status(id, r, 'PICKED_UP')
    else {
      await ping(r, orders.get(id).dropoff)
      await status(id, r, 'DELIVERED')
      delivered++
    }
  }
  r.active = []
}

await move(0)
for (const r of riders) r.active = []
let tick = 0
let movement
let failure
const timer = setInterval(() => {
  if (!movement)
    movement = move(++tick)
      .catch((err) => {
        failure = err
      })
      .finally(() => {
        movement = undefined
      })
}, 5000)
try {
  await parallel(Array(n), place)
  assert.equal(orders.size, n)
  console.log(`${n} paid READY orders in ${elapsed()} ms. Holding deliveries until capacity fills.`)
  while (assigned.size < n) {
    if (failure) throw failure
    if (elapsed() > 120000) throw new Error(`Timeout after ${assigned.size} assignments`)
    await parallel(riders, collect)
    if (assigned.size - delivered === Math.min(200, n - delivered)) {
      const waiting = [...orders].filter(([id]) => !assigned.has(id))
      await parallel(waiting, async ([id, { customer }]) => {
        const o = await api('orders/' + id, customer)
        assert.equal(o.rider_id, null)
        assert.equal(o.status, 'READY')
      })
      console.log(
        `${assigned.size - delivered} active, ${waiting.length} waiting, ${delivered} delivered`
      )
      await parallel(riders, deliver)
    } else await sleep(350)
  }
  await parallel([...orders], async ([id, { customer }]) => {
    const final = await api('orders/' + id, customer)
    assert.equal(final.rider_id, assigned.get(id))
    assert.equal(final.status, 'DELIVERED')
  })
  latencies.sort((a, b) => a - b)
  assert.equal(delivered, n)
  assert.ok(elapsed() <= 120000, 'Exceeded two-minute target')
  console.log({
    orders: n,
    riders: riders.length,
    uniqueAssignments: assigned.size,
    duplicateAcceptsRejected: retries,
    delivered,
    batches,
    peakActivePerRider: peak,
    pingCount,
    readyToObservedAcceptP95ms: latencies[Math.ceil(n * 0.95) - 1],
    elapsedMs: elapsed()
  })
} finally {
  clearInterval(timer)
  await movement
}
if (failure) throw failure
