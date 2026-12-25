import { z } from 'zod'

const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const
const city = z.string().trim().transform((value, context) => {
  const canonical = cities.find((name) => name.toLowerCase() === value.toLowerCase())
  if (canonical) return canonical
  if (value.toLowerCase() === 'bangalore') return 'Bengaluru'
  context.addIssue({ code: 'custom', message: `Choose one of ${cities.join(', ')}.` })
  return z.NEVER
})

const allergenAliases = new Map([
  ['peanuts', 'peanut'],
  ['groundnut', 'peanut'],
  ['groundnuts', 'peanut'],
  ['tree_nuts', 'tree_nut'],
  ['eggs', 'egg'],
  ['milk', 'dairy'],
  ['soybean', 'soy'],
  ['soybeans', 'soy'],
])

export function normalizeAllergens(labels: string[]): string[] {
  return [...new Set(labels.map((label) => {
    const normalized = label.trim().toLowerCase().replace(/[\s-]+/g, '_')
    return allergenAliases.get(normalized) ?? normalized
  }))]
}

export const rupeesSchema = z.number().min(0).max(21_474_836.47).refine(
  (value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000_001,
  { message: 'Enter a budget in rupees with at most two decimal places.' },
)

export const addressSchema = z.strictObject({
  line: z.string().trim().min(1).max(300),
  coordinates: z.strictObject({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }).optional(),
})

export const dietSchema = z.enum(['veg', 'jain', 'eggetarian', 'nonveg'])
export const allergensSchema = z.array(z.string().trim().min(1).max(80)).max(50).transform(normalizeAllergens)

const profileFields = {
  diet: dietSchema,
  allergens: allergensSchema,
  city,
  budget: rupeesSchema,
}

export const evalProfileSchema = z.strictObject(profileFields)
export const signupProfileSchema = z.strictObject({
  ...profileFields,
  address: addressSchema,
})
export const profilePatchSchema = signupProfileSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: 'Provide at least one profile field to update.' },
)

export type UserProfile = z.infer<typeof evalProfileSchema> & {
  address: z.infer<typeof addressSchema> | null
}

export type ProfilePatch = z.infer<typeof profilePatchSchema>

export function sampleAddress(city: UserProfile['city']) {
  return { line: `Sample address — ${city} city centre` }
}
