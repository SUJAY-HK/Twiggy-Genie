import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { spokenReplyText } from './voice-language.ts'
import type { VoiceLocale } from './voice-language.ts'

const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const model = 'gemini-3.8-flash-lite-tts'
const voices: Record<VoiceLocale, string> = {
  'en-IN': 'en-in-advisor-3',
  'hi-IN': 'hi-in-assistant-2',
}
const resultSchema = z.object({ steps: z.array(z.object({
  type: z.string(),
  content: z.array(z.object({ type: z.string(), data: z.string().optional() })).optional(),
})) })

export const maxSpeechTextLength = 1_600

export async function synthesizeReply(text: string, locale: VoiceLocale): Promise<Buffer> {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY
  if (!key) throw new HttpError(503, 'SPEECH_UNAVAILABLE', 'Spoken replies aren’t configured on this deployment.')

  const unavailable = new HttpError(502, 'SPEECH_UNAVAILABLE', 'Gemini couldn’t generate this spoken reply. You can still read it in chat.')
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        model, store: false,
        input: [{ type: 'user_input', content: [{ type: 'text', text: spokenReplyText(text, locale) }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: voices[locale] }] },
      }),
    })
  } catch {
    throw unavailable
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    if (response.status === 429) throw new HttpError(429, 'SPEECH_LIMITED', 'The Gemini speech quota was reached. Try playback again later.')
    console.warn('Gemini TTS returned HTTP', response.status)
    throw unavailable
  }

  const result = resultSchema.safeParse(await response.json().catch(() => null))
  if (!result.success) throw unavailable
  const audio = result.data.steps.filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? []).find((part) => part.type === 'audio')?.data
  if (!audio || audio.length > 8_000_000) throw unavailable
  const wav = Buffer.from(audio, 'base64')
  if (wav.length <= 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw unavailable
  return wav
}
