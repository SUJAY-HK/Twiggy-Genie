import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { readCatalogue } from '../src/catalog/dataset.ts'
import { seedCatalogue } from '../src/catalog/seed.ts'
import { openLocalDatabase } from '../src/db/database.ts'
import { migrate } from '../src/db/migrate.ts'

test('migrations and ZIP imports can run twice while preserving catalogue IDs', async (t) => {
  const temporaryDir = await mkdtemp(join(tmpdir(), 'twiggy-catalogue-'))
  t.after(() => rm(temporaryDir, { recursive: true, force: true }))
  const archivePath = join(temporaryDir, 'catalogue.zip')
  const restaurant = {
    id: 'R001',
    name: 'Test Kitchen',
    city: 'Bengaluru',
    cuisine: 'South Indian',
    description: 'Catalogue description',
    lat: 13.04,
    lng: 77.61,
    rating: 4.7,
    open_hours: '10:00-23:00',
    is_open: false,
    price_band: 2,
  }
  const dish = {
    id: 'D0001',
    restaurant_id: 'R001',
    name: 'Test Dosa',
    veg_type: 'veg',
    jain_friendly: false,
    spice_level: 0,
    allergens: ['peanut'],
    price: 210,
    prep_minutes: 10,
    rating: 4.1,
  }
  await writeFile(archivePath, zipSync({
    'fixture/restaurants.json': strToU8(JSON.stringify([restaurant])),
    'fixture/dishes.json': strToU8(JSON.stringify([dish])),
  }))
  const catalogue = await readCatalogue(archivePath)
  const db = await openLocalDatabase('memory://')
  t.after(() => db.close())

  assert.ok(await migrate(db) > 0)
  assert.equal(await migrate(db), 0)
  await seedCatalogue(db, catalogue)
  catalogue.dishes[0].price = 220
  await seedCatalogue(db, catalogue)

  const { rows: restaurants } = await db.query('SELECT * FROM restaurants')
  const { rows: dishes } = await db.query('SELECT * FROM dishes')
  assert.deepEqual(restaurants, [restaurant])
  assert.deepEqual(dishes, [{ ...dish, price: 220 }])
})
