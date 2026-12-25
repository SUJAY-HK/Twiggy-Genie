import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { openLocalDatabase } from '../src/db/database.ts'
import { sendJson, startTestApp } from './http.ts'

const profile = {
  diet: 'veg',
  allergens: ['Peanuts', 'peanut'],
  city: 'bengaluru',
  budget: 500,
  address: { line: 'Indiranagar', coordinates: { lat: 12.97, lng: 77.64 } },
}
const password = 'test-only passphrase'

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
  for (const address of [undefined, null, { line: '   ' }]) {
    const missing = await sendJson(`${url}/auth/signup`, 'POST', { email: 'missing@example.test', password, profile: { ...profile, address } })
    assert.equal(missing.status, 400)
  }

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
    diet: 'jain', city: 'Pune', budget: 275.5, allergens: ['peanut'], address: { line: 'Sample address — Pune city centre' },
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

test('the address migration fills missing registered-user addresses and keeps saved addresses', async (t) => {
  const db = await openLocalDatabase('memory://')
  t.after(() => db.close())
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of (await readdir(dir)).filter((name) => /^00[1-6]_/.test(name)).sort()) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'))
  }
  await db.exec(`
    INSERT INTO users (id, email, password_hash, city, diet, allergens, budget_paise, address) VALUES
      ('a0000000-0000-4000-8000-000000000001', 'missing@example.test', 'test', 'Pune', 'veg', '{}', 50000, NULL),
      ('a0000000-0000-4000-8000-000000000002', 'saved@example.test', 'test', 'Mumbai', 'veg', '{}', 50000, '{"line":"Saved test address"}'),
      ('a0000000-0000-4000-8000-000000000003', NULL, NULL, 'Mumbai', 'veg', '{}', 50000, NULL);
    INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
    VALUES ('R1', 'Legacy Group Cafe', 'Pune', 'Indian', '', 18.52, 73.85, 4, '10:00-23:00', true, 1);
    INSERT INTO group_orders (id, host_id, restaurant_id)
    VALUES ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'R1');
  `)
  await db.exec(await readFile(new URL('007_group_delivery_address.sql', dir), 'utf8'))
  const { rows } = await db.query('SELECT email, address FROM users ORDER BY id')
  assert.deepEqual(rows, [
    { email: 'missing@example.test', address: { line: 'Sample address — Pune city centre' } },
    { email: 'saved@example.test', address: { line: 'Saved test address' } },
    { email: null, address: null },
  ])
  const { rows: [group] } = await db.query('SELECT delivery_city, delivery_address FROM group_orders')
  assert.deepEqual(group, { delivery_city: 'Pune', delivery_address: { line: 'Sample address — Pune city centre' } })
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
