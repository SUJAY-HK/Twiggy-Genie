import type { MealPeriod } from '../catalog/meal-periods.ts'

const indiaHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23',
})

export function currentMealPeriod(now = new Date()): MealPeriod {
  const hour = Number(indiaHour.format(now))
  if (hour < 5 || hour >= 23) return 'late-night'
  if (hour < 11) return 'breakfast'
  if (hour < 15) return 'lunch'
  if (hour < 19) return 'snack'
  return 'dinner'
}

export const mealLabels: Record<MealPeriod, { english: string, hinglish: string }> = {
  breakfast: { english: 'breakfast', hinglish: 'nashta' },
  lunch: { english: 'lunch', hinglish: 'lunch' },
  snack: { english: 'an afternoon snack', hinglish: 'shaam ka snack' },
  dinner: { english: 'dinner', hinglish: 'dinner' },
  'late-night': { english: 'a late-night bite', hinglish: 'late-night snack' },
}
