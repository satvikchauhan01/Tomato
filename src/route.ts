import type { Pool } from 'pg'
import { type App, params, secured, requireRider } from './contract.js'

type Point = { lat: number; lng: number }
export type Delivery = {
  id: string
  status: 'READY' | 'PICKED_UP'
  pickup: Point
  dropoff: Point
}
type Stop = Point & { order_id: string; action: 'pickup' | 'dropoff' }

// This subquery uses the same MVCC snapshot as the position read.
export const deliveries = `(SELECT json_agg(json_build_object('id',d.id,'status',d.status,
    'pickup',json_build_object('lat',k.lat,'lng',k.lng),
    'dropoff',json_build_object('lat',d.drop_lat,'lng',d.drop_lng)) ORDER BY d.assigned_at,d.id)
  FROM orders d JOIN actors k ON d.restaurant_id=k.id
  WHERE d.rider_id=p.rider_id AND d.status IN ('READY','PICKED_UP'))`

function distance(a: Point, b: Point) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2
  return 12742000 * Math.asin(Math.sqrt(Math.min(h, 1)))
}

function stops(d: Delivery): Stop[] {
  const result: Stop[] = []
  if (d.status === 'READY') result.push({ ...d.pickup, order_id: d.id, action: 'pickup' })
  result.push({ ...d.dropoff, order_id: d.id, action: 'dropoff' })
  return result
}

// Interleave two chains without ever putting a dropoff before its own pickup.
function interleave(a: Stop[], b: Stop[]): Stop[][] {
  if (!a.length || !b.length) return [[...a, ...b]]
  return [
    ...interleave(a.slice(1), b).map((tail) => [a[0]!, ...tail]),
    ...interleave(a, b.slice(1)).map((tail) => [b[0]!, ...tail])
  ]
}
function measure(start: Point, path: Stop[]) {
  let at = start
  let metres = 0
  let service = 0
  const steps = path.map((stop, index) => {
    const leg = distance(at, stop)
    metres += leg
    if (stop.action === 'pickup' && !(leg < 1 && path[index - 1]?.action === 'pickup')) service += 90
    at = stop
    const eta_seconds = Math.ceil((metres * 1.25) / 5) + service
    if (stop.action === 'dropoff') service += 30
    return { ...stop, remaining_m: Math.round(metres), eta_seconds }
  })
  return { steps, distance_m: Math.round(metres) }
}

export function plan(start: Point, orders: Delivery[]) {
  const candidates =
    orders.length === 2 ? interleave(stops(orders[0]!), stops(orders[1]!)) : [orders.flatMap(stops)]
  const best = candidates
    .map((path) => measure(start, path))
    .sort((a, b) => a.distance_m - b.distance_m)[0]!
  let carried = orders.filter((d) => d.status === 'PICKED_UP').length
  let peak = carried
  for (const stop of best.steps) {
    carried += stop.action === 'pickup' ? 1 : -1
    peak = Math.max(peak, carried)
  }
  return { ...best, batched: orders.length === 2 && peak === 2 }
}

export function routePlanner(app: App, pool: Pool) {
  app.get(
    '/api/riders/:id/route',
    {
      schema: {
        security: secured,
        params,
        tags: ['Riders'],
        summary: 'Shortest legal stop sequence for two active orders'
      }
    },
    async (req) => {
      requireRider(req, req.params.id)
      const {
        rows: [row]
      } = await pool.query<Point & { active: Delivery[] | null; online: boolean }>(
        `
      SELECT p.lat,p.lng, p.seen_at>statement_timestamp()-interval '60 seconds' AS online,
        ${deliveries} AS active FROM positions p WHERE p.rider_id=$1`,
        [req.params.id]
      )
      if (!row?.online) return { online: false, steps: [], batched: false }
      return { online: true, ...plan(row, row.active ?? []) }
    }
  )
}
