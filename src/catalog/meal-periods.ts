export const mealPeriods = ['breakfast', 'lunch', 'snack', 'dinner', 'late-night'] as const
export type MealPeriod = typeof mealPeriods[number]

// Match catalogue dish names. Diet, allergens, price, and availability are checked separately.
const dishesForMeal: Record<MealPeriod, RegExp> = {
  breakfast: /\b(?:dosa|idli|upma|medu vada|paratha|poha|uttapam|chole bhature)\b/i,
  lunch: /\b(?:thali|biryani|khichdi|bowl|lemon rice|salad|fried rice|noodles)\b/i,
  snack: /\b(?:chaat|bhel puri|pani puri|vada pav|pav bhaji|dabeli|roll|samosa|medu vada)\b/i,
  dinner: /\b(?:thali|biryani|curry|dal makhani|butter chicken|butter masala|rogan josh|kadai paneer|noodles|fried rice|chettinad chicken)\b/i,
  'late-night': /\b(?:khichdi|idli|salad|roll|chaat|bowl|soup)\b/i,
}

export function matchesMealPeriod(dishName: string, period: MealPeriod): boolean {
  return dishesForMeal[period].test(dishName)
}
