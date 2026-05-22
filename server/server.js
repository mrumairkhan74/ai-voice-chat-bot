import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import { createServer } from 'http'
import { Server } from 'socket.io'
import Groq from 'groq-sdk'

dotenv.config()

const app = express()
const httpServer = createServer(app)
const io = new Server(httpServer, {
  cors: {
    origin: ['http://localhost:5173', 'http://localhost:3000'],
    methods: ['GET', 'POST']
  },
  transports: ['websocket', 'polling']
})

app.use(cors())
app.use(express.json())

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY })

const sessions = new Map()

const SYSTEM_PROMPT = `You are a concise, friendly AI voice assistant.
STRICT RULES:
- NEVER repeat or echo the user's question back to them
- Answer in 1-2 short sentences MAXIMUM
- Use natural spoken language — no bullet points, no markdown
- Be warm, direct, and conversational
- No filler openers like "Great question!" or "Certainly!"`

io.on('connection', (socket) => {
  console.log('✅ Client connected:', socket.id)
  sessions.set(socket.id, [])

  socket.on('voice_message', async ({ text }) => {
    if (!text?.trim()) return
    console.log(`🎤 User [${socket.id.slice(0, 6)}]: ${text}`)

    const history = sessions.get(socket.id) || []
    history.push({ role: 'user', content: text })
    if (history.length > 20) history.splice(0, 2)

    socket.emit('thinking', true)

    try {
      const completion = await groq.chat.completions.create({
        model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...history],
        max_tokens: 120,
        temperature: 0.7
      })

      const reply = completion.choices[0]?.message?.content?.trim()
      if (!reply) throw new Error('Empty response')

      history.push({ role: 'assistant', content: reply })
      sessions.set(socket.id, history)

      console.log(`🤖 AI  [${socket.id.slice(0, 6)}]: ${reply}`)
      socket.emit('thinking', false)
      socket.emit('ai_response', { text: reply })

    } catch (err) {
      console.error('Groq error:', err.message)
      socket.emit('thinking', false)
      socket.emit('ai_response', { text: getFallback(text) })
    }
  })

  socket.on('interruption', () => {
    console.log(`🔴 Interruption [${socket.id.slice(0, 6)}]`)
    socket.emit('stop_speaking')
  })

  socket.on('clear_history', () => {
    sessions.set(socket.id, [])
  })

  socket.on('disconnect', () => {
    sessions.delete(socket.id)
    console.log('❌ Disconnected:', socket.id)
  })
})

app.get('/health', (_, res) => res.json({ status: 'ok' }))

function getFallback(msg) {
  const m = msg.toLowerCase()
  if (m.includes('hello') || m.includes('hi')) return "Hello! How can I help you today?"
  if (m.includes('how are you')) return "I'm doing great, thanks for asking!"
  if (m.includes('joke')) return "Why don't scientists trust atoms? Because they make up everything!"
  if (m.includes('your name') || m.includes('who are you')) return "I'm your AI voice assistant, powered by Groq!"
  if (m.includes('bye') || m.includes('goodbye')) return "Goodbye! Have a wonderful day!"
  return "I'm having trouble connecting to the AI. Please check your GROQ_API_KEY in the .env file."
}

const PORT = process.env.PORT || 5000
httpServer.listen(PORT, () => {
  console.log(`\n${'─'.repeat(52)}`)
  console.log(`  🎙️  AI Voice Chatbot — WebSocket Backend`)
  console.log(`${'─'.repeat(52)}`)
  console.log(`  ✅  http://localhost:${PORT}`)
  console.log(`  🔑  GROQ_API_KEY: ${process.env.GROQ_API_KEY ? '✓ Set' : '✗ MISSING'}`)
  console.log(`  🤖  Model: ${process.env.GROQ_MODEL || 'llama-3.1-8b-instant'}`)
  console.log(`${'─'.repeat(52)}\n`)
})