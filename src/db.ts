import { Pool, type PoolClient } from 'pg'
import { ApiError, type Actor } from './contract.js'

// Hold the session through a write so late requests cannot undo sign-out.
export async function lockSession(db: PoolClient, actor: Actor) {
  if (!actor.sid) return
  const result = await db.query(
    'SELECT 1 FROM portal_sessions WHERE id=$1 AND actor_id=$2 AND expires_at>clock_timestamp() FOR SHARE',
    [actor.sid, actor.sub]
  )
  if (!result.rowCount) throw new ApiError(401, 'SESSION_EXPIRED', 'Sign in again to continue')
}

export function required(key: string, min = 1) {
  const value = process.env[key]
  if (!value || value.length < min) throw new Error(`Check ${key} (minimum ${min} characters)`)
  return value
}

export function setting(name: string, defaultValue: number, max: number) {
  const value = Number(process.env[name] ?? defaultValue)
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${name}`)
  return value
}

export function createPool(url = required('DATABASE_URL')) {
  const pool = new Pool({
    connectionString: url,
    max: 20,
    connectionTimeoutMillis: 4000,
    statement_timeout: 8000
  })
  pool.on('error', () => console.error('Idle database connection lost'))
  return pool
}

export async function transaction<T>(pool: Pool, run: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect()
  let discard = false
  try {
    await db.query('BEGIN')
    const result = await run(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    try {
      await db.query('ROLLBACK')
    } catch {
      discard = true
    }
    throw error
  } finally {
    db.release(discard)
  }
}

export async function notifyOrder(db: PoolClient, id: string) {
  await db.query(
    `SELECT pg_notify('order_change',id::text) FROM (
    SELECT $1::uuid AS id UNION
    SELECT id FROM orders WHERE rider_id=(SELECT rider_id FROM orders WHERE id=$1)
      AND status IN ('READY','PICKED_UP')
  ) changes`,
    [id]
  )
}
