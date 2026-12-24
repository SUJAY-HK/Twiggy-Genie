import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replyVoiceLocale, selectIndianVoice, spokenReplyText } from '../web/src/voice-language.ts'

test('spoken replies use the matching Indian voice without falling back to an American or hosted voice', () => {
  const american = { lang: 'en-US', localService: true }
  const english = { lang: 'en-IN', localService: true }
  const hindi = { lang: 'hi_IN', localService: true }
  const remoteHindi = { lang: 'hi-IN', localService: false }
  const voices = [american, remoteHindi, english, hindi]
  assert.equal(selectIndianVoice(voices, replyVoiceLocale('Order something spicy')), english)
  assert.equal(selectIndianVoice(voices, replyVoiceLocale('Isko do kar do')), hindi)
  assert.equal(selectIndianVoice(voices, replyVoiceLocale('haan')), hindi)
  assert.equal(selectIndianVoice([american], 'en-IN'), undefined)
  assert.equal(selectIndianVoice([english, remoteHindi], 'hi-IN'), undefined)
})

test('the Hindi voice gets Devanagari with the same dish, price, quantity and ETA', () => {
  const reply = 'Green Cafe 77 se 2 × Pani Puri (Special) ka total ₹228 hai. Delivery mein lagbhag 24 minute lagenge. Kya main order place kar doon? Confirm karne ke liye “haan” likhiye.'
  const spoken = spokenReplyText(reply, 'hi-IN')
  assert.equal(spoken, 'Green कैफ़े 77 से 2 पानी पूरी (स्पेशल) का टोटल 228 रुपये है. डिलीवरी में लगभग 24 मिनट लगेंगे. क्या मैं ऑर्डर प्लेस कर दूँ? कन्फ़र्म करने के लिए “हाँ” लिखिए.')
  assert.equal(spokenReplyText(reply, 'en-IN'), reply)
  assert.match(spokenReplyText('₹2,000 se zyada hai.', 'hi-IN'), /2,000 रुपये से ज़्यादा है/)
})
