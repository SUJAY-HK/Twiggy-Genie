import { useEffect, useRef, useState } from 'react'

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

  function speak(text: string) {
    if (!supported || !enabledRef.current || !text.trim()) return
    stop()
    const voices = synth.getVoices().filter((voice) => voice.localService && /^en(?:-|$)/i.test(voice.lang))
    const voice = voices.find((voice) => voice.lang.toLowerCase() === 'en-in') ?? voices[0]
    if (!voice) {
      setMessage('No on-device English voice is available. You can still read Genie’s reply.')
      return
    }
    setMessage('')
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.voice = voice
    utterance.lang = voice.lang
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
