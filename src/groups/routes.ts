import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { authenticateRequest } from '../auth/request.ts'
import { dishIdSchema, placeOrderSchema, restaurantIdSchema } from '../commerce/schemas.ts'
import type { Database } from '../db/database.ts'
import { HttpError } from '../http/errors.ts'
import { answerInvite, closeGroup, createGroup, groupDashboard, groupMenu, inviteToGroup, placeGroup, previewGroup, setGroupItem, viewGroup, viewInvite } from './service.ts'

const uuid = z.uuid()
const start = z.strictObject({ restaurantId: restaurantIdSchema })
const invite = z.strictObject({ email: z.string().trim().max(254).toLowerCase().pipe(z.email()) })
const responseInput = z.strictObject({ accept: z.boolean(), confirmedDeliveryCity: z.string().min(1).max(80).optional() })
const item = z.strictObject({ dishId: dishIdSchema, quantity: z.int().min(0).max(99), memberId: uuid.optional() })

export function createGroupsRouter(db: Database) {
  const router = express.Router()
  const writeLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many group order changes. Try again in a minute.' } },
  })
  router.use('/groups', async (request, response, next) => {
    response.set('Cache-Control', 'no-store')
    const user = await authenticateRequest(db, request)
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to use group orders.')
    response.locals.userId = user.id
    next()
  }, express.json({ limit: '4kb' }))

  router.get('/groups', async (_request, response) => {
    response.json(await groupDashboard(db, response.locals.userId))
  })
  router.post('/groups', writeLimit, async (request, response) => {
    response.status(201).json(await createGroup(db, response.locals.userId, start.parse(request.body).restaurantId))
  })
  router.get('/groups/invites/:id', async (request, response) => {
    response.json(await viewInvite(db, response.locals.userId, uuid.parse(request.params.id)))
  })
  router.post('/groups/invites/:id', writeLimit, async (request, response) => {
    const { accept, confirmedDeliveryCity } = responseInput.parse(request.body)
    response.json(await answerInvite(db, response.locals.userId, uuid.parse(request.params.id), accept, confirmedDeliveryCity))
  })
  router.get('/groups/:id', async (request, response) => {
    response.json(await viewGroup(db, response.locals.userId, uuid.parse(request.params.id)))
  })
  router.get('/groups/:id/menu', async (request, response) => {
    response.json(await groupMenu(db, response.locals.userId, uuid.parse(request.params.id)))
  })
  router.post('/groups/:id/invites', writeLimit, async (request, response) => {
    response.status(201).json(await inviteToGroup(db, response.locals.userId, uuid.parse(request.params.id), invite.parse(request.body).email))
  })
  router.patch('/groups/:id/items', writeLimit, async (request, response) => {
    const { dishId, quantity, memberId } = item.parse(request.body)
    await setGroupItem(db, response.locals.userId, uuid.parse(request.params.id), dishId, quantity, memberId)
    response.status(204).end()
  })
  router.post('/groups/:id/preview', writeLimit, async (request, response) => {
    response.json(await previewGroup(db, response.locals.userId, uuid.parse(request.params.id)))
  })
  router.post('/groups/:id/order', writeLimit, async (request, response) => {
    response.status(201).json(await placeGroup(db, response.locals.userId, uuid.parse(request.params.id), placeOrderSchema.parse(request.body)))
  })
  router.post('/groups/:id/close', writeLimit, async (request, response) => {
    await closeGroup(db, response.locals.userId, uuid.parse(request.params.id))
    response.status(204).end()
  })
  return router
}
