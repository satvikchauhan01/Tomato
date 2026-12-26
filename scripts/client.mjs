import { createHmac, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const secret = process.env.WEBHOOK_SECRET
assert.ok(secret, 'Load WEBHOOK_SECRET from the local environment')
export const base = 'http://127.0.0.1:' + Number(process.env.PORT ?? 3000)

export async function api(path, user, data, headers = {}, conflictOK = false) {
  const res = await fetch(base + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      ...(user ? { authorization: 'Bearer ' + user.token } : {}),
      ...(data ? { 'content-type': 'application/json' } : {}),
      ...headers
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(10000)
  })
  const result = await res.json()
  if (res.status === 409 && conflictOK) return null
  if (!res.ok) throw new Error(`${path} returned ${res.status} ${result.error?.code}`)
  return result
}
export function status(id, user, status) {
  return api(`orders/${id}/status`, user, { status })
}
export async function pay(id, total) {
  const event = { id: randomUUID(), type: 'payment.succeeded', data: { order_id: id, amount: total } }
  const t = Math.floor(Date.now() / 1000)
  const sig = createHmac('sha256', secret)
    .update(t + '.' + JSON.stringify(event))
    .digest('hex')
  await api('payments/webhook', null, event, { 'x-signature': `t=${t},v1=${sig}` })
}
