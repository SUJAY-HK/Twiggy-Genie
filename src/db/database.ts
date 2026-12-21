import { resolve } from 'node:path'

type Row = Record<string, unknown>

export interface SqlConnection {
  query<T extends Row = Row>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>
  exec(sql: string): Promise<unknown>
}

export interface Database extends SqlConnection {
  transaction<T>(work: (connection: SqlConnection) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export async function openLocalDatabase(dataDir = resolve('.local-db')): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = await PGlite.create(dataDir)
  return {
    query: db.query.bind(db),
    exec: db.exec.bind(db),
    transaction: (work) => db.transaction(work),
    close: () => db.close(),
  }
}

export async function openDatabase(): Promise<Database> {
  const connectionString = process.env.DATABASE_URL?.trim()
  if (!connectionString) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DATABASE_URL is required in production.')
    }
    return openLocalDatabase()
  }

  const { Pool } = await import('pg')
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5_000 })
  pool.on('error', (error) => console.error('Idle PostgreSQL connection failed:', error.message))

  return {
    query: (sql, values) => pool.query(sql, values),
    exec: (sql) => pool.query(sql),
    async transaction(work) {
      const client = await pool.connect()
      let discard = false
      try {
        await client.query('BEGIN')
        const result = await work({
          query: (sql, values) => client.query(sql, values),
          exec: (sql) => client.query(sql),
        })
        await client.query('COMMIT')
        return result
      } catch (error) {
        try {
          await client.query('ROLLBACK')
        } catch {
          discard = true
        }
        throw error
      } finally {
        client.release(discard)
      }
    },
    close: () => pool.end(),
  }
}
