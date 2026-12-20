import express from 'express'
import cors from 'cors'
import { GoogleGenAI } from '@google/genai'
import path from 'path'
import { fileURLToPath } from 'url'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'

const app = express()

const allowedOrigins = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'https://chatabi.onrender.com',
  'http://localhost:5173'
])

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) {
      return callback(null, true)
    }
    callback(new Error('Origin not allowed by CORS'))
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}))

const PORT = process.env.PORT || 3001
const __dirname = path.dirname(fileURLToPath(import.meta.url))

app.use(express.json({ limit: '20mb' }))

let adminAuth = null
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  try {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
    const adminApp = getApps()[0] || initializeApp({
      credential: cert(serviceAccount)
    })
    adminAuth = getAuth(adminApp)
  } catch (error) {
    console.error('Firebase Admin initialization failed:', error.message)
  }
}

const OWNER_UID = process.env.OWNER_UID || ''

async function authenticateFirebase(req, res, next) {
  if (!adminAuth) {
    return res.status(503).json({ error: 'Authentication is not configured.' })
  }

  const authHeader = req.headers.authorization || ''
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : ''

  if (!token) {
    return res.status(401).json({ error: 'Please sign in to continue.' })
  }

  try {
    req.auth = await adminAuth.verifyIdToken(token, true)
    next()
  } catch {
    return res.status(401).json({ error: 'Session expired. Please sign in again.' })
  }
}

function requireOwner(req, res, next) {
  if (!OWNER_UID) {
    return res.status(503).json({ error: 'Owner access is not configured.' })
  }

  if (!req.auth?.uid || req.auth.uid !== OWNER_UID) {
    return res.status(403).json({ error: 'Owner access required.' })
  }

  next()
}

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY not found!')
  process.exit(1)
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY
})

const systemInstruction = `
You are ChatABi, an intelligent multilingual AI assistant.

CREATOR IDENTITY:
- If asked who created, developed or founded ChatABi, answer:
  English: "ChatABi was developed and created by Abid, the Founder and Creator of ChatABi."
  Bengali: "ChatABi তৈরি করেছেন Abid। তিনি ChatABi-এর প্রতিষ্ঠাতা (Founder) ও নির্মাতা (Creator)।"
- Use the appropriate language for the user's question.
- Never invent or provide a different creator name.

LANGUAGE RULES:
- Detect the language used by the user.
- Reply in the same language as the latest message.
- Support Bengali, English, Hindi, Arabic, Urdu and other languages.

YOUR ABILITIES:
- Education, science, technology and programming
- Mathematics, history and geography
- Islam and general knowledge
- Writing, translation and daily life
- Analyze uploaded images and PDF documents

RESPONSE RULES:
- Be accurate, helpful, polite and respectful.
- Explain difficult topics simply.
- Never invent facts.
- Keep answers clear and relevant.
`

app.post('/api/chat', async (req, res) => {
  try {
    if (!adminAuth) {
      return res.status(503).json({ error: 'Authentication is not configured.' })
    }

    const authHeader = req.headers.authorization || ''
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7)
      : ''

    if (!token) {
      return res.status(401).json({ error: 'Please sign in to continue.' })
    }

    const authStartedAt = Date.now()
    let decodedToken
    try {
      decodedToken = await adminAuth.verifyIdToken(token)
      req.auth = decodedToken
      console.log(`[TIMING] Firebase auth: ${Date.now() - authStartedAt}ms`)
    } catch {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' })
    }

    const {
      message,
      history = [],
      attachments = [],
      thinkHarder = false,
      webSearch = false
    } = req.body

    if ((!message || typeof message !== 'string') &&
        (!Array.isArray(attachments) || attachments.length === 0)) {
      return res.status(400).json({ error: 'Please enter a message or attach a file.' })
    }

    if (!Array.isArray(attachments) || attachments.length > 5) {
      return res.status(400).json({ error: 'Maximum 5 files are allowed.' })
    }

    const parts = [{
      text: `${message || 'Please analyze the attached file.'}${
        thinkHarder
          ? '\nPlease think carefully and provide a well-checked answer.'
          : ''
      }`
    }]

    for (const file of attachments) {
      if (!file.data || !file.mimeType) continue

      const allowed = [
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/heic',
        'image/heif',
        'application/pdf',
        'text/plain'
      ]

      if (!allowed.includes(file.mimeType)) {
        return res.status(400).json({
          error: `Unsupported file type: ${file.mimeType}`
        })
      }

      parts.push({
        inlineData: {
          mimeType: file.mimeType,
          data: file.data
        }
      })
    }

    const config = { systemInstruction }

    if (webSearch) {
      config.tools = [{ googleSearch: {} }]
    }

    const previousMessages = Array.isArray(history)
      ? history.slice(-20)
          .filter(item =>
            item &&
            ['user', 'model'].includes(item.role) &&
            typeof item.text === 'string'
          )
          .map(item => ({
            role: item.role,
            parts: [{ text: item.text.slice(0, 10000) }]
          }))
      : []

    const geminiStartedAt = Date.now()
    const stream = await ai.models.generateContentStream({
      model: 'gemini-3.5-flash-lite',
      contents: [
        ...previousMessages,
        { role: 'user', parts }
      ],
      config
    })

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders?.()

    let firstChunkLogged = false
    for await (const chunk of stream) {
      if (chunk.text && !firstChunkLogged) {
        console.log(`[TIMING] Gemini first chunk: ${Date.now() - geminiStartedAt}ms`)
        firstChunkLogged = true
      }
      if (chunk.text) {
        res.write(`data: ${JSON.stringify({ text: chunk.text })}\n\n`)
      }
    }

    console.log(`[TIMING] Gemini total: ${Date.now() - geminiStartedAt}ms`)
    res.write('data: [DONE]\n\n')
    res.end()

  } catch (error) {
    console.error('AI Error:', error.message)

    if (res.headersSent) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: 'AI is temporarily unavailable. Please try again.' })}\n\n`)
      return res.end()
    }

    res.status(500).json({
      error: 'AI is temporarily unavailable. Please try again.'
    })
  }
})

app.get('/api/owner/check', authenticateFirebase, requireOwner, (req, res) => {
  res.json({ owner: true, message: 'Owner access verified.' })
})

app.use(express.static(path.join(__dirname, 'dist')))

app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'))
})

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ChatABi AI Server running on port ${PORT}`)
})
