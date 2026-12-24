import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beginTurn, finishTurn } from '../src/genie/store.ts'
import { replyVoiceLocale, spokenReplyText } from '../src/genie/voice-language.ts'
import { sendJson, startTestApp } from './http.ts'

test('spoken replies follow the language of the typed or dictated turn', () => {
  assert.equal(replyVoiceLocale('Order something spicy'), 'en-IN')
  assert.equal(replyVoiceLocale('Isko do kar do'), 'hi-IN')
  assert.equal(replyVoiceLocale('haan'), 'hi-IN')
})

test('Genie sends only the current user’s saved reply to the selected Gemini speech voice', async (t) => {
  const { db, url } = await startTestApp(t)
  const profile = { diet: 'veg', city: 'Mumbai', allergens: [], budget: 500 }
  async function user() {
    const minted = await sendJson(`${url}/eval/token`, 'POST', profile)
    assert.equal(minted.status, 200)
    const headers = { Authorization: `Bearer ${(await minted.json()).token}` }
    const account = await fetch(`${url}/profile`, { headers })
    assert.equal(account.status, 200)
    return { headers, id: (await account.json()).user.id as string }
  }
  const owner = await user()
  const visitor = await user()
  const reply = 'Demo Cafe se 2 × Pani Puri ka total ₹228 hai.'
  const previous = 'Your order is preparing.'
  const turn = await beginTurn(db, owner.id)
  await finishTurn(db, owner.id, turn.id, {
    ...turn.state,
    messages: [
      { role: 'user', text: 'Where’s my order?' }, { role: 'assistant', text: previous },
      { role: 'user', text: 'Isko do kar do' }, { role: 'assistant', text: reply },
    ],
  })

  const oldKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-speech-key'
  t.after(() => {
    if (oldKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = oldKey
  })
  const originalFetch = globalThis.fetch
  const requestBodies: unknown[] = []
  let providerStatus = 200
  const fixture = Buffer.from('RIFF0000WAVE-mocked-provider-response-000000000000')
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (input !== 'https://generativelanguage.googleapis.com/v1beta/interactions') return originalFetch(input, init)
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'test-speech-key')
    requestBodies.push(JSON.parse(String(init?.body)))
    return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: fixture.toString('base64') }] }] }, { status: providerStatus })
  })

  const endpoint = `${url}/genie/speech`
  assert.equal((await sendJson(endpoint, 'POST', { reply })).status, 401)
  assert.equal((await sendJson(endpoint, 'POST', { reply }, visitor.headers)).status, 409)
  assert.equal((await sendJson(endpoint, 'POST', { reply: previous }, owner.headers)).status, 409)
  assert.equal((await sendJson(endpoint, 'POST', { reply, locale: 'en-IN' }, owner.headers)).status, 400)
  assert.deepEqual(requestBodies, [])

  const speech = await sendJson(endpoint, 'POST', { reply }, owner.headers)
  assert.equal(speech.status, 200)
  assert.equal(speech.headers.get('content-type'), 'audio/wav')
  assert.deepEqual(Buffer.from(await speech.arrayBuffer()), fixture)
  assert.deepEqual(requestBodies, [{
    model: 'gemini-3.8-flash-lite-tts', store: false,
    input: [{ type: 'user_input', content: [{ type: 'text', text: 'Demo कैफ़े से 2 पानी पूरी का टोटल 228 रुपये है.' }] }],
    response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice: 'hi-in-assistant-2' }] },
  }])
  providerStatus = 429
  const limited = await sendJson(endpoint, 'POST', { reply }, owner.headers)
  assert.equal(limited.status, 429)
  assert.equal((await limited.json()).error.code, 'SPEECH_LIMITED')
})

test('the Hindi voice gets Devanagari with the same dish, price, quantity and ETA', () => {
  const reply = 'Green Cafe 77 se 2 × Pani Puri (Special) ka total ₹228 hai. Delivery mein lagbhag 24 minute lagenge. Kya main order place kar doon? Confirm karne ke liye “haan” likhiye.'
  const spoken = spokenReplyText(reply, 'hi-IN')
  assert.equal(spoken, 'Green कैफ़े 77 से 2 पानी पूरी (स्पेशल) का टोटल 228 रुपये है. डिलीवरी में लगभग 24 मिनट लगेंगे. क्या मैं ऑर्डर प्लेस कर दूँ? कन्फ़र्म करने के लिए “हाँ” लिखिए.')
  assert.equal(spokenReplyText(reply, 'en-IN'), reply)
  assert.match(spokenReplyText('₹2,000 se zyada hai.', 'hi-IN'), /2,000 रुपये से ज़्यादा है/)
})
