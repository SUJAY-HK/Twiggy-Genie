import { useEffect, useRef, useState } from 'react'

type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

const errors: Record<string, string> = {
  'not-allowed': 'Microphone access was denied. Allow it in your browser settings or type your message.',
  'service-not-allowed': 'Speech recognition is unavailable in this browser. You can still type your message.',
  'audio-capture': 'No microphone was available. Connect one or type your message.',
  'no-speech': 'No speech was detected. Try the microphone again or type your message.',
  network: 'The browser’s speech service couldn’t connect. Try again or type your message.',
}

export function useVoiceInput() {
  const browser = window as SpeechWindow
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
  const active = useRef<Recognition | null>(null)
  const [listening, setListening] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => () => {
    const recognition = active.current
    active.current = null
    recognition?.abort()
  }, [])

  function discard() {
    const recognition = active.current
    active.current = null
    recognition?.abort()
    setListening(false)
    setMessage('')
  }

  function toggle(draft: string, updateDraft: (text: string) => void) {
    if (active.current) {
      setMessage('Finishing dictation…')
      active.current.stop()
      return
    }
    if (!Recognition) return

    const recognition = new Recognition()
    let transcript = ''
    active.current = recognition
    recognition.lang = 'en-IN'
    recognition.continuous = false
    recognition.interimResults = false
    recognition.onresult = ({ results }) => {
      transcript = Array.from(results, (result) => result[0].transcript.trim()).filter(Boolean).join(' ')
    }
    recognition.onerror = ({ error }) => {
      if (active.current !== recognition) return
      active.current = null
      setListening(false)
      setMessage(errors[error] ?? 'Dictation was interrupted. Try again or type your message.')
    }
    recognition.onend = () => {
      if (active.current !== recognition) return
      active.current = null
      setListening(false)
      if (!transcript) {
        setMessage(errors['no-speech'])
        return
      }
      const combined = [draft.trim(), transcript].filter(Boolean).join(' ')
      if (combined.length > 2_000) {
        setMessage('That would exceed 2,000 characters. Shorten your draft and try again.')
        return
      }
      updateDraft(combined)
      setMessage('Transcript ready. Review it before sending.')
    }
    setListening(true)
    setMessage('Listening…')
    try {
      recognition.start()
    } catch {
      active.current = null
      setListening(false)
      setMessage('Couldn’t start the microphone. Try again or type your message.')
    }
  }

  return { supported: Boolean(Recognition), listening, message, toggle, discard }
}
