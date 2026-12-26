import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { Type as T } from '@sinclair/typebox'
import {
  type App,
  type Actor,
  type Role,
  ApiError,
  requireRole,
  object,
  secured,
  uuid
} from './contract.js'
import { catalog, areas, riderStart } from './catalog.js'
import { transaction, lockSession } from './db.js'
import { takeOffline } from './dispatch.js'

const digest = (key: string) => createHash('sha256').update(key).digest('hex')
const name = T.String({ pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$' })
const password = T.String({ minLength: 10, maxLength: 128, pattern: '\\S' })
const role = T.Union([
  T.Literal('customer'),
  T.Literal('restaurant'),
  T.Literal('rider'),
  T.Literal('admin')
])
const tags = ['Portals']
const limited = { rateLimit: { max: 20, timeWindow: '1 minute' } }
const invalid = () =>
  new ApiError(401, 'INVALID_LOGIN', 'Check the workspace, portal, username and password.')
type Member = { id: string; role: Role; username: string; store_key: string; claimed: boolean }
type Identity = { sub: string; role: Role; sid: string; store: string }

async function hashPassword(raw: string, salt = randomBytes(16).toString('hex')) {
  const hash = await new Promise<Buffer>((resolve, reject) =>
    scrypt(raw, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, value) =>
      error ? reject(error) : resolve(value)
    )
  )
  return salt + ':' + hash.toString('hex')
}
function requirePortal(actor: Actor): asserts actor is Identity {
  if (!actor.sid || !actor.store) throw new ApiError(403, 'FORBIDDEN', 'A portal account is required')
}

async function addMember(
  db: PoolClient,
  group: string,
  kind: Role,
  username: string,
  hash: string | null = null
) {
  const location =
    kind === 'restaurant'
      ? catalog.find((k) => k.key === username)!
      : kind === 'rider'
        ? riderStart
        : areas[0]!
  const id = randomUUID()
  await db.query(
    'INSERT INTO actors(id,role,lat,lng,store_group,store_key) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, kind, location.lat, location.lng, group, kind === 'restaurant' ? username : id]
  )
  const created = await db.query(
    `INSERT INTO accounts(actor_id,workspace_id,username,password_hash)
    VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [id, group, username, hash]
  )
  if (!created.rowCount) throw new ApiError(409, 'ACCOUNT_EXISTS', 'This username is already taken.')
  if (kind === 'rider') await db.query('INSERT INTO riders(id,capacity) VALUES ($1,2)', [id])
  return id
}

export function portalRoutes(app: App, pool: Pool, maps: { apiKey: string; mapId: string } | null) {
  async function profile(db: Pool | PoolClient, user: Identity) {
    const {
      rows: [self]
    } = await db.query(
      `SELECT w.name AS workspace,c.username,c.password_hash IS NOT NULL AS claimed
      FROM accounts c JOIN workspaces w ON w.id=c.workspace_id WHERE c.actor_id=$1`,
      [user.sub]
    )
    if (!self) throw invalid()
    const { rows } = await db.query<{ id: string; store_key: string }>(
      `SELECT id,store_key FROM actors
      WHERE store_group=$1 AND role='restaurant'`,
      [user.store]
    )
    const restaurants = catalog.map((k) => ({ id: rows.find((r) => r.store_key === k.key)!.id }))
    return { maps, restaurants, account: { id: user.sub, role: user.role, ...self } }
  }
  async function start(db: PoolClient, id: string, role: Role) {
    if (role === 'rider') {
      // One live login per rider prevents two devices alternating GPS points.
      await db.query('SELECT actor_id FROM accounts WHERE actor_id=$1 FOR UPDATE', [id])
      await db.query('DELETE FROM portal_sessions WHERE actor_id=$1', [id])
      await takeOffline(db, id)
    }
    await db.query('DELETE FROM portal_sessions WHERE expires_at<=now()')
    const {
      rows: [who]
    } = await db.query<Identity>(
      `WITH s AS (
      INSERT INTO portal_sessions(actor_id) VALUES($1) RETURNING id,actor_id)
      SELECT s.id AS sid, a.id AS sub,a.role,a.store_group AS store FROM s JOIN actors a ON a.id=s.actor_id`,
      [id]
    )
    if (!who) throw invalid()
    return { ...(await profile(db, who)), token: app.jwt.sign(who) }
  }
  app.post(
    '/api/portal/create',
    {
      config: limited,
      schema: {
        tags,
        summary: 'Create a private workspace and sign in as its admin',
        body: object({ workspace: name, password })
      }
    },
    async (req, reply) => {
      reply.header('cache-control', 'no-store')
      const hash = await hashPassword(req.body.password)
      return transaction(pool, async (db) => {
        const {
          rows: [workspace]
        } = await db.query(
          'INSERT INTO workspaces(name) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',
          [req.body.workspace.toLowerCase()]
        )
        if (!workspace)
          throw new ApiError(
            409,
            'WORKSPACE_EXISTS',
            'This workspace name is taken. Try a different name or sign in.'
          )
        const group = workspace.id
        const admin = await addMember(db, group, 'admin', 'admin', hash)
        for (const k of catalog) await addMember(db, group, 'restaurant', k.key)
        for (const kind of ['customer', 'rider'] as const) {
          for (const n of [1, 2]) await addMember(db, group, kind, kind + n)
        }
        return start(db, admin, 'admin')
      })
    }
  )
  app.post(
    '/api/portal/login',
    {
      config: limited,
      schema: {
        tags,
        summary: 'Sign in to one portal',
        body: object({ workspace: name, role, username: name, password })
      }
    },
    async (req, reply) => {
      reply.header('cache-control', 'no-store')
      const { workspace, role, username, password } = req.body
      const {
        rows: [row]
      } = await pool.query<{ id: string; password_hash: string | null }>(
        `SELECT a.id,c.password_hash FROM accounts c
      JOIN workspaces w ON w.id=c.workspace_id JOIN actors a ON a.id=c.actor_id
      WHERE w.name=$1 AND c.username=$2 AND a.role=$3`,
        [workspace.toLowerCase(), username.toLowerCase(), role]
      )
      const hash = row?.password_hash
      const result = await hashPassword(password, hash?.split(':')[0])
      if (!hash || !timingSafeEqual(Buffer.from(result), Buffer.from(hash))) throw invalid()
      return transaction(pool, (db) => start(db, row.id, role))
    }
  )
  app.get(
    '/api/portal/me',
    { schema: { tags, security: secured, summary: 'Restore the signed-in portal' } },
    async (req, reply) => {
      requirePortal(req.user)
      reply.header('cache-control', 'no-store')
      return profile(pool, req.user)
    }
  )
  app.post(
    '/api/portal/logout',
    { schema: { tags, security: secured, summary: 'Revoke this portal session' } },
    async (req) => {
      requirePortal(req.user)
      await transaction(pool, async (db) => {
        const removed = await db.query('DELETE FROM portal_sessions WHERE id=$1', [req.user.sid])
        if (!removed.rowCount) return
        if (req.user.role === 'rider') await takeOffline(db, req.user.sub)
        await db.query("SELECT pg_notify('order_change',$1)", ['logout:' + req.user.sid])
      })
      return { signed_out: true }
    }
  )
  app.get(
    '/api/portal/members',
    { schema: { tags, security: secured, summary: 'List workspace members for an admin' } },
    async (req) => {
      requirePortal(req.user)
      requireRole(req, 'admin')
      const { rows } = await pool.query<Member>(
        `SELECT a.id,a.role,a.store_key,c.username,c.password_hash IS NOT NULL AS claimed
      FROM actors a JOIN accounts c ON c.actor_id=a.id WHERE c.workspace_id=$1 AND a.role<>'admin'
      ORDER BY a.role,c.username`,
        [req.user.store]
      )
      return { members: rows }
    }
  )
  app.post(
    '/api/portal/members',
    {
      schema: {
        tags,
        security: secured,
        summary: 'Add another customer or rider to this workspace',
        body: object({
          username: name,
          role: T.Union([T.Literal('customer'), T.Literal('rider')])
        })
      }
    },
    async (req) => {
      requirePortal(req.user)
      requireRole(req, 'admin')
      const group = req.user.store
      return transaction(pool, async (db) => ({
        id: await addMember(db, group, req.body.role, req.body.username.toLowerCase())
      }))
    }
  )
  app.post(
    '/api/portal/access',
    {
      schema: {
        tags,
        security: secured,
        summary: 'Issue a five-minute single-use sign-in for an unclaimed account',
        body: object({ actor_id: uuid })
      }
    },
    async (req, reply) => {
      requirePortal(req.user)
      requireRole(req, 'admin')
      reply.header('cache-control', 'no-store')
      const code = randomUUID()
      const access = await pool.query(
        `INSERT INTO access_links(actor_id,digest)
      SELECT actor_id,$3 FROM accounts WHERE actor_id=$1 AND workspace_id=$2 AND password_hash IS NULL
      ON CONFLICT(actor_id) DO UPDATE SET digest=excluded.digest, expires_at=excluded.expires_at`,
        [req.body.actor_id, req.user.store, digest(code)]
      )
      if (!access.rowCount)
        throw new ApiError(403, 'UNAVAILABLE', 'Select an unclaimed account in this workspace.')
      return { code }
    }
  )
  app.post(
    '/api/portal/redeem',
    {
      config: limited,
      schema: {
        tags,
        summary: 'Exchange a one-time link for a role-bound session',
        body: object({ code: uuid, role })
      }
    },
    async (req, reply) => {
      reply.header('cache-control', 'no-store')
      return transaction(pool, async (db) => {
        const {
          rows: [account]
        } = await db.query(
          `DELETE FROM access_links l USING actors a,accounts c
        WHERE l.digest=$1 AND a.id=l.actor_id AND c.actor_id=a.id AND a.role=$2 AND c.password_hash IS NULL
        AND expires_at>clock_timestamp() RETURNING l.actor_id`,
          [digest(req.body.code), req.body.role]
        )
        if (!account)
          throw new ApiError(
            401,
            'INVALID_LINK',
            'This link is expired or already used. Ask the workspace admin for a new one.'
          )
        const current = await db.query(
          'SELECT 1 FROM accounts WHERE actor_id=$1 AND password_hash IS NULL FOR SHARE',
          [account.actor_id]
        )
        if (!current.rowCount) throw invalid()
        return start(db, account.actor_id, req.body.role)
      })
    }
  )
  app.post(
    '/api/portal/password',
    {
      config: limited,
      schema: {
        tags,
        security: secured,
        summary: 'Set a personal password and retire temporary access',
        body: object({ password })
      }
    },
    async (req) => {
      requirePortal(req.user)
      const { sub, sid } = req.user
      const hash = await hashPassword(req.body.password)
      return transaction(pool, async (db) => {
        await db.query('DELETE FROM access_links WHERE actor_id=$1', [sub])
        const claim = await db.query(
          'UPDATE accounts SET password_hash=$2 WHERE actor_id=$1 AND password_hash IS NULL',
          [sub, hash]
        )
        await lockSession(db, req.user)
        if (!claim.rowCount) throw new ApiError(409, 'CLAIMED', 'This account already has a password.')
        await db.query(
          `WITH revoked AS (DELETE FROM portal_sessions WHERE actor_id=$1 AND id<>$2 RETURNING id)
        SELECT pg_notify('order_change','logout:' || id) FROM revoked`,
          [sub, sid]
        )
        return { claimed: true }
      })
    }
  )
}
