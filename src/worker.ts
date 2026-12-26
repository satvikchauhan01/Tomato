import { setTimeout as sleep } from 'node:timers/promises'
import { createPool, setting } from './db.js'
import { dispatchOne } from './dispatch.js'

const pool = createPool()
const radius = setting('DISPATCH_RADIUS_M', 5000, 100000)
const surgeRadius = setting('SURGE_RADIUS_M', radius, 100000)
const concurrency = setting('WORKER_CONCURRENCY', 4, 16)
let stopping = false
process.once('SIGINT', () => {
  stopping = true
})
process.once('SIGTERM', () => {
  stopping = true
})

async function loop() {
  while (!stopping) {
    try {
      if (!(await dispatchOne(pool, radius, surgeRadius))) await sleep(200)
    } catch (err) {
      console.error('Dispatch transaction failed, retrying', (err as { code?: string }).code)
      await sleep(1000)
    }
  }
}
console.log('Starting dispatch worker', { concurrency, radius })
await Promise.all(Array.from({ length: concurrency }, loop))
await pool.end()
