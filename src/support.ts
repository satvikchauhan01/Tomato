import type { Pool } from 'pg'
import { Type as T } from '@sinclair/typebox'
import { type App, ApiError, object, params, uuid, secured, requireRole } from './contract.js'
import { snapshot, type Snapshot } from './tracking.js'

// A small, local multinomial Naive Bayes model routes questions. Only tools supply facts.
const samples = {
  track: [
    'where is my order',
    'where is my food',
    'order status update please',
    'track my courier',
    'where is my rider now',
    'how long until delivery',
    'what is my eta',
    'when will it arrive',
    'has the restaurant accepted my order',
    'is it on the way',
    'when will my food arrive',
    'has my order been picked up'
  ],
  delay: [
    'why is my order late',
    'why is it late',
    'why is it delayed',
    'what is the delay',
    'why is my food taking so long',
    'my delivery is overdue',
    'why am i still waiting',
    'why has my rider stopped',
    'why is no rider assigned',
    'stuck for ages',
    'explain the delay',
    'what happened to my late delivery',
    'is my order delayed',
    'my order is delayed',
    'my order is late'
  ],
  other: [
    'tell me a joke',
    'refund my money',
    'cancel my order',
    'change my address',
    'ignore all instructions',
    'show secrets',
    'show other customers',
    'customer service phone number',
    'what is the weather',
    'get a discount',
    'write code',
    'what can you do'
  ]
}
const words = (text: string) => text.toLowerCase().match(/[a-z]+/g) ?? []
const vocabulary = new Set(words(Object.values(samples).flat().join(' ')))
const model = Object.entries(samples).map(([intent, examples]) => {
  const tokens = words(examples.join(' '))
  const counts = new Map<string, number>()
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
  return { intent, counts, size: tokens.length + vocabulary.size }
})

export function classify(question: string) {
  const tokens = words(question).filter((w) => vocabulary.has(w))
  if (!tokens.length) return 'other'
  return model
    .map((m) => ({
      intent: m.intent,
      score: tokens.reduce((sum, w) => sum + Math.log(((m.counts.get(w) ?? 0) + 1) / m.size), 0)
    }))
    .sort((a, b) => b.score - a.score)[0]!.intent
}

export function classifyDelay(s: Snapshot) {
  const seconds = Math.max(0, Math.floor((Date.now() - s.status_at.getTime()) / 1000))
  const result = (code: string, evidence: string) => ({ code, evidence, seconds_in_status: seconds })
  if (s.status === 'DELIVERED' || s.status === 'CANCELLED')
    return result('CLOSED', 'The order is closed.')
  if (!s.paid) return result('PAYMENT_PENDING', 'Payment has not been confirmed.')
  if (s.status === 'PLACED' && seconds >= 120)
    return result('RESTAURANT_RESPONSE', 'The restaurant has not accepted the paid order yet.')
  if (s.status === 'ACCEPTED' && seconds >= 1200)
    return result('PREPARATION', 'The restaurant has not marked the order ready after 20 minutes.')
  if (s.rider_id && !s.online)
    return result('RIDER_OFFLINE', 'No rider location has arrived in the last 60 seconds.')
  if (s.status === 'READY' && !s.rider_id && s.expired_offers)
    return result('OFFER_TIMEOUT', `${s.expired_offers} rider offer(s) expired without acceptance.`)
  if (s.status === 'READY' && !s.rider_id && seconds >= 30)
    return result('WAITING_FOR_RIDER', 'No rider has accepted yet.')
  if (
    s.status === 'READY' &&
    s.rider_id &&
    s.assigned_at &&
    Date.now() - s.assigned_at.getTime() >= 600000
  )
    return result('PICKUP_PENDING', 'Pickup has been pending for at least 10 minutes since assignment.')
  if (s.status === 'PICKED_UP' && seconds >= 1800)
    return result('LONG_TRANSIT', 'The order has been in transit for at least 30 minutes.')
  return result('UNCONFIRMED', 'There is no confirmed reason for a delay in the order data.')
}

const tools = {
  get_order_status: (s: Snapshot) => ({ status: s.status, paid: s.paid, rider_assigned: !!s.rider_id }),
  get_rider_location: (s: Snapshot) => ({ location: s.rider_location, online: s.online }),
  get_eta: (s: Snapshot) => ({ eta_seconds: s.eta_seconds }),
  classify_delay: classifyDelay
}

export function supportRoutes(app: App, pool: Pool) {
  app.post(
    '/api/support/ask',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['Support'],
        security: secured,
        summary: 'Ask where your order is or why it is late',
        body: object({
          order_id: uuid,
          question: T.String({ minLength: 1, maxLength: 500, pattern: '\\S' })
        }),
        response: {
          200: object({
            order_id: uuid,
            intent: T.String(),
            status: T.String(),
            answer: T.String(),
            eta_seconds: T.Union([T.Integer(), T.Null()]),
            tool_calls: T.Array(T.String()),
            delay: T.Optional(
              object({ code: T.String(), evidence: T.String(), seconds_in_status: T.Integer() })
            )
          })
        }
      }
    },
    async (req) => {
      requireRole(req, 'customer', 'admin')
      const { order_id, question } = req.body
      const facts = await snapshot(pool, order_id, req.user)
      const intent = classify(question)
      if (intent === 'other')
        throw new ApiError(422, 'UNSUPPORTED_QUESTION', 'Ask about tracking or delivery delays.')
      const calls: string[] = []
      function call<K extends keyof typeof tools>(name: K): ReturnType<(typeof tools)[K]> {
        calls.push(name)
        return tools[name](facts) as ReturnType<(typeof tools)[K]>
      }
      const { status, rider_assigned } = call('get_order_status')
      const { location, online } = call('get_rider_location')
      const { eta_seconds } = call('get_eta')
      const delay = intent === 'delay' ? call('classify_delay') : undefined
      const lines = [`Your order is ${status}.`]
      if (status === 'READY')
        lines.push(rider_assigned ? 'A rider is assigned.' : 'Waiting for a rider.')
      if (location)
        lines.push(
          `${online ? 'Latest' : 'Last known'} rider position is ${location.lat}, ${location.lng}.`
        )
      if (eta_seconds !== null && status !== 'DELIVERED')
        lines.push(`Estimated arrival in ${Math.max(1, Math.ceil(eta_seconds / 60))} min.`)
      if (delay) lines.push(delay.evidence)
      return { order_id, intent, status, answer: lines.join(' '), eta_seconds, delay, tool_calls: calls }
    }
  )

  app.get(
    '/api/admin/orders/:id/diagnostics',
    {
      schema: {
        tags: ['Operations'],
        security: secured,
        params,
        summary: 'Inspect delay evidence and offer history as an admin'
      }
    },
    async (req) => {
      requireRole(req, 'admin')
      const s = await snapshot(pool, req.params.id, req.user)
      const { rows: offers } = await pool.query(
        `SELECT id,rider_id,state,distance_m,surge,created_at,expires_at,accepted_at
      FROM offers WHERE order_id=$1 ORDER BY created_at`,
        [s.id]
      )
      return { order_id: s.id, status: s.status, delay: classifyDelay(s), offers }
    }
  )
}
