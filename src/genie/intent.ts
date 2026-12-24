import { normalizeAllergens, rupeesSchema } from '../auth/profile.ts'
import type { UserProfile } from '../auth/profile.ts'
import type { MealPeriod } from '../catalog/meal-periods.ts'
import { normalizeHinglish } from './hinglish.ts'

export type Intent = {
  action: 'order' | 'browse' | 'quantity' | 'swap' | 'checkout' | 'track' | 'cancel' | 'clarify'
  dishQuery?: string
  restaurantQuery?: string
  category?: 'dessert'
  mealPeriod?: MealPeriod | 'now'
  cuisine?: string
  dishReference?: string
  quantity?: number
  diet?: UserProfile['diet']
  allergens?: string[]
  maxTotal?: number
  maxEtaMinutes?: number
  minSpiceLevel?: number
  maxSpiceLevel?: number
  clarification?: string
}

const quantities: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const quantityWord = '(\\d{1,2}|zero|one|two|three|four|five|six|seven|eight|nine|ten)'

function numberFrom(word?: string) {
  return word === undefined ? undefined : quantities[word] ?? Number(word)
}

function explicitFilters(text: string): Partial<Intent> {
  const unnegated = text.replace(/\b(?:non|non[- ]?)veg(?:etarian)?\b/g, '')
  const diet = unnegated.match(/\b(jain|egg[- ]?vegetarian|eggetarian|vegetarian|veg)\b/)?.[1]
  const exclusions: string[] = []
  const aliases = /\b(peanuts?|groundnuts?|tree[ -]nuts?|nuts?|dairy|milk|gluten|wheat|soy(?:beans?)?|eggs?|shellfish|prawns?|shrimp|sesame)\b/g
  for (const match of text.matchAll(aliases)) {
    const index = match.index
    const prefix = text.slice(Math.max(0, index - 62), index)
    const suffix = text.slice(index + match[0].length)
    if (!/\b(?:no|without|avoid|excluding|allergic to|allergy to|free from)\s+[^,.!?]{0,40}$/.test(prefix) && !/^[- ]free\b/.test(suffix)) continue
    if (/^(prawns?|shrimp)$/.test(match[0])) exclusions.push('shellfish')
    else if (match[0] === 'wheat') exclusions.push('gluten')
    else if (/^nuts?$/.test(match[0])) exclusions.push('peanut', 'tree_nut')
    else exclusions.push(match[0])
  }
  const time = text.match(/\b(?:in|within|under|at most|max(?:imum)?)\s+(\d{1,3})\s*(?:-\s*)?(?:minutes?|mins?|min)\b/)
  const money = text.match(/\b(?:under|below|less than|up to|budget(?: of| is)?|at most)\s*(?:₹\s*|rs\.?\s*)?([\d,]+(?:\.\d+)?)\b(?!\s*(?:-\s*)?(?:minutes?|mins?|min)\b)|₹\s*([\d,]+(?:\.\d+)?)/)
  const amount = (money?.[1] ?? money?.[2])?.replaceAll(',', '')
  const budget = rupeesSchema.safeParse(amount === undefined ? undefined : Number(amount))
  const filters: Partial<Intent> = {}
  if (diet === 'jain') filters.diet = 'jain'
  else if (diet?.startsWith('egg')) filters.diet = 'eggetarian'
  else if (diet) filters.diet = 'veg'
  if (exclusions.length) filters.allergens = normalizeAllergens(exclusions)
  if (time && Number(time[1]) > 0 && Number(time[1]) <= 300) filters.maxEtaMinutes = Number(time[1])
  if (budget.success) filters.maxTotal = budget.data
  if (/\b(?:less spicy|mild|not (?:too )?spicy|low spice)\b/.test(text)) filters.maxSpiceLevel = 2
  else if (/\bspicy\b/.test(text)) filters.minSpiceLevel = 4
  return filters
}

function dishQuery(text: string): string | undefined {
  const named = text.match(/\b(?:(?:chicken|paneer|egg|prawn|vegetable|veg|masala|mysore|mutton|fish|plain|butter|dal|garlic|chocolate|schezwan)\s+){0,3}(?:biryanis?|fried rice|curr(?:y|ies)|dosas?|momos?|noodles?|pizzas?|burgers?|thalis?|idli|samosas?|rasmalai|gulab jamun|kulfi|ice cream|brownies?)\b/)?.[0]
  return named?.replace(/\bbiryanis\b/g, 'biryani').replace(/\bcurries\b/g, 'curry').replace(/\b(dosa|momo|pizza|burger|thali|samosa|brownie)s\b/g, '$1')
}

function mealSuggestion(text: string): Intent['mealPeriod'] {
  if (!/^(?:(?:can you |please )?(?:show|find|list|suggest|recommend)\b|what (?:should|can) i eat\b)/.test(text)) return
  if (/\blate[- ]night\b/.test(text)) return 'late-night'
  if (/\bsnacks?\b/.test(text)) return 'snack'
  const meal = text.match(/\b(breakfast|lunch|dinner)\b/)?.[1]
  if (meal === 'breakfast' || meal === 'lunch' || meal === 'dinner') return meal
  if (/\b(?:right now|for now|for this time of day)\b/.test(text) || /^what (?:should|can) i eat\b/.test(text)) return 'now'
}

export function interpretRequest(message: string): Intent {
  const text = normalizeHinglish(message.toLowerCase().trim())
  const filters = explicitFilters(text)
  if (/^(?:checkout|check out|review (?:my |the )?(?:order|cart)|preview(?: (?:my|the) order)?|place (?:my |the )?order)[.! ]*$/.test(text)) return { action: 'checkout', ...filters }
  if (/^cancel (?:my |the |this )?(?:order|it)[.! ]*$/.test(text)) return { action: 'cancel' }
  if (/\b(?:track|status|where(?:'s| is) my)\b/.test(text) && /\border\b/.test(text)) return { action: 'track' }

  const swap = text.match(/\b(?:swap|replace)\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\s+(.+)/)
  if (swap) {
    return { ...filters, action: 'swap', dishReference: swap[1].slice(0, 100), dishQuery: dishQuery(swap[2]) }
  }
  const change = text.match(new RegExp(`\\b(?:make|change|set|update)\\s+(.+?)\\s+(?:(?:to|as)\\s+)?${quantityWord}\\b`))
  if (change) return { ...filters, action: 'quantity', dishReference: change[1].replace(/\s+to$/, ''), quantity: numberFrom(change[2]) }
  const removal = text.match(/^remove\s+(?:the\s+)?(.+?)[.!]?$/)
  if (removal) return { ...filters, action: 'quantity', dishReference: removal[1], quantity: 0 }

  const restaurant = text.match(/(?<!\bfree )\bfrom\s+([a-z][a-z0-9 &'.-]+?)(?=,|\s+(?:under|within|whatever)\b|\s+for\s+(?:breakfast|lunch|dinner|snacks?|right now)\b|$)/)?.[1]?.trim().replace(/[.!?]+$/, '')
  const cuisine = text.match(/\b(south indian|north indian|chinese|italian|punjabi|continental|mexican|bengali|maharashtrian|mughlai|andhra|kerala)\b/)?.[1]
  const dish = dishQuery(text)
  const category = /\bdesserts?\b/.test(text) && !dish ? 'dessert' : undefined
  const mealPeriod = !dish && !category ? mealSuggestion(text) : undefined
  const quantityMatch = text.match(new RegExp(`\\bfor\\s+${quantityWord}\\b`))
    ?? text.match(new RegExp(`^(?:(?:order|get|send|add)(?: me)? )?${quantityWord}\\s+[a-z]`))
  const quantity = numberFrom(quantityMatch?.[1])
  const browse = /^(?:show|find|list|suggest|recommend|what (?:are|can|is)|how (?:much|spicy|long)|does|do you have|is there)\b/.test(text)
    || /\b(?:show me|suggest|recommend) (?:some )?options\b/.test(text)
  const constrainedMeal = Object.keys(filters).length > 0
    && /\b(?:something|food|meal|lunch|dinner|breakfast|snack)\b/.test(text)
  if (mealPeriod) return { ...filters, restaurantQuery: restaurant, cuisine, quantity, mealPeriod, action: 'browse' }
  if (dish || restaurant || cuisine || category || constrainedMeal) {
    return { ...filters, dishQuery: dish, restaurantQuery: restaurant, category, cuisine, quantity, action: browse ? 'browse' : 'order' }
  }
  return { ...filters, action: 'clarify', clarification: 'What kind of food are you in the mood for?' }
}
