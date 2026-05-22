import { useState, useRef, useEffect } from 'react'
import { io } from 'socket.io-client'

export default function VoiceChat() {
  const [status, setStatus] = useState('connecting')
  const [userText, setUserText] = useState('')
  const [messages, setMessages] = useState([])
  const [isThinking, setIsThinking] = useState(false)
  const [audioQueue, setAudioQueue] = useState([])
  const [isPlayingQueue, setIsPlayingQueue] = useState(false)

  const socketRef = useRef(null)
  const recRef = useRef(null)
  const isSpeakingRef = useRef(false)
  const isProcessingRef = useRef(false)
  const restartingRef = useRef(false)
  const silenceTimer = useRef(null)
  const latestInterim = useRef('')
  const retryCountRef = useRef(0)

  const stopRecognition = () => {
    if (recRef.current) {
      try { recRef.current.abort() } catch (_) {}
      recRef.current = null
    }
  }

  const startRecognition = () => {
    if (restartingRef.current || isSpeakingRef.current) return
    restartingRef.current = true
    stopRecognition()

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SR) { 
      alert('Speech recognition not supported. Please use Chrome, Edge, or Safari.')
      return 
    }

    const rec = new SR()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'

    rec.onstart = () => {
      restartingRef.current = false
      setStatus('listening')
      retryCountRef.current = 0
    }

    rec.onresult = (e) => {
      if (isSpeakingRef.current) return
      if (silenceTimer.current) clearTimeout(silenceTimer.current)

      let interim = '', final = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript
        e.results[i].isFinal ? (final += t) : (interim += t)
      }

      if (interim) {
        latestInterim.current = interim
        setUserText('🎙 ' + interim)
      }

      const send = (text) => {
        text = text.trim()
        if (!text || isProcessingRef.current || !socketRef.current?.connected) return
        isProcessingRef.current = true
        latestInterim.current = ''
        setUserText(text)
        setMessages(prev => [...prev, { who: 'user', text }])
        socketRef.current.emit('voice_message', { text })
        setStatus('thinking')
      }

      if (final) {
        send(final)
      } else if (interim) {
        silenceTimer.current = setTimeout(() => {
          const t = latestInterim.current
          if (t) send(t)
        }, 1500)
      }
    }

    rec.onerror = (e) => {
      restartingRef.current = false
      if (e.error !== 'aborted' && e.error !== 'no-speech') {
        console.warn('Speech error:', e.error)
      }
    }

    rec.onend = () => {
      restartingRef.current = false
      if (!isProcessingRef.current && !isSpeakingRef.current) {
        setTimeout(startRecognition, 300)
      }
    }

    recRef.current = rec
    try { rec.start() } catch (_) { restartingRef.current = false }
  }

  // ============================================
  // AUDIO QUEUE SYSTEM - FIXES THE NOT-ALLOWED ERROR
  // ============================================
  const processAudioQueue = () => {
    if (isPlayingQueue) return
    if (audioQueue.length === 0) return
    
    setIsPlayingQueue(true)
    const nextText = audioQueue[0]
    
    // Small delay before speaking to ensure clean state
    setTimeout(() => {
      speakTextDirect(nextText)
    }, 100)
  }

  const speakTextDirect = (text) => {
    // Cancel any ongoing speech
    try { window.speechSynthesis.cancel() } catch(e) {}
    
    // Small delay to ensure cancel is processed
    setTimeout(() => {
      isSpeakingRef.current = true
      stopRecognition()
      setStatus('speaking')

      const utterance = new SpeechSynthesisUtterance(text)
      utterance.rate = 1.0
      utterance.pitch = 1.0
      utterance.volume = 1.0
      
      // Cross-platform voice selection
      const voices = window.speechSynthesis.getVoices()
      let preferredVoice = null
      preferredVoice = voices.find(v => v.name.includes('Samantha') || v.name.includes('Alex'))
      if (!preferredVoice) preferredVoice = voices.find(v => v.name.includes('Microsoft') && v.lang === 'en-US')
      if (!preferredVoice) preferredVoice = voices.find(v => v.lang === 'en-US' && v.name.includes('Google'))
      if (!preferredVoice) preferredVoice = voices.find(v => v.lang === 'en-US')
      
      if (preferredVoice) {
        utterance.voice = preferredVoice
      }

      utterance.onstart = () => {
        console.log('🔊 Speaking started')
      }

      utterance.onend = () => {
        console.log('✅ Speaking finished')
        // Remove spoken text from queue
        setAudioQueue(prev => {
          const newQueue = prev.slice(1)
          return newQueue
        })
        isSpeakingRef.current = false
        isProcessingRef.current = false
        setStatus('listening')
        setIsPlayingQueue(false)
        
        // Process next in queue
        setTimeout(() => {
          startRecognition()
        }, 200)
      }

      utterance.onerror = (event) => {
        console.error('Speech error:', event.error)
        
        // Retry logic for 'not-allowed' error
        if (event.error === 'not-allowed' && retryCountRef.current < 3) {
          retryCountRef.current++
          console.log(`Retry ${retryCountRef.current}/3...`)
          setTimeout(() => {
            speakTextDirect(text)
          }, 500)
        } else {
          // Remove failed text from queue
          setAudioQueue(prev => {
            const newQueue = prev.slice(1)
            return newQueue
          })
          isSpeakingRef.current = false
          isProcessingRef.current = false
          setStatus('listening')
          setIsPlayingQueue(false)
          retryCountRef.current = 0
          
          setTimeout(() => {
            startRecognition()
          }, 200)
        }
      }
      
      try {
        window.speechSynthesis.speak(utterance)
      } catch (err) {
        console.error('Speak error:', err)
        isSpeakingRef.current = false
        setStatus('listening')
        setIsPlayingQueue(false)
        setAudioQueue(prev => prev.slice(1))
      }
    }, 50)
  }

  const speakText = (text) => {
    // Add to queue
    setAudioQueue(prev => [...prev, text])
  }

  // Process queue when it changes
  useEffect(() => {
    if (audioQueue.length > 0 && !isPlayingQueue && !isSpeakingRef.current) {
      processAudioQueue()
    }
  }, [audioQueue, isPlayingQueue])

  // ============================================
  // WEBSOCKET SETUP
  // ============================================
  useEffect(() => {
    // Preload voices
    if (window.speechSynthesis.getVoices().length === 0) {
      window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.getVoices()
      }
    }
    
    // User interaction required for audio on some browsers
    const enableAudio = () => {
      // Create and play silent audio to enable AudioContext
      const audioContext = new (window.AudioContext || window.webkitAudioContext)()
      if (audioContext.state === 'suspended') {
        audioContext.resume()
      }
      document.removeEventListener('click', enableAudio)
      document.removeEventListener('touchstart', enableAudio)
    }
    
    document.addEventListener('click', enableAudio)
    document.addEventListener('touchstart', enableAudio)
    
    const socket = io('http://localhost:5000', {
      transports: ['websocket', 'polling'],
      autoConnect: false,
      reconnectionDelay: 1000,
      reconnectionAttempts: 10,
    })
    socketRef.current = socket
    
    setTimeout(() => socket.connect(), 100)

    socket.on('connect', () => {
      console.log('✅ WebSocket connected')
      setStatus('listening')
      navigator.mediaDevices.getUserMedia({ audio: true })
        .then(() => {
          startRecognition()
        })
        .catch((err) => {
          console.error('Microphone error:', err)
          alert('Please allow microphone access and refresh the page.')
        })
    })

    socket.on('ai_response', ({ text }) => {
      console.log('📥 AI Response:', text)
      setMessages(prev => [...prev, { who: 'ai', text }])
      setIsThinking(false)
      speakText(text) // Queue the audio
    })

    socket.on('thinking', (isThinking) => {
      setIsThinking(isThinking)
      setStatus(isThinking ? 'thinking' : 'listening')
    })

    socket.on('stop_speaking', () => {
      console.log('🛑 Stop speaking')
      try { window.speechSynthesis.cancel() } catch(e) {}
      isSpeakingRef.current = false
      isProcessingRef.current = false
      setIsPlayingQueue(false)
      setAudioQueue([]) // Clear queue on interruption
      setStatus('listening')
      setTimeout(startRecognition, 300)
    })

    socket.on('disconnect', () => {
      console.log('❌ Disconnected')
      setStatus('connecting')
    })

    socket.on('connect_error', (err) => {
      console.error('Connection error:', err.message)
      setStatus('connecting')
    })

    return () => {
      restartingRef.current = true
      stopRecognition()
      clearTimeout(silenceTimer.current)
      try { window.speechSynthesis.cancel() } catch(e) {}
      if (socket) socket.disconnect()
      document.removeEventListener('click', enableAudio)
      document.removeEventListener('touchstart', enableAudio)
    }
  }, [])

  // ============================================
  // UI HELPERS
  // ============================================
  const label = {
    connecting: '🔄 Connecting to server...',
    listening:  '🎤 Listening — just talk naturally',
    thinking:   '⏳ AI is thinking...',
    speaking:   '🔊 AI is speaking — you can interrupt',
  }[status]

  const statusBg = {
    connecting: '#f5f5f5',
    listening:  '#e3f2fd',
    thinking:   '#f3e5f5',
    speaking:   '#e8f5e9',
  }[status]

  const testAudio = () => {
    // Clear queue and test
    setAudioQueue([])
    setTimeout(() => {
      speakText("Hello! This is a test. Can you hear me?")
    }, 100)
  }

  // ============================================
  // UI RENDER
  // ============================================
  return (
    <div style={{ 
      maxWidth: 600, 
      margin: '40px auto', 
      padding: '0 20px', 
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' 
    }}>
      <h2 style={{ marginBottom: 16, fontSize: 24, fontWeight: 600 }}>
        🎙️ AI Voice Assistant
      </h2>

      {/* Status Card */}
      <div style={{
        padding: '12px 16px',
        borderRadius: 12,
        marginBottom: 16,
        background: statusBg,
        fontWeight: 500,
        fontSize: 14,
        border: '1px solid rgba(0,0,0,0.08)',
        transition: 'all 0.2s'
      }}>
        {label}
        {isThinking && (
          <div style={{ fontSize: 12, marginTop: 4, color: '#666' }}>
            Waiting for Groq AI...
          </div>
        )}
        {audioQueue.length > 0 && !isSpeakingRef.current && (
          <div style={{ fontSize: 11, marginTop: 4, color: '#888' }}>
            📢 {audioQueue.length} message(s) queued
          </div>
        )}
      </div>

      {/* Real-time user text */}
      <div style={{ 
        minHeight: 32, 
        marginBottom: 8, 
        fontSize: 13, 
        color: '#888', 
        fontStyle: 'italic',
        padding: '0 4px'
      }}>
        {userText || ' '}
      </div>

      {/* Chat Messages */}
      <div style={{
        border: '1px solid #e0e0e0',
        borderRadius: 16,
        padding: 16,
        minHeight: 320,
        maxHeight: 400,
        overflowY: 'auto',
        marginBottom: 16,
        background: '#fafafa',
      }}>
        {messages.length === 0 ? (
          <div style={{ color: '#bbb', fontSize: 13, textAlign: 'center', marginTop: 60 }}>
            💬 Your conversation will appear here<br/>
            Just start talking!
          </div>
        ) : (
          messages.map((m, i) => (
            <div key={i} style={{ 
              marginBottom: 12, 
              textAlign: m.who === 'user' ? 'right' : 'left',
              display: 'flex',
              justifyContent: m.who === 'user' ? 'flex-end' : 'flex-start'
            }}>
              <span style={{
                display: 'inline-block',
                padding: '8px 14px',
                borderRadius: 18,
                background: m.who === 'user' ? '#1976d2' : '#e0e0e0',
                color: m.who === 'user' ? '#fff' : '#222',
                maxWidth: '80%',
                fontSize: 14,
                lineHeight: 1.4,
                wordWrap: 'break-word',
              }}>
                {m.text}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Buttons */}
      <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
        <button onClick={() => {
          setMessages([])
          setUserText('')
          setAudioQueue([])
          socketRef.current?.emit('clear_history')
        }} style={{
          padding: '8px 20px',
          borderRadius: 24,
          border: '1px solid #ccc',
          background: '#fff',
          cursor: 'pointer',
          fontSize: 13,
          fontWeight: 500,
          transition: 'all 0.2s'
        }}>
          Clear chat
        </button>
        
        <button onClick={testAudio} style={{
          padding: '8px 20px',
          borderRadius: 24,
          border: '1px solid #4CAF50',
          background: '#e8f5e9',
          cursor: 'pointer',
          fontSize: 13,
          fontWeight: 500,
          color: '#2e7d32'
        }}>
          🔊 Test Audio
        </button>
      </div>

      <p style={{ marginTop: 20, fontSize: 11, color: '#bbb', textAlign: 'center' }}>
        🚀 Groq AI + WebSocket | Works on Mac, Windows, Linux<br/>
        Say "hello", "tell me a joke", or anything!
      </p>
    </div>
  )
}