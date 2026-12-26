import type { Pool, PoolClient } from 'pg'
import { ApiError, type Actor } from './contract.js'
import { transaction, notifyOrder, lockSession } from './db.js'

// All changes to an order's offers take the order lock first.
export async function closeOffer(
  db: PoolClient,
  orderId: string,
  state: 'CANCELLED' | 'COMPLETED' | 'EXPIRED'
) {
  const { rows } = await db.query<{ rider_id: string }>(
    `
    UPDATE offers SET state=$2 WHERE order_id=$1 AND state IN ('PENDING','ACCEPTED')
      AND ($2 <> 'EXPIRED' OR (state='PENDING' AND expires_at <= clock_timestamp()))
    RETURNING rider_id`,
    [orderId, state]
  )
  if (rows[0]) await db.query('UPDATE riders SET reserved=reserved-1 WHERE id=$1', [rows[0].rider_id])
}

const nearest = `
  WITH origin AS (SELECT ll_to_earth($1,$2) AS pickup)
  SELECT r.id, round(earth_distance(ll_to_earth(p.lat,p.lng),pickup))::int AS distance_m
  FROM positions p JOIN riders r ON r.id=p.rider_id JOIN actors a ON a.id=r.id CROSS JOIN origin
  WHERE r.reserved < r.capacity AND a.store_group IS NOT DISTINCT FROM $5::uuid
    AND p.seen_at > statement_timestamp()-interval '60 seconds'
    AND earth_box(pickup,$3) @> ll_to_earth(p.lat,p.lng)
    AND earth_distance(ll_to_earth(p.lat,p.lng),pickup) <= $3
    AND NOT EXISTS (
      SELECT 1 FROM offers f WHERE f.order_id=$4 AND f.rider_id=r.id
        AND f.state='EXPIRED' AND f.expires_at > statement_timestamp()-interval '60 seconds'
    )
  ORDER BY earth_distance(ll_to_earth(p.lat,p.lng),pickup), r.reserved, r.id
  LIMIT 1 FOR UPDATE OF r SKIP LOCKED FOR SHARE OF p SKIP LOCKED`

// Withdraw the position first. A dispatcher either holds a shared lock on it
// and commits its offer before this scan, or skips this rider entirely.
export async function takeOffline(db: PoolClient, rider: string) {
  await db.query('DELETE FROM positions WHERE rider_id=$1', [rider])
  const { rows: pending } = await db.query(
    `SELECT o.id FROM orders o JOIN offers f ON f.order_id=o.id
    WHERE f.rider_id=$1 AND f.state='PENDING' ORDER BY o.id FOR UPDATE OF o`,
    [rider]
  )
  for (const { id } of pending) {
    const expired = await db.query(
      `UPDATE offers SET expires_at=clock_timestamp()
      WHERE rider_id=$1 AND order_id=$2 AND state='PENDING'`,
      [rider, id]
    )
    if (!expired.rowCount) continue
    await closeOffer(db, id, 'EXPIRED')
    await db.query('UPDATE dispatch_jobs SET run_at=clock_timestamp() WHERE order_id=$1', [id])
    await notifyOrder(db, id)
  }
  const { rows } = await db.query(
    "SELECT id FROM orders WHERE rider_id=$1 AND status IN ('READY','PICKED_UP')",
    [rider]
  )
  for (const order of rows) await notifyOrder(db, order.id)
}

export async function dispatchOne(pool: Pool, radius: number, surgeRadius = radius) {
  return transaction(pool, async (db) => {
    const {
      rows: [job]
    } = await db.query<{ id: string; lat: number; lng: number; store_group: string | null }>(`
      SELECT o.id,a.lat,a.lng,a.store_group FROM dispatch_jobs j
      JOIN orders o ON o.id=j.order_id JOIN actors a ON a.id=o.restaurant_id
      WHERE j.run_at <= statement_timestamp() AND o.status='READY' AND o.rider_id IS NULL
      ORDER BY j.run_at,j.order_id LIMIT 1 FOR UPDATE OF o SKIP LOCKED`)
    if (!job) return false
    // Recheck after locking, in case a previous worker just rescheduled this job.
    const due = await db.query(
      'SELECT 1 FROM dispatch_jobs WHERE order_id=$1 AND run_at<=clock_timestamp()',
      [job.id]
    )
    if (!due.rowCount) return true
    await closeOffer(db, job.id, 'EXPIRED')
    const find = async (metres: number) =>
      (
        await db.query<{ id: string; distance_m: number }>(nearest, [
          job.lat,
          job.lng,
          metres,
          job.id,
          job.store_group
        ])
      ).rows[0]
    let candidate = await find(radius)
    let surge = false
    if (!candidate && surgeRadius > radius) {
      const backlog = await db.query(
        `SELECT 1 FROM dispatch_jobs j JOIN orders o ON o.id=j.order_id
        JOIN actors a ON a.id=o.restaurant_id WHERE a.store_group IS NOT DISTINCT FROM $1::uuid AND NOT EXISTS (
        SELECT 1 FROM offers f WHERE f.order_id=j.order_id AND f.state='PENDING'
      ) OFFSET 19 LIMIT 1`,
        [job.store_group]
      )
      if (backlog.rowCount) {
        candidate = await find(surgeRadius)
        surge = true
      }
    }
    if (!candidate) {
      await db.query(
        `UPDATE dispatch_jobs SET run_at=clock_timestamp()+interval '1 second' WHERE order_id=$1`,
        [job.id]
      )
      return true
    }
    await db.query('UPDATE riders SET reserved=reserved+1 WHERE id=$1', [candidate.id])
    await db.query(
      `
      WITH offered AS (
        INSERT INTO offers(order_id,rider_id,distance_m,surge) VALUES ($1,$2,$3,$4) RETURNING expires_at
      )
      UPDATE dispatch_jobs SET run_at=offered.expires_at FROM offered WHERE order_id=$1`,
      [job.id, candidate.id, candidate.distance_m, surge]
    )
    await notifyOrder(db, job.id)
    return true
  })
}

export async function acceptOffer(pool: Pool, id: string, actor: Actor) {
  const rider = actor.sub
  return transaction(pool, async (db) => {
    await lockSession(db, actor)
    const {
      rows: [order]
    } = await db.query<{ id: string; status: string; rider_id: string | null }>(
      `
      SELECT o.id,o.status,o.rider_id FROM orders o JOIN offers f ON f.order_id=o.id
      WHERE f.id=$1 AND f.rider_id=$2 FOR UPDATE OF o`,
      [id, rider]
    )
    if (!order) throw new ApiError(404, 'NOT_FOUND', 'Offer not found')
    if (order.status !== 'READY' || order.rider_id)
      throw new ApiError(409, 'OFFER_CLOSED', 'Order is no longer available')
    const taken = await db.query(
      `
      UPDATE offers SET state='ACCEPTED', accepted_at=clock_timestamp()
      WHERE id=$1 AND state='PENDING' AND expires_at>clock_timestamp()
        AND EXISTS (SELECT 1 FROM positions WHERE rider_id=$2 AND seen_at>clock_timestamp()-interval '60 seconds')`,
      [id, rider]
    )
    if (!taken.rowCount) throw new ApiError(409, 'OFFER_EXPIRED', 'Offer expired or rider offline')
    await db.query('UPDATE orders SET rider_id=$2, assigned_at=clock_timestamp() WHERE id=$1', [
      order.id,
      rider
    ])
    await db.query('DELETE FROM dispatch_jobs WHERE order_id=$1', [order.id])
    await notifyOrder(db, order.id)
    return order.id
  })
}
