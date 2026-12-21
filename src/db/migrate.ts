import { readdir, readFile } from 'node:fs/promises'
import { openDatabase } from './database.ts'
import type { Database } from './database.ts'

const migrationsDir = new URL('../../migrations/', import.meta.url)

export async function migrate(db: Database): Promise<number> {
  const filenames = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort()

  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(1740110201)')
    await tx.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `)
    const { rows } = await tx.query<{ name: string }>('SELECT name FROM schema_migrations')
    const applied = new Set(rows.map(({ name }) => name))

    let count = 0
    for (const name of filenames) {
      if (applied.has(name)) continue
      await tx.exec(await readFile(new URL(name, migrationsDir), 'utf8'))
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
      count++
    }
    return count
  })
}

if (import.meta.main) {
  const db = await openDatabase()
  try {
    console.log(`Applied ${await migrate(db)} database migration(s).`)
  } finally {
    await db.close()
  }
}
