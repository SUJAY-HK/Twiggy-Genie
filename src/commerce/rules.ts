import { normalizeAllergens } from '../auth/profile.ts'
import type { UserProfile } from '../auth/profile.ts'
import { HttpError } from '../http/errors.ts'
import type { ConstraintsInput } from './schemas.ts'

export class CommerceError extends HttpError {
  constructor(code: string, message: string, status = 409) {
    super(status, code, message)
  }
}

export type CartConstraints = {
  diet: UserProfile['diet']
  allergens: string[]
  maxTotalPaise: number | null
  maxEtaMinutes: number | null
}

export const emptyConstraints: CartConstraints = {
  diet: 'nonveg',
  allergens: [],
  maxTotalPaise: null,
  maxEtaMinutes: null,
}

const dietRank: Record<UserProfile['diet'], number> = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 }

function stricterDiet(a: UserProfile['diet'], b: UserProfile['diet']): UserProfile['diet'] {
  return dietRank[a] <= dietRank[b] ? a : b
}

function lowerLimit(current: number | null, requested: number | undefined): number | null {
  if (requested === undefined) return current
  return current === null ? requested : Math.min(current, requested)
}

export function mergeConstraints(current: CartConstraints, input: ConstraintsInput = {}): CartConstraints {
  return {
    diet: stricterDiet(current.diet, input.diet ?? 'nonveg'),
    allergens: normalizeAllergens([...current.allergens, ...(input.allergens ?? [])]).sort(),
    maxTotalPaise: lowerLimit(current.maxTotalPaise, input.maxTotal === undefined ? undefined : toPaise(input.maxTotal)),
    maxEtaMinutes: lowerLimit(current.maxEtaMinutes, input.maxEtaMinutes),
  }
}

export function dishConflict(
  dish: { vegType: 'veg' | 'egg' | 'nonveg', jainFriendly: boolean, allergens: string[] },
  profile: UserProfile,
  constraints: CartConstraints,
) {
  const allergens = new Set([...profile.allergens, ...constraints.allergens])
  const containsExcluded = normalizeAllergens(dish.allergens).some((label) => allergens.has(label))
  if (containsExcluded) return 'ALLERGEN_CONFLICT'

  const diet = stricterDiet(profile.diet, constraints.diet)
  if (diet === 'jain' && (dish.vegType !== 'veg' || !dish.jainFriendly)) return 'DIET_CONFLICT'
  if (diet === 'veg' && dish.vegType !== 'veg') return 'DIET_CONFLICT'
  if (diet === 'eggetarian' && dish.vegType === 'nonveg') return 'DIET_CONFLICT'
  return null
}

export function toPaise(rupees: number): number {
  return Math.round(rupees * 100)
}

export type Coordinates = { lat: number, lng: number }

export function estimateEtaMinutes(origin: Coordinates, restaurant: Coordinates, prepMinutes: number): number {
  const radians = Math.PI / 180
  const deltaLat = (restaurant.lat - origin.lat) * radians
  const deltaLng = (restaurant.lng - origin.lng) * radians
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(origin.lat * radians) * Math.cos(restaurant.lat * radians) * Math.sin(deltaLng / 2) ** 2
  const distanceKm = 2 * 6_371 * Math.asin(Math.min(1, Math.sqrt(a)))
  return prepMinutes + Math.ceil(distanceKm * 60 / 20)
}
