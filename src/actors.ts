import type { Pool } from 'pg'
import { Type as T } from '@sinclair/typebox'
import {
  type App,
  ApiError,
  object,
  point,
  uuid,
  secured,
  requireRider,
  params,
  orderResponse
} from './contract.js'
import { transaction } from './db.js'
import { acceptOffer } from './dispatch.js'
import { getOrder } from './orders.js'

const count = T.Integer({ minimum: 0, maximum: 1000 })
const identity = { id: uuid, token: T.String() }

export function actorRoutes(app: App, pool: Pool, enableEval: boolean) {
  if (enableEval)
    app.post(
      '/api/eval/actors',
      {
        config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
        schema: {
          tags: ['Evaluation'],
          summary: 'Issue test tokens near a pickup. Riders start online.',
          body: object({
            riders: count,
            restaurants: count,
            customers: count,
            near: point,
            rider_capacity: T.Optional(T.Integer({ minimum: 1, maximum: 20, default: 2 }))
          }),
          response: {
            200: object({
              riders: T.Array(object({ ...identity, capacity: T.Integer() })),
              restaurants: T.Array(object(identity)),
              customers: T.Array(object(identity))
            })
          }
        }
      },
      async (req) => {
        const { riders, restaurants, customers, near, rider_capacity = 2 } = req.body
        const records = await transaction(pool, async (db) => {
          const { rows } = await db.query<{ id: string; role: 'customer' | 'rider' | 'restaurant' }>(
            `
        INSERT INTO actors(role,lat,lng)
        SELECT role,$1,$2 FROM (VALUES ('rider',$3::int),('restaurant',$4),('customer',$5)) AS groups(role,n)
        CROSS JOIN LATERAL generate_series(1,n) RETURNING id,role`,
            [near.lat, near.lng, riders, restaurants, customers]
          )
          const ids = rows.filter((a) => a.role === 'rider').map((a) => a.id)
          if (ids.length)
            await db.query(
              `
        WITH created AS (
          INSERT INTO riders(id,capacity) SELECT unnest($1::uuid[]),$2 RETURNING id
        ) INSERT INTO positions(rider_id,lat,lng) SELECT id,$3,$4 FROM created`,
              [ids, rider_capacity, near.lat, near.lng]
            )
          return rows
        })
        const issue = (role: (typeof records)[number]['role']) =>
          records
            .filter((a) => a.role === role)
            .map(({ id }) => ({ id, token: app.jwt.sign({ sub: id, role }) }))
        return {
          riders: issue('rider').map((a) => ({ ...a, capacity: rider_capacity })),
          restaurants: issue('restaurant'),
          customers: issue('customer')
        }
      }
    )

  app.post(
    '/api/riders/:id/location',
    {
      schema: {
        tags: ['Riders'],
        security: secured,
        params,
        body: point,
        summary: 'Update your current GPS position',
        response: {
          200: object({
            ...point.properties,
            seen_at: T.Unsafe<Date>({ type: 'string', format: 'date-time' })
          })
        }
      }
    },
    async (req) => {
      requireRider(req, req.params.id)
      const { lat, lng } = req.body
      const { rows } = await pool.query(
        `
      WITH ping AS (
        INSERT INTO positions(rider_id,lat,lng)
        SELECT $1,$2,$3 WHERE $4::uuid IS NULL OR EXISTS (
          SELECT 1 FROM portal_sessions WHERE id=$4 AND actor_id=$1 AND expires_at>clock_timestamp() FOR SHARE
        )
        ON CONFLICT (rider_id) DO UPDATE SET lat=$2, lng=$3, seen_at=clock_timestamp()
        RETURNING seen_at
      ), changes AS (
        SELECT pg_notify('order_change',id::text) FROM orders
        WHERE rider_id=$1 AND status IN ('READY','PICKED_UP')
      ) SELECT seen_at, (SELECT count(*) FROM changes) AS subscribers FROM ping`,
        [req.params.id, lat, lng, req.user.sid ?? null]
      )
      if (!rows.length) throw new ApiError(401, 'SESSION_EXPIRED', 'Sign in again to continue')
      return { ...req.body, seen_at: rows[0].seen_at }
    }
  )

  app.get(
    '/api/riders/:id/offers',
    {
      schema: {
        tags: ['Riders'],
        security: secured,
        params,
        summary: 'List your open offers',
        response: { 200: object({ offers: T.Array(object({ offer_id: uuid, order_id: uuid })) }) }
      }
    },
    async (req) => {
      requireRider(req, req.params.id)
      const { rows } = await pool.query(
        `SELECT id AS offer_id,order_id FROM offers
      WHERE rider_id=$1 AND state='PENDING' AND expires_at>clock_timestamp() ORDER BY expires_at`,
        [req.params.id]
      )
      return { offers: rows }
    }
  )

  app.post(
    '/api/riders/:id/offers/:offerId/accept',
    {
      schema: {
        tags: ['Riders'],
        security: secured,
        params: object({ id: uuid, offerId: uuid }),
        summary: 'Claim your offer before its 30 second expiry',
        response: { 200: orderResponse }
      }
    },
    async (req) => {
      requireRider(req, req.params.id)
      const id = await acceptOffer(pool, req.params.offerId, req.user)
      return getOrder(pool, id, req.user)
    }
  )
}
