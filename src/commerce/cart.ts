import { loadProfileForUpdate } from '../auth/accounts.ts'
import type { UserProfile } from '../auth/profile.ts'
import type { Database, SqlConnection } from '../db/database.ts'
import { deliveryOrigin, loadDishes } from './catalogue.ts'
import { CommerceError, dishConflict, emptyConstraints, estimateEtaMinutes, mergeConstraints, toPaise } from './rules.ts'
import type { CartConstraints } from './rules.ts'
import type { CartMutation } from './schemas.ts'

export type CartState = {
  revision: number
  constraints: CartConstraints
  quantities: Map<string, number>
  requestBudgetApproval?: boolean
}

export async function lockProfile(connection: SqlConnection, userId: string) {
  const profile = await loadProfileForUpdate(connection, userId)
  if (!profile) throw new CommerceError('UNAUTHORIZED', 'A valid Twiggy credential is required.', 401)
  return profile
}

export async function loadCart(connection: SqlConnection, userId: string): Promise<CartState> {
  const { rows: [cart] } = await connection.query<{ revision: number, constraints: CartConstraints & { requestBudgetApproval?: boolean } }>(
    'SELECT revision, constraints FROM carts WHERE user_id = $1', [userId],
  )
  const { rows: items } = await connection.query<{ dishId: string, quantity: number }>(`
    SELECT dish_id AS "dishId", quantity FROM cart_items WHERE user_id = $1 ORDER BY dish_id
  `, [userId])
  const { requestBudgetApproval, ...constraints } = cart?.constraints ?? { ...emptyConstraints, requestBudgetApproval: undefined }
  return {
    revision: cart?.revision ?? 0,
    constraints,
    requestBudgetApproval,
    quantities: new Map(items.map(({ dishId, quantity }) => [dishId, quantity])),
  }
}

export async function saveCart(connection: SqlConnection, userId: string, state: CartState) {
  await connection.query(`
    INSERT INTO carts (user_id, revision, constraints) VALUES ($1, $2, $3::jsonb)
    ON CONFLICT (user_id) DO UPDATE SET revision = EXCLUDED.revision, constraints = EXCLUDED.constraints
  `, [userId, state.revision, JSON.stringify({
    ...state.constraints, ...(state.requestBudgetApproval ? { requestBudgetApproval: true } : {}),
  })])
  await connection.query('DELETE FROM cart_items WHERE user_id = $1', [userId])
  if (state.quantities.size > 0) {
    await connection.query(`
      INSERT INTO cart_items (user_id, dish_id, quantity)
      SELECT $1, dish_id, quantity
      FROM jsonb_to_recordset($2::jsonb) AS lines(dish_id text, quantity integer)
    `, [userId, JSON.stringify([...state.quantities].map(([dish_id, quantity]) => ({ dish_id, quantity })))])
  }
}

type CartIssue = { code: string, message: string }

export async function quoteCart(connection: SqlConnection, profile: UserProfile, state: CartState, lockCatalogue = false) {
  const { constraints, quantities, revision } = state
  const entries = await loadDishes(connection, { dishIds: [...quantities.keys()], lock: lockCatalogue })
  if (entries.length !== quantities.size) throw new CommerceError('DISH_NOT_FOUND', 'A selected dish was not found.', 404)
  const restaurant = entries[0]?.restaurant
  const origin = restaurant ? await deliveryOrigin(connection, profile) : null
  const issues: CartIssue[] = []
  if (entries.some((entry) => entry.restaurant.id !== restaurant?.id)) {
    issues.push({ code: 'MIXED_RESTAURANTS', message: 'A cart can only contain dishes from one restaurant.' })
  }
  if (restaurant && restaurant.city !== profile.city) {
    issues.push({ code: 'OUTSIDE_CITY', message: 'This restaurant does not deliver to your profile city.' })
  }
  if (restaurant && !restaurant.isOpen) {
    issues.push({ code: 'RESTAURANT_CLOSED', message: 'The restaurant is closed.' })
  }

  const items = entries.map((entry) => {
    const conflict = dishConflict(entry, profile, constraints)
    if (conflict === 'ALLERGEN_CONFLICT') {
      issues.push({ code: conflict, message: `${entry.name} contains an excluded allergen.` })
    }
    if (conflict === 'DIET_CONFLICT') {
      issues.push({ code: conflict, message: `${entry.name} is incompatible with the required diet.` })
    }
    const quantity = quantities.get(entry.id)!
    const unitPricePaise = toPaise(entry.price)
    return {
      dishId: entry.id, name: entry.name, quantity, unitPricePaise,
      subtotalPaise: quantity * unitPricePaise, vegType: entry.vegType,
      jainFriendly: entry.jainFriendly, allergens: entry.allergens, spiceLevel: entry.spiceLevel,
    }
  })

  const totalPaise = items.reduce((total, item) => total + item.subtotalPaise, 0)
  const etaMinutes = origin && restaurant
    ? estimateEtaMinutes(origin, restaurant, Math.max(...entries.map((entry) => entry.prepMinutes)))
    : null
  const exceedsRequestLimit = constraints.maxTotalPaise !== null && totalPaise > constraints.maxTotalPaise
  if (exceedsRequestLimit && !state.requestBudgetApproval) {
    issues.push({ code: 'BUDGET_LIMIT_EXCEEDED', message: 'The cart exceeds the requested total.' })
  }
  if (constraints.maxEtaMinutes !== null && (etaMinutes === null || etaMinutes > constraints.maxEtaMinutes)) {
    issues.push({ code: 'ETA_LIMIT_EXCEEDED', message: 'The cart exceeds the requested delivery time.' })
  }

  const profileBudgetPaise = toPaise(profile.budget)
  return {
    revision,
    restaurant: restaurant ? { id: restaurant.id, name: restaurant.name, city: restaurant.city } : null,
    destination: { city: profile.city, address: profile.address },
    items, totalPaise, etaMinutes, constraints, profileBudgetPaise,
    requiresAboveBudgetAcknowledgement: totalPaise > profileBudgetPaise || (exceedsRequestLimit && state.requestBudgetApproval === true),
    requiresHighTotalAcknowledgement: totalPaise > 200_000,
    issues,
  }
}

export type CartQuote = Awaited<ReturnType<typeof quoteCart>>

export function requireValidQuote(quote: CartQuote): void {
  const issue = quote.issues[0]
  if (issue) throw new CommerceError(issue.code, issue.message)
}

export async function viewCart(db: Database, userId: string) {
  return db.transaction(async (tx) => {
    const profile = await lockProfile(tx, userId)
    return quoteCart(tx, profile, await loadCart(tx, userId))
  })
}

export async function addToCart(db: Database, userId: string, input: CartMutation) {
  return db.transaction(async (tx) => {
    const profile = await lockProfile(tx, userId)
    const current = await loadCart(tx, userId)
    const quantities = new Map(current.quantities)
    if (input.replaceDishId && !quantities.delete(input.replaceDishId)) {
      throw new CommerceError('CART_ITEM_NOT_FOUND', 'The item to replace is not in your cart.', 404)
    }
    const previousQuantity = quantities.get(input.dishId) ?? 0
    const quantity = input.mode === 'set' ? input.quantity : previousQuantity + input.quantity
    if (quantity > 99) throw new CommerceError('QUANTITY_LIMIT', 'A cart line can contain up to 99 dishes.', 400)
    if (quantity === 0 && !quantities.delete(input.dishId)) {
      throw new CommerceError('CART_ITEM_NOT_FOUND', 'That dish is not in your cart.', 404)
    }
    if (quantity > 0) quantities.set(input.dishId, quantity)

    const requestedLimit = current.constraints.maxTotalPaise
    const state = {
      revision: current.revision + 1,
      constraints: quantities.size === 0 ? emptyConstraints : mergeConstraints(current.constraints, input.constraints),
      quantities,
      requestBudgetApproval: input.requestBudgetApproval && input.mode === 'set' && !input.replaceDishId
        && previousQuantity > 0 && quantity > 0 && quantity !== previousQuantity
        && input.constraints?.maxTotal === undefined && requestedLimit !== null,
    }
    const quote = await quoteCart(tx, profile, state, true)
    state.requestBudgetApproval &&= requestedLimit !== null && quote.totalPaise > requestedLimit
    if (quantity > 0) {
      requireValidQuote(quote)
      if (quote.requiresAboveBudgetAcknowledgement && !input.allowAboveBudget) {
        throw new CommerceError('ABOVE_PROFILE_BUDGET', 'The cart exceeds your profile budget.')
      }
    }
    await saveCart(tx, userId, state)
    return quote
  })
}
