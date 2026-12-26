import { createHash, createHmac, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import serveStatic from '@fastify/static'
import type { Pool } from 'pg'
import {
  type App,
  type Actor,
  object,
  params,
  uuid,
  ApiError,
  requireRole,
  secured
} from './contract.js'
import { transaction, required, lockSession } from './db.js'
import { catalog, areas, riderStart } from './catalog.js'
import { portalRoutes } from './portals.js'
import { takeOffline } from './dispatch.js'
import { columns, getOrder } from './orders.js'

type Member = { id: string; role: Actor['role']; store_key: string }
async function openStore(pool: Pool, key: string) {
  const hash = createHash('sha256').update(key).digest('hex')
  return transaction(pool, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [hash])
    const {
      rows: [store]
    } = await db.query('SELECT customer_id FROM storefronts WHERE key_hash=$1', [hash])
    const group: string = store?.customer_id ?? randomUUID()
    if (!store) {
      const people = [
        { ...areas[0]!, id: group, role: 'customer', key: 'customer' },
        { ...riderStart, id: randomUUID(), role: 'rider', key: 'rider' },
        ...catalog.map((k) => ({ ...k, id: randomUUID(), role: 'restaurant' }))
      ]
      await db.query(
        `INSERT INTO actors(id,role,lat,lng,store_group,store_key)
       SELECT id,role,lat,lng,$1,key FROM jsonb_to_recordset($2::jsonb)
       AS x(id uuid,role text,lat float8,lng float8,key text)`,
        [group, JSON.stringify(people)]
      )
      await db.query(
        "INSERT INTO riders(id,capacity) SELECT id,2 FROM actors WHERE store_group=$1 AND role='rider'",
        [group]
      )
      await db.query('INSERT INTO storefronts VALUES ($1,$2)', [hash, group])
    }
    const { rows } = await db.query<Member>(
      'SELECT id,role,store_key FROM actors WHERE store_group=$1',
      [group]
    )
    return { group, rows }
  })
}

function scoped(actor: Actor) {
  if (!actor.store) throw new ApiError(403, 'FORBIDDEN', 'A storefront session is required')
  return actor.store
}

export function storefront(app: App, pool: Pool) {
  const root = resolve('dist/web')
  // Only a website-restricted browser key belongs in the storefront session.
  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim()
  const maps = apiKey ? { apiKey, mapId: process.env.GOOGLE_MAPS_MAP_ID?.trim() || 'DEMO_MAP_ID' } : null
  app.register(serveStatic, { root, prefix: '/store/', decorateReply: false })
  portalRoutes(app, pool, maps)
  for (const path of ['/', '/guest', '/portals', '/customer', '/restaurant', '/rider', '/admin'])
    app.get(path, { schema: { hide: true } }, async (_, reply) =>
      reply
        .type('text/html')
        .header('cache-control', 'no-cache')
        .send(await readFile(resolve(root, 'index.html')))
    )
  const tags = ['Storefront']
  app.post(
    '/api/store/session',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags,
        body: object({ key: uuid }),
        summary: 'Open an isolated collection of demo accounts'
      }
    },
    async (req, reply) => {
      const { group, rows } = await openStore(pool, req.body.key)
      const member = (key: string) => {
        const person = rows.find((a) => a.store_key === key)!
        return {
          id: person.id,
          token: app.jwt.sign({ sub: person.id, role: person.role, store: group })
        }
      }
      reply.header('cache-control', 'no-store')
      return {
        maps,
        customer: member('customer'),
        rider: member('rider'),
        restaurants: catalog.map((k) => member(k.key)),
        admin: { id: group, token: app.jwt.sign({ sub: group, role: 'admin', store: group }) }
      }
    }
  )
  app.get(
    '/api/store/board',
    {
      schema: { tags, security: secured, summary: 'Orders and dispatch data for the active role' }
    },
    async (req) => {
      const group = scoped(req.user)
      const { role, sub, sid } = req.user
      const scope =
        role === 'customer'
          ? 'o.customer_id=$2'
          : role === 'rider'
            ? 'o.rider_id=$2'
            : role === 'restaurant' && sid
              ? 'o.restaurant_id=$2'
              : null
      // A busy day must never push an active ticket out of the board.
      const { rows: orders } = await pool.query(
        `SELECT ${columns},o.delivery_note, f.expires_at AS pending_until
         FROM orders o LEFT JOIN offers f ON o.id=f.order_id AND f.state='PENDING'
         WHERE o.store_group=$1 ${scope ? 'AND ' + scope : ''}
         ORDER BY (o.status NOT IN ('DELIVERED','CANCELLED')) DESC,o.created_at DESC,o.id
         LIMIT (200+(SELECT count(*) FROM orders o WHERE o.store_group=$1
           AND o.status NOT IN ('DELIVERED','CANCELLED') ${scope ? 'AND ' + scope : ''}))`,
        scope ? [group, sub] : [group]
      )
      if (role === 'customer' || role === 'restaurant') return { orders }
      const { rows: riders } = await pool.query(
        `SELECT r.id,r.capacity,r.reserved,c.username,p.lat,p.lng,p.seen_at,
         coalesce(p.seen_at>statement_timestamp()-interval '60 seconds',false) AS online
         FROM actors a JOIN riders r ON r.id=a.id LEFT JOIN positions p ON p.rider_id=r.id
         LEFT JOIN accounts c ON c.actor_id=a.id
         WHERE a.store_group=$1 AND ($2::uuid IS NULL OR r.id=$2)
         ORDER BY online DESC,c.username,r.id`,
        [group, role === 'rider' ? sub : null]
      )
      if (role === 'admin') {
        const {
          rows: [totals]
        } = await pool.query(
          `SELECT count(*)::int AS delivered,coalesce(sum(total),0)::float8 AS value
          FROM orders WHERE store_group=$1 AND status='DELIVERED'`,
          [group]
        )
        return { orders, riders, fleet: riders[0], totals }
      }
      const { rows: offers } = await pool.query(
        `SELECT f.id AS offer_id,f.order_id,f.distance_m,f.expires_at,o.restaurant_id
        FROM offers f JOIN orders o ON o.id=f.order_id WHERE f.rider_id=$1 AND f.state='PENDING'
        AND f.expires_at>clock_timestamp() ORDER BY f.expires_at`,
        [sub]
      )
      return { orders, offers, fleet: riders[0] }
    }
  )
  app.post(
    '/api/store/offline',
    { schema: { tags, security: secured, summary: 'Stop sharing and release pending offers' } },
    async (req) => {
      requireRole(req, 'rider')
      scoped(req.user)
      return transaction(pool, async (db) => {
        await lockSession(db, req.user)
        await takeOffline(db, req.user.sub)
        return { online: false }
      })
    }
  )
  // Only the scoped demo customer can initiate a mock payment, never a browser-supplied amount.
  app.post(
    '/api/store/orders/:id/pay',
    {
      schema: {
        params,
        tags,
        security: secured,
        summary: 'Run mock checkout through the signed payment webhook'
      }
    },
    async (req) => {
      requireRole(req, 'customer')
      scoped(req.user)
      const order = await getOrder(pool, req.params.id, req.user)
      if (order.status === 'CANCELLED')
        throw new ApiError(409, 'ORDER_CLOSED', 'This order was cancelled.')
      if (!order.paid) {
        const payload = JSON.stringify({
          id: 'store-' + order.id,
          type: 'payment.succeeded',
          data: { order_id: order.id, amount: order.total }
        })
        const t = Math.floor(Date.now() / 1000)
        const mac = createHmac('sha256', required('WEBHOOK_SECRET'))
          .update(t + '.' + payload)
          .digest('hex')
        const res = await app.inject({
          url: '/api/payments/webhook',
          method: 'POST',
          payload,
          headers: { 'content-type': 'application/json', 'x-signature': `t=${t},v1=${mac}` }
        })
        if (res.statusCode !== 200 && res.statusCode !== 409)
          throw new ApiError(502, 'PAYMENT_FAILED', 'Mock checkout failed. Retry payment.')
      }
      const updated = await getOrder(pool, order.id, req.user)
      if (!updated.paid) throw new ApiError(409, 'ORDER_CLOSED', 'This order cannot be paid.')
      return updated
    }
  )
}
