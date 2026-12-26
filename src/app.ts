import Fastify from 'fastify'
import jwt from '@fastify/jwt'
import swagger from '@fastify/swagger'
import docs from '@fastify/swagger-ui'
import rateLimit from '@fastify/rate-limit'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { Pool } from 'pg'
import { ApiError, errorBody } from './contract.js'
import { required } from './db.js'
import { actorRoutes } from './actors.js'
import { orderRoutes } from './orders.js'
import { paymentRoutes } from './payments.js'
import { trackingRoutes } from './tracking.js'
import { supportRoutes } from './support.js'
import { storefront } from './storefront.js'
import { routePlanner } from './route.js'

export async function buildApp(
  pool: Pool,
  evaluation = process.env.ENABLE_EVAL === 'true',
  store = process.env.ENABLE_STOREFRONT === 'true'
) {
  const app = Fastify({
    bodyLimit: 65536,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    logger: false
  }).withTypeProvider<TypeBoxTypeProvider>()
  await app.register(jwt, {
    secret: required('JWT_SECRET', 32),
    sign: { algorithm: 'HS256', expiresIn: '12h' },
    verify: { algorithms: ['HS256'] }
  })
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Tomato Live',
        version: '1.0.0',
        description:
          'Dispatch, secure payment and real-time delivery tracking. Use evaluation actors for local JWTs.'
      },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }
      }
    }
  })
  await app.register(docs, { routePrefix: '/docs', uiConfig: { docExpansion: 'list' } })
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found' } })
  )
  app.setErrorHandler(
    (err: Error & { statusCode?: number; validation?: unknown; code?: string }, req, reply) => {
      if (err instanceof ApiError)
        return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } })
      const status = err.statusCode ?? 500
      if (status === 429)
        return reply
          .code(429)
          .send({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Retry later.' } })
      if (status >= 400 && status < 500)
        return reply.code(status).send({
          error: {
            code: 'INVALID_REQUEST',
            message: err.validation ? err.message : 'Invalid request body or content type'
          }
        })
      console.error('Request failed', req.id, req.routeOptions.url, err.code ?? err.name)
      const unavailable =
        /^(08|53|57P|ECONN|ETIMEDOUT|EHOST)/.test(err.code ?? '') ||
        /connection timeout|timeout exceeded/i.test(err.message)
      return reply.code(unavailable ? 503 : 500).send({
        error: unavailable
          ? { code: 'UNAVAILABLE', message: 'Database temporarily unavailable' }
          : { code: 'INTERNAL', message: 'Request could not be completed' }
      })
    }
  )

  app.addHook('onRequest', async (req) => {
    const path = req.routeOptions.url
    if (
      !path?.startsWith('/api/') ||
      path === '/api/payments/webhook' ||
      path === '/api/eval/actors' ||
      path === '/api/store/session' ||
      ['/api/portal/create', '/api/portal/login', '/api/portal/redeem'].includes(path)
    )
      return
    try {
      await req.jwtVerify()
      if (
        (req.user.store && !store) ||
        !req.user.sub ||
        !['customer', 'rider', 'restaurant', 'admin'].includes(req.user.role)
      )
        throw new Error()
    } catch {
      throw new ApiError(401, 'UNAUTHORIZED', 'A valid bearer token is required')
    }
    if (req.user.sid) {
      const session = await pool.query(
        'SELECT 1 FROM portal_sessions WHERE id=$1 AND actor_id=$2 AND expires_at>now()',
        [req.user.sid, req.user.sub]
      )
      if (!session.rowCount) throw new ApiError(401, 'SESSION_EXPIRED', 'Sign in again to continue')
    }
  })
  await app.register(rateLimit, {
    max: (req) => (req.user ? 1200 : 3000),
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.sub ?? req.ip
  })
  app.addHook('onRoute', (route) => {
    if (route.schema && route.url.startsWith('/api/')) {
      route.schema.response = {
        ...(route.schema.response ?? { 200: { type: 'object', additionalProperties: true } }),
        '4xx': errorBody,
        '5xx': errorBody
      }
    }
  })
  if (store) storefront(app, pool)
  else app.get('/', { schema: { hide: true } }, async (_req, reply) => reply.redirect('/docs/'))
  app.get(
    '/health',
    { schema: { tags: ['Operations'], summary: 'Check API and database readiness' } },
    async () => {
      await pool.query('SELECT 1 FROM dispatch_jobs LIMIT 1')
      return { status: 'ok' }
    }
  )
  actorRoutes(app, pool, evaluation)
  orderRoutes(app, pool)
  paymentRoutes(app, pool, required('WEBHOOK_SECRET', 16))
  trackingRoutes(app, pool)
  supportRoutes(app, pool)
  routePlanner(app, pool)
  return app
}
