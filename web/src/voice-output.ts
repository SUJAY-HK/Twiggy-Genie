import { useEffect, useRef, useState } from 'react'
import { fetchReplyAudio } from './api.ts'

export function useVoiceOutput() {
  const [enabled, setEnabled] = useState(false)
  const [message, setMessage] = useState('')
  const enabledRef = useRef(false)
  const activeRequest = useRef<AbortController | null>(null)
  const playing = useRef<{ audio: HTMLAudioElement, url: string } | null>(null)
  const cached = useRef<{ text: string, blob: Blob } | null>(null)

  function stop() {
    activeRequest.current?.abort()
    activeRequest.current = null
    const clip = playing.current
    if (!clip) return
    playing.current = null
    clip.audio.pause()
    URL.revokeObjectURL(clip.url)
  }

  useEffect(() => stop, [])

  function toggle() {
    enabledRef.current = !enabledRef.current
    setEnabled(enabledRef.current)
    setMessage('')
    if (!enabledRef.current) stop()
  }

  async function speak(text: string) {
    if (!enabledRef.current || !text.trim()) return
    stop()
    let blob = cached.current?.text === text ? cached.current.blob : undefined
    if (!blob) {
      const request = new AbortController()
      activeRequest.current = request
      setMessage('Preparing spoken reply…')
      try {
        blob = await fetchReplyAudio(text, request.signal)
        if (activeRequest.current !== request) return
        cached.current = { text, blob }
      } catch (error) {
        if (activeRequest.current === request) {
          setMessage(error instanceof Error ? error.message : 'Couldn’t prepare the spoken reply.')
        }
        return
      } finally {
        if (activeRequest.current === request) activeRequest.current = null
      }
    }
    setMessage('')
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    const clip = { audio, url }
    playing.current = clip
    audio.onended = () => { if (playing.current === clip) stop() }
    try {
      await audio.play()
    } catch {
      if (playing.current !== clip) return
      stop()
      setMessage('Couldn’t play the reply. Select Read latest reply to try again.')
    }
  }

  function interrupt() {
    stop()
    setMessage('')
  }

  return { enabled, message, toggle, speak, stop: interrupt }
}
