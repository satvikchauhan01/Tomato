import { randomUUID, randomInt } from 'node:crypto'
import { TextDecoderStream } from 'node:stream/web'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { api, base, pay, status } from './client.mjs'

const timeout = process.argv.includes('--timeout')
const near = { lat: randomInt(3500, 4000) / 100, lng: randomInt(7500, 8500) / 100 }
const {
  customers: [customer],
  restaurants: [kitchen],
  riders: [first, second]
} = await api('eval/actors', null, {
  customers: 1,
  restaurants: 1,
  riders: 2,
  rider_capacity: 2,
  near
})
const ping = (r, offset) =>
  api('riders/' + r.id + '/location', r, { lat: near.lat + offset, lng: near.lng })
const inbox = async (r) => (await api('riders/' + r.id + '/offers', r)).offers
const claim = (r, f) => api(`riders/${r.id}/offers/${f.offer_id}/accept`, r, {}, {}, true)
const key = randomUUID()
const place = () =>
  api(
    'orders',
    customer,
    { restaurant_id: kitchen.id, total: 1450, dropoff: { ...near, lat: near.lat + 0.012 } },
    { 'idempotency-key': key }
  )
const { id, total } = await place()
assert.equal((await place()).id, id)
assert.equal(await api('orders/' + id + '/status', kitchen, { status: 'ACCEPTED' }, {}, true), null)
console.log('Order', id, 'reused on retry. Early acceptance blocked.')
const stream = await fetch(`${base}/api/orders/${id}/track`, {
  headers: { authorization: 'Bearer ' + customer.token },
  signal: AbortSignal.timeout(55000)
})
assert.equal(stream.status, 200)
const read = async () => {
  let buffer = ''
  let last
  for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    while (buffer.includes('\n\n')) {
      const end = buffer.indexOf('\n\n')
      const data = buffer.slice(0, end).split('data: ')[1]
      buffer = buffer.slice(end + 2)
      if (!data) continue
      last = JSON.parse(data)
      console.log(
        'SSE',
        last.status,
        last.paid ? 'paid' : 'unpaid',
        last.rider_id ? 'assigned' : '',
        last.eta_seconds === null ? '' : `ETA ${last.eta_seconds}s`
      )
    }
  }
  assert.equal(last.status, 'DELIVERED')
}
const reading = read()
reading.catch(() => {})
await pay(id, total)
await status(id, kitchen, 'ACCEPTED')
await ping(first, 0.001)
await ping(second, 0.004)
await status(id, kitchen, 'READY')
async function waitForOffer(r, ms) {
  const until = Date.now() + ms
  do {
    const offer = (await inbox(r)).find((o) => o.order_id === id)
    if (offer) return offer
    await sleep(200)
  } while (Date.now() < until)
  throw new Error('No offer received within the deadline')
}
const ask = (question) => api('support/ask', customer, { order_id: id, question })
const offer = await waitForOffer(first, 5000)
let rider = first
if (timeout) {
  console.log('Letting the nearest rider offer expire for 30 seconds.')
  const start = Date.now()
  for (let i = 0; i < 6; i++) {
    await sleep(5000)
    await Promise.all([ping(first, 0.001), ping(second, 0.004)])
  }
  const replacement = await waitForOffer(second, 4000)
  assert.equal(await claim(first, offer), null)
  const reason = await ask('Why is it late?')
  assert.equal(reason.delay.code, 'OFFER_TIMEOUT')
  console.log('Late claim blocked after', Date.now() - start, 'ms.', reason.answer)
  rider = second
  assert.ok(await claim(second, replacement))
} else assert.ok(await claim(first, offer))
await sleep(250)
await ping(rider, 0)
await status(id, rider, 'PICKED_UP')
for (const offset of [0.003, 0.006, 0.009, 0.012]) {
  await sleep(400)
  await ping(rider, offset)
  if (offset === 0.006) {
    const current = await ask('Where is my order?')
    console.log(current.answer, current.tool_calls)
  }
}
await status(id, rider, 'DELIVERED')
await reading
console.log('Confirmed delivery from the live stream.')
