import { isDeepStrictEqual } from 'node:util'
import { normalizeAllergens } from '../auth/profile.ts'
import type { UserProfile } from '../auth/profile.ts'
import type { Cart, GenieEvent, Order, Thread, Usage } from './contracts.ts'
import { visiblePreview } from './contracts.ts'
import { hinglishToolError, isHinglish } from './hinglish.ts'
import type { Intent } from './intent.ts'
import { GenieToolError } from './mcp.ts'
import type { CallTool } from './mcp.ts'
import { currentMealPeriod, mealLabels } from './mealtime.ts'
import { planTurn } from './model.ts'

const confirm = /^(?:yes|yes please|confirm|confirm order|confirm the order|place it|go ahead|proceed|i confirm|(?:ji )?haan(?:[, ]+please|[, ]+order kar do)?)[.! ]*$/i
const decline = /^(?:no|no thanks|not now|stop|don't place it|do not place it|(?:abhi )?nah(?:i|in)(?: chahiye)?|order mat kar(?:o|na))[.! ]*$/i
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 })
const money = (paise: number) => inr.format(paise / 100)
type Reply = (english: string, hinglish: string) => string

const hinglishStatus: Record<Order['status'], string> = {
  PLACED: 'Aapka order place ho gaya hai.',
  ACCEPTED: 'Restaurant ne aapka order accept kar liya hai.',
  PREPARING: 'Aapka order taiyaar ho raha hai.',
  OUT_FOR_DELIVERY: 'Aapka order delivery ke liye nikal gaya hai.',
  DELIVERED: 'Aapka order deliver ho gaya hai.',
  CANCELLED: 'Aapka order cancel ho gaya hai.',
}

function showPreview(state: Thread, emit: (event: GenieEvent) => void) {
  if (state.pending) emit({ type: 'preview', ...visiblePreview(state.pending) })
}

function quoteText(cart: Cart, say: Reply) {
  const items = cart.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')
  const eta = cart.etaMinutes === null ? '' : ` with an estimated ${cart.etaMinutes}-minute delivery`
  const etaHinglish = cart.etaMinutes === null ? '' : ` Delivery mein lagbhag ${cart.etaMinutes} minute lagenge.`
  return say(
    `${items} from ${cart.restaurant?.name ?? 'your restaurant'} comes to ${money(cart.totalPaise)}${eta}.`,
    `${cart.restaurant?.name ?? 'Restaurant'} se ${items} ka total ${money(cart.totalPaise)} hai.${etaHinglish}`,
  )
}

function budgetQuestion(cart: Cart, say: Reply) {
  const limit = Math.min(cart.profileBudgetPaise, cart.constraints.maxTotalPaise ?? Infinity)
  return say(
    `This is above your ${money(limit)} budget. Would you like me to place the order at ${money(cart.totalPaise)}? Reply yes to approve.`,
    `Yeh aapke ${money(limit)} ke budget se zyada hai. Kya ${money(cart.totalPaise)} ka order place kar doon? Confirm karne ke liye “haan” likhiye.`,
  )
}

async function previewCart(call: CallTool, state: Thread, emit: (event: GenieEvent) => void, say: Reply, quantityChanged = false) {
  const preview = await call('preview_order')
  const approval = quantityChanged && preview.cart.requiresAboveBudgetAcknowledgement ? 'budget' : 'confirm'
  state.pending = { preview, approval }
  showPreview(state, emit)
  const question = approval === 'budget' ? budgetQuestion(preview.cart, say) : say(
    'Would you like me to place this order? Reply yes to confirm this preview.',
    'Kya main order place kar doon? Confirm karne ke liye “haan” likhiye.',
  )
  return `${quoteText(preview.cart, say)}\n\n${question}`
}

async function approve(call: CallTool, state: Thread, emit: (event: GenieEvent) => void, say: Reply) {
  const pending = state.pending
  if (!pending) return say('There’s no current preview to confirm. Ask me to review your cart first.', 'Abhi confirm karne ke liye koi preview nahi hai. Pehle cart review kar lijiye.')
  const { cart, confirmationId, expiresAt } = pending.preview
  const current = (await call('view_cart')).cart
  if (new Date(expiresAt).getTime() <= Date.now() || !isDeepStrictEqual(cart, current)) {
    state.pending = null
    return say('That preview is out of date. Ask me to review your cart again.', 'Yeh preview ab valid nahi hai. Cart dobara review kar lijiye.')
  }
  if (pending.approval === 'confirm' && cart.requiresAboveBudgetAcknowledgement) {
    pending.approval = 'budget'
    showPreview(state, emit)
    return budgetQuestion(cart, say)
  }
  if (pending.approval !== 'high_total' && cart.requiresHighTotalAcknowledgement) {
    pending.approval = 'high_total'
    showPreview(state, emit)
    return say(
      `This order is ${money(cart.totalPaise)}, above ₹2,000. Please confirm once more before I place it.`,
      `Order ka total ${money(cart.totalPaise)} hai, jo ₹2,000 se zyada hai. Order place karne ke liye ek baar aur “haan” likhiye.`,
    )
  }

  state.pending = null
  const { order } = await call('place_order', {
    confirmationId,
    acknowledgeAboveBudget: cart.requiresAboveBudgetAcknowledgement && pending.approval !== 'confirm',
    acknowledgeHighTotal: pending.approval === 'high_total',
  })
  state.lastOrderId = order.id
  await call('view_cart').catch(() => {})
  return say(
    `Order placed with ${order.cart.restaurant?.name ?? 'the restaurant'} for ${money(order.cart.totalPaise)}. I’ll keep its status visible here.`,
    `${order.cart.restaurant?.name ?? 'Restaurant'} se ${money(order.cart.totalPaise)} ka order place ho gaya hai. Aap yahin iska status dekh sakte hain.`,
  )
}

function activeItem(cart: Cart, reference?: string) {
  const term = reference?.trim().toLowerCase()
  if (!term || /^(?:it|this|that|this item|the item|(?:the )?(?:qty|quantity))$/.test(term)) {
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
    dishQuery: intent.dishQuery, restaurantQuery: intent.restaurantQuery,
    category: intent.category, cuisine: intent.cuisine,
  }
}

const knownIngredients = [
  { words: /\b(?:prawns?|shrimps?|shellfish|crab|lobster|mussels?)\b/i, allergen: 'shellfish' },
  { words: /\b(?:eggs?|omelettes?)\b/i, allergen: 'egg' },
  { words: /\b(?:peanuts?|groundnuts?)\b/i, allergen: 'peanut' },
] as const

function conflictingIngredient(intent: Intent, profile: UserProfile) {
  const dish = intent.dishQuery
  if (!dish) return undefined
  const blocked = normalizeAllergens([...profile.allergens, ...(intent.allergens ?? [])])
  return knownIngredients.find(({ words, allergen }) => words.test(dish) && blocked.includes(allergen))
}

async function editCart(
  call: CallTool, state: Thread, emit: (event: GenieEvent) => void, intent: Intent, cart: Cart, say: Reply,
) {
  const item = activeItem(cart, intent.dishReference)
  if (!item) return say('Which dish would you like me to change?', 'Aap kaunsi dish badalna chahenge?')
  const allowAboveBudget = cart.requiresAboveBudgetAcknowledgement
    || (cart.constraints.maxTotalPaise ?? 0) > cart.profileBudgetPaise
  if (intent.action === 'quantity') {
    if (intent.quantity === undefined) return say(`How many servings of ${item.name} would you like?`, `Aapko ${item.name} ki kitni servings chahiye?`)
    const edited = await call('add_to_cart', {
      dishId: item.dishId, mode: 'set', quantity: intent.quantity, constraints: cartFilters(intent),
      allowAboveBudget: true, requestBudgetApproval: true,
    })
    if (edited.cart.items.length === 0) return say('I removed that dish. Your cart is empty.', 'Dish hata di hai. Aapka cart ab khaali hai.')
    if (edited.cart.issues.length) return say('I removed that dish. Review the remaining items before checkout.', 'Dish hata di hai. Checkout se pehle baaki items review kar lijiye.')
    return previewCart(call, state, emit, say, true)
  }

  const restaurantId = cart.restaurant?.id
  if (!restaurantId) return say('Which dish would you like me to swap?', 'Aap kaunsi dish ki jagah kuch aur lena chahenge?')
  const filters = searchFilters(intent, item.quantity, allowAboveBudget)
  const menu = await call('get_menu', { restaurantId, ...filters })
  const candidate = menu.dishes.find((dish) => dish.id !== item.dishId)
  if (!candidate) return say(
    'I couldn’t find a matching swap on this menu. Which other dish would you like to try?',
    'Is menu mein koi matching dish nahi mili. Aap kaunsi aur dish try karna chahenge?',
  )
  await call('add_to_cart', {
    dishId: candidate.id, replaceDishId: item.dishId, quantity: item.quantity,
    constraints: cartFilters(intent), allowAboveBudget,
  })
  return previewCart(call, state, emit, say)
}

async function shop(
  call: CallTool, state: Thread, emit: (event: GenieEvent) => void,
  intent: Intent, profile: UserProfile, cart: Cart, say: Reply,
) {
  const quantity = Math.max(1, intent.quantity ?? 1)
  const conflict = conflictingIngredient(intent, profile)
  if (conflict) {
    return say(
      `That dish contains an excluded allergen (${conflict.allergen}). Would you like me to look for a different dish?`,
      `Is dish mein ${conflict.allergen} hai, jise aap avoid karna chahte hain. Kya main koi aur dish dhoondhun?`,
    )
  }
  const period = intent.mealPeriod === 'now' ? currentMealPeriod() : intent.mealPeriod
  const allowAboveBudget = !period && ((intent.maxTotal ?? 0) > profile.budget || (quantity >= 8 && Boolean(intent.dishQuery)))
  const filters = searchFilters(intent, quantity, allowAboveBudget)
  let groups = cart.restaurant && intent.action === 'order'
    ? [await call('get_menu', { restaurantId: cart.restaurant.id, ...filters })].filter((menu) => menu.canOrder)
    : (await call('search_restaurants', { ...filters, mealPeriod: period })).restaurants
  const showAlternatives = Boolean(period && !groups.length)
  if (showAlternatives) groups = (await call('search_restaurants', filters)).restaurants
  const options = groups.flatMap(({ restaurant, dishes }) => dishes.map((dish) => ({ dish, restaurant })))
  if (!options.length) return say(
    'I couldn’t find a match within those limits. Would you like to try a different dish or a different restaurant?',
    'Aapki conditions ke hisaab se koi dish nahi mili. Kya aap koi aur dish ya restaurant try karna chahenge?',
  )
  if (intent.action === 'browse') {
    const list = options.slice(0, 3).map(({ dish, restaurant }) => {
      const eta = dish.etaMinutes === null ? '' : ` · ${dish.etaMinutes} min`
      return say(`${dish.name} from ${restaurant.name} · ${money(dish.pricePaise)}${eta}`, `${restaurant.name} se ${dish.name} · ${money(dish.pricePaise)}${eta}`)
    }).join('\n')
    if (!period) return list
    const meal = mealLabels[period]
    const heading = showAlternatives
      ? say(`I couldn’t find a match for ${meal.english}. These other dishes fit your limits:`, `${meal.hinglish} ke liye matching dish nahi mili. Yeh doosri dishes aapki conditions mein fit hain:`)
      : say(`Here are some options for ${meal.english}:`, `${meal.hinglish} ke liye yeh options hain:`)
    return `${heading}\n\n${list}`
  }
  await call('add_to_cart', {
    dishId: options[0].dish.id, quantity, constraints: cartFilters(intent), allowAboveBudget,
  })
  return previewCart(call, state, emit, say)
}

export async function runTurn(
  call: CallTool, state: Thread, message: string, profile: UserProfile, emit: (event: GenieEvent) => void,
): Promise<{ text: string; usage: Usage }> {
  const hinglish = isHinglish(message)
  const say: Reply = (english, romanHindi) => hinglish ? romanHindi : english
  let usage: Usage = { mode: 'local' }
  try {
    if (confirm.test(message)) return { text: await approve(call, state, emit, say), usage }
    if (decline.test(message)) {
      state.pending = null
      return { text: say('I’ll leave the cart as it is. You can review it whenever you’re ready.', 'Theek hai, cart jaisa hai waisa hi rahega. Aap baad mein review kar sakte hain.'), usage }
    }

    state.pending = null
    const { cart } = await call('view_cart')
    const planned = await planTurn(message, state.messages, profile, cart)
    const { intent } = planned
    usage = planned.usage
    let text: string
    switch (intent.action) {
      case 'clarify':
        text = say(intent.clarification ?? 'What kind of food are you in the mood for?', 'Aapko kis tarah ka khana chahiye?')
        break
      case 'checkout':
        text = await previewCart(call, state, emit, say)
        break
      case 'quantity':
      case 'swap':
        text = await editCart(call, state, emit, intent, cart, say)
        break
      case 'track':
      case 'cancel': {
        if (!state.lastOrderId) {
          text = say('I don’t have an order from this chat to track or cancel yet.', 'Is chat mein abhi koi order nahi hai jise track ya cancel kar sakein.')
          break
        }
        const name = intent.action === 'cancel' ? 'cancel_order' : 'track_order'
        const { order } = await call(name, { orderId: state.lastOrderId })
        text = say(`Your order is ${order.status.toLowerCase().replaceAll('_', ' ')}.`, hinglishStatus[order.status])
        break
      }
      default:
        text = await shop(call, state, emit, intent, profile, cart, say)
    }
    return { text, usage }
  } catch (error) {
    if (!(error instanceof GenieToolError)) throw error
    const needsPreview = ['STALE_CONFIRMATION', 'CONFIRMATION_EXPIRED', 'CONFIRMATION_USED'].includes(error.code)
    if (needsPreview) return { text: say('That confirmation can’t be used. Ask me to review your current cart.', 'Yeh confirmation ab valid nahi hai. Apna cart dobara review kar lijiye.'), usage }
    return { text: say(error.message, hinglishToolError(error.code)), usage }
  }
}
