import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const keyLength = 64
const scryptOptions = { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const dummySalt = Buffer.alloc(16)
const dummyKey = Buffer.alloc(keyLength)

function derivePasswordKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, scryptOptions, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derivePasswordKey(password, salt)
  return `scrypt-v1$${salt.toString('hex')}$${key.toString('hex')}`
}

export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  const parsed = storedHash?.match(/^scrypt-v1\$([0-9a-f]{32})\$([0-9a-f]{128})$/)
  const salt = parsed ? Buffer.from(parsed[1], 'hex') : dummySalt
  const expected = parsed ? Buffer.from(parsed[2], 'hex') : dummyKey
  const actual = await derivePasswordKey(password, salt)
  const matches = timingSafeEqual(actual, expected)
  return Boolean(parsed) && matches
}
