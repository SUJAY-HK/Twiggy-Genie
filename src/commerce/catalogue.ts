import type { UserProfile } from '../auth/profile.ts'
import { isDessert, nameTokens } from '../catalog/dish-names.ts'
import { matchesMealPeriod } from '../catalog/meal-periods.ts'
import type { SqlConnection } from '../db/database.ts'
import { CommerceError, dishConflict, emptyConstraints, estimateEtaMinutes, mergeConstraints, toPaise } from './rules.ts'
import type { CartConstraints, Coordinates } from './rules.ts'
import type { SearchInput } from './schemas.ts'

type Restaurant = {
  id: string
  name: string
  city: string
  cuisine: string
  rating: number
  isOpen: boolean
  openHours: string
  priceBand: number
  lat: number
  lng: number
}

export type CatalogueDish = {
  id: string
  name: string
  vegType: 'veg' | 'egg' | 'nonveg'
  jainFriendly: boolean
  allergens: string[]
  spiceLevel: number
  price: number
  prepMinutes: number
  rating: number
  restaurant: Restaurant
}

const restaurantColumns = `
  r.id, r.name, r.city, r.cuisine, r.rating, r.is_open AS "isOpen",
  r.open_hours AS "openHours", r.price_band AS "priceBand", r.lat, r.lng
`

export async function loadDishes(
  db: SqlConnection,
  filters: { city?: string, restaurantId?: string, dishIds?: string[], lock?: boolean },
): Promise<CatalogueDish[]> {
  if (filters.dishIds?.length === 0) return []
  const { rows } = await db.query<CatalogueDish>(`
    SELECT d.id, d.name, d.veg_type AS "vegType", d.jain_friendly AS "jainFriendly",
      d.spice_level AS "spiceLevel", d.allergens, d.price, d.prep_minutes AS "prepMinutes", d.rating,
      jsonb_build_object(
        'id', r.id, 'name', r.name, 'city', r.city, 'cuisine', r.cuisine, 'rating', r.rating,
        'isOpen', r.is_open, 'openHours', r.open_hours, 'priceBand', r.price_band, 'lat', r.lat, 'lng', r.lng
      ) AS restaurant
    FROM dishes AS d JOIN restaurants AS r ON r.id = d.restaurant_id
    WHERE ($1::text IS NULL OR r.city = $1)
      AND ($2::text IS NULL OR r.id = $2)
      AND ($3::text[] IS NULL OR d.id = ANY($3))
    ORDER BY d.id
    ${filters.lock ? 'FOR SHARE OF r, d' : ''}
  `, [filters.city ?? null, filters.restaurantId ?? null, filters.dishIds ?? null])
  return rows
}

export async function deliveryOrigin(db: SqlConnection, profile: UserProfile): Promise<Coordinates | null> {
  if (profile.address?.coordinates) return profile.address.coordinates
  const { rows: [center] } = await db.query<{ lat: number | null, lng: number | null }>(`
    SELECT avg(lat) AS lat, avg(lng) AS lng FROM restaurants WHERE city = $1
  `, [profile.city])
  if (center.lat === null || center.lng === null) return null
  return { lat: center.lat, lng: center.lng }
}

function restaurantSummary(restaurant: Restaurant) {
  const { id, name, city, cuisine, rating, isOpen, openHours, priceBand } = restaurant
  return { id, name, city, cuisine, rating, isOpen, openHours, priceBand }
}

function dishSummary(dish: CatalogueDish, origin: Coordinates | null) {
  const { id, name, vegType, jainFriendly, allergens, spiceLevel, price, prepMinutes, rating, restaurant } = dish
  const etaMinutes = origin === null ? null : estimateEtaMinutes(origin, restaurant, prepMinutes)
  return { id, name, vegType, jainFriendly, allergens, spiceLevel, pricePaise: toPaise(price), prepMinutes, rating, etaMinutes }
}

type DishSummary = ReturnType<typeof dishSummary>

function containsNameTerms(name: string, terms: string[]) {
  if (terms.length === 0) return true
  const words = nameTokens(name)
  return terms.every((term) => words.includes(term))
}

function matchingDishes(entries: CatalogueDish[], profile: UserProfile, origin: Coordinates | null, input: SearchInput, required = emptyConstraints) {
  const constraints = mergeConstraints(required, input)
  const terms = input.query?.toLowerCase().split(/\s+/) ?? []
  const dishTerms = nameTokens(input.dishQuery ?? '')
  const restaurantTerms = nameTokens(input.restaurantQuery ?? '')
  const budgetLimit = input.allowAboveBudget ? Infinity : toPaise(profile.budget)
  const totalLimit = Math.min(budgetLimit, constraints.maxTotalPaise ?? Infinity)
  const unitLimit = input.maxPrice === undefined ? Infinity : toPaise(input.maxPrice)
  const results: { restaurant: Restaurant, dish: DishSummary }[] = []
  for (const entry of entries) {
    const { restaurant } = entry
    if (dishConflict(entry, profile, constraints)) continue
    if (input.vegType && entry.vegType !== input.vegType) continue
    if (input.cuisine && restaurant.cuisine.toLowerCase() !== input.cuisine.toLowerCase()) continue
    if (restaurant.rating < (input.minRating ?? 0)) continue
    if (entry.spiceLevel < (input.minSpiceLevel ?? 0) || entry.spiceLevel > (input.maxSpiceLevel ?? 5)) continue
    const searchable = `${restaurant.name} ${restaurant.cuisine} ${entry.name}`.toLowerCase()
    if (!terms.every((term) => searchable.includes(term))) continue
    if (!containsNameTerms(entry.name, dishTerms) || !containsNameTerms(restaurant.name, restaurantTerms)) continue
    if (input.category === 'dessert' && !isDessert(entry.name)) continue
    if (input.mealPeriod && !matchesMealPeriod(entry.name, input.mealPeriod)) continue
    const dish = dishSummary(entry, origin)
    if (dish.pricePaise > unitLimit || dish.pricePaise * input.quantity > totalLimit) continue
    if (constraints.maxEtaMinutes !== null && (dish.etaMinutes === null || dish.etaMinutes > constraints.maxEtaMinutes)) continue
    results.push({ restaurant, dish })
  }
  return results.sort((a, b) => b.dish.rating - a.dish.rating
    || (a.dish.etaMinutes ?? Infinity) - (b.dish.etaMinutes ?? Infinity)
    || a.dish.pricePaise - b.dish.pricePaise
    || a.dish.id.localeCompare(b.dish.id))
}

export async function searchRestaurants(db: SqlConnection, profile: UserProfile, input: SearchInput) {
  const origin = await deliveryOrigin(db, profile)
  const entries = await loadDishes(db, { city: profile.city })
  const groups = new Map<string, { restaurant: ReturnType<typeof restaurantSummary>, dishes: DishSummary[] }>()
  for (const { restaurant, dish } of matchingDishes(entries.filter((entry) => entry.restaurant.isOpen), profile, origin, input)) {
    let group = groups.get(restaurant.id)
    if (!group) {
      if (groups.size >= (input.limit ?? 10)) continue
      group = { restaurant: restaurantSummary(restaurant), dishes: [] }
      groups.set(restaurant.id, group)
    }
    if (group.dishes.length < 5) group.dishes.push(dish)
  }
  return [...groups.values()]
}

export async function getMenu(db: SqlConnection, profile: UserProfile, restaurantId: string, input: SearchInput, required?: CartConstraints) {
  const { rows: [restaurant] } = await db.query<Restaurant>(`
    SELECT ${restaurantColumns} FROM restaurants AS r WHERE r.id = $1
  `, [restaurantId])
  if (!restaurant) throw new CommerceError('RESTAURANT_NOT_FOUND', 'That restaurant was not found.', 404)
  const nearby = restaurant.city === profile.city
  const origin = nearby ? await deliveryOrigin(db, profile) : null
  const entries = await loadDishes(db, { restaurantId })
  return {
    restaurant: restaurantSummary(restaurant),
    canOrder: nearby && restaurant.isOpen,
    dishes: matchingDishes(entries, profile, origin, input, required).slice(0, input.limit ?? 50).map(({ dish }) => dish),
  }
}
