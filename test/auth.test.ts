import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { openLocalDatabase } from '../src/db/database.ts'
import { migrate } from '../src/db/migrate.ts'
import { createApp } from '../src/server.ts'

const profile = {
  diet: 'veg',
  allergens: ['Peanuts', 'peanut'],
  city: 'bengaluru',
  budget: 500,
  address: { line: 'Indiranagar', coordinates: { lat: 12.97, lng: 77.64 } },
}
const password = 'test-only passphrase'

async function startTestApp(t: TestContext) {
  const db = await openLocalDatabase('memory://')
  t.after(() => db.close())
  await migrate(db)
  const server = createApp(db).listen(0, '127.0.0.1')
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  }))
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return { db, url: `http://127.0.0.1:${address.port}/api` }
}

function sendJson(url: string, method: 'POST' | 'PATCH', body: object, headers: Record<string, string> = {}) {
  return fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function readCookie(response: Response): string {
  const header = response.headers.get('set-cookie')
  assert.ok(header)
  assert.match(header, /; HttpOnly/)
  assert.match(header, /; SameSite=Lax/)
  return header.split(';')[0]
}

test('browser accounts sign up, log in, and can only update their own profile', async (t) => {
  const { db, url } = await startTestApp(t)
  assert.equal((await fetch(`${url}/profile`)).status, 401)

  const signup = await sendJson(`${url}/auth/signup`, 'POST', { email: 'Diner@example.com', password, profile })
  assert.equal(signup.status, 201)
  assert.equal(signup.headers.get('cache-control'), 'no-store')
  const cookie = readCookie(signup)
  const { user } = await signup.json()
  assert.deepEqual(user, {
    id: user.id,
    email: 'diner@example.com',
    profile: { ...profile, city: 'Bengaluru', allergens: ['peanut'] },
  })
  const { rows: [stored] } = await db.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1', [user.id],
  )
  assert.match(stored.password_hash, /^scrypt-v1\$/)
  assert.ok(!stored.password_hash.includes(password))

  const duplicate = await sendJson(`${url}/auth/signup`, 'POST', { email: 'DINER@example.com', password, profile })
  assert.equal(duplicate.status, 409)
  const wrongPassword = await sendJson(`${url}/auth/login`, 'POST', { email: user.email, password: 'wrong' })
  const unknownEmail = await sendJson(`${url}/auth/login`, 'POST', { email: 'unknown@example.com', password: 'wrong' })
  assert.equal(wrongPassword.status, 401)
  assert.equal(unknownEmail.status, 401)
  assert.deepEqual(await wrongPassword.json(), await unknownEmail.json())

  const secondSignup = await sendJson(`${url}/auth/signup`, 'POST', { email: 'other@example.com', password, profile })
  assert.equal(secondSignup.status, 201)
  const otherCookie = readCookie(secondSignup)
  const { user: other } = await secondSignup.json()
  assert.notEqual(other.id, user.id)
  const login = await sendJson(`${url}/auth/login`, 'POST', { email: 'DINER@example.com', password })
  assert.equal(login.status, 200)
  const loginCookie = readCookie(login)
  assert.notEqual(loginCookie, cookie)
  assert.equal((await login.json()).user.id, user.id)

  const crossUser = await sendJson(`${url}/profile`, 'PATCH', { userId: other.id, budget: 10 }, { Cookie: loginCookie })
  assert.equal(crossUser.status, 400)
  const patch = await sendJson(`${url}/profile`, 'PATCH', {
    diet: 'jain', city: 'Pune', budget: 275.5,
  }, { Cookie: loginCookie })
  assert.equal(patch.status, 200)
  assert.deepEqual((await patch.json()).user.profile, {
    diet: 'jain', city: 'Pune', budget: 275.5, allergens: ['peanut'], address: null,
  })
  const untouched = await fetch(`${url}/profile`, { headers: { Cookie: otherCookie } })
  assert.deepEqual((await untouched.json()).user, other)

  const session = loginCookie.split('=')[1]
  const asBearer = await fetch(`${url}/profile`, { headers: { Authorization: `Bearer ${session}` } })
  assert.equal(asBearer.status, 401)
  const logout = await fetch(`${url}/auth/logout`, { method: 'POST', headers: { Cookie: loginCookie } })
  assert.equal(logout.status, 204)
  assert.equal((await fetch(`${url}/profile`, { headers: { Cookie: loginCookie } })).status, 401)
})

test('the grader token endpoint creates fresh users and rejects expired or misused credentials', async (t) => {
  const { db, url } = await startTestApp(t)
  const evalProfile = { diet: 'eggetarian', allergens: ['peanut'], city: 'Mumbai', budget: 500 }
  const invalid = await sendJson(`${url}/eval/token`, 'POST', { ...evalProfile, diet: 'unknown' })
  assert.equal(invalid.status, 400)
  assert.equal((await db.query('SELECT id FROM users')).rows.length, 0)
  const issued = await sendJson(`${url}/eval/token`, 'POST', evalProfile)
  const issuedAgain = await sendJson(`${url}/eval/token`, 'POST', evalProfile)
  assert.equal(issued.status, 200)
  assert.equal(issuedAgain.status, 200)
  assert.equal(issued.headers.get('set-cookie'), null)
  const result = await issued.json()
  assert.deepEqual(Object.keys(result), ['token'])
  const { token } = result
  const { token: otherToken } = await issuedAgain.json()
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(token, otherToken)

  const headers = { Authorization: `Bearer ${token}` }
  const otherHeaders = { Authorization: `Bearer ${otherToken}` }
  const lookup = await fetch(`${url}/profile`, { headers })
  const otherLookup = await fetch(`${url}/profile`, { headers: otherHeaders })
  assert.equal(lookup.status, 200)
  assert.equal(otherLookup.status, 200)
  const { user } = await lookup.json()
  const { user: other } = await otherLookup.json()
  assert.notEqual(user.id, other.id)
  assert.equal(user.email, null)
  assert.deepEqual(user.profile, { ...evalProfile, address: null })
  assert.deepEqual(other.profile, user.profile)

  const asCookie = await fetch(`${url}/profile`, { headers: { Cookie: `twiggy_session=${token}` } })
  assert.equal(asCookie.status, 401)
  const edit = await sendJson(`${url}/profile`, 'PATCH', { allergens: [] }, headers)
  assert.equal(edit.status, 401)

  const digest = createHash('sha256').update(token).digest('hex')
  const { rows: [stored] } = await db.query('SELECT token_digest FROM auth_tokens WHERE user_id = $1', [user.id])
  assert.deepEqual(stored, { token_digest: digest })
  await db.query("UPDATE auth_tokens SET expires_at = now() - interval '1 second' WHERE token_digest = $1", [digest])
  assert.equal((await fetch(`${url}/profile`, { headers })).status, 401)
  assert.equal((await fetch(`${url}/profile`, { headers: otherHeaders })).status, 200)
})
