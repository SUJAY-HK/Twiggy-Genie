import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'
import { z } from 'zod'

export const defaultDatasetPath = '1797832421911-twiggy_genie_v1.zip'

const restaurantSchema = z.object({
  id: z.string().regex(/^R\d+$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
})

const dishSchema = z.object({
  id: z.string().regex(/^D\d+$/),
  restaurant_id: restaurantSchema.shape.id,
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5),
  allergens: z.array(z.string().min(1)),
  price: z.int().min(0),
  prep_minutes: z.int().positive(),
  rating: z.number().min(0).max(5),
})

export interface Catalogue {
  restaurants: z.infer<typeof restaurantSchema>[]
  dishes: z.infer<typeof dishSchema>[]
}

export async function readCatalogue(path: string): Promise<Catalogue> {
  const archive = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      throw new Error(`Dataset ZIP not found at "${path}". See the README or set DATASET_ZIP.`, { cause: error })
    }
    throw error
  })
  const requiredFiles = new Set(['restaurants.json', 'dishes.json'])
  const entries = unzipSync(archive, {
    filter: ({ name }) => requiredFiles.has(name.split('/').at(-1) ?? ''),
  })

  function parseEntry<T>(filename: string, schema: z.ZodType<T>): T {
    const matches = Object.entries(entries).filter(([name]) => name.split('/').at(-1) === filename)
    if (matches.length !== 1) throw new Error(`Expected one ${filename} in the dataset ZIP.`)
    const parsed = schema.safeParse(JSON.parse(strFromU8(matches[0][1])))
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      throw new Error(`Invalid ${filename} at ${issue.path.join('.')}: ${issue.message}`)
    }
    return parsed.data
  }

  const restaurants = parseEntry('restaurants.json', z.array(restaurantSchema).min(1))
  const dishes = parseEntry('dishes.json', z.array(dishSchema).min(1))
  const restaurantIds = new Set(restaurants.map(({ id }) => id))
  const dishIds = new Set(dishes.map(({ id }) => id))
  if (restaurantIds.size !== restaurants.length || dishIds.size !== dishes.length) {
    throw new Error('The dataset contains duplicate catalogue IDs.')
  }
  for (const dish of dishes) {
    if (!restaurantIds.has(dish.restaurant_id)) {
      throw new Error(`Dish ${dish.id} references unknown restaurant ${dish.restaurant_id}.`)
    }
  }
  return { restaurants, dishes }
}
