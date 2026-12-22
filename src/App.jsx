import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react'
import './App.css'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { App as CapacitorApp } from '@capacitor/app'
import { auth, googleProvider } from './firebase'
import { FirebaseAuthentication } from '@capacitor-firebase/authentication'
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithCredential,
  GoogleAuthProvider,
  signOut
} from 'firebase/auth'

const PrivacyPolicy = lazy(() => import('./PrivacyPolicy'))
const Terms = lazy(() => import('./Terms'))

const API_BASE_URL = Capacitor.isNativePlatform() ? 'https://chatabi.onrender.com' : ''
const AppUpdater = registerPlugin('AppUpdater')

async function readStreamedReply(response, onText) {
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || 'AI Error')
  }

  if (!response.body) {
    throw new Error('Streaming is not supported by this browser.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let reply = ''

  function processEvent(event) {
    const dataLine = event.split('\n').find(line => line.startsWith('data: '))
    if (!dataLine) return false

    const data = dataLine.slice(6)
    if (data === '[DONE]') return true

    const parsed = JSON.parse(data)
    if (parsed.error) throw new Error(parsed.error)

    if (typeof parsed.text === 'string') {
      reply += parsed.text
      onText(reply)
    }

    return false
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const events = buffer.split('\n\n')
    buffer = events.pop() || ''

    for (const event of events) {
      if (processEvent(event)) return reply || 'No response generated.'
    }
  }

  buffer += decoder.decode()
  if (buffer.trim()) processEvent(buffer)

  return reply || 'No response generated.'
}

function App() {
  const [user, setUser] = useState(null)
  const [isOwner, setIsOwner] = useState(false)
  const [ownerSection, setOwnerSection] = useState('chat')
  const [ownerUsers, setOwnerUsers] = useState([])
  const [ownerLogs, setOwnerLogs] = useState([])
  const [ownerAnalytics, setOwnerAnalytics] = useState(null)
  const [ownerSettings, setOwnerSettings] = useState({
    announcement: '',
    maintenanceMode: false
  })
  const [ownerQuery, setOwnerQuery] = useState('')
  const [ownerLoading, setOwnerLoading] = useState(false)
  const [ownerError, setOwnerError] = useState('')
  const [ownerNotice, setOwnerNotice] = useState('')
  const [ownerBusyUid, setOwnerBusyUid] = useState('')
  const [authLoading, setAuthLoading] = useState(true)
  const [appUpdate, setAppUpdate] = useState(null)
  const [syncReady, setSyncReady] = useState(false)
  const [chats, setChats] = useState([])

  const [activeId, setActiveId] = useState(null)
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [listening, setListening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [search, setSearch] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const touchStart = useRef(null)
  const [plusOpen, setPlusOpen] = useState(false)
  const [attachments, setAttachments] = useState([])
  const [thinkHarder, setThinkHarder] = useState(false)
  const [webSearch, setWebSearch] = useState(false)
  const [showPrivacy, setShowPrivacy] = useState(false)
  const [showTerms, setShowTerms] = useState(false)
  const [messageFeedback, setMessageFeedback] = useState({})
  const [openMessageMenu, setOpenMessageMenu] = useState(null)

  const photoRef = useRef(null)
  const cameraRef = useRef(null)
  const fileRef = useRef(null)
  const abortControllerRef = useRef(null)

  const [updateInstalling, setUpdateInstalling] = useState(false)
  const [updateError, setUpdateError] = useState('')

  async function downloadAndInstallUpdate() {
    if (!appUpdate?.apkUrl || updateInstalling) return

    setUpdateInstalling(true)
    setUpdateError('')

    try {
      await AppUpdater.downloadAndInstall({ url: appUpdate.apkUrl })
    } catch (error) {
      setUpdateError(error?.message || 'Update installation failed.')
    } finally {
      setUpdateInstalling(false)
    }
  }

  useEffect(() => {
    let active = true

    async function checkAppUpdate() {
      if (!Capacitor.isNativePlatform()) return

      try {
        const [appInfo, response] = await Promise.all([
          CapacitorApp.getInfo(),
          fetch(`${API_BASE_URL}/api/app-update`, { cache: 'no-store' })
        ])

        if (!response.ok) throw new Error('Update check failed')

        const update = await response.json()
        const installedCode = Number(appInfo.build)
        const latestCode = Number(update.versionCode)

        if (
          active &&
          Number.isFinite(installedCode) &&
          Number.isFinite(latestCode) &&
          latestCode > installedCode &&
          update.apkUrl
        ) {
          setAppUpdate(update)
        }
      } catch (error) {
        console.error('App update check failed:', error)
      }
    }

    checkAppUpdate()
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    let loadVersion = 0

    const unsubscribe = onAuthStateChanged(auth, async currentUser => {
      const version = ++loadVersion
      if (!active) return

      setUser(currentUser)
      setIsOwner(false)
      setSyncReady(false)

      if (currentUser) {
        let localChats

        try {
          const saved = localStorage.getItem(
            `chatabi_chats_${currentUser.uid}`
          )
          localChats = saved ? JSON.parse(saved) : []
          if (!Array.isArray(localChats)) localChats = []
        } catch {
          localChats = []
        }

        if (!active || version !== loadVersion) return
        setChats(localChats)

        try {
          const { loadCloudChats } = await import('./firestore')
          const remoteChats = await loadCloudChats(currentUser.uid)

          if (!active || version !== loadVersion) return

          const mergedMap = new Map()

          remoteChats.forEach(chat => {
            mergedMap.set(String(chat.id), chat)
          })

          localChats.forEach(chat => {
            mergedMap.set(String(chat.id), chat)
          })

          setChats([...mergedMap.values()])
        } catch (error) {
          console.error('Cloud history load failed:', error)
          setChats(localChats)
        }
      } else {
        setChats([])
      }

      if (active && version === loadVersion) {
        setSyncReady(true)
        setAuthLoading(false)
      }
    })

    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    let active = true

    if (!user) return () => { active = false }

    async function verifyOwner() {
      try {
        const idToken = await user.getIdToken()
        const response = await fetch(`${API_BASE_URL}/api/owner/check`, {
          headers: { Authorization: `Bearer ${idToken}` }
        })

        if (active) setIsOwner(response.ok)
      } catch (error) {
        console.error('Owner verification failed:', error)
        if (active) setIsOwner(false)
      }
    }

    verifyOwner()
    return () => { active = false }
  }, [user])

  useEffect(() => {
    if (user && !authLoading && syncReady) {
      localStorage.setItem(
        `chatabi_chats_${user.uid}`,
        JSON.stringify(chats)
      )
    }
  }, [chats, user, authLoading, syncReady])

  useEffect(() => {
    if (!user || authLoading || !syncReady) return

    const saveTimer = setTimeout(async () => {
      try {
        const { saveCloudChats } = await import('./firestore')
        await saveCloudChats(user.uid, chats)
      } catch (error) {
        console.error('Cloud history save failed:', error)
      }
    }, 1200)

    return () => clearTimeout(saveTimer)
  }, [chats, user, authLoading, syncReady])

  async function loginWithGoogle() {
    try {
      if (Capacitor.getPlatform() === 'android') {
        const result = await FirebaseAuthentication.signInWithGoogle({
          skipNativeAuth: true
        })

        const idToken = result.credential?.idToken
        const accessToken = result.credential?.accessToken

        if (!idToken) {
          throw new Error('Google থেকে ID Token পাওয়া যায়নি।')
        }

        const credential = GoogleAuthProvider.credential(idToken, accessToken)
        await signInWithCredential(auth, credential)
      } else {
        await signInWithPopup(auth, googleProvider)
      }
    } catch (error) {
      alert('Google Login Error: ' + error.message)
    }
  }

  async function logout() {
    try {
      stopSpeaking()
      await signOut(auth)
    } catch (error) {
      alert('Logout Error: ' + error.message)
    }
  }

  const ownerRequest = useCallback(async (path, options = {}) => {
    if (!user) throw new Error('Please sign in again.')
    const token = await user.getIdToken()
    const response = await fetch(`${API_BASE_URL}/api/owner/${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.headers || {})
      }
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'Owner request failed.')
    return data
  }, [user])

  const loadOwnerData = useCallback(async () => {
    if (!isOwner || ownerSection === 'chat') return
    setOwnerLoading(true)
    setOwnerError('')
    setOwnerNotice('')
    try {
      if (ownerSection === 'users') {
        const data = await ownerRequest('users?limit=100')
        setOwnerUsers(data.users || [])
      } else if (ownerSection === 'analytics') {
        setOwnerAnalytics(await ownerRequest('analytics'))
      } else if (ownerSection === 'security') {
        const data = await ownerRequest('security')
        setOwnerLogs(data.logs || [])
      } else if (ownerSection === 'settings') {
        setOwnerSettings(await ownerRequest('settings'))
      }
    } catch (error) {
      setOwnerError(error.message)
    } finally {
      setOwnerLoading(false)
    }
  }, [isOwner, ownerSection, ownerRequest])

  useEffect(() => {
    if (!isOwner || ownerSection === 'chat') return

    let active = true
    const task = Promise.resolve().then(() => {
      if (active) return loadOwnerData()
    })

    return () => {
      active = false
      void task
    }
  }, [isOwner, ownerSection, loadOwnerData])

  async function changeOwnerUserStatus(uid, disabled) {
    const action = disabled ? 'disable' : 'enable'
    if (!window.confirm(`Are you sure you want to ${action} this account?`)) return
    setOwnerBusyUid(uid)
    setOwnerError('')
    setOwnerNotice('')
    try {
      await ownerRequest(`users/${encodeURIComponent(uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ disabled })
      })
      setOwnerUsers(current => current.map(item =>
        item.uid === uid ? { ...item, disabled } : item
      ))
      setOwnerNotice(`Account ${disabled ? 'disabled' : 'enabled'} successfully.`)
    } catch (error) {
      setOwnerError(error.message)
    } finally {
      setOwnerBusyUid('')
    }
  }

  async function saveOwnerSettings() {
    setOwnerLoading(true)
    setOwnerError('')
    setOwnerNotice('')
    try {
      await ownerRequest('settings', {
        method: 'PUT',
        body: JSON.stringify(ownerSettings)
      })
      setOwnerNotice('Owner settings saved.')
    } catch (error) {
      setOwnerError(error.message)
    } finally {
      setOwnerLoading(false)
    }
  }

  const activeChat = chats.find(c => c.id === activeId)
  const messages = activeChat?.messages || []
  const showOwnerPanel = isOwner && ownerSection !== 'chat'

  async function copyMessage(text) {
    try {
      await navigator.clipboard.writeText(text)
      alert('Message copied!')
    } catch {
      alert('Copy failed. Please try again.')
    }
  }

  async function shareMessage(text) {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'ChatABi', text })
      } else {
        await copyMessage(text)
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        alert('Unable to share this message.')
      }
    }
  }

  function setFeedback(index, value) {
    setMessageFeedback(prev => ({
      ...prev,
      [`${activeId}-${index}`]:
        prev[`${activeId}-${index}`] === value ? null : value
    }))
  }

  function speakReply(text) {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()

    const speech = new SpeechSynthesisUtterance(text)
    speech.lang = /[\u0980-\u09FF]/.test(text)
      ? 'bn-BD'
      : /[\u0600-\u06FF]/.test(text) ? 'ar-SA' : 'en-US'

    speech.onstart = () => setSpeaking(true)
    speech.onend = () => setSpeaking(false)
    speech.onerror = () => setSpeaking(false)
    window.speechSynthesis.speak(speech)
  }

  function stopSpeaking() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setSpeaking(false)
  }

  function startVoiceInput() {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition

    if (!SpeechRecognition) {
      alert('Voice input is not supported in this browser.')
      return
    }

    const recognition = new SpeechRecognition()
    recognition.lang = 'bn-BD'
    recognition.continuous = false
    recognition.interimResults = false

    recognition.onstart = () => setListening(true)
    recognition.onend = () => setListening(false)
    recognition.onerror = () => setListening(false)
    recognition.onresult = event => {
      const result = event.results[0][0].transcript
      setMessage(prev => prev ? prev + ' ' + result : result)
    }

    recognition.start()
  }

  function newChat() {
    stopSpeaking()
    setSidebarOpen(false)
    setActiveId(null)
    setMessage('')
    setAttachments([])
  }

  function updateMessages(id, newMessages) {
    setChats(prev => {
      const exists = prev.some(chat => chat.id === id);
      if (exists) {
        return prev.map(chat =>
          chat.id === id ? { ...chat, messages: newMessages } : chat
        );
      }
      return [...prev, {
        id,
        title: newMessages[0]?.text?.slice(0, 30) || "New Chat",
        messages: newMessages
      }];
    });
  }

  function addFiles(event) {
    const selected = Array.from(event.target.files || [])
    setAttachments(prev => [...prev, ...selected])
    event.target.value = ''
    setPlusOpen(false)
  }

  function removeFile(index) {
    setAttachments(prev => prev.filter((_, i) => i !== index))
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        data: reader.result.split(',')[1]
      })
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  }

  async function sendMessage() {
    if ((!message.trim() && !attachments.length) || loading) return

    const userMessage = message.trim() || 'Please analyze the attached file.'
    const selectedFiles = [...attachments]

    setMessage('')
    setAttachments([])
    setPlusOpen(false)
    stopSpeaking()
    const controller = new AbortController()
    abortControllerRef.current = controller
    setLoading(true)

    let id = activeId

    if (!id) {
      id = globalThis.crypto.randomUUID()
      setActiveId(id)
      setChats(prev => [
        ...prev,
        {
          id,
          title: userMessage.slice(0, 30) || 'New Chat',
          messages: []
        }
      ])
    }

    const currentChat = chats.find(c => c.id === id)
    const oldMessages = currentChat?.messages || []

    const updated = [
      ...oldMessages,
      {
        role: 'user',
        text: userMessage,
        files: selectedFiles.map(file => file.name)
      }
    ]

    updateMessages(id, updated)

    try {
      const uploadedFiles = await Promise.all(selectedFiles.map(fileToBase64))

      const idToken = await auth.currentUser?.getIdToken()
      if (!idToken) throw new Error('Please sign in again.')

      const response = await fetch(`${API_BASE_URL}/api/chat`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          message: userMessage,
          history: oldMessages.slice(-20).map(msg => ({
            role: msg.role === 'ai' ? 'model' : 'user',
            text: msg.text
          })),
          attachments: uploadedFiles,
          thinkHarder,
          webSearch
        })
      })

      const reply = await readStreamedReply(response, streamedText => {
        updateMessages(id, [...updated, { role: 'ai', text: streamedText }])
      })

      updateMessages(id, [...updated, { role: 'ai', text: reply }])
      speakReply(reply)

    } catch (error) {
      if (error.name === 'AbortError') return
      updateMessages(id, [
        ...updated,
        { role: 'ai', text: 'Error: ' + error.message }
      ])
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setLoading(false)
    }
  }

  async function regenerateResponse() {
    if (loading || !activeId || messages.length === 0) return

    const userIndex = messages.map(msg => msg.role).lastIndexOf('user')

    if (userIndex === -1 || messages[messages.length - 1].role !== 'ai') return

    const userMsg = messages[userIndex]

    if (userMsg.files?.length > 0) {
      alert('This message contains files. Please send the files again to regenerate.')
      return
    }

    const previousMessages = messages.slice(0, userIndex)
    const updated = messages.slice(0, userIndex + 1)
    const chatId = activeId

    stopSpeaking()
    const controller = new AbortController()
    abortControllerRef.current = controller
    setLoading(true)

    try {
      const idToken = await auth.currentUser?.getIdToken()
      if (!idToken) throw new Error('Please sign in again.')

      const response = await fetch(`${API_BASE_URL}/api/chat`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          message: userMsg.text,
          history: previousMessages.slice(-20).map(msg => ({
            role: msg.role === 'ai' ? 'model' : 'user',
            text: msg.text
          })),
          attachments: [],
          thinkHarder,
          webSearch
        })
      })

      const reply = await readStreamedReply(response, streamedText => {
        updateMessages(chatId, [...updated, { role: 'ai', text: streamedText }])
      })

      updateMessages(chatId, [...updated, { role: 'ai', text: reply }])
      speakReply(reply)
    } catch (error) {
      if (error.name === 'AbortError') return
      updateMessages(chatId, [
        ...updated,
        { role: 'ai', text: 'Error: ' + error.message }
      ])
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setLoading(false)
    }
  }

  function renameChat(id) {
    const chat = chats.find(c => c.id === id)
    const title = prompt('Enter new chat name:', chat?.title || '')
    if (!title?.trim()) return

    setChats(prev =>
      prev.map(c => c.id === id ? { ...c, title: title.trim() } : c)
    )
  }

  async function deleteChat(id) {
    if (!confirm('Delete this chat?')) return

    setChats(prev => prev.filter(c => c.id !== id))
    if (activeId === id) setActiveId(null)

    try {
      const { deleteCloudChat } = await import('./firestore')
      await deleteCloudChat(user.uid, id)
    } catch (error) {
      console.error('Cloud chat delete failed:', error)
      alert('Cloud delete failed. Please check your internet connection.')
    }
  }

  if (authLoading) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <h2>ChatABi is loading...</h2>
      </div>
    )
  }

  if (!user) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: '#101018',
        color: 'white',
        padding: '20px'
      }}>
        <div className="welcome-login-card" style={{
          width: '100%',
          maxWidth: '380px',
          textAlign: 'center',
          padding: '30px 20px',
          borderRadius: '18px',
          background: '#1d1d29'
        }}>
          <div className="welcome-login-icon">🤖</div>
          <h1>Welcome to ChatABi</h1>
          <p>Sign in with Google to start chatting.</p>
          {appUpdate && (
            <div style={{
              marginTop: '20px',
              padding: '16px',
              borderRadius: '12px',
              background: '#292943',
              textAlign: 'left'
            }}>
              <h3 style={{ margin: '0 0 8px' }}>
                ChatABi Update Available
              </h3>
              <p style={{ margin: '0 0 12px', fontSize: '14px' }}>
                Version {appUpdate.versionName} is ready to install.
              </p>
              {appUpdate.releaseNotes && (
                <p style={{ fontSize: '13px' }}>{appUpdate.releaseNotes}</p>
              )}
              <button
                onClick={downloadAndInstallUpdate}
                disabled={updateInstalling}
                style={{
                  width: '100%',
                  padding: '13px',
                  border: 'none',
                  borderRadius: '9px',
                  background: '#8b7cff',
                  color: 'white',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                {updateInstalling ? 'Starting...' : 'Download & Install'}
              </button>
              {updateError && (
                <p style={{ color: '#ff8585', fontSize: '13px' }}>
                  {updateError}
                </p>
              )}
            </div>
          )}

          <button
            onClick={loginWithGoogle}
            style={{
              width: '100%',
              padding: '14px',
              marginTop: '18px',
              border: 'none',
              borderRadius: '10px',
              background: 'white',
              color: '#222',
              fontSize: '16px',
              fontWeight: 'bold',
              cursor: 'pointer'
            }}
          >
            Continue with Google
          </button>
        </div>
      </div>
    )
  }

  if (showPrivacy) {
    return <Suspense fallback={null}><PrivacyPolicy onBack={() => setShowPrivacy(false)} /></Suspense>
  }

  if (showTerms) {
    return <Suspense fallback={null}><Terms onBack={() => setShowTerms(false)} /></Suspense>
  }

  function handleTouchStart(e) {
    const touch = e.touches[0]
    touchStart.current = { x: touch.clientX, y: touch.clientY }
  }

  function handleTouchEnd(e) {
    if (!touchStart.current) return
    const start = touchStart.current
    const touch = e.changedTouches[0]
    const dx = touch.clientX - start.x
    const dy = Math.abs(touch.clientY - start.y)
    touchStart.current = null

    if (dy > 60 || Math.abs(dx) < 70) return
    if (dx > 0 && start.x < 30) setSidebarOpen(true)
    if (dx < 0 && sidebarOpen) setSidebarOpen(false)
  }

  return (
    <div className="app" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="side-top">
          <h2 className="brand"><img src="/chatabi-logo.png" alt="ChatABi logo" /> ChatABi</h2>
          <button className="new-chat" onClick={newChat}>+ New Chat</button>
          <input
            placeholder="Search chats..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {isOwner && (
          <div className="owner-menu">
            <p className="history-title">Owner Dashboard</p>
            {[
              ['users', 'User Management'],
              ['security', 'Security Center'],
              ['analytics', 'Usage & Analytics'],
              ['settings', 'Owner Settings'],
              ['chat', 'ChatABi Chat']
            ].map(([section, label]) => (
              <button
                key={section}
                className={`owner-menu-item ${ownerSection === section ? 'active' : ''}`}
                onClick={() => {
                  setOwnerSection(section)
                  setSidebarOpen(false)
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <p className="history-title">Chat History</p>

        {chats
          .filter(c => c.title.toLowerCase().includes(search.toLowerCase()))
          .map(chat => (
            <div
              className="history-item"
              key={chat.id}
              onClick={() => { setActiveId(chat.id); setSidebarOpen(false) }}
            >
              <span>{chat.title}</span>
              <button onClick={e => {
                e.stopPropagation()
                renameChat(chat.id)
              }}>✏️</button>
              <button onClick={e => {
                e.stopPropagation()
                deleteChat(chat.id)
              }}>🗑️</button>
            </div>
          ))}
      </aside>

      {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}
      <main className="main-area">
        <header className="header">
          <button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Open chat menu">☰</button>
          <h2 className="brand"><img src="/chatabi-logo.png" alt="ChatABi logo" /> ChatABi</h2>
          <span className="online">● Online</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '12px' }}>
              {user.displayName || user.email}
            </span>
            <button onClick={logout}>Logout</button>
          </div>
        </header>

        {showOwnerPanel ? (
          <section className="owner-content">
            <div className="owner-page-heading">
              <p>CHATABI OWNER CONSOLE</p>
              <h1>
                {ownerSection === 'users' ? 'User Management' :
                 ownerSection === 'security' ? 'Security Center' :
                 ownerSection === 'analytics' ? 'Usage & Analytics' :
                 'Owner Settings'}
              </h1>
              <span>Manage and monitor your ChatABi platform.</span>
            </div>
            {ownerError && <p className="owner-alert owner-error">{ownerError}</p>}
            {ownerNotice && <p className="owner-alert owner-success">{ownerNotice}</p>}
            {ownerLoading && <p className="owner-panel-status">Loading dashboard data...</p>}

            {ownerSection === 'users' && (
              <div className="owner-panel-card owner-wide-card">
                <h3>Registered Users</h3>
                <input
                  className="owner-search"
                  placeholder="Search by name or email..."
                  value={ownerQuery}
                  onChange={event => setOwnerQuery(event.target.value)}
                />
                <p>Showing up to 100 accounts from Firebase Authentication.</p>
                <div className="owner-table-wrap">
                  <table className="owner-table">
                    <thead><tr><th>User</th><th>Status</th><th>Last sign-in</th><th>Action</th></tr></thead>
                    <tbody>
                      {ownerUsers.filter(item =>
                        `${item.displayName} ${item.email}`.toLowerCase().includes(ownerQuery.toLowerCase())
                      ).map(item => (
                        <tr key={item.uid}>
                          <td><strong>{item.displayName || 'No name'}</strong><small>{item.email || item.uid}</small></td>
                          <td>{item.disabled ? 'Disabled' : 'Active'}</td>
                          <td>{item.lastSignInTime ? new Date(item.lastSignInTime).toLocaleDateString() : 'Never'}</td>
                          <td>
                            <button
                              className="owner-action-button"
                              disabled={ownerBusyUid === item.uid}
                              onClick={() => changeOwnerUserStatus(item.uid, !item.disabled)}
                            >
                              {ownerBusyUid === item.uid ? 'Please wait...' : item.disabled ? 'Enable' : 'Disable'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {ownerUsers.length === 0 && !ownerLoading && <p>No users found.</p>}
              </div>
            )}

            {ownerSection === 'analytics' && (
              <div className="owner-stats-grid">
                <div className="owner-panel-card"><h3>Users</h3><strong className="owner-stat-number">{ownerAnalytics?.usersInFirstPage ?? '—'}</strong><p>{ownerAnalytics?.userListMayHaveMore ? 'At least 1,000 users; more pages exist.' : 'Users in the current Firebase list.'}</p></div>
                <div className="owner-panel-card"><h3>AI Requests</h3><strong className="owner-stat-number">{ownerAnalytics?.aiRequestsLast30Days ?? '—'}</strong><p>Tracked successful requests in the last 30 days.</p></div>
              </div>
            )}

            {ownerSection === 'security' && (
              <div className="owner-panel-card owner-wide-card">
                <h3>Security Events</h3>
                <p>Recent owner dashboard actions recorded by the server.</p>
                {ownerLogs.length === 0 && !ownerLoading && <p>No security events recorded yet.</p>}
                {ownerLogs.map(log => (
                  <div className="owner-log-row" key={log.id}>
                    <strong>{log.type.replaceAll('_', ' ')}</strong>
                    <span>{log.createdAt ? new Date(log.createdAt).toLocaleString() : 'Date unavailable'}</span>
                  </div>
                ))}
              </div>
            )}

            {ownerSection === 'settings' && (
              <div className="owner-panel-card">
                <h3>Platform Settings</h3>
                <label className="owner-setting-label" htmlFor="owner-announcement">Announcement</label>
                <textarea
                  id="owner-announcement"
                  maxLength={300}
                  value={ownerSettings.announcement || ''}
                  onChange={event => setOwnerSettings(current => ({ ...current, announcement: event.target.value }))}
                  placeholder="Write an announcement (optional)"
                />
                <label className="owner-toggle">
                  <input
                    type="checkbox"
                    checked={ownerSettings.maintenanceMode === true}
                    onChange={event => setOwnerSettings(current => ({ ...current, maintenanceMode: event.target.checked }))}
                  />
                  Maintenance mode flag
                </label>
                <p>This setting is stored securely. It does not yet block user access or display announcements in the app.</p>
                <button className="owner-action-button" disabled={ownerLoading} onClick={saveOwnerSettings}>Save Settings</button>
              </div>
            )}
          </section>
        ) : (
        <>
        <section className="chat">
          {messages.length === 0 ? (
            <div className="welcome">
              <div className="ai-icon"><img src="/chatabi-logo.png" alt="ChatABi logo" /></div>
              <h1>What can I help with?</h1>
              <p>Talk with ChatABi using text, files or voice.</p>
            </div>
          ) : (
            <div className="messages">
              {messages.map((msg, index) => (
                <div
                  className={`message-row ${msg.role === 'user' ? 'user-row' : 'ai-row'}`}
                  key={index}
                >
                  {msg.role === 'ai' && (
                    <div className="avatar ai-avatar">
                      <img src="/chatabi-logo.png" alt="ChatABi" />
                    </div>
                  )}

                  <div className="message-content">
                    <div className={`message ${msg.role === 'user' ? 'user-message' : 'ai-message'}`}>
                      <p>{msg.text}</p>
                      {msg.files?.length > 0 && (
                        <div className="message-files">
                          📎 {msg.files.join(', ')}
                        </div>
                      )}
                    </div>

                    {msg.role === 'ai' && (
                      <div className="message-actions">
                        <button title="Copy" onClick={() => copyMessage(msg.text)}><svg viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button>
                        <button
                          title="Good response"
                          className={messageFeedback[`${activeId}-${index}`] === 'like' ? 'selected-action' : ''}
                          onClick={() => setFeedback(index, 'like')}
                        ><svg viewBox="0 0 24 24"><path d="M7 10v11H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3Zm0 0 5-8c2 0 3 2 2 4l-1 4h6a2 2 0 0 1 2 2l-2 7a2 2 0 0 1-2 2H7"/></svg></button>
                        <button
                          title="Bad response"
                          className={messageFeedback[`${activeId}-${index}`] === 'dislike' ? 'selected-action' : ''}
                          onClick={() => setFeedback(index, 'dislike')}
                        ><svg viewBox="0 0 24 24"><path d="M7 14V3H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3Zm0 0 5 8c2 0 3-2 2-4l-1-4h6a2 2 0 0 0 2-2l-2-7a2 2 0 0 0-2-2H7"/></svg></button>
                        <button title="Read aloud" onClick={() => speakReply(msg.text)}><svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 9a5 5 0 0 1 0 6M18 5a10 10 0 0 1 0 14"/></svg></button>
                        <button title="Share" onClick={() => shareMessage(msg.text)}><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 11 6-5M9 13l6 5"/></svg></button>
                        <div className="message-menu-wrap">
                          <button
                            title="More options"
                            onClick={() => setOpenMessageMenu(openMessageMenu === index ? null : index)}
                          ><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button>
                          {openMessageMenu === index && (
                            <div className="message-menu">
                              <button onClick={() => {
                                copyMessage(msg.text)
                                setOpenMessageMenu(null)
                              }}>▢ Copy response</button>
                              <button onClick={() => {
                                shareMessage(msg.text)
                                setOpenMessageMenu(null)
                              }}>↗ Share</button>
                              <button onClick={() => {
                                speakReply(msg.text)
                                setOpenMessageMenu(null)
                              }}>🔊 Read aloud</button>
                              {index === messages.length - 1 && (
                                <button disabled={loading} onClick={() => {
                                  setOpenMessageMenu(null)
                                  regenerateResponse()
                                }}>🔄 Regenerate</button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {msg.role === 'user' && (
                      <button className="user-copy" title="Copy" onClick={() => copyMessage(msg.text)}>▢</button>
                    )}
                  </div>
                </div>
              ))}
              {loading && (
                <div className="thinking">
                  <div className="typing-indicator" role="status" aria-label="ChatABi is typing">
                    <span></span>
                    <span></span>
                    <span></span>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <div className="composer">
          {attachments.length > 0 && (
            <div className="attachment-list">
              {attachments.map((file, index) => (
                <div className="attachment-chip" key={index}>
                  📎 {file.name}
                  <button onClick={() => removeFile(index)}>×</button>
                </div>
              ))}
            </div>
          )}

          <div className="input-area">
            <div className="plus-wrap">
              <button
                className="plus-btn"
                onClick={() => setPlusOpen(prev => !prev)}
                title="Add files and tools"
              >
                {plusOpen ? '×' : '+'}
              </button>

              {plusOpen && (
                <div className="plus-menu">
                  <button onClick={() => cameraRef.current.click()}>
                    📷 Camera
                  </button>
                  <button onClick={() => photoRef.current.click()}>
                    🖼️ Photos
                  </button>
                  <button onClick={() => fileRef.current.click()}>
                    📁 Files
                  </button>
                  <button onClick={() => {
                    setPlusOpen(false)
                    alert('Plugins will be available after plugin connections are added.')
                  }}>
                    🔌 Plugins
                  </button>
                  <button onClick={() => {
                    setThinkHarder(prev => !prev)
                    setPlusOpen(false)
                  }}>
                    🧠 {thinkHarder ? '✓ Think Harder ON' : 'Think Harder'}
                  </button>
                  <button onClick={() => {
                    setWebSearch(prev => !prev)
                    setPlusOpen(false)
                  }}>
                    🌐 {webSearch ? '✓ Web Search ON' : 'Web Search'}
                  </button>
                </div>
              )}
            </div>

            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={addFiles}
            />
            <input
              ref={photoRef}
              type="file"
              accept="image/*"
              hidden
              multiple
              onChange={addFiles}
            />
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,text/plain"
              hidden
              multiple
              onChange={addFiles}
            />

            <input
              className="message-input"
              value={message}
              onChange={e => setMessage(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && sendMessage()}
              placeholder="Message ChatABi..."
            />

            <button className="voice-btn" onClick={startVoiceInput} title="Voice input">
              <svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8"/></svg>
              {listening && <span className="listening-dot"/>}
            </button>

            <button className="send" onClick={sendMessage} disabled={loading}>
              <svg viewBox="0 0 24 24"><path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/></svg>
            </button>
          </div>

          <div className="mode-status">
            {thinkHarder && <span>🧠 Think Harder ON</span>}
            {webSearch && <span>🌐 Web Search ON</span>}
          </div>
        </div>

        {speaking && (
          <button className="stop-voice" onClick={stopSpeaking}>
            ⏹ Stop Voice
          </button>
        )}
        </>
        )}

        <p className="footer-text">
          ChatABi can make mistakes. Check important information.
        </p>

        <button
          className="privacy-link"
          onClick={() => setShowPrivacy(true)}
        >
          Privacy Policy
        </button>

        <button
          className="privacy-link"
          onClick={() => setShowTerms(true)}
        >
          Terms of Service
        </button>
      </main>
    </div>
  )
}

export default App
