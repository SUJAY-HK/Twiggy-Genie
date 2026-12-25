import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Database, SqlConnection } from '../db/database.ts'
import { hashPassword, verifyPassword } from './password.ts'
import { sampleAddress } from './profile.ts'
import type { ProfilePatch, UserProfile } from './profile.ts'

export const sessionTtlSeconds = 7 * 24 * 60 * 60
const evalTtlSeconds = 24 * 60 * 60
const mcpTtlSeconds = 24 * 60 * 60
type TokenKind = 'session' | 'eval' | 'mcp'
const tokenTtl: Record<TokenKind, number> = { session: sessionTtlSeconds, eval: evalTtlSeconds, mcp: mcpTtlSeconds }

const userColumns = 'id, email, diet, allergens, city, budget_paise, address'
type UserRow = {
  id: string
  email: string | null
  diet: UserProfile['diet']
  allergens: string[]
  city: UserProfile['city']
  budget_paise: number
  address: UserProfile['address']
}

function publicUser(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    profile: {
      diet: row.diet,
      allergens: row.allergens,
      city: row.city,
      budget: row.budget_paise / 100,
      address: row.address,
    },
  }
}

function profileValues(profile: UserProfile) {
  return [
    profile.diet,
    profile.allergens,
    profile.city,
    Math.round(profile.budget * 100),
    profile.address === null ? null : JSON.stringify(profile.address),
  ]
}

async function insertUser(
  connection: SqlConnection,
  profile: UserProfile,
  email: string | null,
  passwordHash: string | null,
) {
  const { rows: [row] } = await connection.query<UserRow>(`
    INSERT INTO users (id, diet, allergens, city, budget_paise, address, email, password_hash)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
    ON CONFLICT (email) DO NOTHING
    RETURNING ${userColumns}
  `, [randomUUID(), ...profileValues(profile), email, passwordHash])
  return row
}

function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function isValidTokenFormat(token: string | undefined): token is string {
  return token !== undefined && /^[A-Za-z0-9_-]{43}$/.test(token)
}

async function issueToken(connection: SqlConnection, userId: string, kind: TokenKind): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await connection.query(`
    INSERT INTO auth_tokens (token_digest, user_id, kind, expires_at)
    VALUES ($1, $2, $3, now() + ($4::integer * interval '1 second'))
  `, [tokenDigest(token), userId, kind, tokenTtl[kind]])
  return token
}

export async function register(db: Database, email: string, password: string, profile: UserProfile) {
  const passwordHash = await hashPassword(password)
  return db.transaction(async (tx) => {
    const row = await insertUser(tx, profile, email, passwordHash)
    if (!row) return null
    return { user: publicUser(row), session: await issueToken(tx, row.id, 'session') }
  })
}

export async function login(db: Database, email: string, password: string) {
  const { rows: [row] } = await db.query<UserRow & { password_hash: string | null }>(`
    SELECT ${userColumns}, password_hash FROM users WHERE email = $1
  `, [email])
  const valid = await verifyPassword(password, row?.password_hash ?? null)
  if (!row || !valid) return null
  return { user: publicUser(row), session: await issueToken(db, row.id, 'session') }
}

export async function mintEvalToken(db: Database, profile: Omit<UserProfile, 'address'>) {
  return db.transaction(async (tx) => {
    const row = await insertUser(tx, { ...profile, address: null }, null, null)
    if (!row) throw new Error('Failed to create an eval user.')
    return issueToken(tx, row.id, 'eval')
  })
}

export async function mintMcpToken(db: Database, userId: string) {
  return { token: await issueToken(db, userId, 'mcp'), expiresIn: mcpTtlSeconds }
}

export async function revokeMcpToken(db: Database, token: string) {
  await db.query("DELETE FROM auth_tokens WHERE token_digest = $1 AND kind = 'mcp'", [tokenDigest(token)])
}

async function findUserByTokenKinds(db: Database, token: string | undefined, kinds: TokenKind[]) {
  if (!isValidTokenFormat(token)) return null
  const { rows: [row] } = await db.query<UserRow>(`
    SELECT ${userColumns}
    FROM auth_tokens JOIN users ON users.id = auth_tokens.user_id
    WHERE token_digest = $1 AND kind = ANY($2::text[]) AND expires_at > now()
  `, [tokenDigest(token), kinds])
  return row ? publicUser(row) : null
}

export function findUserByToken(db: Database, token: string | undefined, kind: TokenKind) {
  return findUserByTokenKinds(db, token, [kind])
}

export function findMcpUserByToken(db: Database, token: string | undefined) {
  return findUserByTokenKinds(db, token, ['eval', 'mcp'])
}

export async function revokeSession(db: Database, token: string | undefined): Promise<void> {
  if (!isValidTokenFormat(token)) return
  await db.query("DELETE FROM auth_tokens WHERE token_digest = $1 AND kind = 'session'", [tokenDigest(token)])
}

export async function loadProfileForUpdate(connection: SqlConnection, userId: string): Promise<UserProfile | null> {
  const { rows: [row] } = await connection.query<UserRow>(`
    SELECT ${userColumns} FROM users WHERE id = $1 FOR UPDATE
  `, [userId])
  return row ? publicUser(row).profile : null
}

export async function updateUserProfile(db: Database, userId: string, patch: ProfilePatch) {
  return db.transaction(async (tx) => {
    const current = await loadProfileForUpdate(tx, userId)
    if (!current) return null
    const city = patch.city ?? current.city
    const fallbackAddress = (city === current.city ? current.address : null) ?? sampleAddress(city)
    const next = {
      ...current,
      ...patch,
      address: patch.address === undefined ? fallbackAddress : patch.address,
    }
    const { rows: [updated] } = await tx.query<UserRow>(`
      UPDATE users
      SET diet = $2, allergens = $3, city = $4, budget_paise = $5, address = $6::jsonb
      WHERE id = $1
      RETURNING ${userColumns}
    `, [userId, ...profileValues(next)])
    return publicUser(updated)
  })
}
