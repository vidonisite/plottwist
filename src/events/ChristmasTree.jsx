import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ID,
  Permission,
  Query,
  Role,
} from 'appwrite'
import { Trash2 } from 'lucide-react'
import {
  client,
  storage,
  tablesDB,
  ADMIN_DELETIONS_TABLE_ID,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
  TWISTS_BUCKET_ID,
} from '../lib/appwrite.js'
import { getTwistFile } from '../lib/twistMedia.js'
import { executeAdminDeletions } from '../lib/adminDeletions.js'
import AdminDeletionEffects from '../components/AdminDeletionEffects.jsx'

import './christmasTree.css'

const TREE_IMAGE_URL = '/julgran.svg'
const TREE_MESSAGE_TYPE = 'christmas-tree-photo'
const MAX_PHOTO_SIZE = 8 * 1024 * 1024

function getTreeConversationId(year) {
  return `christmas-tree-${year}`
}

function parseOrnament(row) {
  try {
    let text = row.text
    let deletedByName = null

    if (row.type === 'admin_deleted') {
      const deleted = JSON.parse(row.text)
      if (deleted.originalType !== TREE_MESSAGE_TYPE) return null
      text = deleted.originalText
      deletedByName = deleted.deletedByName || 'admin'
    }

    const placement = JSON.parse(text)
    const x = Number(placement.x)
    const y = Number(placement.y)

    if (
      typeof placement.fileId !== 'string' ||
      !placement.fileId ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      throw new Error('Placeringen saknar giltiga bild- eller koordinatuppgifter.')
    }

    return {
      id: row.$id,
      fileId: placement.fileId,
      x: Math.min(92, Math.max(8, x)),
      y: Math.min(92, Math.max(8, y)),
      createdAt: row.$createdAt,
      deletedByName,
    }
  } catch (error) {
    console.error('Ett foto på julgranen kunde inte läsas:', error)
    return null
  }
}

export default function ChristmasTree({
  currentUser,
  isAdmin = false,
  event,
  pendingPhoto,
  onPendingPhotoChange,
}) {
  const panelRef = useRef(null)
  const treeRef = useRef(null)
  const restingPanelRectRef = useRef(null)
  const focusedPanelRectRef = useRef(null)
  const returnTimerRef = useRef(null)
  const localPhotoUrlsRef = useRef(new Set())
  const remotePhotoUrlsRef = useRef(new Set())
  const [ornaments, setOrnaments] = useState([])
  const [localOrnaments, setLocalOrnaments] = useState([])
  const [failedPhotoIds, setFailedPhotoIds] = useState(new Set())
  const [isLoading, setIsLoading] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [failedTreeImage, setFailedTreeImage] = useState(false)
  const [selectedPhoto, setSelectedPhoto] = useState(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [isReturning, setIsReturning] = useState(false)
  const [adminDeletionAnimation, setAdminDeletionAnimation] = useState(null)
  const [adminDeletionNotice, setAdminDeletionNotice] = useState(null)
  const [restoringPhotoId, setRestoringPhotoId] = useState(null)
  const adminDeletionTimerRef = useRef(null)

  const conversationId = event ? getTreeConversationId(event.year) : null

  useEffect(() => {
    setLocalOrnaments([])
    setOrnaments([])
    setFailedPhotoIds(new Set())
    setSelectedPhoto(null)
    setStatusMessage('')
    localPhotoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    localPhotoUrlsRef.current.clear()
    remotePhotoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    remotePhotoUrlsRef.current.clear()
  }, [event?.testMode, event?.year])

  useEffect(() => () => {
    localPhotoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    localPhotoUrlsRef.current.clear()
    remotePhotoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    remotePhotoUrlsRef.current.clear()
  }, [])

  useEffect(() => {
    if (!event) {
      onPendingPhotoChange(null)
      setOrnaments([])
      return undefined
    }

    let cancelled = false
    let latestLoad = 0

    async function loadOrnaments() {
      const loadId = ++latestLoad
      const loadedPhotoUrls = new Set()
      setIsLoading(true)
      setErrorMessage('')

      try {
        const rows = []
        let cursor = null

        while (true) {
          const queries = [
            Query.equal('conversationId', [conversationId]),
            Query.equal(
              'type',
              isAdmin ? [TREE_MESSAGE_TYPE, 'admin_deleted'] : [TREE_MESSAGE_TYPE]
            ),
            Query.orderAsc('$id'),
            Query.limit(100),
          ]

          if (cursor) queries.push(Query.cursorAfter(cursor))

          const response = await tablesDB.listRows({
            databaseId: DATABASE_ID,
            tableId: MESSAGES_TABLE_ID,
            queries,
          })

          rows.push(...response.rows)
          if (response.rows.length < 100) break
          cursor = response.rows[response.rows.length - 1].$id
        }

        if (!ADMIN_DELETIONS_TABLE_ID) {
          throw new Error('Adminborttagningstabellen är inte konfigurerad.')
        }

        const deletionMarkers = []
        cursor = null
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

          deletionMarkers.push(...response.rows)
          if (response.rows.length < 100) break
          cursor = response.rows[response.rows.length - 1].$id
        }

        const markersByMessageId = new Map(
          deletionMarkers.map((marker) => [marker.messageId, marker])
        )
        const visibleOrnaments = rows
          .map((row) => {
            const ornament = parseOrnament(row)
            const marker = markersByMessageId.get(row.$id)

            if (ornament && marker) {
              ornament.deletedByName = marker.deletedByName || 'admin'
              ornament.deletionMarkerId = marker.$id
            }

            return ornament
          })
          .filter((ornament) => ornament && (isAdmin || !ornament.deletedByName))

        const items = (await Promise.all(visibleOrnaments.map(async (row) => {
          try {
            const photo = await getTwistFile(row.fileId)
            const url = URL.createObjectURL(photo)
            loadedPhotoUrls.add(url)
            return {
              ...row,
              url,
            }
          } catch (error) {
            console.error('Ett foto på julgranen kunde inte hämtas:', error)
            return { ...row, url: null }
          }
        }))).sort((a, b) =>
          Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
        )

        if (cancelled || loadId !== latestLoad) {
          loadedPhotoUrls.forEach((url) => URL.revokeObjectURL(url))
          return
        }

        remotePhotoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
        remotePhotoUrlsRef.current = loadedPhotoUrls
        setSelectedPhoto(null)
        setFailedPhotoIds(new Set())
        setOrnaments(items)
      } catch (error) {
        loadedPhotoUrls.forEach((url) => URL.revokeObjectURL(url))
        console.error('Kunde inte läsa bilderna på julgranen:', error)
        if (!cancelled && loadId === latestLoad) {
          setErrorMessage('Bilderna på julgranen kunde inte hämtas. Försök igen.')
        }
      } finally {
        if (!cancelled && loadId === latestLoad) setIsLoading(false)
      }
    }

    const unsubscribe = client.subscribe(
      `databases.${DATABASE_ID}.tables.${MESSAGES_TABLE_ID}.rows`,
      (realtimeEvent) => {
        const row = realtimeEvent.payload
        if (
          row?.conversationId === conversationId &&
          (row?.type === TREE_MESSAGE_TYPE ||
            (isAdmin && row?.type === 'admin_deleted'))
        ) {
          void loadOrnaments()
        }
      }
    )

    const unsubscribeAdminDeletions = ADMIN_DELETIONS_TABLE_ID
      ? client.subscribe(
        `databases.${DATABASE_ID}.tables.${ADMIN_DELETIONS_TABLE_ID}.rows`,
        (realtimeEvent) => {
          const row = realtimeEvent.payload
          if (
            row?.conversationId === conversationId &&
            row?.recordType === 'deletion'
          ) {
            void loadOrnaments()
          }
        }
      )
      : () => {}

    void loadOrnaments()

    return () => {
      cancelled = true
      unsubscribe()
      unsubscribeAdminDeletions()
    }
  }, [conversationId, event?.testMode, isAdmin, onPendingPhotoChange, reloadToken])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return

    const isPlacing = Boolean(pendingPhoto)
    const startRect = isPlacing
      ? restingPanelRectRef.current
      : focusedPanelRectRef.current
    const targetRect = panel.getBoundingClientRect()

    if (isPlacing) {
      setErrorMessage('')
      setStatusMessage('Klicka på en plats på granen där fotot ska hänga.')
      setIsReturning(false)
      window.clearTimeout(returnTimerRef.current)
    } else if (focusedPanelRectRef.current) {
      setIsReturning(true)
      window.clearTimeout(returnTimerRef.current)
      returnTimerRef.current = window.setTimeout(() => {
        setIsReturning(false)
      }, 520)
    }

    if (
      startRect &&
      targetRect.width > 0 &&
      targetRect.height > 0 &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const offsetX = startRect.left - targetRect.left
      const offsetY = startRect.top - targetRect.top
      const scaleX = startRect.width / targetRect.width
      const scaleY = startRect.height / targetRect.height
      const startTransform = isPlacing
        ? `translate(calc(-50% + ${offsetX}px), calc(-50% + ${offsetY}px)) scale(${scaleX}, ${scaleY})`
        : `translate(${offsetX}px, ${offsetY}px) scale(${scaleX}, ${scaleY})`

      panel.animate(
        [
          { transform: startTransform, transformOrigin: 'top left' },
          {
            transform: isPlacing ? 'translate(-50%, -50%)' : 'none',
            transformOrigin: 'top left',
          },
        ],
        {
          duration: 520,
          easing: 'cubic-bezier(0.22, 0.75, 0.22, 1)',
        }
      )
    }

    if (isPlacing) {
      focusedPanelRectRef.current = targetRect
    } else {
      restingPanelRectRef.current = targetRect
    }
  }, [Boolean(pendingPhoto)])

  useEffect(() => () => window.clearTimeout(returnTimerRef.current), [])
  useEffect(() => () => window.clearTimeout(adminDeletionTimerRef.current), [])

  useEffect(() => {
    if (!selectedPhoto) return undefined

    function closeOnEscape(keyboardEvent) {
      if (keyboardEvent.key === 'Escape') setSelectedPhoto(null)
    }

    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [selectedPhoto])

  if (!event) return null

  async function hangPhotoAt(mouseEvent) {
    if (!pendingPhoto || isUploading) return

    const bounds = treeRef.current?.getBoundingClientRect()
    if (!bounds || (!event.testMode && !currentUser?.$id)) {
      setErrorMessage('Kunde inte välja en plats på granen. Försök igen.')
      return
    }

    if (!pendingPhoto.size || pendingPhoto.size > MAX_PHOTO_SIZE) {
      setErrorMessage('Bilden är tom eller större än 8 MB.')
      return
    }

    const pointerX = mouseEvent.detail === 0
      ? bounds.left + bounds.width / 2
      : mouseEvent.clientX
    const pointerY = mouseEvent.detail === 0
      ? bounds.top + bounds.height / 2
      : mouseEvent.clientY
    const x = Math.min(92, Math.max(8, ((pointerX - bounds.left) / bounds.width) * 100))
    const y = Math.min(92, Math.max(8, ((pointerY - bounds.top) / bounds.height) * 100))

    if (event.testMode) {
      try {
        const url = URL.createObjectURL(pendingPhoto)
        localPhotoUrlsRef.current.add(url)
        setLocalOrnaments((items) => [
          {
            id: ID.unique(),
            x,
            y,
            url,
          },
          ...items,
        ])
        onPendingPhotoChange(null)
        setErrorMessage('')
        setStatusMessage('Bilden är bara sparad lokalt medan testläget är aktivt.')
      } catch (error) {
        console.error('Kunde inte visa testbilden på julgranen:', error)
        setErrorMessage('Bilden kunde inte visas. Försök igen.')
      }
      return
    }

    const fileId = ID.unique()
    const file = new File([pendingPhoto], `christmas-tree-${fileId}.jpg`, {
      type: pendingPhoto.type || 'image/jpeg',
    })

    setIsUploading(true)
    setErrorMessage('')
    try {
      await storage.createFile({
        bucketId: TWISTS_BUCKET_ID,
        fileId,
        file,
        permissions: [
          Permission.read(Role.users()),
          Permission.update(Role.user(currentUser.$id)),
          Permission.delete(Role.user(currentUser.$id)),
        ],
      })

      let url
      let row

      try {
        url = URL.createObjectURL(await getTwistFile(fileId))
        remotePhotoUrlsRef.current.add(url)

        row = await tablesDB.createRow({
          databaseId: DATABASE_ID,
          tableId: MESSAGES_TABLE_ID,
          rowId: ID.unique(),
          data: {
            conversationId,
            senderId: currentUser.$id,
            text: JSON.stringify({ fileId, x, y }),
            type: TREE_MESSAGE_TYPE,
          },
          permissions: [
            Permission.read(Role.users()),
            Permission.delete(Role.user(currentUser.$id)),
          ],
        })
      } catch (error) {
        if (url) {
          URL.revokeObjectURL(url)
          remotePhotoUrlsRef.current.delete(url)
        }
        try {
          await storage.deleteFile({
            bucketId: TWISTS_BUCKET_ID,
            fileId,
          })
        } catch (cleanupError) {
          console.error('En ej publicerad julgransbild kunde inte tas bort:', cleanupError)
        }
        throw error
      }

      setOrnaments((items) => [
        {
          id: row.$id,
          fileId,
          x,
          y,
          url,
          createdAt: row.$createdAt,
        },
        ...items.filter((item) => item.id !== row.$id),
      ])
      onPendingPhotoChange(null)
      setStatusMessage('Fotot hänger nu på julgranen och syns för alla användare.')
    } catch (error) {
      console.error('Kunde inte hänga upp fotot på julgranen:', error)
      setErrorMessage('Fotot kunde inte hängas upp. Kontrollera anslutningen och försök igen.')
      setStatusMessage('')
    } finally {
      setIsUploading(false)
    }
  }

  function deleteTreePhotoAsAdmin(ornament) {
    if (!isAdmin || ornament.deletedByName || !ornament.id || !ornament.rect) {
      return
    }

    const targetX = Math.max(12, window.innerWidth - 74)
    const targetY = 14
    const startTrashX = Math.min(
      ornament.rect.right + 8,
      window.innerWidth - 64
    )
    const startTrashY = Math.max(
      12,
      Math.min(ornament.rect.top, window.innerHeight - 64)
    )
    setAdminDeletionNotice(null)
    setAdminDeletionAnimation({
      startX: ornament.rect.left,
      startY: ornament.rect.top,
      width: ornament.rect.width,
      targetX,
      targetY,
      startTrashX,
      startTrashY,
      label: 'Julgransbild',
    })

    adminDeletionTimerRef.current = window.setTimeout(async () => {
      setAdminDeletionAnimation(null)
      try {
        const result = await executeAdminDeletions('delete', ornament.id)
        setAdminDeletionNotice({ remaining: result.remaining })
        setSelectedPhoto(null)
      } catch (error) {
        console.error('Julgransbilden kunde inte tas bort av admin:', error)
        setAdminDeletionNotice({ error: error.message })
      }
    }, 1000)
  }

  async function restoreTreePhotoAsAdmin(ornament) {
    if (
      !isAdmin ||
      !ornament?.deletionMarkerId ||
      !ornament.id ||
      restoringPhotoId
    ) {
      return
    }

    setRestoringPhotoId(ornament.id)
    try {
      await executeAdminDeletions('restore', ornament.id)
      setSelectedPhoto(null)
      setAdminDeletionNotice({ message: 'Julgransbilden har återställts.' })
    } catch (error) {
      console.error('Julgransbilden kunde inte återställas av admin:', error)
      setAdminDeletionNotice({ error: error.message })
    } finally {
      setRestoringPhotoId(null)
    }
  }

  return (
    <>
      <div
        className={`christmas-tree-focus-backdrop${pendingPhoto ? ' is-visible' : ''}`}
        aria-hidden="true"
      />
      <aside
        ref={panelRef}
        className={`christmas-tree-panel${pendingPhoto ? ' is-placing' : ''}${isReturning ? ' is-returning' : ''}`}
        aria-label="Julgran"
      >
      {pendingPhoto && (
        <p className="christmas-tree-placement-message" role="status">
          Klicka på granen där fotot ska hänga
        </p>
      )}
      <div
        ref={treeRef}
        className={`christmas-tree-artwork${pendingPhoto ? ' is-placing' : ''}`}
        aria-busy={isLoading || isUploading}
      >
        {failedTreeImage ? (
          <div className="christmas-tree-fallback" aria-hidden="true">
            <span />
            <span />
            <span />
            <i />
          </div>
        ) : (
          <img
            className="christmas-tree-image"
            src={TREE_IMAGE_URL}
            alt="Julgran"
            draggable="false"
            onError={() => setFailedTreeImage(true)}
          />
        )}

        {pendingPhoto && (
          <button
            type="button"
            className="christmas-tree-place-target"
            onClick={hangPhotoAt}
            aria-label="Välj plats för fotot på julgranen"
            disabled={isUploading}
          />
        )}

        {pendingPhoto && (
          <button
            type="button"
            className="christmas-tree-cancel"
            onClick={() => {
              setStatusMessage('')
              onPendingPhotoChange(null)
            }}
            disabled={isUploading}
            aria-label="Avbryt foto på julgranen"
          >
            ×
          </button>
        )}

        {[...ornaments, ...localOrnaments].map((ornament) => {
          const photoUnavailable = !ornament.url || failedPhotoIds.has(ornament.id)

          return (
            <button
              type="button"
              className={`christmas-tree-photo${ornament.deletedByName ? ' admin-tree-photo-deleted' : ''}`}
              key={ornament.id}
              style={{ left: `${ornament.x}%`, top: `${ornament.y}%` }}
              onClick={(mouseEvent) => {
                mouseEvent.stopPropagation()
                if (
                  !pendingPhoto &&
                  ((!photoUnavailable && !ornament.deletedByName) || isAdmin)
                ) {
                  setSelectedPhoto({
                    ...ornament,
                    rect: mouseEvent.currentTarget.getBoundingClientRect(),
                  })
                }
              }}
              aria-label={ornament.deletedByName
                ? `Borttaget av admin ${ornament.deletedByName}`
                : photoUnavailable ? 'Fotot kunde inte hämtas' : 'Visa foto på julgranen'}
              title={ornament.deletedByName
                ? `Borttaget av admin ${ornament.deletedByName}`
                : photoUnavailable ? 'Fotot kunde inte hämtas' : 'Visa foto'}
              disabled={
                (photoUnavailable && !isAdmin) ||
                (Boolean(ornament.deletedByName) && !isAdmin)
              }
            >
              {photoUnavailable ? (
                <span className="christmas-tree-photo-fallback" aria-hidden="true">!</span>
              ) : (
                <img
                  src={ornament.url}
                  alt=""
                  loading="lazy"
                  onError={() => setFailedPhotoIds((ids) => new Set(ids).add(ornament.id))}
                />
              )}
              {ornament.deletedByName && (
                <span className="christmas-tree-deleted-label">
                  Borttaget av admin {ornament.deletedByName}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {!pendingPhoto && (
        <p className="christmas-tree-sign">Ta bild och häng upp i granen</p>
      )}

      <span
        className="christmas-tree-live-region"
        role="status"
        aria-live="polite"
      >
        {statusMessage ||
          (isLoading ? 'Hämtar foton.' : '') ||
          (isUploading ? 'Hänger upp fotot.' : '')}
      </span>

      {errorMessage && (
        <>
          <p className="christmas-tree-error" role="alert">{errorMessage}</p>
          <button
            type="button"
            className="christmas-tree-cancel"
            onClick={() => setReloadToken((token) => token + 1)}
          >
            Försök igen
          </button>
        </>
      )}

      {selectedPhoto && (
        <div
          className="christmas-tree-photo-backdrop"
          onMouseDown={(mouseEvent) => {
            if (mouseEvent.target === mouseEvent.currentTarget) {
              setSelectedPhoto(null)
            }
          }}
        >
          <div
            className="christmas-tree-photo-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Foto på julgranen"
          >
            <button
              type="button"
              onClick={() => setSelectedPhoto(null)}
              aria-label="Stäng fotot"
            >
              ×
            </button>
            {failedPhotoIds.has(selectedPhoto.id) ? (
              <>
                <p className="christmas-tree-photo-dialog-error" role="status">
                  Fotot kunde inte hämtas.
                </p>
                {isAdmin && selectedPhoto.deletionMarkerId ? (
                  <button
                    type="button"
                    className="christmas-tree-admin-restore"
                    onClick={() => restoreTreePhotoAsAdmin(selectedPhoto)}
                    disabled={restoringPhotoId === selectedPhoto.id}
                  >
                    {restoringPhotoId === selectedPhoto.id
                      ? 'Återställer...'
                      : 'Återställ bild'}
                  </button>
                ) : isAdmin && !selectedPhoto.deletedByName ? (
                  <button
                    type="button"
                    className="christmas-tree-admin-delete"
                    onClick={() => deleteTreePhotoAsAdmin(selectedPhoto)}
                  >
                    <Trash2 aria-hidden="true" />
                    Släng i skräp
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <img
                  src={selectedPhoto.url}
                  alt="Foto upphängt på julgranen"
                  onError={() => setFailedPhotoIds((ids) => new Set(ids).add(selectedPhoto.id))}
                />
                {isAdmin && selectedPhoto.deletionMarkerId ? (
                  <button
                    type="button"
                    className="christmas-tree-admin-restore"
                    onClick={() => restoreTreePhotoAsAdmin(selectedPhoto)}
                    disabled={restoringPhotoId === selectedPhoto.id}
                  >
                    {restoringPhotoId === selectedPhoto.id
                      ? 'Återställer...'
                      : 'Återställ bild'}
                  </button>
                ) : isAdmin && !selectedPhoto.deletedByName ? (
                  <button
                    type="button"
                    className="christmas-tree-admin-delete"
                    onClick={() => deleteTreePhotoAsAdmin(selectedPhoto)}
                  >
                    <Trash2 aria-hidden="true" />
                    Släng i skräp
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      )}
      </aside>
      <AdminDeletionEffects
        animation={adminDeletionAnimation}
        notice={adminDeletionNotice}
        onDismiss={() => setAdminDeletionNotice(null)}
      />
    </>
  )
}
