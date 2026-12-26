import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Pool } from 'pg'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type as T } from '@sinclair/typebox'
import { ApiError, type App, object, uuid, money } from './contract.js'
import { transaction, notifyOrder } from './db.js'

function verify(raw: Buffer, signature: unknown, secret: string) {
  const match = typeof signature === 'string' && /^t=(\d{10}),\s*v1=([0-9a-f]{64})$/i.exec(signature)
  if (!match || Math.abs(Math.floor(Date.now() / 1000) - Number(match[1])) > 300) return false
  const expected = createHmac('sha256', secret)
    .update(match[1] + '.')
    .update(raw)
    .digest()
  return timingSafeEqual(expected, Buffer.from(match[2]!, 'hex'))
}

export function paymentRoutes(app: App, pool: Pool, secret: string) {
  app.register(async (instance) => {
    const scope = instance.withTypeProvider<TypeBoxTypeProvider>()
    scope.removeContentTypeParser('application/json')
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, raw, done) => {
      if (!verify(raw as Buffer, req.headers['x-signature'], secret)) {
        return done(new ApiError(401, 'INVALID_SIGNATURE', 'Invalid or stale signature'))
      }
      try {
        done(null, JSON.parse(raw.toString()))
      } catch {
        done(new ApiError(400, 'INVALID_JSON', 'Invalid JSON payload'))
      }
    })
    scope.post(
      '/api/payments/webhook',
      {
        schema: {
          tags: ['Payments'],
          summary: 'Record one payment per order. Replays return 409.',
          headers: T.Object({
            'x-signature': T.String({
              description: 't=<seconds>,v1=<HMAC-SHA256 of timestamp.rawBody in hex>'
            })
          }),
          body: object({
            id: T.String({ minLength: 1, maxLength: 200, pattern: '\\S' }),
            type: T.Literal('payment.succeeded'),
            data: object({ order_id: uuid, amount: money })
          }),
          response: { 200: object({ order_id: uuid, paid: T.Boolean() }) }
        }
      },
      (req) =>
        transaction(pool, async (db) => {
          const {
            id,
            data: { order_id, amount }
          } = req.body
          const {
            rows: [order]
          } = await db.query('SELECT status,total,paid_at FROM orders WHERE id=$1 FOR UPDATE', [
            order_id
          ])
          if (!order) throw new ApiError(404, 'NOT_FOUND', 'Order not found')
          if (order.paid_at) throw new ApiError(409, 'PAYMENT_REPLAY', 'Order already paid')
          if (order.status !== 'PLACED') throw new ApiError(409, 'ORDER_CLOSED', 'Order is closed')
          if (order.total !== amount)
            throw new ApiError(400, 'AMOUNT_MISMATCH', 'Amount must match the order total')
          const saved = await db.query(
            `INSERT INTO payments(event_id,order_id,amount)
        VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
            [id, order_id, amount]
          )
          if (!saved.rowCount) throw new ApiError(409, 'PAYMENT_REPLAY', 'Event already processed')
          await db.query('UPDATE orders SET paid_at=clock_timestamp() WHERE id=$1', [order_id])
          await notifyOrder(db, order_id)
          return { order_id, paid: true }
        })
    )
  })
}
