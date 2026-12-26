import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type as T, type TProperties } from '@sinclair/typebox'

export type App = FastifyInstance<
  import('node:http').Server,
  import('node:http').IncomingMessage,
  import('node:http').ServerResponse,
  import('fastify').FastifyBaseLogger,
  TypeBoxTypeProvider
>
export type Role = 'customer' | 'restaurant' | 'rider' | 'admin'
export type Actor = { sub: string; role: Role; store?: string; sid?: string }

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: Actor
    user: Actor
  }
}

export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string
  ) {
    super(message)
  }
}

export function requireRole(req: FastifyRequest, ...roles: Role[]) {
  if (!roles.includes(req.user.role))
    throw new ApiError(403, 'FORBIDDEN', 'Role cannot perform this action')
}

export function requireRider(req: FastifyRequest, id: string) {
  requireRole(req, 'rider')
  if (req.user.sub !== id) throw new ApiError(403, 'FORBIDDEN', 'Use your own rider ID')
}

export function object<P extends TProperties>(properties: P) {
  return T.Object(properties, { additionalProperties: false })
}

export const uuid = T.String({ format: 'uuid', pattern: '^[0-9a-f-]+$' })
export const params = object({ id: uuid })
export const point = object({
  lat: T.Number({ minimum: -90, maximum: 90 }),
  lng: T.Number({ minimum: -180, maximum: 180 })
})
export const money = T.Integer({
  minimum: 1,
  maximum: 2147483647,
  description: 'Integer minor currency units'
})
export const secured = [{ bearerAuth: [] }]
export const errorBody = object({ error: object({ code: T.String(), message: T.String() }) })
export const orderResponse = T.Object(
  {
    id: uuid,
    customer_id: uuid,
    restaurant_id: uuid,
    rider_id: T.Union([uuid, T.Null()]),
    total: money,
    status: T.String(),
    paid: T.Boolean(),
    dropoff: point,
    created_at: T.Unsafe<Date>({ type: 'string', format: 'date-time' }),
    status_at: T.Unsafe<Date>({ type: 'string', format: 'date-time' })
  },
  { additionalProperties: true }
)
