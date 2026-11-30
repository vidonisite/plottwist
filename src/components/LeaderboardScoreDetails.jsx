import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Query } from 'appwrite'
import {
  tablesDB,
  storage,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
  MESSAGE_READS_TABLE_ID,
  TWISTS_BUCKET_ID,
} from '../lib/appwrite.js'
import { getTwistFile, loadTwistSettings } from '../lib/twistMedia.js'

async function listAllRows(tableId, filters) {
  const rows = []
  let cursorAfter = null

  while (true) {
    const queries = [
      ...filters,
      Query.orderAsc('$id'),
      Query.limit(5000),
    ]
    if (cursorAfter) queries.push(Query.cursorAfter(cursorAfter))

    const response = await tablesDB.listRows({
      databaseId: DATABASE_ID,
      tableId,
      queries,
    })
    rows.push(...response.rows)
    if (response.rows.length < 5000) return rows
    cursorAfter = response.rows[response.rows.length - 1].$id
  }
}

function getVideoDuration(blob) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    const objectUrl = URL.createObjectURL(blob)
    let settled = false
    const timeout = window.setTimeout(() => {
      finish(new Error('Videons längd kunde inte läsas.'))
    }, 15_000)

    function finish(error, duration) {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      video.removeEventListener('loadedmetadata', handleMetadata)
      video.removeEventListener('error', handleError)
      video.remove()
      URL.revokeObjectURL(objectUrl)
      if (error) reject(error)
      else resolve(duration)
    }

    function handleMetadata() {
      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        finish(new Error('Videons längd är ogiltig.'))
        return
      }
      finish(null, video.duration)
    }

    function handleError() {
      finish(new Error('Videon kunde inte läsas.'))
    }

    video.preload = 'metadata'
    video.addEventListener('loadedmetadata', handleMetadata)
    video.addEventListener('error', handleError)
    video.src = objectUrl
  })
}

async function getSentTwistPoints(reference) {
  if (typeof reference !== 'string' || !reference) {
    throw new Error('En skickad Twist saknar filreferens.')
  }

  const settings = await loadTwistSettings(reference)
  if (Number.isSafeInteger(settings.scorePoints) && settings.scorePoints > 0) {
    return settings.scorePoints
  }

  const file = await storage.getFile({
    bucketId: TWISTS_BUCKET_ID,
    fileId: settings.mediaFileId,
  })
  const isVideo = file.mimeType?.startsWith('video/') ||
    file.name?.toLowerCase().endsWith('.webm')
  if (!isVideo) return 1

  const video = await getTwistFile(settings.mediaFileId)
  return Math.max(1, Math.ceil(await getVideoDuration(video)))
}

async function mapWithConcurrency(items, concurrency, callback) {
  const results = Array(items.length)
  let nextIndex = 0

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex
        nextIndex += 1
        results[index] = await callback(items[index])
      }
    })
  )

  return results
}

async function loadScoreBreakdown(userId) {
  const [readRows, sentTwists] = await Promise.all([
    listAllRows(MESSAGE_READS_TABLE_ID, [
      Query.equal('userId', [userId]),
    ]),
    listAllRows(MESSAGES_TABLE_ID, [
      Query.equal('senderId', [userId]),
      Query.equal('type', ['twist']),
    ]),
  ])
  const referenceCounts = new Map()

  for (const twist of sentTwists) {
    referenceCounts.set(
      twist.text,
      (referenceCounts.get(twist.text) || 0) + 1
    )
  }

  const references = [...referenceCounts.keys()]
  const pointsPerTwist = await mapWithConcurrency(
    references,
    3,
    getSentTwistPoints
  )
  const sentTwistPoints = pointsPerTwist.reduce(
    (total, points, index) =>
      total + points * referenceCounts.get(references[index]),
    0
  )

  if (!Number.isSafeInteger(sentTwistPoints)) {
    throw new Error('Skickade Twist-poäng kunde inte räknas säkert.')
  }

  return {
    sentTwistPoints,
    openedTwistPoints: readRows.length,
  }
}

export default function LeaderboardScoreDetails({ user, onClose }) {
  const [breakdown, setBreakdown] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      setError('')
      try {
        const result = await loadScoreBreakdown(user.userId)
        if (!cancelled) setBreakdown(result)
      } catch (loadError) {
        console.error('Kunde inte hämta poänguppdelningen:', loadError)
        if (!cancelled) {
          setError('Kunde inte hämta poänguppdelningen. Försök igen senare.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [user.userId])

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const totalScore = Number(user.twistscore)
  const safeTotalScore =
    Number.isSafeInteger(totalScore) && totalScore >= 0 ? totalScore : 0
  const sentTwistPoints = breakdown?.sentTwistPoints || 0
  const openedTwistPoints = breakdown?.openedTwistPoints || 0
  const gamePoints = safeTotalScore - sentTwistPoints - openedTwistPoints

  return (
    <div
      className="leaderboard-score-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="leaderboard-score-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="leaderboard-score-title"
      >
        <button
          type="button"
          className="leaderboard-score-close"
          aria-label="Stäng poänguppdelningen"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
        <h2 id="leaderboard-score-title">
          Poäng för @{user.username || 'Okänd användare'}
        </h2>
        <p className="leaderboard-score-total">
          Totalt: <strong>{safeTotalScore}</strong> Twist Score
        </p>

        {loading && (
          <p className="leaderboard-message">Hämtar poängkällor...</p>
        )}
        {error && (
          <p className="leaderboard-message leaderboard-error" role="alert">
            {error}
          </p>
        )}
        {!loading && !error && breakdown && (
          <>
            <dl className="leaderboard-score-breakdown">
              <div>
                <dt>Poäng tjänade på att skicka Twist</dt>
                <dd>{sentTwistPoints} p</dd>
              </div>
              <div>
                <dt>Poäng tjänade på att öppna Twist</dt>
                <dd>{openedTwistPoints} p</dd>
              </div>
              <div>
                <dt>Poäng tjänade på att spela</dt>
                <dd>{gamePoints} p</dd>
              </div>
            </dl>
            <p className="leaderboard-score-note">
              Spelpoängen räknas som totalpoängen minus skickade och öppnade
              Twist. Nya videor sparar poängvärdet som användes när de
              skickades. Äldre videor räknas från filens längd eftersom det
              ursprungliga inspelningsvärdet inte sparades; enstaka gränsfall
              kan därför skilja.
            </p>
            {gamePoints < 0 && (
              <p className="leaderboard-message leaderboard-error" role="alert">
                Källornas poäng överstiger totalpoängen. Kontrollera rader för
                borttagna Twist eller poäng som inte sparades.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  )
}
