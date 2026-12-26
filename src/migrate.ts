import { readFile } from 'node:fs/promises'
import type { Pool } from 'pg'
import { createPool, transaction } from './db.js'

export async function migrate(pool: Pool) {
  const migrations = ['001', '002', '003', '004']
  await transaction(pool, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(190841)')
    await db.query('CREATE TABLE IF NOT EXISTS migrations (version int PRIMARY KEY)')
    for (const version of migrations) {
      const applied = await db.query('INSERT INTO migrations VALUES ($1) ON CONFLICT DO NOTHING', [
        version
      ])
      if (applied.rowCount)
        await db.query(await readFile(new URL(`../db/${version}.sql`, import.meta.url), 'utf8'))
    }
  })
}

if (import.meta.main) {
  const pool = createPool()
  try {
    await migrate(pool)
    console.log('Schema ready')
  } catch (error) {
    console.error('Migration failed', (error as { code?: string }).code)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
