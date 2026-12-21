import { defaultDatasetPath, readCatalogue } from './dataset.ts'
import type { Catalogue } from './dataset.ts'
import { openDatabase } from '../db/database.ts'
import type { Database } from '../db/database.ts'

export async function seedCatalogue(db: Database, catalogue: Catalogue): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query(`
      INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
      FROM jsonb_populate_recordset(NULL::restaurants, $1::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        city = EXCLUDED.city,
        cuisine = EXCLUDED.cuisine,
        description = EXCLUDED.description,
        lat = EXCLUDED.lat,
        lng = EXCLUDED.lng,
        rating = EXCLUDED.rating,
        open_hours = EXCLUDED.open_hours,
        is_open = EXCLUDED.is_open,
        price_band = EXCLUDED.price_band
    `, [JSON.stringify(catalogue.restaurants)])

    await tx.query(`
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
      FROM jsonb_populate_recordset(NULL::dishes, $1::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        restaurant_id = EXCLUDED.restaurant_id,
        name = EXCLUDED.name,
        veg_type = EXCLUDED.veg_type,
        jain_friendly = EXCLUDED.jain_friendly,
        spice_level = EXCLUDED.spice_level,
        allergens = EXCLUDED.allergens,
        price = EXCLUDED.price,
        prep_minutes = EXCLUDED.prep_minutes,
        rating = EXCLUDED.rating
    `, [JSON.stringify(catalogue.dishes)])
  })
}

if (import.meta.main) {
  const catalogue = await readCatalogue(process.env.DATASET_ZIP || defaultDatasetPath)
  const db = await openDatabase()
  try {
    await seedCatalogue(db, catalogue)
    console.log(`Seeded ${catalogue.restaurants.length} restaurants and ${catalogue.dishes.length} dishes.`)
  } finally {
    await db.close()
  }
}
