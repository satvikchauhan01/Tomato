import { createHash } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { Type as T } from '@sinclair/typebox'
import { notifyOrder, transaction, lockSession } from './db.js'
import {
  type Actor,
  type App,
  ApiError,
  object,
  params,
  uuid,
  point,
  money,
  secured,
  requireRole,
  orderResponse
} from './contract.js'
import { catalog, unitPrice } from './catalog.js'
import { closeOffer } from './dispatch.js'

export type Status = 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED'
export type Order = {
  id: string
  status: Status
  total: number
  paid: boolean
  restaurant_id: string
  customer_id: string
  rider_id: string | null
  created_at: Date
  status_at: Date
  assigned_at: Date | null
  dropoff: { lat: number; lng: number }
}

export const columns = `o.id,o.status,o.total,o.paid_at IS NOT NULL AS paid,o.created_at,o.status_at,
  o.assigned_at,o.customer_id,o.restaurant_id,o.rider_id,o.items,
  json_build_object('lat',o.drop_lat,'lng',o.drop_lng) AS dropoff`

export function checkAccess(
  order: (Order & { store_group?: string | null }) | undefined,
  actor: Actor
): asserts order is Order {
  if (!order) throw new ApiError(404, 'NOT_FOUND', 'Order not found')
  if (
    (actor.role === 'admin' && (actor.store ?? null) === (order.store_group ?? null)) ||
    (actor.role === 'customer' && actor.sub === order.customer_id) ||
    (actor.role === 'restaurant' && actor.sub === order.restaurant_id) ||
    (actor.role === 'rider' && actor.sub === order.rider_id)
  )
    return
  throw new ApiError(403, 'FORBIDDEN', 'Order belongs to another account')
}

export async function getOrder(db: Pool | PoolClient, id: string, actor: Actor, lock = false) {
  const {
    rows: [order]
  } = await db.query<Order & { store_group?: string | null }>(
    `SELECT ${columns},o.store_group FROM orders o WHERE o.id=$1 ${lock ? 'FOR UPDATE' : ''}`,
    [id]
  )
  checkAccess(order, actor)
  delete order.store_group
  return order
}

const next: Partial<Record<Status, Status>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'READY',
  READY: 'PICKED_UP',
  PICKED_UP: 'DELIVERED'
}

function validateTransition(o: Order, target: Status, actor: Actor) {
  if (target === 'CANCELLED') {
    if (actor.role === 'rider') throw new ApiError(403, 'FORBIDDEN', 'Riders cannot cancel')
    if (o.status === 'PLACED' || (actor.role !== 'customer' && ['ACCEPTED', 'READY'].includes(o.status)))
      return
  } else if (next[o.status] === target) {
    const kitchen = target === 'ACCEPTED' || target === 'READY'
    if (actor.role !== 'admin' && actor.role !== (kitchen ? 'restaurant' : 'rider'))
      throw new ApiError(403, 'FORBIDDEN', 'This action requires a different role')
    if (!o.paid) throw new ApiError(409, 'PAYMENT_REQUIRED', 'A successful payment is required')
    if (!kitchen && !o.rider_id) throw new ApiError(409, 'NO_RIDER', 'Awaiting a rider')
    return
  }
  throw new ApiError(409, 'ILLEGAL_TRANSITION', `Cannot move from ${o.status} to ${target}`)
}

const entry = object({
  name: T.String({ minLength: 1, maxLength: 120, pattern: '\\S' }),
  quantity: T.Integer({ minimum: 1, maximum: 100 }),
  unit_price: money
})
const createBody = object({
  restaurant_id: uuid,
  total: money,
  dropoff: T.Optional(point),
  delivery_note: T.Optional(T.String({ maxLength: 150 })),
  items: T.Optional(T.Array(entry, { minItems: 1, maxItems: 100 }))
})
const responses = { 200: orderResponse }
const tags = ['Orders']

export function orderRoutes(app: App, pool: Pool) {
  app.post(
    '/api/orders',
    {
      schema: {
        tags,
        security: secured,
        summary: 'Place an unpaid order as a customer',
        description:
          'Positive integer total in minor units. Dropoff defaults to the customer location. If provided, item prices must add up to total.',
        headers: T.Object({
          'idempotency-key': T.String({ minLength: 1, maxLength: 128, pattern: '\\S' })
        }),
        body: createBody,
        response: { ...responses, 201: orderResponse }
      }
    },
    async (req, reply) => {
      requireRole(req, 'customer')
      const key = req.headers['idempotency-key']
      const { restaurant_id, total, dropoff, items, delivery_note } = req.body
      if (req.user.store) {
        const {
          rows: [restaurant]
        } = await pool.query('SELECT store_key FROM actors WHERE id=$1 AND store_group=$2', [
          restaurant_id,
          req.user.store
        ])
        const kitchen = catalog.find((k) => k.key === restaurant?.store_key)
        if (
          !kitchen ||
          !items?.length ||
          new Set(items.map((i) => i.name)).size !== items.length ||
          items.some((i) => i.quantity > 20) ||
          items.some(
            (item) =>
              !kitchen.items.some(
                (d) => d.name === item.name && unitPrice(kitchen, d) === item.unit_price
              )
          )
        )
          throw new ApiError(400, 'INVALID_MENU', 'Use the current menu for this restaurant')
      }
      if (items && items.reduce((sum, i) => sum + i.quantity * i.unit_price, 0) !== total)
        throw new ApiError(400, 'INVALID_TOTAL', 'Item prices do not match total')
      const fingerprint = createHash('sha256')
        .update(
          JSON.stringify([
            restaurant_id,
            total,
            dropoff?.lat,
            dropoff?.lng,
            ...(delivery_note ? [delivery_note] : []),
            items?.map((i) => [i.name, i.quantity, i.unit_price])
          ])
        )
        .digest('hex')
      const args = [req.user.sub, key]
      const result = await transaction(pool, async (db) => {
        await lockSession(db, req.user)
        const {
          rows: [created]
        } = await db.query<{ id: string }>(
          `
        INSERT INTO orders(customer_id,idempotency_key,restaurant_id,total,drop_lat,drop_lng,items,fingerprint,delivery_note,store_group)
        SELECT c.id,$2,r.id,$4,coalesce($5,c.lat),coalesce($6,c.lng),$7,$8,$9,c.store_group
        FROM actors c,actors r WHERE c.id=$1 AND c.role='customer' AND r.id=$3 AND r.role='restaurant' AND c.store_group IS NOT DISTINCT FROM r.store_group
        ON CONFLICT (customer_id,idempotency_key) DO NOTHING RETURNING id`,
          [
            ...args,
            restaurant_id,
            total,
            dropoff?.lat,
            dropoff?.lng,
            JSON.stringify(items),
            fingerprint,
            delivery_note
          ]
        )
        if (created) return { order: await getOrder(db, created.id, req.user), code: 201 }
        const {
          rows: [existing]
        } = await db.query(
          `SELECT id,fingerprint FROM orders
        WHERE customer_id=$1 AND idempotency_key=$2`,
          args
        )
        if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Restaurant or customer not found')
        if (existing.fingerprint !== fingerprint)
          throw new ApiError(409, 'KEY_REUSED', 'Key was used with a different request')
        return { order: await getOrder(db, existing.id, req.user), code: 200 }
      })
      reply.code(result.code)
      return result.order
    }
  )

  app.get(
    '/api/orders/:id',
    {
      schema: {
        tags,
        security: secured,
        params,
        summary: 'Fetch an order you participate in',
        response: responses
      }
    },
    (req) => getOrder(pool, req.params.id, req.user)
  )

  app.post(
    '/api/orders/:id/status',
    {
      schema: {
        tags,
        security: secured,
        params,
        summary: 'Advance or cancel an order',
        description:
          'Restaurant accepts paid orders and marks ready. Assigned rider picks up and delivers. Customer may cancel PLACED. Restaurant or admin may cancel before pickup.',
        body: object({
          status: T.Union(
            ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'].map((s) =>
              T.Literal(s)
            )
          )
        }),
        response: responses
      }
    },
    (req) =>
      transaction(pool, async (db) => {
        await lockSession(db, req.user)
        const id = req.params.id
        const target = req.body.status as Status
        const order = await getOrder(db, id, req.user, true)
        validateTransition(order, target, req.user)
        await db.query('UPDATE orders SET status=$2,status_at=clock_timestamp() WHERE id=$1', [
          id,
          target
        ])
        if (target === 'READY') await db.query('INSERT INTO dispatch_jobs(order_id) VALUES ($1)', [id])
        if (target === 'CANCELLED' || target === 'DELIVERED') {
          await db.query('DELETE FROM dispatch_jobs WHERE order_id=$1', [id])
          await closeOffer(db, id, target === 'CANCELLED' ? 'CANCELLED' : 'COMPLETED')
        }
        await notifyOrder(db, id)
        return getOrder(db, id, req.user)
      })
  )
}
