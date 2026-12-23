import { isDeepStrictEqual } from 'node:util'
import type { UserProfile } from '../auth/profile.ts'
import type { Cart, GenieEvent, Thread, Usage } from './contracts.ts'
import { visiblePreview } from './contracts.ts'
import type { Intent } from './intent.ts'
import { GenieToolError } from './mcp.ts'
import type { CallTool } from './mcp.ts'
import { planTurn } from './model.ts'

const confirm = /^(?:yes|yes please|confirm|confirm order|confirm the order|place it|go ahead|proceed|i confirm)[.! ]*$/i
const decline = /^(?:no|no thanks|not now|stop|don't place it|do not place it)[.! ]*$/i
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 })
const money = (paise: number) => inr.format(paise / 100)

function showPreview(state: Thread, emit: (event: GenieEvent) => void) {
  if (state.pending) emit({ type: 'preview', ...visiblePreview(state.pending) })
}

function quoteText(cart: Cart) {
  const items = cart.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')
  const eta = cart.etaMinutes === null ? '' : ` with an estimated ${cart.etaMinutes}-minute delivery`
  return `${items} from ${cart.restaurant?.name ?? 'your restaurant'} comes to ${money(cart.totalPaise)}${eta}.`
}

async function previewCart(call: CallTool, state: Thread, emit: (event: GenieEvent) => void) {
  const preview = await call('preview_order')
  state.pending = { preview, approval: 'confirm' }
  showPreview(state, emit)
  return `${quoteText(preview.cart)}\n\nWould you like me to place this order? Reply yes to confirm this preview.`
}

async function approve(call: CallTool, state: Thread, emit: (event: GenieEvent) => void) {
  const pending = state.pending
  if (!pending) return 'There’s no current preview to confirm. Ask me to review your cart first.'
  const { cart, confirmationId, expiresAt } = pending.preview
  const current = (await call('view_cart')).cart
  if (new Date(expiresAt).getTime() <= Date.now() || !isDeepStrictEqual(cart, current)) {
    state.pending = null
    return 'That preview is out of date. Ask me to review your cart again.'
  }
  if (pending.approval === 'confirm' && cart.requiresAboveBudgetAcknowledgement) {
    pending.approval = 'budget'
    showPreview(state, emit)
    return `This total of ${money(cart.totalPaise)} is above your saved ${money(cart.profileBudgetPaise)} budget. Do you approve the higher amount?`
  }
  if (pending.approval !== 'high_total' && cart.requiresHighTotalAcknowledgement) {
    pending.approval = 'high_total'
    showPreview(state, emit)
    return `This order is ${money(cart.totalPaise)}, above ₹2,000. Please confirm once more before I place it.`
  }

  state.pending = null
  const { order } = await call('place_order', {
    confirmationId,
    acknowledgeAboveBudget: cart.requiresAboveBudgetAcknowledgement && pending.approval !== 'confirm',
    acknowledgeHighTotal: pending.approval === 'high_total',
  })
  state.lastOrderId = order.id
  await call('view_cart').catch(() => {})
  return `Order placed with ${order.cart.restaurant?.name ?? 'the restaurant'} for ${money(order.cart.totalPaise)}. I’ll keep its status visible here.`
}

function activeItem(cart: Cart, reference?: string) {
  const term = reference?.trim().toLowerCase()
  if (!term || /^(?:it|this|that|this item|the item)$/.test(term)) {
    return cart.items.length === 1 ? cart.items[0] : undefined
  }
  const matching = cart.items.filter((item) => item.name.toLowerCase().includes(term))
  return matching.length === 1 ? matching[0] : undefined
}

function cartFilters(intent: Intent) {
  return {
    diet: intent.diet,
    allergens: intent.allergens,
    maxTotal: intent.maxTotal,
    maxEtaMinutes: intent.maxEtaMinutes,
  }
}

function searchFilters(intent: Intent, quantity: number, allowAboveBudget: boolean) {
  return {
    ...cartFilters(intent), quantity, allowAboveBudget,
    minSpiceLevel: intent.minSpiceLevel, maxSpiceLevel: intent.maxSpiceLevel,
    query: intent.query, cuisine: intent.cuisine,
  }
}

async function editCart(
  call: CallTool, state: Thread, emit: (event: GenieEvent) => void, intent: Intent, cart: Cart,
) {
  const item = activeItem(cart, intent.dishReference)
  if (!item) return 'Which dish would you like me to change?'
  const allowAboveBudget = cart.requiresAboveBudgetAcknowledgement
    || (cart.constraints.maxTotalPaise ?? 0) > cart.profileBudgetPaise
  if (intent.action === 'quantity') {
    if (intent.quantity === undefined) return `How many servings of ${item.name} would you like?`
    const edited = await call('add_to_cart', {
      dishId: item.dishId, mode: 'set', quantity: intent.quantity, constraints: cartFilters(intent),
      allowAboveBudget,
    })
    if (edited.cart.items.length === 0) return 'I removed that dish. Your cart is empty.'
    if (edited.cart.issues.length) return 'I removed that dish. Review the remaining items before checkout.'
    return previewCart(call, state, emit)
  }

  const restaurantId = cart.restaurant?.id
  if (!restaurantId) return 'Which dish would you like me to swap?'
  const filters = searchFilters(intent, item.quantity, allowAboveBudget)
  const menu = await call('get_menu', { restaurantId, ...filters })
  const candidate = menu.dishes.find((dish) => dish.id !== item.dishId)
  if (!candidate) return 'I couldn’t find a matching swap on this menu. Which other dish would you like to try?'
  await call('add_to_cart', {
    dishId: candidate.id, replaceDishId: item.dishId, quantity: item.quantity,
    constraints: cartFilters(intent), allowAboveBudget,
  })
  return previewCart(call, state, emit)
}

async function shop(
  call: CallTool, state: Thread, emit: (event: GenieEvent) => void,
  intent: Intent, profile: UserProfile, cart: Cart,
) {
  const quantity = Math.max(1, intent.quantity ?? 1)
  const allowAboveBudget = (intent.maxTotal ?? 0) > profile.budget || (quantity >= 8 && Boolean(intent.query))
  const filters = searchFilters(intent, quantity, allowAboveBudget)
  const queries = intent.query === 'dessert' ? ['dessert', 'kulfi', 'gulab jamun'] : [intent.query]
  const options = []
  for (const query of queries) {
    if (cart.restaurant && intent.action === 'order') {
      const menu = await call('get_menu', { restaurantId: cart.restaurant.id, ...filters, query })
      if (menu.canOrder) options.push(...menu.dishes.map((dish) => ({ dish, restaurant: menu.restaurant })))
    } else {
      const search = await call('search_restaurants', { ...filters, query })
      options.push(...search.restaurants.flatMap(({ restaurant, dishes }) => dishes.map((dish) => ({ dish, restaurant }))))
    }
    if (options.length > 0) break
  }
  if (!options.length) return 'I couldn’t find a match within those limits. Would you like to try a different dish or a different restaurant?'
  if (intent.action === 'browse') {
    return options.slice(0, 3).map(({ dish, restaurant }) => {
      const eta = dish.etaMinutes === null ? '' : ` · ${dish.etaMinutes} min`
      return `${dish.name} from ${restaurant.name} · ${money(dish.pricePaise)}${eta}`
    }).join('\n')
  }
  await call('add_to_cart', {
    dishId: options[0].dish.id, quantity, constraints: cartFilters(intent), allowAboveBudget,
  })
  return previewCart(call, state, emit)
}

export async function runTurn(
  call: CallTool, state: Thread, message: string, profile: UserProfile, emit: (event: GenieEvent) => void,
): Promise<{ text: string; usage: Usage }> {
  let usage: Usage = { mode: 'local' }
  try {
    if (confirm.test(message)) return { text: await approve(call, state, emit), usage }
    if (decline.test(message)) {
      state.pending = null
      return { text: 'I’ll leave the cart as it is. You can review it whenever you’re ready.', usage }
    }

    state.pending = null
    const { cart } = await call('view_cart')
    const planned = await planTurn(message, state.messages, profile, cart)
    const { intent } = planned
    usage = planned.usage
    let text: string
    switch (intent.action) {
      case 'clarify':
        text = intent.clarification ?? 'What kind of food are you in the mood for?'
        break
      case 'checkout':
        text = await previewCart(call, state, emit)
        break
      case 'quantity':
      case 'swap':
        text = await editCart(call, state, emit, intent, cart)
        break
      case 'track':
      case 'cancel': {
        if (!state.lastOrderId) {
          text = 'I don’t have an order from this chat to track or cancel yet.'
          break
        }
        const name = intent.action === 'cancel' ? 'cancel_order' : 'track_order'
        const { order } = await call(name, { orderId: state.lastOrderId })
        text = `Your order is ${order.status.toLowerCase().replaceAll('_', ' ')}.`
        break
      }
      default:
        text = await shop(call, state, emit, intent, profile, cart)
    }
    return { text, usage }
  } catch (error) {
    if (!(error instanceof GenieToolError)) throw error
    const needsPreview = ['STALE_CONFIRMATION', 'CONFIRMATION_EXPIRED', 'CONFIRMATION_USED'].includes(error.code)
    return { text: needsPreview ? 'That confirmation can’t be used. Ask me to review your current cart.' : error.message, usage }
  }
}
