import { useEffect, useMemo, useState } from 'react'
import {
  ID,
  Permission,
  Query,
  Role,
} from 'appwrite'
import {
  CONVERSATION_MEMBERS_TABLE_ID,
  CONVERSATIONS_TABLE_ID,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
  tablesDB,
} from '../lib/appwrite.js'
import './AdminPanel.css'

const KEYWORDS_STORAGE_KEY = 'plot-twist:admin-moderation-keywords:v1'
const UPDATE_CONVERSATION_ID = 'plot-twist-updates'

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
  profiles,
  onRestartForEveryone,
  restartingEveryone,
  pendingGlobalRestart,
  globalRestartError,
  globalRestartMessage,
}) {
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

  const keywordKey = useMemo(() => keywords.join('\u0000'), [keywords])
  const profilesByUserId = useMemo(
    () => new Map(profiles.map((profile) => [profile.userId, profile])),
    [profiles]
  )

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

      setKeywords(parsedKeywords)
    } catch (error) {
      console.error('Kunde inte läsa modereringssökorden:', error)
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

  return (
    <section className="workspace-view simple-view admin-panel">
      <div className="view-symbol purple-symbol" aria-hidden="true">⚙</div>
      <h1>Admin</h1>
      <p className="view-description">
        Moderering, omstart och uppdateringar för PLOT TWIST.
      </p>

      <section className="settings-card admin-section" aria-labelledby="admin-moderation-title">
        <div className="admin-section-heading">
          <div>
            <h2 id="admin-moderation-title">Meddelanden att granska</h2>
            <p className="setting-help">
              Hitta textmeddelanden som innehåller något av dina sökord.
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
                <button
                  type="button"
                  aria-label={`Ta bort sökordet ${keyword}`}
                  onClick={() => setKeywords((previous) =>
                    previous.filter((item) => item !== keyword)
                  )}
                >
                  Ta bort
                </button>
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
            </article>
          ))}
        </div>
      </section>

      <section className="settings-card admin-section" aria-labelledby="admin-restart-title">
        <div>
          <h2 id="admin-restart-title">Starta om för alla</h2>
          <p className="setting-help">
            Skicka en omstartssignal till användare som har appen öppen.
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

      <section className="settings-card admin-section" aria-labelledby="admin-update-title">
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
    </section>
  )
}
