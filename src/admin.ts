import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import jwt from '@fastify/jwt'
import { required } from './db.js'

const app = Fastify()
await app.register(jwt, { secret: required('JWT_SECRET', 32) })
const token = app.jwt.sign({ sub: randomUUID(), role: 'admin' }, { algorithm: 'HS256', expiresIn: '1h' })
await mkdir('.local', { recursive: true, mode: 0o700 })
await writeFile('.local/admin.token', token, { mode: 0o600 })
console.log('Wrote a one-hour administrator token to .local/admin.token. Keep it private.')
await app.close()
