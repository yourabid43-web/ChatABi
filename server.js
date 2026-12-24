import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { GoogleGenAI } from '@google/genai'
import path from 'path'
import { fileURLToPath } from 'url'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

const app = express()

// Render proxy: use client IP for rate limiting
app.set('trust proxy', 1)

// Security headers; keep Firebase popup login compatible
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }
}))

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' }
})

const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Chat request limit reached. Please try again later.' }
})

const ownerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Owner request limit reached. Please try again later.' }
})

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
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}))

// API rate limits
app.use('/api', apiLimiter)
app.use('/api/chat', chatLimiter)
app.use('/api/owner', ownerLimiter)

const PORT = process.env.PORT || 3001
const __dirname = path.dirname(fileURLToPath(import.meta.url))

app.use(express.json({ limit: '20mb' }))

let adminAuth = null
let adminDb = null
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  try {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
    const adminApp = getApps()[0] || initializeApp({
      credential: cert(serviceAccount)
    })
    adminAuth = getAuth(adminApp)
    adminDb = getFirestore(adminApp)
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
      decodedToken = await adminAuth.verifyIdToken(token, true)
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

    if (adminDb) {
      try {
        await adminDb.collection('owner_usage').add({
          createdAt: new Date()
        })
      } catch (usageError) {
        console.error('Usage tracking failed:', usageError.message)
      }
    }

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


async function recordOwnerEvent(type, details = {}, actorUid = '') {
  if (!adminDb) return
  try {
    await adminDb.collection('owner_security_logs').add({
      type,
      details,
      actorUid,
      createdAt: new Date()
    })
  } catch (error) {
    console.error('Owner event logging failed:', error.message)
  }
}

app.get('/api/owner/users', authenticateFirebase, requireOwner, async (req, res) => {
  try {
    if (!adminAuth) return res.status(503).json({ error: 'Firebase Admin unavailable.' })

    const maxResults = Math.min(Math.max(Number(req.query.limit) || 100, 1), 1000)
    const result = await adminAuth.listUsers(maxResults, req.query.pageToken || undefined)

    await recordOwnerEvent('users_viewed', {}, req.auth.uid)

    res.json({
      users: result.users.map(user => ({
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || '',
        disabled: user.disabled,
        creationTime: user.metadata.creationTime,
        lastSignInTime: user.metadata.lastSignInTime || null
      })),
      nextPageToken: result.pageToken || null
    })
  } catch (error) {
    console.error('Owner users error:', error.message)
    res.status(500).json({ error: 'Unable to load users.' })
  }
})

app.patch('/api/owner/users/:uid', authenticateFirebase, requireOwner, async (req, res) => {
  try {
    const uid = req.params.uid
    const disabled = req.body?.disabled

    if (!uid || typeof disabled !== 'boolean') {
      return res.status(400).json({ error: 'A valid user status is required.' })
    }

    if (uid === OWNER_UID) {
      return res.status(403).json({ error: 'The owner account cannot be disabled here.' })
    }

    if (!adminAuth) {
      return res.status(503).json({ error: 'Firebase Admin unavailable.' })
    }

    const updated = await adminAuth.updateUser(uid, { disabled })

    if (disabled) {
      await adminAuth.revokeRefreshTokens(uid)
    }

    await recordOwnerEvent(
      disabled ? 'user_disabled' : 'user_enabled',
      { targetUid: uid },
      req.auth.uid
    )

    res.json({
      success: true,
      user: {
        uid: updated.uid,
        disabled: updated.disabled
      }
    })
  } catch (error) {
    console.error('Owner user update error:', error.message)
    res.status(500).json({ error: 'Unable to update this account.' })
  }
})

app.get('/api/owner/analytics', authenticateFirebase, requireOwner, async (req, res) => {
  try {
    if (!adminAuth) {
      return res.status(503).json({ error: 'Firebase Admin unavailable.' })
    }

    const result = await adminAuth.listUsers(1000)
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

    let requests = 0
    if (adminDb) {
      const snapshot = await adminDb.collection('owner_usage')
        .where('createdAt', '>=', since)
        .get()
      requests = snapshot.size
    }

    await recordOwnerEvent('analytics_viewed', {}, req.auth.uid)

    res.json({
      usersInFirstPage: result.users.length,
      userListMayHaveMore: Boolean(result.pageToken),
      aiRequestsLast30Days: requests,
      periodDays: 30
    })
  } catch (error) {
    console.error('Owner analytics error:', error.message)
    res.status(500).json({ error: 'Unable to load analytics.' })
  }
})

app.get('/api/owner/security', authenticateFirebase, requireOwner, async (req, res) => {
  try {
    if (!adminDb) return res.status(503).json({ error: 'Security log storage unavailable.' })

    const snapshot = await adminDb.collection('owner_security_logs')
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get()

    res.json({
      logs: snapshot.docs.map(doc => ({
        id: doc.id,
        type: doc.data().type || 'event',
        details: doc.data().details || {},
        createdAt: doc.data().createdAt?.toDate?.().toISOString() || null
      }))
    })
  } catch (error) {
    console.error('Owner security error:', error.message)
    res.status(500).json({ error: 'Unable to load security logs.' })
  }
})

app.get('/api/owner/settings', authenticateFirebase, requireOwner, async (req, res) => {
  try {
    if (!adminDb) return res.status(503).json({ error: 'Settings storage unavailable.' })

    const snapshot = await adminDb.collection('owner_config').doc('main').get()
    const settings = snapshot.exists ? snapshot.data() : {}

    res.json({
      announcement: typeof settings.announcement === 'string' ? settings.announcement : '',
      maintenanceMode: settings.maintenanceMode === true
    })
  } catch {
    res.status(500).json({ error: 'Unable to load owner settings.' })
  }
})

app.put('/api/owner/settings', authenticateFirebase, requireOwner, async (req, res) => {
  try {
    if (!adminDb) return res.status(503).json({ error: 'Settings storage unavailable.' })

    const announcement = typeof req.body?.announcement === 'string'
      ? req.body.announcement.slice(0, 300)
      : ''
    const maintenanceMode = req.body?.maintenanceMode === true

    await adminDb.collection('owner_config').doc('main').set({
      announcement,
      maintenanceMode,
      updatedAt: new Date()
    })

    await recordOwnerEvent('settings_updated', {}, req.auth.uid)
    res.json({ success: true })
  } catch (error) {
    console.error('Owner settings error:', error.message)
    res.status(500).json({ error: 'Unable to save owner settings.' })
  }
})

app.get('/api/owner/check', authenticateFirebase, requireOwner, (req, res) => {
  res.json({ owner: true, message: 'Owner access verified.' })
})

app.get('/api/app-update', (req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json({
    versionName: '1.0.2',
    versionCode: 3,
    apkUrl: 'https://github.com/yourabid43-web/ChatABi/releases/download/v1.0.2/app-debug.apk',
    releaseNotes: 'ChatABi 1.0.2 is now available.'
  })
})

app.use(express.static(path.join(__dirname, 'dist')))

app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'))
})

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ChatABi AI Server running on port ${PORT}`)
})
