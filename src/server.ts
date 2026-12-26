import { buildApp } from './app.js'
import { createPool, setting } from './db.js'

const pool = createPool()
const app = await buildApp(pool)
const address = await app.listen({
  port: setting('PORT', 3000, 65535),
  host: process.env.HOST ?? '127.0.0.1'
})
console.log(`Tomato Live ready at ${address}/docs`)
async function shutdown() {
  await app.close()
  await pool.end()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
