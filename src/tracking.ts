import { EventEmitter } from 'node:events'
import type { Pool, PoolClient } from 'pg'
import { type App, type Actor, params, secured, requireRole } from './contract.js'
import { type Order, columns, checkAccess } from './orders.js'
import { type Delivery, deliveries, plan } from './route.js'

type Reading = Order & {
  store_group?: string | null
  rider_location: { lat: number; lng: number; seen_at: string } | null
  online: boolean
  active: Delivery[] | null
  offer_expires_at: Date | null
  expired_offers: number
}

export async function snapshot(pool: Pool, id: string, actor: Actor) {
  const {
    rows: [row]
  } = await pool.query<Reading>(
    `
    SELECT ${columns},o.store_group,
      CASE WHEN p.rider_id IS NOT NULL THEN json_build_object('lat',p.lat,'lng',p.lng,'seen_at',p.seen_at) END AS rider_location,
      coalesce(p.seen_at>statement_timestamp()-interval '60 seconds',false) AS online,
      ${deliveries} AS active,
      (SELECT expires_at FROM offers WHERE order_id=o.id AND state='PENDING' AND expires_at>statement_timestamp()) AS offer_expires_at,
      (SELECT count(*)::int FROM offers WHERE order_id=o.id AND state='EXPIRED') AS expired_offers
    FROM orders o
    LEFT JOIN positions p ON o.rider_id=p.rider_id AND o.status IN ('READY','PICKED_UP')
    WHERE o.id=$1 AND ($2::uuid IS NULL OR EXISTS (
      SELECT 1 FROM portal_sessions WHERE id=$2 AND expires_at>statement_timestamp()
    ))`,
    [id, actor.sid ?? null]
  )
  checkAccess(row, actor)
  delete row.store_group
  const { active, ...visible } = row
  const stop =
    row.online && row.rider_location && active
      ? plan(row.rider_location, active).steps.find((s) => s.order_id === id && s.action === 'dropoff')
      : null
  return {
    ...visible,
    eta_seconds: row.status === 'DELIVERED' ? 0 : (stop?.eta_seconds ?? null),
    remaining_m: stop?.remaining_m ?? null
  }
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>

// One LISTEN session per API process. Refetch authorized snapshots on change or reconnect.
export function trackingRoutes(app: App, pool: Pool) {
  const events = new EventEmitter().setMaxListeners(0)
  let listener: PoolClient | undefined
  let stopping = false
  let retry: NodeJS.Timeout | undefined
  async function listen() {
    if (stopping) return
    try {
      const client = await pool.connect()
      if (stopping) {
        client.release(true)
        return
      }
      listener = client
      const lost = () => {
        if (listener !== client) return
        listener = undefined
        client.release(true)
        if (!stopping) retry = setTimeout(listen, 1000)
      }
      client.once('error', lost)
      client.once('end', lost)
      client.on('notification', (n) => {
        if (n.payload) events.emit(n.payload)
      })
      try {
        await client.query('LISTEN order_change')
        events.emit('refresh')
      } catch {
        lost()
      }
    } catch {
      if (!stopping) retry = setTimeout(listen, 1000)
    }
  }
  app.addHook('onReady', listen)
  app.addHook('preClose', async () => {
    stopping = true
    clearTimeout(retry)
    events.emit('stop')
    const client = listener
    listener = undefined
    client?.release(true)
  })

  app.get(
    '/api/orders/:id/track',
    {
      schema: {
        tags: ['Tracking'],
        security: secured,
        params,
        summary: 'Stream authenticated order snapshots over SSE',
        description:
          'Fetch with Authorization bearer token. Events snapshot, status, location and update contain JSON with status, rider_location, online and eta_seconds. Reconnect for the latest state.',
        produces: ['text/event-stream']
      }
    },
    async (req, reply) => {
      requireRole(req, 'customer', 'admin')
      const id = req.params.id
      let previous = await snapshot(pool, id, req.user)
      const res = reply.raw
      reply.hijack()
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
        Connection: 'keep-alive'
      })
      let offline: NodeJS.Timeout | undefined
      const send = (event: string, data: Snapshot) => {
        if (res.writableEnded || res.destroyed) return
        clearTimeout(offline)
        if (data.online && data.rider_location) {
          const staleAt = Date.parse(data.rider_location.seen_at) + 60000
          offline = setTimeout(() => void refresh(), Math.max(50, staleAt - Date.now() + 10))
        }
        if (res.writableLength > 65536) {
          res.end()
          return
        }
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        if (['CANCELLED', 'DELIVERED'].includes(data.status)) res.end()
      }
      let active = false
      let pending = false
      const stop = () => res.end()
      const refresh = async () => {
        pending = true
        if (active) return
        active = true
        try {
          while (pending && !res.writableEnded && !res.destroyed) {
            pending = false
            const current = await snapshot(pool, id, req.user)
            if (JSON.stringify(current) !== JSON.stringify(previous)) {
              const event =
                current.status !== previous.status
                  ? 'status'
                  : current.rider_location?.seen_at !== previous.rider_location?.seen_at
                    ? 'location'
                    : 'update'
              send(event, current)
              previous = current
            }
          }
        } catch {
          stop()
        } finally {
          active = false
        }
      }
      const heartbeat = setInterval(() => {
        res.write(': keepalive\n\n')
        void refresh()
      }, 10000)
      const expiry = setTimeout(
        stop,
        Math.max(1, (req.user as Actor & { exp: number }).exp * 1000 - Date.now())
      )
      const logout = 'logout:' + req.user.sid
      if (req.user.sid) events.on(logout, stop)
      events.on(id, refresh).on('refresh', refresh).on('stop', stop)
      res.once('close', () => {
        clearInterval(heartbeat)
        clearTimeout(expiry)
        clearTimeout(offline)
        if (req.user.sid) events.off(logout, stop)
        events.off(id, refresh).off('refresh', refresh).off('stop', stop)
      })
      send('snapshot', previous)
      void refresh()
    }
  )
}
