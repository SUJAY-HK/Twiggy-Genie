import { z } from 'zod'
import { addressSchema, dietSchema } from '../auth/profile.ts'
import { dishIdSchema, orderIdSchema, restaurantIdSchema, searchSchema } from '../commerce/schemas.ts'

const pricePaise = z.int().nonnegative().describe('Amount in paise. 100 paise equals 1 rupee.')
const etaMinutes = z.int().nonnegative().nullable().describe('Estimated delivery time in minutes, when available.')
const vegType = z.enum(['veg', 'egg', 'nonveg'])
const spiceLevel = z.int().min(0).max(5)
const dateTime = z.iso.datetime()

const restaurantSchema = z.strictObject({
  id: restaurantIdSchema,
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  isOpen: z.boolean(),
  openHours: z.string(),
  priceBand: z.int(),
})

const dishSchema = z.strictObject({
  id: dishIdSchema,
  name: z.string(),
  vegType,
  jainFriendly: z.boolean(),
  allergens: z.array(z.string()),
  spiceLevel,
  pricePaise,
  prepMinutes: z.int(),
  rating: z.number(),
  etaMinutes,
})

const cartSchema = z.strictObject({
  revision: z.int().nonnegative(),
  restaurant: restaurantSchema.pick({ id: true, name: true, city: true }).nullable(),
  destination: z.strictObject({ city: z.string(), address: addressSchema.nullable() }),
  items: z.array(z.strictObject({
    dishId: dishIdSchema,
    name: z.string(),
    quantity: z.int().positive(),
    unitPricePaise: pricePaise,
    subtotalPaise: pricePaise,
    vegType,
    jainFriendly: z.boolean(),
    allergens: z.array(z.string()),
    spiceLevel,
  })),
  totalPaise: pricePaise,
  etaMinutes,
  constraints: z.strictObject({
    diet: dietSchema,
    allergens: z.array(z.string()),
    maxTotalPaise: pricePaise.nullable(),
    maxEtaMinutes: etaMinutes,
  }),
  profileBudgetPaise: pricePaise,
  requiresAboveBudgetAcknowledgement: z.boolean(),
  requiresHighTotalAcknowledgement: z.boolean(),
  issues: z.array(z.strictObject({ code: z.string(), message: z.string() })),
})

const orderSchema = z.strictObject({
  id: orderIdSchema,
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  placedAt: dateTime,
  cancelledAt: dateTime.nullable(),
  cart: cartSchema,
})

export const emptyInput = z.strictObject({})
export const menuInput = searchSchema.safeExtend({ restaurantId: restaurantIdSchema })
export const orderInput = z.strictObject({ orderId: orderIdSchema })
export const searchOutput = z.strictObject({
  restaurants: z.array(z.strictObject({ restaurant: restaurantSchema, dishes: z.array(dishSchema) })),
})
export const menuOutput = z.strictObject({
  restaurant: restaurantSchema, canOrder: z.boolean(), dishes: z.array(dishSchema),
})
export const cartOutput = z.strictObject({ cart: cartSchema })
export const previewOutput = z.strictObject({
  confirmationId: z.uuid(), expiresAt: dateTime, cart: cartSchema,
})
export const orderOutput = z.strictObject({ order: orderSchema })
