import { useEffect, useRef, useState } from 'react'
import { selectIndianVoice, spokenReplyText } from './voice-language.ts'
import type { VoiceLocale } from './voice-language.ts'

export function useVoiceOutput() {
  const synth = window.speechSynthesis
  const supported = Boolean(synth && window.SpeechSynthesisUtterance)
  const [enabled, setEnabled] = useState(false)
  const [message, setMessage] = useState('')
  const enabledRef = useRef(false)
  const current = useRef<SpeechSynthesisUtterance | null>(null)

  useEffect(() => () => {
    if (!current.current) return
    current.current = null
    synth?.cancel()
  }, [synth])

  function stop() {
    if (!current.current) return
    current.current = null
    synth.cancel()
  }

  function toggle() {
    enabledRef.current = !enabledRef.current
    setEnabled(enabledRef.current)
    setMessage('')
    if (!enabledRef.current) stop()
    else synth.getVoices()
  }

  function speak(text: string, locale: VoiceLocale) {
    if (!supported || !enabledRef.current || !text.trim()) return
    stop()
    const voice = selectIndianVoice(synth.getVoices(), locale)
    if (!voice) {
      const language = locale === 'hi-IN' ? 'Hindi (India)' : 'English (India)'
      setMessage(`No on-device ${language} voice is available. Add one in your device’s speech settings, then try Read latest reply.`)
      return
    }
    setMessage('')
    const utterance = new SpeechSynthesisUtterance(spokenReplyText(text, locale))
    utterance.voice = voice
    utterance.lang = locale
    utterance.onend = () => { if (current.current === utterance) current.current = null }
    utterance.onerror = () => {
      if (current.current !== utterance) return
      current.current = null
      setMessage('Couldn’t play the reply. Use Read latest reply to try again.')
    }
    current.current = utterance
    synth.speak(utterance)
  }

  return { supported, enabled, message, toggle, stop, speak }
}
