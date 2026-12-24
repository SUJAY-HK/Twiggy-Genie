import { z } from 'zod'
import { allergensSchema, dietSchema, rupeesSchema } from '../auth/profile.ts'
import { mealPeriods } from '../catalog/meal-periods.ts'

export const restaurantIdSchema = z.string().regex(/^R\d+$/).max(32)
export const dishIdSchema = z.string().regex(/^D\d+$/).max(32)
export const orderIdSchema = z.uuid()

const constraintFields = {
  diet: dietSchema.optional(),
  allergens: allergensSchema.optional(),
  maxTotal: rupeesSchema.optional(),
  maxEtaMinutes: z.int().positive().optional(),
}

export const constraintsSchema = z.strictObject(constraintFields)
export const searchSchema = z.strictObject({
  ...constraintFields,
  query: z.string().trim().min(1).max(150).optional(),
  dishQuery: z.string().trim().min(1).max(150).optional(),
  restaurantQuery: z.string().trim().min(1).max(150).optional(),
  category: z.literal('dessert').optional(),
  mealPeriod: z.enum(mealPeriods).optional().describe('Filter dishes suitable for a meal or time of day.'),
  cuisine: z.string().trim().min(1).max(100).optional(),
  vegType: z.enum(['veg', 'egg', 'nonveg']).optional(),
  maxPrice: rupeesSchema.optional(),
  minRating: z.number().min(0).max(5).optional(),
  minSpiceLevel: z.int().min(0).max(5).optional(),
  maxSpiceLevel: z.int().min(0).max(5).optional(),
  quantity: z.int().min(1).max(99).default(1),
  limit: z.int().min(1).max(50).optional(),
  allowAboveBudget: z.boolean().default(false),
}).refine(
  (value) => value.minSpiceLevel === undefined || value.maxSpiceLevel === undefined
    || value.minSpiceLevel <= value.maxSpiceLevel,
  { message: 'Minimum spice level cannot exceed maximum spice level.' },
)

export const cartMutationSchema = z.strictObject({
  dishId: dishIdSchema,
  quantity: z.int().min(0).max(99).default(1),
  mode: z.enum(['increment', 'set']).default('increment'),
  replaceDishId: dishIdSchema.optional(),
  constraints: constraintsSchema.optional(),
  allowAboveBudget: z.boolean().default(false),
  requestBudgetApproval: z.boolean().default(false),
}).refine(
  ({ dishId, quantity, mode, replaceDishId }) => quantity === 0
    ? mode === 'set' && replaceDishId === undefined
    : dishId !== replaceDishId,
  { message: 'Remove an item by setting its quantity to zero. A replacement must be a different dish.' },
)

export const placeOrderSchema = z.strictObject({
  confirmationId: z.uuid(),
  acknowledgeAboveBudget: z.boolean().default(false),
  acknowledgeHighTotal: z.boolean().default(false),
})

export type ConstraintsInput = z.infer<typeof constraintsSchema>
export type SearchInput = z.infer<typeof searchSchema>
export type CartMutation = z.infer<typeof cartMutationSchema>
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>
