import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const secret = () => randomBytes(32).toString('hex')
const password = secret()
const template = readFileSync('.env.example', 'utf8')
const settings = template
  .replace('POSTGRES_PASSWORD=', 'POSTGRES_PASSWORD=' + password)
  .replace('DATABASE_URL=', `DATABASE_URL=postgres://tomato:${password}@127.0.0.1:15432/tomato`)
  .replace('JWT_SECRET=', 'JWT_SECRET=' + secret())
  .replace('WEBHOOK_SECRET=', 'WEBHOOK_SECRET=' + secret())
  .replace('ENABLE_EVAL=false', 'ENABLE_EVAL=true')
  .replace('ENABLE_STOREFRONT=false', 'ENABLE_STOREFRONT=true')

writeFileSync('.env', settings, { flag: 'wx', mode: 0o600 })
console.log('Generated local .env with evaluation enabled.')
