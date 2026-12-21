import express from 'express'
import type { Request } from 'express'
import { authenticateRequest } from '../auth/request.ts'
import type { Database } from '../db/database.ts'
import { HttpError } from '../http/errors.ts'
import { addToCart, viewCart } from './cart.ts'
import { getMenu, searchRestaurants } from './catalogue.ts'
import { cancelOrder, placeOrder, previewOrder, trackOrder } from './orders.ts'
import { cartMutationSchema, orderIdSchema, placeOrderSchema, restaurantIdSchema, searchSchema } from './schemas.ts'

const numericFilters = [
  'maxPrice', 'minRating', 'maxEtaMinutes', 'minSpiceLevel', 'maxSpiceLevel', 'maxTotal', 'quantity', 'limit',
]

function readFilters(request: Request) {
  const filters: Record<string, unknown> = { ...request.query }
  for (const name of numericFilters) {
    const value = filters[name]
    if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)) filters[name] = Number(value)
  }
  if (typeof filters.allergens === 'string') filters.allergens = filters.allergens.split(',')
  if (filters.allowAboveBudget === 'true' || filters.allowAboveBudget === 'false') {
    filters.allowAboveBudget = filters.allowAboveBudget === 'true'
  }
  return searchSchema.parse(filters)
}

export function createCommerceRouter(db: Database) {
  const router = express.Router()
  router.use(['/restaurants', '/cart', '/orders'], async (request, response, next) => {
    response.set('Cache-Control', 'no-store')
    const user = await authenticateRequest(db, request)
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', 'A valid Twiggy credential is required.')
    response.locals.user = user
    next()
  }, express.json({ limit: '16kb' }))

  router.get('/restaurants', async (request, response) => {
    const restaurants = await searchRestaurants(db, response.locals.user.profile, readFilters(request))
    response.json({ restaurants })
  })

  router.get('/restaurants/:restaurantId/menu', async (request, response) => {
    const restaurantId = restaurantIdSchema.parse(request.params.restaurantId)
    response.json(await getMenu(db, response.locals.user.profile, restaurantId, readFilters(request)))
  })

  router.get('/cart', async (_request, response) => {
    response.json({ cart: await viewCart(db, response.locals.user.id) })
  })

  router.post('/cart/items', async (request, response) => {
    const input = cartMutationSchema.parse(request.body)
    response.json({ cart: await addToCart(db, response.locals.user.id, input) })
  })

  router.post('/orders/preview', async (_request, response) => {
    response.json(await previewOrder(db, response.locals.user.id))
  })

  router.post('/orders', async (request, response) => {
    const input = placeOrderSchema.parse(request.body)
    response.status(201).json({ order: await placeOrder(db, response.locals.user.id, input) })
  })

  router.get('/orders/:orderId', async (request, response) => {
    const orderId = orderIdSchema.parse(request.params.orderId)
    response.json({ order: await trackOrder(db, response.locals.user.id, orderId) })
  })

  router.post('/orders/:orderId/cancel', async (request, response) => {
    const orderId = orderIdSchema.parse(request.params.orderId)
    response.json({ order: await cancelOrder(db, response.locals.user.id, orderId) })
  })

  return router
}
