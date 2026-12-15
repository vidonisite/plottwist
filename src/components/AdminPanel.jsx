import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ID,
  Permission,
  Query,
  Role,
} from 'appwrite'
import {
  ArrowLeft,
  MessageSquareText,
  Megaphone,
  Palette,
  RefreshCw,
  Smile,
} from 'lucide-react'
import {
  CONVERSATION_MEMBERS_TABLE_ID,
  CONVERSATIONS_TABLE_ID,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
  tablesDB,
} from '../lib/appwrite.js'
import {
  ADMIN_DELETIONS_PER_DAY,
  executeAdminDeletions,
} from '../lib/adminDeletions.js'
import AdminDeletionEffects from './AdminDeletionEffects.jsx'
import {
  CAMERA_IMAGE_NOTICE_CONVERSATION_ID,
  CAMERA_IMAGE_NOTICE_TYPE,
} from '../lib/cameraImageNotice.js'
import './AdminPanel.css'

const KEYWORDS_STORAGE_KEY = 'plot-twist:admin-moderation-keywords:v1'
const DEFAULT_MODERATION_KEYWORDS = ['fuck', 'mörda', 'döda', 'synd', 'hata']
const UPDATE_CONVERSATION_ID = 'plot-twist-updates'
const ADMIN_PRANK_CONVERSATION_ID = 'plot-twist-admin-pranks'
const PRANK_EMOJIS = ['😂', '🤡', '😱', '🐸', '🦄', '🍌', '💩', '👻']
const PRANK_COOLDOWN_MS = 2 * 60 * 1000

async function listAllRows(tableId, filters = []) {
  const rows = []
  let cursor = null

  while (true) {
    const queries = [
      ...filters,
      Query.orderAsc('$id'),
      Query.limit(5000),
    ]

    if (cursor) queries.push(Query.cursorAfter(cursor))

    const response = await tablesDB.listRows({
      databaseId: DATABASE_ID,
      tableId,
      queries,
    })

    rows.push(...response.rows)
    if (response.rows.length < 5000) return rows
    cursor = response.rows[response.rows.length - 1].$id
  }
}

async function listRowsForIds(tableId, field, ids) {
  const rows = []

  for (let index = 0; index < ids.length; index += 100) {
    const batch = ids.slice(index, index + 100)
    let cursor = null

    while (true) {
      const queries = [
        Query.equal(field, batch),
        Query.orderAsc('$id'),
        Query.limit(5000),
      ]

      if (cursor) queries.push(Query.cursorAfter(cursor))

      const response = await tablesDB.listRows({
        databaseId: DATABASE_ID,
        tableId,
        queries,
      })

      rows.push(...response.rows)
      if (response.rows.length < 5000) break
      cursor = response.rows[response.rows.length - 1].$id
    }
  }

  return rows
}

function displayDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value || 'Okänt datum'
    : date.toLocaleString()
}

export default function AdminPanel({
  currentUser,
  adminUsername,
  profiles,
  onRestartForEveryone,
  restartingEveryone,
  pendingGlobalRestart,
  globalRestartError,
  globalRestartMessage,
  screenOverlayColor,
  screenOverlayOpacity = 0.18,
  screenOverlayError,
  onScreenOverlayChange,
}) {
  const [activeSection, setActiveSection] = useState(null)
  const [keywords, setKeywords] = useState([])
  const [keywordInput, setKeywordInput] = useState('')
  const [keywordsLoaded, setKeywordsLoaded] = useState(false)
  const [keywordsError, setKeywordsError] = useState('')
  const [flaggedMessages, setFlaggedMessages] = useState([])
  const [loadingFlaggedMessages, setLoadingFlaggedMessages] = useState(false)
  const [flaggedMessagesError, setFlaggedMessagesError] = useState('')
  const [refreshMessages, setRefreshMessages] = useState(0)
  const [updateText, setUpdateText] = useState('')
  const [sendingUpdate, setSendingUpdate] = useState(false)
  const [updateError, setUpdateError] = useState('')
  const [updateMessage, setUpdateMessage] = useState('')
  const [prankEmoji, setPrankEmoji] = useState(PRANK_EMOJIS[0])
  const [sendingPrank, setSendingPrank] = useState(false)
  const [prankError, setPrankError] = useState('')
  const [prankMessage, setPrankMessage] = useState('')
  const [prankAudience, setPrankAudience] = useState('all')
  const [prankCooldownUntil, setPrankCooldownUntil] = useState(0)
  const [prankCooldownNow, setPrankCooldownNow] = useState(Date.now())
  const [checkingPrankCooldown, setCheckingPrankCooldown] = useState(true)
  const [prankCooldownError, setPrankCooldownError] = useState('')
  const [prankCooldownCheckAttempt, setPrankCooldownCheckAttempt] = useState(0)
  const [screenOverlaySelection, setScreenOverlaySelection] = useState('#8c52ff')
  const [screenOverlayOpacityPercent, setScreenOverlayOpacityPercent] = useState(18)
  const [cameraImageNotice, setCameraImageNotice] = useState('')
  const [savingCameraImageNotice, setSavingCameraImageNotice] = useState(false)
  const [cameraImageNoticeError, setCameraImageNoticeError] = useState('')
  const [cameraImageNoticeMessage, setCameraImageNoticeMessage] = useState('')
  const [adminDeletionsRemaining, setAdminDeletionsRemaining] = useState(null)
  const [adminDeletionsError, setAdminDeletionsError] = useState('')
  const [adminDeletionAnimation, setAdminDeletionAnimation] = useState(null)
  const [adminDeletionNotice, setAdminDeletionNotice] = useState(null)
  const [deletingFlaggedMessageId, setDeletingFlaggedMessageId] = useState(null)
  const adminDeletionTimerRef = useRef(null)

  const keywordKey = useMemo(() => keywords.join('\u0000'), [keywords])
  const profilesByUserId = useMemo(
    () => new Map(profiles.map((profile) => [profile.userId, profile])),
    [profiles]
  )
  const prankCooldownSeconds = Math.ceil(
    Math.max(0, prankCooldownUntil - prankCooldownNow) / 1000
  )
  const prankCooldownLabel = `${Math.floor(prankCooldownSeconds / 60)}:${String(
    prankCooldownSeconds % 60
  ).padStart(2, '0')}`
  const adminSections = [
    {
      id: 'moderation',
      title: 'Meddelanden att granska',
      description: 'Sök efter meddelanden med valda sökord.',
      Icon: MessageSquareText,
    },
    {
      id: 'prank',
      title: 'Skicka prank',
      description: 'Visa en stor emoji för användare eller admins.',
      Icon: Smile,
    },
    {
      id: 'overlay',
      title: 'Färgfilter på skärmen',
      description: 'Välj färg och opacitet för ett personligt filter.',
      Icon: Palette,
    },
    {
      id: 'camera-notice',
      title: 'Meddelande vid kamerabilden',
      description: 'Skriv ett meddelande som visas när fotot matchar bilden.',
      Icon: MessageSquareText,
    },
    {
      id: 'restart',
      title: 'Starta om för alla',
      description: 'Uppdatera och starta om appen för alla.',
      Icon: RefreshCw,
    },
    {
      id: 'update',
      title: 'PLOT TWIST-uppdatering',
      description: 'Skapa ett pushutskick till prenumeranter.',
      Icon: Megaphone,
    },
  ]

  useEffect(() => {
    let cancelled = false

    async function loadAdminDeletionStatus() {
      try {
        const status = await executeAdminDeletions('status')
        if (!cancelled) {
          setAdminDeletionsRemaining(status.remaining)
          setAdminDeletionsError('')
        }
      } catch (error) {
        console.error('Adminborttagningarnas kvot kunde inte hämtas:', error)
        if (!cancelled) setAdminDeletionsError(error.message)
      }
    }

    void loadAdminDeletionStatus()
    return () => {
      cancelled = true
    }
  }, [currentUser?.$id])

  useEffect(() => () => {
    window.clearTimeout(adminDeletionTimerRef.current)
  }, [])

  useEffect(() => {
    if (screenOverlayColor) setScreenOverlaySelection(screenOverlayColor)
    setScreenOverlayOpacityPercent(Math.round(screenOverlayOpacity * 100))
  }, [screenOverlayColor, screenOverlayOpacity])

  useEffect(() => {
    let cancelled = false

    async function loadCameraImageNotice() {
      setCameraImageNoticeError('')

      try {
        const response = await tablesDB.listRows({
          databaseId: DATABASE_ID,
          tableId: MESSAGES_TABLE_ID,
          queries: [
            Query.equal('conversationId', [CAMERA_IMAGE_NOTICE_CONVERSATION_ID]),
            Query.equal('type', [CAMERA_IMAGE_NOTICE_TYPE]),
            Query.orderDesc('$createdAt'),
            Query.limit(1),
          ],
        })

        if (!cancelled) {
          setCameraImageNotice(
            typeof response.rows[0]?.text === 'string'
              ? response.rows[0].text
              : ''
          )
        }
      } catch (error) {
        console.error('Kunde inte läsa kamerameddelandet:', error)
        if (!cancelled) {
          setCameraImageNoticeError(
            error.message || 'Kunde inte läsa kamerameddelandet.'
          )
        }
      }
    }

    void loadCameraImageNotice()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadPrankCooldown() {
      setCheckingPrankCooldown(true)
      setPrankCooldownError('')

      try {
        const response = await tablesDB.listRows({
          databaseId: DATABASE_ID,
          tableId: MESSAGES_TABLE_ID,
          queries: [
            Query.equal('conversationId', [ADMIN_PRANK_CONVERSATION_ID]),
            Query.equal('senderId', [currentUser.$id]),
            Query.equal('type', ['admin_prank']),
            Query.orderDesc('$createdAt'),
            Query.limit(1),
          ],
        })

        if (cancelled) return

        const latestPrank = response.rows[0]
        const createdAt = Date.parse(latestPrank?.$createdAt || '')
        setPrankCooldownUntil(
          Number.isFinite(createdAt) ? createdAt + PRANK_COOLDOWN_MS : 0
        )
        setPrankCooldownNow(Date.now())
      } catch (error) {
        console.error('Kunde inte kontrollera prankens väntetid:', error)
        if (!cancelled) {
          setPrankCooldownError(
            error.message || 'Kunde inte kontrollera väntetiden.'
          )
        }
      } finally {
        if (!cancelled) setCheckingPrankCooldown(false)
      }
    }

    void loadPrankCooldown()

    return () => {
      cancelled = true
    }
  }, [currentUser.$id, prankCooldownCheckAttempt])

  useEffect(() => {
    if (!prankCooldownUntil) return

    const interval = window.setInterval(() => {
      const now = Date.now()
      setPrankCooldownNow(now)
      if (now >= prankCooldownUntil) setPrankCooldownUntil(0)
    }, 1000)

    return () => window.clearInterval(interval)
  }, [prankCooldownUntil])

  useEffect(() => {
    try {
      const savedKeywords = window.localStorage.getItem(KEYWORDS_STORAGE_KEY)
      const parsedKeywords = savedKeywords ? JSON.parse(savedKeywords) : []

      if (
        !Array.isArray(parsedKeywords) ||
        parsedKeywords.some((keyword) => typeof keyword !== 'string')
      ) {
        throw new Error('Den sparade listan med sökord har ett ogiltigt format.')
      }

      setKeywords([
        ...DEFAULT_MODERATION_KEYWORDS,
        ...parsedKeywords.filter((keyword) => (
          !DEFAULT_MODERATION_KEYWORDS.some(
            (defaultKeyword) =>
              defaultKeyword.toLocaleLowerCase() === keyword.toLocaleLowerCase()
          )
        )),
      ])
    } catch (error) {
      console.error('Kunde inte läsa modereringssökorden:', error)
      setKeywords(DEFAULT_MODERATION_KEYWORDS)
      setKeywordsError(error.message || 'Kunde inte läsa sparade sökord.')
    } finally {
      setKeywordsLoaded(true)
    }
  }, [])

  useEffect(() => {
    if (!keywordsLoaded) return

    try {
      window.localStorage.setItem(KEYWORDS_STORAGE_KEY, JSON.stringify(keywords))
      setKeywordsError('')
    } catch (error) {
      console.error('Kunde inte spara modereringssökorden:', error)
      setKeywordsError(error.message || 'Kunde inte spara sökorden i webbläsaren.')
    }
  }, [keywordKey, keywords, keywordsLoaded])

  useEffect(() => {
    if (!keywordsLoaded || keywords.length === 0) {
      setFlaggedMessages([])
      setFlaggedMessagesError('')
      setLoadingFlaggedMessages(false)
      return
    }

    let cancelled = false

    async function loadFlaggedMessages() {
      setLoadingFlaggedMessages(true)
      setFlaggedMessagesError('')

      try {
        const allMessages = await listAllRows(
          MESSAGES_TABLE_ID,
          [Query.equal('type', ['text'])]
        )
        const normalizedKeywords = keywords.map((keyword) =>
          keyword.toLocaleLowerCase()
        )
        const matchingMessages = allMessages.filter((message) => (
          typeof message.text === 'string' &&
          normalizedKeywords.some((keyword) =>
            message.text.toLocaleLowerCase().includes(keyword)
          )
        ))
        const conversationIds = [...new Set(
          matchingMessages.map((message) => message.conversationId).filter(Boolean)
        )]
        const [conversations, members] = await Promise.all([
          conversationIds.length
            ? listRowsForIds(CONVERSATIONS_TABLE_ID, '$id', conversationIds)
            : [],
          conversationIds.length
            ? listRowsForIds(
              CONVERSATION_MEMBERS_TABLE_ID,
              'conversationId',
              conversationIds
            )
            : [],
        ])

        if (cancelled) return

        const conversationsById = new Map(
          conversations.map((conversation) => [conversation.$id, conversation])
        )
        const membersByConversation = new Map()

        members.forEach((member) => {
          if (!membersByConversation.has(member.conversationId)) {
            membersByConversation.set(member.conversationId, [])
          }

          membersByConversation.get(member.conversationId).push(member)
        })

        const result = matchingMessages
          .sort((a, b) => (
            new Date(b.$createdAt).getTime() - new Date(a.$createdAt).getTime()
          ))
          .map((message) => {
            const conversation = conversationsById.get(message.conversationId)
            const memberIds = (membersByConversation.get(message.conversationId) || [])
              .map((member) => member.userId)
            const sender = profilesByUserId.get(message.senderId)

            const conversationName = conversation?.name || (
              conversation?.type === 'group'
                ? 'Gruppkonversation'
                : 'Privat konversation'
            )

            return {
              ...message,
              senderName:
                sender?.username || message.senderId || 'Okänd avsändare',
              conversationName,
              members: memberIds.map((userId) =>
                profilesByUserId.get(userId)?.username || userId
              ),
              matchedKeywords: keywords.filter((keyword) =>
                message.text.toLocaleLowerCase().includes(keyword.toLocaleLowerCase())
              ),
            }
          })

        setFlaggedMessages(result)
      } catch (error) {
        console.error('Kunde inte läsa meddelanden för moderering:', error)

        if (!cancelled) {
          setFlaggedMessagesError(
            error.message || 'Meddelandena kunde inte hämtas.'
          )
        }
      } finally {
        if (!cancelled) setLoadingFlaggedMessages(false)
      }
    }

    void loadFlaggedMessages()

    return () => {
      cancelled = true
    }
  }, [keywordKey, keywordsLoaded, refreshMessages, profilesByUserId])

  function deleteFlaggedMessage(message, event) {
    if (!message?.$id || deletingFlaggedMessageId) return

    const rect = event.currentTarget
      .closest('.admin-flagged-message')
      .getBoundingClientRect()
    const targetX = Math.max(12, window.innerWidth - 74)
    const targetY = 14
    const startTrashX = Math.min(rect.right + 8, window.innerWidth - 64)
    const startTrashY = Math.max(12, Math.min(rect.top, window.innerHeight - 64))

    setDeletingFlaggedMessageId(message.$id)
    setAdminDeletionNotice(null)
    setAdminDeletionAnimation({
      startX: rect.left,
      startY: rect.top,
      width: Math.min(rect.width, window.innerWidth - 24),
      targetX,
      targetY,
      startTrashX,
      startTrashY,
      label: message.text.slice(0, 100),
    })

    adminDeletionTimerRef.current = window.setTimeout(async () => {
      setAdminDeletionAnimation(null)
      try {
        const result = await executeAdminDeletions('delete', message.$id)
        setFlaggedMessages((previous) =>
          previous.filter((item) => item.$id !== message.$id)
        )

        let remaining = result.remaining
        if (!Number.isInteger(remaining)) {
          try {
            const status = await executeAdminDeletions('status')
            remaining = status.remaining
          } catch (statusError) {
            console.error('Adminborttagningarnas kvot kunde inte uppdateras:', statusError)
          }
        }

        setAdminDeletionsRemaining(remaining)
        setAdminDeletionsError(
          Number.isInteger(remaining)
            ? ''
            : 'Borttaget, men dagens kvot kunde inte hämtas.'
        )
        setAdminDeletionNotice({ remaining })
      } catch (error) {
        console.error('Det granskade meddelandet kunde inte tas bort:', error)
        setAdminDeletionNotice({ error: error.message })
      } finally {
        setDeletingFlaggedMessageId(null)
      }
    }, 1000)
  }

  function addKeyword(event) {
    event.preventDefault()

    const keyword = keywordInput.trim()
    if (!keyword) return

    if (keywords.some((existing) =>
      existing.toLocaleLowerCase() === keyword.toLocaleLowerCase()
    )) {
      setKeywordsError('Sökordet finns redan i listan.')
      return
    }

    setKeywords((previous) => [...previous, keyword])
    setKeywordInput('')
    setKeywordsError('')
  }

  async function sendUpdate(event) {
    event.preventDefault()
    if (sendingUpdate) return

    const text = updateText.trim()
    if (!text) {
      setUpdateError('Skriv en text innan du skickar uppdateringen.')
      return
    }

    if (text.length > 800) {
      setUpdateError('Uppdateringstexten får vara högst 800 tecken.')
      return
    }

    if (!window.confirm(
      'Skicka den här PLOT TWIST-uppdateringen som pushnotis till alla prenumeranter?'
    )) {
      return
    }

    setSendingUpdate(true)
    setUpdateError('')
    setUpdateMessage('')

    try {
      await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: ID.unique(),
        data: {
          conversationId: UPDATE_CONVERSATION_ID,
          senderId: currentUser.$id,
          text,
          type: 'plot_twist_update',
        },
        permissions: [
          Permission.read(Role.users()),
          Permission.update(Role.user(currentUser.$id)),
          Permission.delete(Role.user(currentUser.$id)),
        ],
      })

      setUpdateText('')
      setUpdateMessage(
        'Uppdateringen skapades. Pushfunktionen skickar den till aktiva prenumeranter.'
      )
    } catch (error) {
      console.error('Kunde inte skicka PLOT TWIST-uppdateringen:', error)
      setUpdateError(error.message || 'Uppdateringen kunde inte skapas.')
    } finally {
      setSendingUpdate(false)
    }
  }

  async function saveCameraImageNotice(event) {
    event.preventDefault()
    if (savingCameraImageNotice) return

    const text = cameraImageNotice.trim()
    if (text.length > 200) {
      setCameraImageNoticeError('Meddelandet får vara högst 200 tecken.')
      return
    }

    setSavingCameraImageNotice(true)
    setCameraImageNoticeError('')
    setCameraImageNoticeMessage('')

    try {
      await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: ID.unique(),
        data: {
          conversationId: CAMERA_IMAGE_NOTICE_CONVERSATION_ID,
          senderId: currentUser.$id,
          text,
          type: CAMERA_IMAGE_NOTICE_TYPE,
        },
        permissions: [
          Permission.read(Role.users()),
          Permission.update(Role.user(currentUser.$id)),
          Permission.delete(Role.user(currentUser.$id)),
        ],
      })

      setCameraImageNotice(text)
      setCameraImageNoticeMessage(
        text
          ? 'Meddelandet har sparats för alla användare.'
          : 'Meddelandet har stängts av.'
      )
    } catch (error) {
      console.error('Kunde inte spara kamerameddelandet:', error)
      setCameraImageNoticeError(error.message || 'Meddelandet kunde inte sparas.')
    } finally {
      setSavingCameraImageNotice(false)
    }
  }

  async function sendPrank() {
    if (sendingPrank) return

    if (!PRANK_EMOJIS.includes(prankEmoji)) {
      setPrankError('Välj en emoji från listan.')
      return
    }

    setSendingPrank(true)
    setPrankError('')
    setPrankMessage('')

    try {
      const recentPranks = await tablesDB.listRows({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        queries: [
          Query.equal('conversationId', [ADMIN_PRANK_CONVERSATION_ID]),
          Query.equal('senderId', [currentUser.$id]),
          Query.equal('type', ['admin_prank']),
          Query.orderDesc('$createdAt'),
          Query.limit(1),
        ],
      })
      const lastPrankAt = Date.parse(recentPranks.rows[0]?.$createdAt || '')
      const cooldownUntil = Number.isFinite(lastPrankAt)
        ? lastPrankAt + PRANK_COOLDOWN_MS
        : 0

      if (cooldownUntil > Date.now()) {
        setPrankCooldownUntil(cooldownUntil)
        setPrankCooldownNow(Date.now())
        setPrankError('Du måste vänta tills nedräkningen är klar innan du skickar igen.')
        return
      }

      const audienceDescription = prankAudience === 'admins'
        ? 'bara administratörer'
        : 'alla användare'
      if (!window.confirm(
        `Visa den här emojin stort för ${audienceDescription} som har appen öppen?`
      )) {
        return
      }

      const createdPrank = await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: ID.unique(),
        data: {
          conversationId: ADMIN_PRANK_CONVERSATION_ID,
          senderId: currentUser.$id,
          text: JSON.stringify({
            emoji: prankEmoji,
            audience: prankAudience,
            adminName:
              profilesByUserId.get(currentUser.$id)?.username ||
              currentUser.name ||
              'Admin',
          }),
          type: 'admin_prank',
        },
        permissions: [
          Permission.read(Role.users()),
          Permission.update(Role.user(currentUser.$id)),
          Permission.delete(Role.user(currentUser.$id)),
        ],
      })

      const createdAt = Date.parse(createdPrank.$createdAt || '')
      setPrankCooldownUntil(
        (Number.isFinite(createdAt) ? createdAt : Date.now()) + PRANK_COOLDOWN_MS
      )
      setPrankCooldownNow(Date.now())
      setPrankMessage(
        `Pranken har skickats till ${audienceDescription} som har appen öppen.`
      )
    } catch (error) {
      console.error('Kunde inte skicka adminpranken:', error)
      setPrankError(error.message || 'Pranken kunde inte skickas.')
    } finally {
      setSendingPrank(false)
    }
  }

  return (
    <section className="workspace-view simple-view admin-panel">
      <div className="admin-deletion-quota" role={adminDeletionsError ? 'alert' : 'status'}>
        <strong>Adminborttagningar</strong>
        <span>
          {adminDeletionsError
            ? adminDeletionsError
            : adminDeletionsRemaining === null
              ? 'Hämtar dagens kvot...'
              : `Du har ${adminDeletionsRemaining} av ${ADMIN_DELETIONS_PER_DAY} borttagningar kvar idag.`}
        </span>
      </div>
      <div className="admin-panel-header">
        {activeSection && (
          <button
            type="button"
            className="admin-back-button"
            onClick={() => setActiveSection(null)}
          >
            <ArrowLeft aria-hidden="true" />
            Tillbaka till admin
          </button>
        )}
        <div className="view-symbol purple-symbol" aria-hidden="true">⚙</div>
        <h1>
          Admin – Adminpanel för {adminUsername || currentUser.name || 'admin'}
        </h1>
        {!activeSection && (
          <p className="view-description">
            Välj en funktion för att öppna den.
          </p>
        )}
      </div>

      {!activeSection && (
        <>
          <nav className="admin-tool-grid" aria-label="Adminfunktioner">
            {adminSections
              .filter(({ id }) => id !== 'moderation')
              .map(({ id, title, description, Icon }) => (
                <button
                  type="button"
                  className="admin-tool-card"
                  key={id}
                  onClick={() => setActiveSection(id)}
                  aria-label={`${title}: ${description}`}
                >
                  <span className="admin-tool-icon" aria-hidden="true">
                    <Icon />
                  </span>
                  <span className="admin-tool-title">{title}</span>
                  <span className="admin-tool-description">{description}</span>
                </button>
              ))}
          </nav>
          <button
            type="button"
            className="admin-moderation-shortcut"
            onClick={() => setActiveSection('moderation')}
          >
            <MessageSquareText aria-hidden="true" />
            <span>Meddelanden att granska</span>
            <span className="admin-moderation-shortcut-hint">Öppna</span>
          </button>
        </>
      )}

      <section
        className={`settings-card admin-section${activeSection === 'moderation' ? '' : ' admin-section--hidden'}`}
        aria-labelledby="admin-moderation-title"
      >
        <div className="admin-section-heading">
          <div>
            <h2 id="admin-moderation-title">Meddelanden att granska</h2>
            <p className="setting-help">
              Hitta textmeddelanden som innehåller något av dina sökord.
              Standardorden är förinställda för alla administratörer.
              Sökorden sparas bara i den här webbläsaren.
            </p>
          </div>
          <button
            type="button"
            className="accent-button admin-secondary-button"
            onClick={() => setRefreshMessages((value) => value + 1)}
            disabled={loadingFlaggedMessages || keywords.length === 0}
          >
            Uppdatera lista
          </button>
        </div>

        <form className="admin-keyword-form" onSubmit={addKeyword}>
          <label htmlFor="admin-moderation-keyword">Lägg till sökord</label>
          <div className="admin-inline-form">
            <input
              id="admin-moderation-keyword"
              value={keywordInput}
              onChange={(event) => setKeywordInput(event.target.value)}
              maxLength={100}
              placeholder="Exempel: ett ord eller en fras"
            />
            <button type="submit" className="accent-button">Lägg till</button>
          </div>
        </form>

        {keywords.length > 0 ? (
          <ul className="admin-keyword-list">
            {keywords.map((keyword) => (
              <li key={keyword}>
                <span>{keyword}</span>
                {DEFAULT_MODERATION_KEYWORDS.some(
                  (defaultKeyword) =>
                    defaultKeyword.toLocaleLowerCase() === keyword.toLocaleLowerCase()
                ) ? (
                  <span className="admin-keyword-default">Förinställt</span>
                ) : (
                  <button
                    type="button"
                    aria-label={`Ta bort sökordet ${keyword}`}
                    onClick={() => setKeywords((previous) =>
                      previous.filter((item) => item !== keyword)
                    )}
                  >
                    Ta bort
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="setting-help">Lägg till minst ett sökord för att söka i meddelanden.</p>
        )}

        {keywordsError && <p className="auth-error" role="alert">{keywordsError}</p>}
        {flaggedMessagesError && <p className="auth-error" role="alert">{flaggedMessagesError}</p>}
        {loadingFlaggedMessages && <p className="setting-help">Söker igenom meddelanden...</p>}
        {!loadingFlaggedMessages && !flaggedMessagesError && keywords.length > 0 && (
          <p className="setting-help" role="status">
            Hittade {flaggedMessages.length} meddelanden att granska.
          </p>
        )}

        <div className="admin-flagged-list">
          {flaggedMessages.map((message) => (
            <article className="admin-flagged-message" key={message.$id}>
              <div className="admin-flagged-meta">
                <strong>@{message.senderName}</strong>
                <time dateTime={message.$createdAt}>
                  {displayDate(message.$createdAt)}
                </time>
              </div>
              <p className="admin-flagged-content">{message.text}</p>
              <p className="setting-help">
                Konversation: <strong>{message.conversationName}</strong>
                {message.conversationId ? ` (${message.conversationId})` : ''}
              </p>
              <p className="setting-help">
                Medlemmar: {message.members.length > 0
                  ? message.members.map((name) => `@${name}`).join(', ')
                  : 'Kunde inte hitta medlemmar'}
              </p>
              <p className="setting-help">
                Matchade sökord: {message.matchedKeywords.join(', ')}
              </p>
              <button
                type="button"
                className="admin-flagged-delete"
                disabled={deletingFlaggedMessageId === message.$id}
                onClick={(event) => deleteFlaggedMessage(message, event)}
              >
                {deletingFlaggedMessageId === message.$id
                  ? 'Slänger...'
                  : 'Släng i skräp'}
              </button>
            </article>
          ))}
        </div>
      </section>

      <section
        className={`settings-card admin-section${activeSection === 'prank' ? '' : ' admin-section--hidden'}`}
        aria-labelledby="admin-prank-title"
      >
        <h2 id="admin-prank-title">Skicka prank</h2>
        <p className="setting-help">
          Välj om pranken ska visas för alla användare eller bara admins.
          Du kan skicka ett nytt prank två minuter efter det senaste.
          Pranken försvinner automatiskt efter några sekunder.
        </p>
        <div className="admin-prank-form">
          <div className="admin-prank-field">
            <label htmlFor="admin-prank-audience">Mottagare</label>
            <select
              id="admin-prank-audience"
              value={prankAudience}
              onChange={(event) => setPrankAudience(event.target.value)}
              disabled={sendingPrank}
            >
              <option value="all">Alla användare</option>
              <option value="admins">Bara admins</option>
            </select>
          </div>
          <div className="admin-prank-field">
            <label htmlFor="admin-prank-emoji">Emoji</label>
            <select
              id="admin-prank-emoji"
              value={prankEmoji}
              onChange={(event) => setPrankEmoji(event.target.value)}
              disabled={sendingPrank}
            >
              {PRANK_EMOJIS.map((emoji) => (
                <option key={emoji} value={emoji}>{emoji}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="accent-button"
            onClick={sendPrank}
            disabled={
              sendingPrank ||
              checkingPrankCooldown ||
              Boolean(prankCooldownError) ||
              prankCooldownSeconds > 0
            }
          >
            {sendingPrank
              ? 'Skickar...'
              : checkingPrankCooldown
                ? 'Kontrollerar...'
              : prankCooldownSeconds > 0
                ? `Vänta ${prankCooldownLabel}`
                : 'Skicka prank'}
          </button>
        </div>
        {checkingPrankCooldown && (
          <p className="setting-help">Kontrollerar väntetid...</p>
        )}
        {prankCooldownError && (
          <div>
            <p className="auth-error" role="alert">{prankCooldownError}</p>
            <button
              type="button"
              className="accent-button admin-secondary-button"
              onClick={() => setPrankCooldownCheckAttempt((attempt) => attempt + 1)}
              disabled={checkingPrankCooldown}
            >
              Försök igen
            </button>
          </div>
        )}
        {prankError && <p className="auth-error" role="alert">{prankError}</p>}
        {prankMessage && <p className="setting-help" role="status">{prankMessage}</p>}
      </section>

      <section
        className={`settings-card admin-section${activeSection === 'overlay' ? '' : ' admin-section--hidden'}`}
        aria-labelledby="admin-screen-overlay-title"
      >
        <h2 id="admin-screen-overlay-title">Färgfilter på skärmen</h2>
        <p className="setting-help">
          Lägg ett färglager över appen och justera dess opacitet. 5 % ger en
          svag ton och 85 % en starkare. Det påverkar inte tryck eller andra
          interaktioner, och Twist-bilder och videor visas ovanpå lagret.
          Filtret är bara aktivt för ditt konto i den här webbläsaren.
        </p>
        <div className="admin-screen-overlay-form">
          <label htmlFor="admin-screen-overlay-color">Välj färg</label>
          <input
            id="admin-screen-overlay-color"
            className="admin-screen-overlay-color"
            type="color"
            value={screenOverlaySelection}
            onChange={(event) => {
              const nextColor = event.target.value
              setScreenOverlaySelection(nextColor)
              if (screenOverlayColor) {
                onScreenOverlayChange(nextColor, screenOverlayOpacity)
              }
            }}
          />
          <button
            type="button"
            className="accent-button settings-update-button"
            onClick={() => onScreenOverlayChange(
              screenOverlayColor ? '' : screenOverlaySelection,
              screenOverlayOpacity
            )}
          >
            {screenOverlayColor ? 'Stäng av färgfilter' : 'Slå på färgfilter'}
          </button>
          <div className="admin-screen-overlay-opacity">
            <label htmlFor="admin-screen-overlay-opacity">
              Opacitet (5–85 %)
            </label>
            <div className="admin-screen-overlay-opacity-control">
              <input
                id="admin-screen-overlay-opacity"
                type="range"
                min="5"
                max="85"
                step="1"
                value={screenOverlayOpacityPercent}
                aria-valuetext={`${screenOverlayOpacityPercent}%`}
                onChange={(event) => {
                  const opacityPercent = Number(event.target.value)
                  setScreenOverlayOpacityPercent(opacityPercent)
                  onScreenOverlayChange(
                    screenOverlayColor,
                    opacityPercent / 100
                  )
                }}
              />
              <output htmlFor="admin-screen-overlay-opacity">
                {screenOverlayOpacityPercent}%
              </output>
            </div>
          </div>
        </div>
        {screenOverlayColor && (
          <p className="setting-help" role="status">Färgfilter är aktivt.</p>
        )}
        {screenOverlayError && (
          <p className="auth-error" role="alert">{screenOverlayError}</p>
        )}
      </section>

      <section
        className={`settings-card admin-section${activeSection === 'camera-notice' ? '' : ' admin-section--hidden'}`}
        aria-labelledby="admin-camera-notice-title"
      >
        <h2 id="admin-camera-notice-title">Meddelande vid kamerabilden</h2>
        <p className="setting-help">
          Meddelandet visas som en liten notis när ett taget foto matchar
          Kamerabild.jpg. Lämna tomt och spara för att stänga av notisen.
        </p>
        <form
          className="admin-keyword-form"
          onSubmit={saveCameraImageNotice}
        >
          <label htmlFor="admin-camera-image-notice">
            Meddelandet (högst 200 tecken)
          </label>
          <div className="admin-inline-form">
            <input
              id="admin-camera-image-notice"
              value={cameraImageNotice}
              onChange={(event) => setCameraImageNotice(event.target.value)}
              maxLength={200}
              placeholder="Skriv meddelandet..."
              disabled={savingCameraImageNotice}
            />
            <button
              type="submit"
              className="accent-button"
              disabled={savingCameraImageNotice}
            >
              {savingCameraImageNotice ? 'Sparar...' : 'Spara'}
            </button>
          </div>
        </form>
        {cameraImageNoticeError && (
          <p className="auth-error" role="alert">{cameraImageNoticeError}</p>
        )}
        {cameraImageNoticeMessage && (
          <p className="setting-help" role="status">{cameraImageNoticeMessage}</p>
        )}
      </section>

      <section
        className={`settings-card admin-section${activeSection === 'restart' ? '' : ' admin-section--hidden'}`}
        aria-labelledby="admin-restart-title"
      >
        <div>
          <h2 id="admin-restart-title">Starta om för alla</h2>
          <p className="setting-help">
            Sök efter och installera den senaste appversionen innan appen startas om
            för användare som har den öppen.
            Pågående röstsamtal får avslutas innan appen laddas om.
          </p>
        </div>
        <button
          type="button"
          className="accent-button settings-update-button"
          onClick={onRestartForEveryone}
          disabled={restartingEveryone || pendingGlobalRestart}
        >
          {restartingEveryone
            ? 'Skickar signal...'
            : 'Starta om för alla'}
        </button>
        {globalRestartMessage && <p className="setting-help" role="status">{globalRestartMessage}</p>}
        {globalRestartError && <p className="auth-error" role="alert">{globalRestartError}</p>}
      </section>

      <section
        className={`settings-card admin-section${activeSection === 'update' ? '' : ' admin-section--hidden'}`}
        aria-labelledby="admin-update-title"
      >
        <h2 id="admin-update-title">PLOT TWIST-uppdatering</h2>
        <p className="setting-help">
          Skapa ett pushutskick via det befintliga `plot_twist_update`-flödet.
          Du kan använda `[twistscore]`, `[twistscoreleft]` och `[userabove]`.
        </p>
        <form className="admin-update-form" onSubmit={sendUpdate}>
          <label htmlFor="admin-update-text">Notistext</label>
          <textarea
            id="admin-update-text"
            value={updateText}
            onChange={(event) => setUpdateText(event.target.value)}
            maxLength={800}
            rows={5}
            placeholder="Skriv din uppdatering till alla..."
          />
          <div className="admin-update-footer">
            <span className="setting-help">{updateText.length}/800</span>
            <button
              type="submit"
              className="accent-button"
              disabled={sendingUpdate || !updateText.trim()}
            >
              {sendingUpdate ? 'Skickar...' : 'Skicka uppdatering'}
            </button>
          </div>
        </form>
        {updateError && <p className="auth-error" role="alert">{updateError}</p>}
        {updateMessage && <p className="setting-help" role="status">{updateMessage}</p>}
      </section>
      <AdminDeletionEffects
        animation={adminDeletionAnimation}
        notice={adminDeletionNotice}
        onDismiss={() => setAdminDeletionNotice(null)}
      />
    </section>
  )
}
