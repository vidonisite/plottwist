import { useCallback, useEffect, useRef, useState } from 'react'
import { ID, Query, Permission, Role } from 'appwrite'
import { Camera as CameraIcon } from 'lucide-react'
import { createPortal } from 'react-dom'

import {
  client,
  tablesDB,
  ADMIN_DELETIONS_TABLE_ID,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
} from './lib/appwrite.js'

import TwistMessage from './TwistMessage.jsx'
import Camera from './Camera.jsx'
import ProfileAvatar from './components/ProfileAvatar.jsx'
import ProfileUsername from './components/ProfileUsername.jsx'
import AdminDeletionEffects from './components/AdminDeletionEffects.jsx'
import { executeAdminDeletions } from './lib/adminDeletions.js'
import './Chat.css'

const ADMIN_DELETABLE_TYPES = new Set([
  'text',
  'photo',
  'video',
  'twist',
  'game_invite',
])

export default function Chat({
  chat,
  currentUser,
  profile,
  onRead,
  onAcceptGameInvite,
  onScore,
}) {
  const [messages, setMessages] = useState([])
  const [adminDeletionMarkers, setAdminDeletionMarkers] = useState([])
  const [adminDeletionMarkersLoaded, setAdminDeletionMarkersLoaded] = useState(false)
  const [adminDeletionMarkersError, setAdminDeletionMarkersError] = useState('')
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [deletingMessageId, setDeletingMessageId] = useState(null)
  const [editingMessageId, setEditingMessageId] = useState(null)
  const [editingText, setEditingText] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [messageMenu, setMessageMenu] = useState(null)
  const [adminDeletionAnimation, setAdminDeletionAnimation] = useState(null)
  const [adminDeletionNotice, setAdminDeletionNotice] = useState(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [newMessagesCount, setNewMessagesCount] = useState(0)
  const [showTwistCamera, setShowTwistCamera] = useState(false)
  const [cameraInitialFilter, setCameraInitialFilter] = useState('none')
  const [acceptingGameInviteId, setAcceptingGameInviteId] = useState(null)
  const [requestedTwistId, setRequestedTwistId] = useState(null)
  const [typingUsers, setTypingUsers] = useState([])

  const messagesListRef = useRef(null)
  const knownMessageIdsRef = useRef(new Set())
  const messagesLoadedRef = useRef(false)
  const messagesLoadFailedRef = useRef(false)
  const pendingMessageEventsRef = useRef([])
  const initialPositionDoneRef = useRef(false)
  const shouldAutoScrollRef = useRef(false)
  const isAtBottomRef = useRef(true)
  const readUpdateQueueRef = useRef(Promise.resolve())
  const typingRowIdRef = useRef(null)
  const typingRowCreateRef = useRef(null)
  const typingHeartbeatRef = useRef(null)
  const typingHeartbeatUpdateRef = useRef(Promise.resolve())
  const typingStopTimeoutRef = useRef(null)
  const typingUsersTimeoutsRef = useRef(new Map())
  const typingRowsByIdRef = useRef(new Map())
  const adminDeletionTimerRef = useRef(null)

  const requestOpenTwist = useCallback((messageId) => {
    setRequestedTwistId(messageId)
  }, [])

  const openTwistCamera = useCallback((filter = 'none') => {
    setCameraInitialFilter(filter)
    setShowTwistCamera(true)
  }, [])

  const clearTwistOpenRequest = useCallback((messageId) => {
    setRequestedTwistId((requestedId) =>
      requestedId === messageId ? null : requestedId
    )
  }, [])

  const initialLastReadAtRef = useRef(chat?.lastReadAt || null)
  const lastReadAtRef = useRef(chat?.lastReadAt || null)

  const conversationId = chat?.id
  const currentUserId = currentUser?.$id
  const membershipRowId = chat?.membershipRowId
  const isGroupChat = chat?.type === 'group'

  function removeTypingUser(userId) {
    const timeout = typingUsersTimeoutsRef.current.get(userId)
    if (timeout) {
      clearTimeout(timeout)
      typingUsersTimeoutsRef.current.delete(userId)
    }

    setTypingUsers((previous) => previous.filter((id) => id !== userId))
  }

  function handleTypingEvent(event) {
    const row = event.payload
    const isDeleted = event.events?.some((name) => name.endsWith('.delete'))
    const senderId = row?.senderId ||
      (row?.$id ? typingRowsByIdRef.current.get(row.$id) : null)

    if (!senderId || senderId === currentUserId) return

    if (row?.$id && row.senderId) {
      typingRowsByIdRef.current.set(row.$id, row.senderId)
    }

    if (isDeleted) {
      if (row?.$id) typingRowsByIdRef.current.delete(row.$id)
      removeTypingUser(senderId)
      return
    }

    setTypingUsers((previous) =>
      previous.includes(senderId) ? previous : [...previous, senderId]
    )

    const previousTimeout = typingUsersTimeoutsRef.current.get(senderId)
    if (previousTimeout) clearTimeout(previousTimeout)

    typingUsersTimeoutsRef.current.set(
      senderId,
      setTimeout(() => removeTypingUser(senderId), 3500)
    )
  }

  async function stopTyping() {
    if (typingStopTimeoutRef.current) {
      clearTimeout(typingStopTimeoutRef.current)
      typingStopTimeoutRef.current = null
    }
    if (typingHeartbeatRef.current) {
      clearInterval(typingHeartbeatRef.current)
      typingHeartbeatRef.current = null
    }

    const rowId = typingRowIdRef.current
    if (!rowId) return
    typingRowIdRef.current = null

    try {
      await typingRowCreateRef.current
      await typingHeartbeatUpdateRef.current
      await tablesDB.deleteRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId,
      })
    } catch (error) {
      console.error('Skrivstatusen kunde inte avslutas:', error)
    }
  }

  async function announceTyping() {
    if (!conversationId || !currentUserId) return

    if (typingStopTimeoutRef.current) {
      clearTimeout(typingStopTimeoutRef.current)
    }
    typingStopTimeoutRef.current = setTimeout(() => {
      void stopTyping()
    }, 2200)

    if (typingRowIdRef.current) return

    const rowId = ID.unique()
    typingRowIdRef.current = rowId
    const creation = tablesDB.createRow({
      databaseId: DATABASE_ID,
      tableId: MESSAGES_TABLE_ID,
      rowId,
      data: {
        conversationId,
        senderId: currentUserId,
        text: 'typing',
        type: 'typing',
      },
      permissions: [
        Permission.read(Role.users()),
        Permission.update(Role.user(currentUserId)),
        Permission.delete(Role.user(currentUserId)),
      ],
    })
    typingRowCreateRef.current = creation

    try {
      await creation
    } catch (error) {
      if (typingRowIdRef.current === rowId) {
        typingRowIdRef.current = null
      }
      console.error('Skrivstatusen kunde inte skickas:', error)
      return
    }

    if (typingRowIdRef.current !== rowId) return

    typingHeartbeatRef.current = setInterval(() => {
      typingHeartbeatUpdateRef.current = typingHeartbeatUpdateRef.current
        .then(() =>
          tablesDB.updateRow({
            databaseId: DATABASE_ID,
            tableId: MESSAGES_TABLE_ID,
            rowId,
            data: { text: String(Date.now()) },
          })
        )
        .catch((error) => {
          console.error('Skrivstatusen kunde inte uppdateras:', error)
        })
    }, 1400)
  }

  const loadMessages = useCallback(async () => {
    if (!conversationId) return

    messagesLoadFailedRef.current = false

    try {
      const lastReadAt = initialLastReadAtRef.current
      let rows = []

      if (lastReadAt) {
        const [beforeResponse, afterResponse] = await Promise.all([
          tablesDB.listRows({
            databaseId: DATABASE_ID,
            tableId: MESSAGES_TABLE_ID,
            queries: [
              Query.equal('conversationId', [conversationId]),
              Query.notEqual('type', ['typing']),
              Query.lessThanEqual('$createdAt', lastReadAt),
              Query.orderDesc('$createdAt'),
              Query.limit(30),
            ],
          }),
          tablesDB.listRows({
            databaseId: DATABASE_ID,
            tableId: MESSAGES_TABLE_ID,
            queries: [
              Query.equal('conversationId', [conversationId]),
              Query.notEqual('type', ['typing']),
              Query.greaterThan('$createdAt', lastReadAt),
              Query.orderAsc('$createdAt'),
              Query.limit(100),
            ],
          }),
        ])

        rows = [
          ...beforeResponse.rows.reverse(),
          ...afterResponse.rows,
        ]
      } else {
        const response = await tablesDB.listRows({
          databaseId: DATABASE_ID,
          tableId: MESSAGES_TABLE_ID,
          queries: [
            Query.equal('conversationId', [conversationId]),
            Query.notEqual('type', ['typing']),
            Query.orderDesc('$createdAt'),
            Query.limit(100),
          ],
        })

        rows = response.rows.reverse()
      }

      let uniqueRows = Array.from(
        new Map(
          rows
            .filter((message) => message.type !== 'typing')
            .map((message) => [message.$id, message])
        ).values()
      ).sort(
        (a, b) =>
          new Date(a.$createdAt).getTime() -
          new Date(b.$createdAt).getTime()
      )

      for (const event of pendingMessageEventsRef.current) {
        const row = event.payload
        if (
          row?.conversationId !== conversationId ||
          !row.$id ||
          row.type === 'typing'
        ) continue

        if (event.events?.some((name) => name.endsWith('.delete'))) {
          uniqueRows = uniqueRows.filter((message) => message.$id !== row.$id)
        } else {
          uniqueRows = [
            ...uniqueRows.filter((message) => message.$id !== row.$id),
            row,
          ].sort(
            (a, b) =>
              new Date(a.$createdAt).getTime() -
              new Date(b.$createdAt).getTime()
          )
        }
      }
      pendingMessageEventsRef.current = []

      const knownIds = knownMessageIdsRef.current
      const addedMessages = uniqueRows.filter(
        (message) => !knownIds.has(message.$id)
      )

      if (initialPositionDoneRef.current && addedMessages.length > 0) {
        if (isAtBottomRef.current) {
          shouldAutoScrollRef.current = true
        }
      }

      knownMessageIdsRef.current = new Set(
        uniqueRows.map((message) => message.$id)
      )

      setMessages(uniqueRows)
      messagesLoadedRef.current = true
      setErrorMessage('')
    } catch (error) {
      messagesLoadFailedRef.current = true
      console.error('Kunde inte hämta meddelanden:', error)
      setErrorMessage(
        'Kunde inte hämta meddelandena. Kontrollera anslutningen och behörigheterna.'
      )
    } finally {
      setLoading(false)
    }
  }, [conversationId])

  const applyRealtimeMessage = useCallback((event) => {
    const row = event.payload
    if (!row?.$id) return

    if (event.events?.some((name) => name.endsWith('.delete'))) {
      knownMessageIdsRef.current.delete(row.$id)
      setMessages((previous) =>
        previous.filter((message) => message.$id !== row.$id)
      )
      return
    }

    if (!knownMessageIdsRef.current.has(row.$id)) {
      knownMessageIdsRef.current.add(row.$id)
      if (initialPositionDoneRef.current && isAtBottomRef.current) {
        shouldAutoScrollRef.current = true
      }
    }

    setMessages((previous) => [
      ...previous.filter((message) => message.$id !== row.$id),
      row,
    ].sort(
      (a, b) =>
        new Date(a.$createdAt).getTime() -
        new Date(b.$createdAt).getTime()
    ))
    setErrorMessage('')
  }, [])

  const updateReadPositionFromViewport = useCallback(() => {
    const container = messagesListRef.current

    if (!container || !initialPositionDoneRef.current) return

    const containerRect = container.getBoundingClientRect()
    const isAtBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight <= 80

    isAtBottomRef.current = isAtBottom

    let latestVisibleElement = null
    const messageElements = container.querySelectorAll(
      '[data-message-created-at]'
    )

    messageElements.forEach((element) => {
      const rect = element.getBoundingClientRect()
      const isVisible =
        rect.bottom > containerRect.top && rect.top < containerRect.bottom

      if (isVisible) {
        latestVisibleElement = element
      }
    })

    const visibleMessageAt =
      latestVisibleElement?.dataset.messageCreatedAt

    if (visibleMessageAt) {
      const visibleTime = new Date(visibleMessageAt).getTime()
      const previousReadTime = lastReadAtRef.current
        ? new Date(lastReadAtRef.current).getTime()
        : 0

      if (visibleTime > previousReadTime) {
        lastReadAtRef.current = visibleMessageAt

        if (membershipRowId && onRead) {
          readUpdateQueueRef.current = readUpdateQueueRef.current
            .then(() =>
              onRead(membershipRowId, conversationId, visibleMessageAt)
            )
            .catch((error) => {
              console.error('Kunde inte uppdatera läspositionen:', error)
            })
        }
      }
    }

    const readTime = lastReadAtRef.current
      ? new Date(lastReadAtRef.current).getTime()
      : 0

    const remainingUnread = messages.filter((message) => {
      return (
        message.senderId !== currentUserId &&
        message.type !== 'admin_deleted' &&
        !adminDeletionMarkers.some(
          (marker) => marker.messageId === message.$id
        ) &&
        message.type !== 'game_move' &&
        message.type !== 'game_invite_response' &&
        message.type !== 'game_session_start' &&
        message.type !== 'game_hangman_state' &&
        message.type !== 'game_hangman_word' &&
        message.type !== 'game_hangman_guess' &&
        message.type !== 'game_hangman_replay' &&
        message.type !== 'game_memory_turn' &&
        message.type !== 'game_snake_input' &&
        message.type !== 'game_snake_state' &&
        new Date(message.$createdAt).getTime() > readTime
      )
    }).length

    setNewMessagesCount(remainingUnread)
  }, [
    messages,
    adminDeletionMarkers,
    currentUserId,
    membershipRowId,
    conversationId,
    onRead,
  ])

  const scrollToLatest = useCallback((behavior = 'smooth') => {
    const container = messagesListRef.current
    if (!container) return

    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    })

    requestAnimationFrame(updateReadPositionFromViewport)
  }, [updateReadPositionFromViewport])

  useEffect(() => {
    initialLastReadAtRef.current = chat?.lastReadAt || null
    lastReadAtRef.current = chat?.lastReadAt || null
    knownMessageIdsRef.current = new Set()
    messagesLoadedRef.current = false
    pendingMessageEventsRef.current = []
    initialPositionDoneRef.current = false
    shouldAutoScrollRef.current = false
    isAtBottomRef.current = true
    readUpdateQueueRef.current = Promise.resolve()

    setMessages([])
    setNewMessagesCount(0)
    setTypingUsers([])
    setLoading(true)
    setErrorMessage('')

    if (!conversationId) {
      setLoading(false)
      return
    }

    const unsubscribe = client.subscribe(
      `databases.${DATABASE_ID}.tables.${MESSAGES_TABLE_ID}.rows`,
      (event) => {
        const row = event.payload

        if (row?.conversationId === conversationId) {
          if (
            row?.type === 'typing' ||
            (row?.$id && typingRowsByIdRef.current.has(row.$id))
          ) {
            handleTypingEvent(event)
            return
          }

          if (!messagesLoadedRef.current) {
            pendingMessageEventsRef.current.push(event)
            if (messagesLoadFailedRef.current) {
              void loadMessages()
            }
          } else {
            applyRealtimeMessage(event)
          }
        }
      }
    )

    loadMessages()

    return () => {
      unsubscribe()
      for (const timeout of typingUsersTimeoutsRef.current.values()) {
        clearTimeout(timeout)
      }
      typingUsersTimeoutsRef.current.clear()
      typingRowsByIdRef.current.clear()
      void stopTyping()
    }
  }, [conversationId, currentUserId, loadMessages, applyRealtimeMessage])

  useEffect(() => {
    let cancelled = false
    let loaded = false
    const pendingEvents = []

    setAdminDeletionMarkers([])
    setAdminDeletionMarkersLoaded(false)
    setAdminDeletionMarkersError('')

    if (!conversationId) {
      setAdminDeletionMarkersLoaded(true)
      return undefined
    }

    if (!ADMIN_DELETIONS_TABLE_ID) {
      setAdminDeletionMarkersError(
        'Adminborttagningstabellen är inte konfigurerad.'
      )
      setAdminDeletionMarkersLoaded(true)
      return undefined
    }

    function applyMarkerEvent(rows, event) {
      const marker = event.payload
      if (!marker?.$id || marker.recordType !== 'deletion') return rows

      if (event.events?.some((name) => name.endsWith('.delete'))) {
        return rows.filter((item) => item.$id !== marker.$id)
      }

      return [
        ...rows.filter((item) => item.$id !== marker.$id),
        marker,
      ]
    }

    const unsubscribe = client.subscribe(
      `databases.${DATABASE_ID}.tables.${ADMIN_DELETIONS_TABLE_ID}.rows`,
      (event) => {
        const marker = event.payload
        if (
          marker?.conversationId !== conversationId ||
          marker.recordType !== 'deletion'
        ) {
          return
        }

        if (!loaded) {
          pendingEvents.push(event)
          return
        }

        setAdminDeletionMarkers((previous) =>
          applyMarkerEvent(previous, event)
        )
      }
    )

    async function loadMarkers() {
      try {
        const rows = []
        let cursor = null

        while (true) {
          const queries = [
            Query.equal('conversationId', [conversationId]),
            Query.equal('recordType', ['deletion']),
            Query.orderAsc('$id'),
            Query.limit(100),
          ]

          if (cursor) queries.push(Query.cursorAfter(cursor))

          const response = await tablesDB.listRows({
            databaseId: DATABASE_ID,
            tableId: ADMIN_DELETIONS_TABLE_ID,
            queries,
          })
          rows.push(...response.rows)
          if (response.rows.length < 100) break
          cursor = response.rows[response.rows.length - 1].$id
        }

        let currentRows = rows
        for (const event of pendingEvents) {
          currentRows = applyMarkerEvent(currentRows, event)
        }

        if (cancelled) return
        loaded = true
        setAdminDeletionMarkers(currentRows)
        setAdminDeletionMarkersLoaded(true)
      } catch (error) {
        if (cancelled) return
        console.error('Adminborttagningarna kunde inte hämtas:', error)
        setAdminDeletionMarkersError(
          'Adminborttagningarna kunde inte hämtas. Kontrollera tabellens behörigheter.'
        )
        setAdminDeletionMarkersLoaded(true)
      }
    }

    void loadMarkers()

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [conversationId])

  useEffect(() => {
    if (loading || !adminDeletionMarkersLoaded || initialPositionDoneRef.current) return

    const animationFrame = requestAnimationFrame(() => {
      const container = messagesListRef.current
      if (!container) return

      if (messages.length === 0) {
        container.scrollTop = container.scrollHeight
      } else {
        const lastReadAt = initialLastReadAtRef.current

        if (!lastReadAt) {
          container.scrollTop = container.scrollHeight
        } else {
          const readTime = new Date(lastReadAt).getTime()
          let anchorMessage = null

          for (let index = messages.length - 1; index >= 0; index -= 1) {
            if (
              new Date(messages[index].$createdAt).getTime() <= readTime
            ) {
              anchorMessage = messages[index]
              break
            }
          }

          if (!anchorMessage) {
            anchorMessage = messages.find(
              (message) =>
                new Date(message.$createdAt).getTime() > readTime
            )
          }

          if (anchorMessage) {
            const anchorElement = container.querySelector(
              `[data-message-id="${anchorMessage.$id}"]`
            )

            if (anchorElement) {
              const containerTop = container.getBoundingClientRect().top
              const anchorTop = anchorElement.getBoundingClientRect().top

              container.scrollTop += anchorTop - containerTop - 12
            } else {
              container.scrollTop = container.scrollHeight
            }
          } else {
            container.scrollTop = container.scrollHeight
          }
        }
      }

      initialPositionDoneRef.current = true
      updateReadPositionFromViewport()
    })

    return () => cancelAnimationFrame(animationFrame)
  }, [
    loading,
    adminDeletionMarkersLoaded,
    messages,
    conversationId,
    updateReadPositionFromViewport,
  ])

  useEffect(() => {
    if (!initialPositionDoneRef.current) return

    if (shouldAutoScrollRef.current) {
      shouldAutoScrollRef.current = false
      const animationFrame = requestAnimationFrame(() => {
        scrollToLatest('smooth')
      })

      return () => cancelAnimationFrame(animationFrame)
    }

    updateReadPositionFromViewport()
  }, [messages, scrollToLatest, updateReadPositionFromViewport])

  async function sendMessage(event) {
    event.preventDefault()

    const text = draft.trim()

    if (!text || sending || !conversationId || !currentUserId) {
      return
    }

    setSending(true)
    setErrorMessage('')

    try {
      await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: ID.unique(),
        data: {
          conversationId,
          senderId: currentUserId,
          text,
          type: 'text',
        },
        permissions: [
          Permission.read(Role.users()),
          Permission.update(Role.user(currentUserId)),
          Permission.delete(Role.user(currentUserId)),
        ],
      })

      // Realtime-prenumerationen laddar in meddelandet. Gör ingen extra listRows här.
      setDraft('')
      void stopTyping()
    } catch (error) {
      console.error('Kunde inte skicka meddelandet:', error)

      setErrorMessage(
        `Meddelandet kunde inte skickas: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setSending(false)
    }
  }

  async function acceptGameInvite(invite) {
    if (!invite?.inviteId || !conversationId || !currentUserId || acceptingGameInviteId) {
      return
    }

    setAcceptingGameInviteId(invite.inviteId)
    setErrorMessage('')

    try {
      await tablesDB.createRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: ID.unique(),
        data: {
          conversationId,
          senderId: currentUserId,
          text: JSON.stringify({
            inviteId: invite.inviteId,
            status: 'accepted',
            playerId: currentUserId,
          }),
          type: 'game_invite_response',
        },
        permissions: [
          Permission.read(Role.users()),
          Permission.update(Role.user(currentUserId)),
          Permission.delete(Role.user(currentUserId)),
        ],
      })

      onAcceptGameInvite?.({
        ...invite,
        conversationId,
      })
    } catch (error) {
      console.error('Spelinbjudan kunde inte godkännas:', error)
      setErrorMessage(
        `Spelinbjudan kunde inte godkännas: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setAcceptingGameInviteId(null)
    }
  }

  async function deleteMessage(message) {
    if (
      !message?.$id ||
      message.senderId !== currentUserId ||
      message.type === 'deleted' ||
      deletingMessageId
    ) {
      return
    }

    const itemName = message.type === 'twist' ? 'Twist' : 'meddelandet'
    const confirmed = window.confirm(`Ta bort ${itemName}?`)
    if (!confirmed) return

    setDeletingMessageId(message.$id)
    setErrorMessage('')

    const senderName = chat?.members?.find(
      (member) => member.userId === currentUserId
    )?.username || currentUser?.name || 'Du'
    const deletedItem = message.type === 'twist' ? 'twist' : 'chatt'

    try {
      await tablesDB.updateRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: message.$id,
        data: {
          type: 'deleted',
          text: `${senderName} raderade en ${deletedItem}`,
        },
      })

      // Realtime-prenumerationen hämtar den uppdaterade raden.
    } catch (error) {
      console.error('Meddelandet kunde inte tas bort:', error)
      setErrorMessage(
        `Meddelandet kunde inte tas bort: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setDeletingMessageId(null)
    }
  }

  function deleteMessageAsAdmin(message, rect) {
    if (
      profile?.admin !== true ||
      !ADMIN_DELETABLE_TYPES.has(message?.type) ||
      !message?.$id ||
      deletingMessageId
    ) {
      return
    }

    const targetX = Math.max(12, window.innerWidth - 74)
    const targetY = 14
    const startTrashX = Math.min(rect.right + 8, window.innerWidth - 64)
    const startTrashY = Math.max(12, Math.min(rect.top, window.innerHeight - 64))
    setDeletingMessageId(message.$id)
    setAdminDeletionNotice(null)
    setAdminDeletionAnimation({
      startX: rect.left,
      startY: rect.top,
      width: Math.min(rect.width, window.innerWidth - 24),
      targetX,
      targetY,
      startTrashX,
      startTrashY,
      label: message.type === 'twist'
        ? 'Twist'
        : message.type === 'game_invite'
          ? 'Spelinbjudan'
          : message.type === 'photo'
            ? 'Foto'
            : message.type === 'video'
              ? 'Video'
              : (message.text || 'Meddelande').slice(0, 100),
    })

    adminDeletionTimerRef.current = window.setTimeout(async () => {
      setAdminDeletionAnimation(null)
      try {
        const result = await executeAdminDeletions('delete', message.$id)
        if (result.marker) {
          setAdminDeletionMarkers((previous) => [
            ...previous.filter((marker) => marker.$id !== result.marker.$id),
            result.marker,
          ])
        }
        setAdminDeletionNotice({ remaining: result.remaining })
      } catch (error) {
        console.error('Adminborttagningen misslyckades:', error)
        setAdminDeletionNotice({ error: error.message })
      } finally {
        setDeletingMessageId(null)
      }
    }, 1000)
  }

  function openMessageMenu(event, message) {
    const canDeleteAsAdmin =
      profile?.admin === true &&
      ADMIN_DELETABLE_TYPES.has(message.type)
    const canDeleteAsSender =
      message.senderId === currentUserId &&
      message.type !== 'deleted' &&
      message.type !== 'admin_deleted'

    if (!canDeleteAsAdmin && !canDeleteAsSender) return

    event.preventDefault()
    const messageRow = event.currentTarget.closest('.message-row') ||
      event.currentTarget
    const messageContent = messageRow.querySelector(
      '.message-bubble, .twist-message, .game-invite-card'
    )
    const rect = (messageContent || messageRow).getBoundingClientRect()
    const menuWidth = 170
    const menuHeight = 100
    const belowY = rect.bottom + 5

    setMessageMenu({
      message,
      rect,
      x: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)),
      y: belowY + menuHeight <= window.innerHeight - 8
        ? belowY
        : Math.max(8, rect.top - menuHeight - 5),
    })
  }

  async function restoreAdminMessage(message) {
    if (
      profile?.admin !== true ||
      message?.type !== 'admin_deleted' ||
      !message?.$id ||
      deletingMessageId
    ) {
      return
    }

    setDeletingMessageId(message.$id)
    setErrorMessage('')

    try {
      await executeAdminDeletions('restore', message.$id)
      setAdminDeletionMarkers((previous) =>
        previous.filter((marker) => marker.messageId !== message.$id)
      )
      setAdminDeletionNotice({ message: 'Meddelandet har återställts.' })
    } catch (error) {
      console.error('Adminborttagningen kunde inte återställas:', error)
      setAdminDeletionNotice({ error: error.message })
    } finally {
      setDeletingMessageId(null)
    }
  }

  function startEditingMessage(message) {
    setEditingMessageId(message.$id)
    setEditingText(message.text || '')
    setMessageMenu(null)
  }

  async function saveEditedMessage(event, message) {
    event.preventDefault()
    const text = editingText.trim()

    if (!text || text === message.text || savingEdit) {
      if (text === message.text) setEditingMessageId(null)
      return
    }

    setSavingEdit(true)
    setErrorMessage('')

    try {
      await tablesDB.updateRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: message.$id,
        data: { text },
      })
      setEditingMessageId(null)
      setEditingText('')
      // Realtime-prenumerationen hämtar den uppdaterade raden.
    } catch (error) {
      console.error('Meddelandet kunde inte ändras:', error)
      setErrorMessage(
        `Meddelandet kunde inte ändras: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setSavingEdit(false)
    }
  }

  useEffect(() => {
    if (!messageMenu) return

    function dismissMenu(event) {
      if (event.type === 'keydown' && event.key === 'Escape') {
        setMessageMenu(null)
      } else if (
        event.type !== 'keydown' &&
        !event.target.closest?.('.message-context-menu')
      ) {
        setMessageMenu(null)
      }
    }

    window.addEventListener('pointerdown', dismissMenu)
    window.addEventListener('keydown', dismissMenu)
    return () => {
      window.removeEventListener('pointerdown', dismissMenu)
      window.removeEventListener('keydown', dismissMenu)
    }
  }, [messageMenu])

  useEffect(() => () => {
    window.clearTimeout(adminDeletionTimerRef.current)
  }, [])

  function getDayLabel(date) {
    const messageDate = new Date(date)
    const today = new Date()

    const messageDay = new Date(
      messageDate.getFullYear(),
      messageDate.getMonth(),
      messageDate.getDate()
    )

    const todayDay = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate()
    )

    const difference = Math.round(
      (todayDay - messageDay) / (1000 * 60 * 60 * 24)
    )

    if (difference === 0) return 'Idag'
    if (difference === 1) return 'Igår'
    if (difference === 2) return 'I förrgår'

    if (difference >= 3 && difference < 7) {
      const weekday = messageDate.toLocaleDateString('sv-SE', {
        weekday: 'long',
      })

      return `I ${weekday}`
    }

    return messageDate.toLocaleDateString('sv-SE', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  }

  function getDateKey(date) {
    const d = new Date(date)

    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
  }

  const deletionMarkersByMessageId = new Map(
    adminDeletionMarkers.map((marker) => [marker.messageId, marker])
  )
  const messagesWithDeletionMarkers = messages.map((message) => {
    const marker = deletionMarkersByMessageId.get(message.$id)
    if (!marker) return message

    return {
      ...message,
      type: 'admin_deleted',
      adminDeletionMarker: marker,
      text: JSON.stringify({
        deletedByName: marker.deletedByName || 'admin',
        originalType: message.type,
        originalText: message.text,
      }),
    }
  })
  const visibleMessages = adminDeletionMarkersError
    ? []
    : profile?.admin === true
      ? messagesWithDeletionMarkers
      : messagesWithDeletionMarkers.filter(
        (message) => message.type !== 'admin_deleted'
      )
  const isLoadingMessages = loading || !adminDeletionMarkersLoaded

  return (
    <section className="page chat-page">
      <div className="chat-panel">
        <div className="messages-area">
          <div
            className="messages-list"
            ref={messagesListRef}
            onScroll={updateReadPositionFromViewport}
            aria-live="polite"
          >
            {isLoadingMessages && (
              <p className="empty-search">Hämtar meddelanden...</p>
            )}

            {adminDeletionMarkersError && (
              <p className="camera-error" role="alert">
                {adminDeletionMarkersError}
              </p>
            )}

            {!isLoadingMessages && !adminDeletionMarkersError &&
              visibleMessages.length === 0 && (
              <p className="empty-search">
                Här är det tomt än så länge. Säg hej! 💌
              </p>
            )}

            {visibleMessages.map((message, index) => {
              if (
                message.type === 'game_invite_response' ||
                message.type === 'game_move' ||
                message.type === 'game_session_start' ||
                message.type === 'game_hangman_state' ||
                message.type === 'game_hangman_word' ||
                message.type === 'game_hangman_guess' ||
                message.type === 'game_hangman_replay' ||
                message.type === 'game_memory_turn' ||
                message.type === 'game_snake_input' ||
                message.type === 'game_snake_state'
              ) {
                return null
              }

              const isMine = message.senderId === currentUserId

              const isFirstMessageOfDay =
                index === 0 ||
                getDateKey(message.$createdAt) !==
                  getDateKey(messages[index - 1].$createdAt)

              const previousMessage = index > 0 ? messages[index - 1] : null
              const isSameSenderAsPrevious =
                previousMessage &&
                previousMessage.senderId === message.senderId &&
                previousMessage.type !== 'game_invite_response' &&
                previousMessage.type !== 'game_move' &&
                previousMessage.type !== 'game_session_start' &&
                previousMessage.type !== 'game_hangman_state' &&
                previousMessage.type !== 'game_hangman_word' &&
                previousMessage.type !== 'game_hangman_guess' &&
                previousMessage.type !== 'game_hangman_replay' &&
                previousMessage.type !== 'game_memory_turn' &&
                previousMessage.type !== 'game_snake_input' &&
                previousMessage.type !== 'game_snake_state'

              const senderMember = chat?.members?.find((member) => member.userId === message.senderId)
              const senderName = senderMember?.username || 'Okänd'
              const showSenderName = isGroupChat && !isMine && !isSameSenderAsPrevious
              const canShowAdminMenu =
                profile?.admin === true &&
                ADMIN_DELETABLE_TYPES.has(message.type)
              const adminMenuButton = canShowAdminMenu ? (
                <button
                  type="button"
                  className="admin-message-menu-button"
                  aria-label="Öppna meddelandealternativ"
                  title="Meddelandealternativ"
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    openMessageMenu(event, message)
                  }}
                >
                  ⋯
                </button>
              ) : null

              return (
                <div
                  key={message.$id}
                  data-message-id={message.$id}
                  data-message-created-at={message.$createdAt}
                >
                  {isFirstMessageOfDay && (
                    <p className="day-divider">
                      {getDayLabel(message.$createdAt)}
                    </p>
                  )}

                  <div
                    className={`message-row ${isMine ? 'mine' : 'theirs'}`}
                    onContextMenu={(event) => openMessageMenu(event, message)}
                  >
                    {!isMine && (
                      <ProfileAvatar
                        profile={senderMember?.avatarProfile}
                        userId={message.senderId}
                        name={senderName}
                        size={32}
                        className="message-avatar"
                      />
                    )}

                    <div 
                      className="message-content-wrapper" 
                      style={{ 
                        display: 'flex', 
                        flexDirection: 'column', 
                        alignItems: isMine ? 'flex-end' : 'flex-start',
                        flex: message.type === 'twist' ? '0 0 auto' : '1',
                        minWidth: 0,
                        maxWidth: message.type === 'twist' ? '100%' : undefined
                      }}
                    >
                      {showSenderName && (
                        <span className="message-sender-name" style={{ fontSize: '11px', opacity: 0.7, marginBottom: '2px', marginLeft: '4px' }}>
                          <ProfileUsername
                            profile={senderMember?.avatarProfile}
                            name={senderName}
                          />
                        </span>
                      )}

                      {message.type === 'game_invite' ? (
                        (() => {
                          let invite = null
                          try {
                            invite = JSON.parse(message.text)
                          } catch (error) {
                            console.error('Ogiltig spelinbjudan:', error)
                          }
                          if (!invite?.inviteId) {
                            return <div className="message-bubble">Ogiltig spelinbjudan.</div>
                          }

                          const response = messages.find((item) => {
                            if (item.type !== 'game_invite_response') return false
                            try {
                              return JSON.parse(item.text).inviteId === invite.inviteId
                            } catch {
                              return false
                            }
                          })
                          let responseStatus = null
                          if (response) {
                            try {
                              responseStatus = JSON.parse(response.text).status
                            } catch (error) {
                              console.error('Ogiltigt svar på spelinbjudan:', error)
                            }
                          }
                          const gameStarted = messages.some((item) => {
                            if (item.type !== 'game_session_start') return false
                            try {
                              return JSON.parse(item.text).inviteId === invite.inviteId
                            } catch {
                              return false
                            }
                          })
                          const canJoin =
                            invite.toUserId === currentUserId &&
                            responseStatus !== 'accepted' &&
                            !gameStarted

                          return (
                            <div className="game-invite-card">
                              <span className="game-invite-icon" aria-hidden="true">
                                {invite.gameId === 'hangman'
                                  ? '🕯️'
                                  : invite.gameId === 'snake'
                                    ? '🐍'
                                    : '⭕'}
                              </span>
                              <strong>{invite.gameName || 'Spelinbjudan'}</strong>
                              <span>
                                {responseStatus === 'accepted'
                                  ? 'Inbjudan accepterad'
                                  : gameStarted
                                    ? 'Spelet har redan startat'
                                  : invite.fromName
                                    ? `${invite.fromName} vill spela med dig`
                                    : 'Du har blivit inbjuden att spela'}
                              </span>
                              {canJoin && (
                                <button
                                  type="button"
                                  disabled={acceptingGameInviteId === invite.inviteId}
                                  onClick={() => acceptGameInvite(invite)}
                                >
                                  {acceptingGameInviteId === invite.inviteId
                                    ? 'Ansluter...'
                                    : 'Acceptera och spela'}
                                </button>
                              )}
                              {adminMenuButton}
                            </div>
                          )
                        })()
                      ) : message.type === 'twist' ? (
                        <div className="admin-twist-message">
                          <TwistMessage
                            message={message}
                            currentUserId={currentUserId}
                            isMine={isMine}
                            members={chat?.members || []}
                            followingTwistIds={visibleMessages
                              .slice(index + 1)
                              .filter((item) =>
                                item.type === 'twist' &&
                                item.senderId !== currentUserId
                              )
                              .map((item) => item.$id)}
                            openRequested={requestedTwistId === message.$id}
                            onOpenRequestHandled={clearTwistOpenRequest}
                            onOpenNextTwist={requestOpenTwist}
                            onOpenFilter={openTwistCamera}
                            onScore={onScore}
                          />
                          {adminMenuButton}
                        </div>
                      ) : message.type === 'admin_deleted' ? (
                        <div
                          className="message-bubble admin-deleted-message"
                          aria-label="Meddelandet har tagits bort av en administratör"
                        >
                          Borttaget av admin{' '}
                          {(() => {
                            try {
                              return JSON.parse(message.text).deletedByName || 'admin'
                            } catch {
                              return 'admin'
                            }
                          })()}
                          {profile?.admin === true &&
                            message.adminDeletionMarker && (
                              <button
                                type="button"
                                className="admin-message-restore-button"
                                disabled={deletingMessageId === message.$id}
                                onClick={() => restoreAdminMessage(message)}
                              >
                                {deletingMessageId === message.$id
                                  ? 'Återställer...'
                                  : 'Återställ'}
                              </button>
                            )}
                        </div>
                      ) : (
                        <div
                          className={`message-bubble${message.type === 'deleted' ? ' message-deleted' : ''}${adminMenuButton ? ' has-admin-menu' : ''}`}
                        >
                          {editingMessageId === message.$id ? (
                            <form
                              className="message-edit-form"
                              onSubmit={(event) => saveEditedMessage(event, message)}
                            >
                              <textarea
                                value={editingText}
                                onChange={(event) => setEditingText(event.target.value)}
                                maxLength={2000}
                                autoFocus
                                aria-label="Ändra meddelande"
                              />
                              <span className="message-edit-actions">
                                <button type="submit" disabled={savingEdit || !editingText.trim()}>
                                  {savingEdit ? 'Sparar...' : 'Spara'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingMessageId(null)}
                                  disabled={savingEdit}
                                >
                                  Avbryt
                                </button>
                              </span>
                            </form>
                          ) : (
                            <>
                              {message.text}
                              {message.$updatedAt &&
                                message.$updatedAt !== message.$createdAt &&
                                message.type !== 'deleted' && (
                                  <span className="message-edited">ändrat</span>
                                )}
                            </>
                          )}

                        <span className="message-time">
                          {new Date(message.$createdAt).toLocaleTimeString(
                            'sv-SE',
                            {
                              hour: '2-digit',
                              minute: '2-digit',
                            }
                          )}
                        </span>
                        {adminMenuButton}
                      </div>
                    )}
                  </div>

                  {isMine && (
                    <ProfileAvatar
                      profile={senderMember?.avatarProfile}
                      userId={message.senderId}
                      name={senderName}
                      size={32}
                      className="message-avatar"
                    />
                  )}
                </div>
              </div>
            )
          })}

          {messageMenu && createPortal(
            <div
              className="message-context-menu"
              role="menu"
              style={{ left: messageMenu.x, top: messageMenu.y }}
            >
              {messageMenu.message.type === 'text' && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => startEditingMessage(messageMenu.message)}
                >
                  Ändra
                </button>
              )}
              {profile?.admin === true &&
                ADMIN_DELETABLE_TYPES.has(messageMenu.message.type) && (
                  <button
                    type="button"
                    role="menuitem"
                    className="message-context-delete"
                    disabled={deletingMessageId === messageMenu.message.$id}
                    onClick={() => {
                      const { message, rect } = messageMenu
                      setMessageMenu(null)
                      deleteMessageAsAdmin(message, rect)
                    }}
                  >
                    {deletingMessageId === messageMenu.message.$id
                      ? 'Slänger...'
                      : 'Släng i skräp'}
                  </button>
                )}
              {messageMenu.message.senderId === currentUserId &&
                messageMenu.message.type !== 'admin_deleted' && (
              <button
                type="button"
                role="menuitem"
                className="message-context-delete"
                disabled={deletingMessageId === messageMenu.message.$id}
                onClick={() => {
                  const message = messageMenu.message
                  setMessageMenu(null)
                  deleteMessage(message)
                }}
              >
                {deletingMessageId === messageMenu.message.$id ? 'Tar bort...' : 'Ta bort'}
              </button>
                )}
            </div>,
            document.body
          )}

          {errorMessage && (
            <p className="camera-error" role="alert">
              {errorMessage}
            </p>
          )}
        </div>

        <AdminDeletionEffects
          animation={adminDeletionAnimation}
          notice={adminDeletionNotice}
          onDismiss={() => setAdminDeletionNotice(null)}
        />

        {newMessagesCount > 0 && (
          <button
            type="button"
            className="new-messages-indicator"
            onClick={() => scrollToLatest('smooth')}
          >
            ↓ {newMessagesCount}{' '}
            {newMessagesCount === 1
              ? 'oläst meddelande längre ner'
              : 'olästa meddelanden längre ner'}
          </button>
        )}
      </div>

      {typingUsers.map((userId) => {
        const typingMember = chat?.members?.find(
          (member) => member.userId === userId
        )
        const typingName = typingMember?.username || 'Okänd'

        return (
          <div
            key={userId}
            className="typing-indicator"
            role="status"
            aria-label={`${typingName} skriver`}
          >
            <ProfileAvatar
              profile={typingMember?.avatarProfile}
              userId={userId}
              name={typingName}
              size={30}
              className="typing-avatar"
            />
            <span className="typing-bubble" aria-hidden="true">
              <span className="typing-dot" />
              <span className="typing-dot" />
              <span className="typing-dot" />
            </span>
          </div>
        )
      })}

      <form className="message-form" onSubmit={sendMessage}>
        <button
          type="button"
          className="message-camera-button"
          onClick={() => openTwistCamera()}
          disabled={!conversationId || !currentUserId}
          aria-label="Skicka en Twist"
          title="Skicka en Twist"
        >
          <CameraIcon size={20} aria-hidden="true" />
        </button>

        <input
          value={draft}
          onChange={(event) => {
            const nextDraft = event.target.value
            setDraft(nextDraft)
            if (nextDraft.trim()) {
              void announceTyping()
            } else {
              void stopTyping()
            }
          }}
          placeholder="Skriv något gulligt..."
          aria-label="Skriv ett meddelande"
          maxLength={2000}
          disabled={sending || !conversationId}
        />

        <button
          type="submit"
          aria-label="Skicka meddelande"
          disabled={!draft.trim() || sending}
        >
          {sending ? '…' : '↗'}
        </button>
      </form>
    </div>

    {showTwistCamera && (
      <div className="chat-camera-overlay">
        <div
          className="chat-camera-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Skicka en Twist"
        >
          <Camera
            currentUser={currentUser}
            targetConversation={chat}
            initialFilter={cameraInitialFilter}
            onClose={() => setShowTwistCamera(false)}
          />
        </div>
      </div>
    )}
  </section>
)
}
