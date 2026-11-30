import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Query } from 'appwrite'
import {
  tablesDB,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
  MESSAGE_READS_TABLE_ID,
} from '../lib/appwrite.js'

const LEGACY_GAME_SCORE_CUTOFF = '2026-11-29T23:59:59.999+01:00'
const GAME_MESSAGE_TYPES = [
  'game_session_start',
  'game_move',
  'game_hangman_state',
  'game_snake_state',
  'game_memory_turn',
]
const MEMORY_EMOJIS = [
  '🍓', '🦋', '🌈', '🍉', '🐸', '🍄', '🌸', '🧸', '🍋', '🪩',
]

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

function parseMessage(message) {
  try {
    return JSON.parse(message.text)
  } catch {
    return null
  }
}

function memoryDeck(seed) {
  let value = 2166136261
  for (const character of seed) {
    value = Math.imul(value ^ character.charCodeAt(0), 16777619)
  }
  const random = () => {
    value += 0x6d2b79f5
    let number = value
    number = Math.imul(number ^ (number >>> 15), number | 1)
    number ^= number + Math.imul(number ^ (number >>> 7), number | 61)
    return ((number ^ (number >>> 14)) >>> 0) / 4294967296
  }
  const deck = MEMORY_EMOJIS.flatMap((_, pairId) => [pairId, pairId])
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    ;[deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]]
  }
  return deck
}

function getTicTacToeWinner(board) {
  const lines = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6],
  ]
  const line = lines.find(([a, b, c]) =>
    board[a] && board[a] === board[b] && board[a] === board[c]
  )
  return line ? board[line[0]] : null
}

function getCompletedGame(game) {
  const { gameId, playerIds = [], startedBy } = game.start
  const players = playerIds.filter((playerId) => (
    typeof playerId === 'string' && playerId && playerId !== 'memory-bot'
  ))
  if (!players.length) return null
  const messages = game.messages.sort((a, b) =>
    a.$createdAt.localeCompare(b.$createdAt)
  )

  if (gameId === 'hangman') {
    const completedRounds = new Map()
    messages
      .filter((message) => message.type === 'game_hangman_state')
      .forEach((message) => {
        const state = parseMessage(message)?.state
        if (state?.phase !== 'finished') return
        const key = `${state.round}:${state.winnerId || ''}`
        completedRounds.set(key, state.winnerId)
      })
    if (completedRounds.size === 0) return null
    return {
      players,
      winnerId: null,
      winnerPoints: [...completedRounds.values()].filter(Boolean),
    }
  }

  if (gameId === 'snake') {
    const finalState = [...messages]
      .reverse()
      .map((message) => parseMessage(message)?.state)
      .find((state) => state?.phase === 'finished')
    return finalState
      ? { players, winnerId: finalState.winnerId || null, winnerPoints: [] }
      : null
  }

  if (gameId === 'tic-tac-toe') {
    const hostId = startedBy
    const opponentId = players.find((playerId) => playerId !== hostId)
    const board = Array(9).fill(null)
    let winnerId = null
    let moveCount = 0

    for (const message of messages) {
      if (message.type !== 'game_move') continue
      const move = parseMessage(message)
      const expectedSymbol = moveCount % 2 === 0 ? 'X' : 'O'
      const expectedPlayerId = expectedSymbol === 'X' ? hostId : opponentId
      if (
        !Number.isInteger(move?.cell) ||
        move.cell < 0 ||
        move.cell >= board.length ||
        board[move.cell] ||
        move.symbol !== expectedSymbol ||
        message.senderId !== expectedPlayerId ||
        getTicTacToeWinner(board)
      ) continue

      board[move.cell] = move.symbol
      moveCount += 1
      const symbolWinner = getTicTacToeWinner(board)
      if (symbolWinner) {
        winnerId = symbolWinner === 'X' ? hostId : opponentId
        break
      }
    }

    return winnerId || moveCount === board.length
      ? { players, winnerId, winnerPoints: [] }
      : null
  }

  if (gameId === 'memory') {
    const deck = memoryDeck(game.inviteId)
    const matched = Array(deck.length).fill(false)
    const scores = Object.fromEntries(players.map((playerId) => [playerId, 0]))
    let currentPlayerId = players[0]

    for (const message of messages) {
      if (message.type !== 'game_memory_turn') continue
      const turn = parseMessage(message)
      if (
        turn?.playerId !== message.senderId ||
        turn.playerId !== currentPlayerId ||
        !players.includes(turn.playerId) ||
        !Number.isInteger(turn.firstCard) ||
        !Number.isInteger(turn.secondCard) ||
        turn.firstCard < 0 ||
        turn.secondCard < 0 ||
        turn.firstCard >= deck.length ||
        turn.secondCard >= deck.length ||
        turn.firstCard === turn.secondCard ||
        matched[turn.firstCard] ||
        matched[turn.secondCard]
      ) continue

      const isMatch = deck[turn.firstCard] === deck[turn.secondCard]
      if (isMatch) {
        matched[turn.firstCard] = true
        matched[turn.secondCard] = true
        scores[turn.playerId] += 1
      } else {
        currentPlayerId = players[
          (players.indexOf(currentPlayerId) + 1) % players.length
        ]
      }
    }

    if (!matched.every(Boolean)) return null
    const topScore = Math.max(...Object.values(scores))
    const winners = players.filter((playerId) => scores[playerId] === topScore)
    return {
      players,
      winnerId: winners.length === 1 ? winners[0] : null,
      winnerPoints: [],
    }
  }

  return null
}

function estimateGamePoints(messages, userId) {
  const games = new Map()

  for (const message of messages) {
    if (message.type !== 'game_session_start') continue
    const payload = parseMessage(message)
    if (!payload?.inviteId) continue

    const existing = games.get(payload.inviteId)
    if (!existing) {
      games.set(payload.inviteId, {
        inviteId: payload.inviteId,
        start: payload,
        messages: [],
      })
    }
  }

  for (const message of messages) {
    if (message.type === 'game_session_start') continue
    const payload = parseMessage(message)
    if (!payload?.inviteId) continue
    const game = games.get(payload.inviteId)
    if (game) game.messages.push(message)
  }

  let playedPoints = 0
  let winPoints = 0
  games.forEach((game) => {
    const completed = getCompletedGame(game)
    if (!completed || !completed.players.includes(userId)) return
    playedPoints += 1
    if (completed.winnerId === userId) winPoints += 1
    winPoints += completed.winnerPoints.filter((winnerId) =>
      winnerId === userId
    ).length
  })

  return { playedPoints, winPoints }
}

async function loadScoreBreakdown(userId) {
  const [readRows, gameRows] = await Promise.all([
    listAllRows(MESSAGE_READS_TABLE_ID, [
      Query.equal('userId', [userId]),
    ]),
    listAllRows(MESSAGES_TABLE_ID, [
      Query.equal('type', GAME_MESSAGE_TYPES),
      Query.lessThan('$createdAt', LEGACY_GAME_SCORE_CUTOFF),
    ]),
  ])
  const legacyGameRows = gameRows.filter((row) =>
    Date.parse(row.$createdAt) < Date.parse(LEGACY_GAME_SCORE_CUTOFF)
  )

  return {
    openedTwistPoints: readRows.length,
    ...estimateGamePoints(legacyGameRows, userId),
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
  const openedTwistPoints = breakdown?.openedTwistPoints || 0
  const gamePoints = (breakdown?.playedPoints || 0) + (breakdown?.winPoints || 0)
  const unclassifiedPoints = Math.max(
    0,
    safeTotalScore - openedTwistPoints - gamePoints
  )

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
                <dt>Öppnade Twist</dt>
                <dd>{openedTwistPoints} p</dd>
              </div>
              <div>
                <dt>Spelade klart spel (uppskattning)</dt>
                <dd>{breakdown.playedPoints} p</dd>
              </div>
              <div>
                <dt>Vunna spel (uppskattning)</dt>
                <dd>{breakdown.winPoints} p</dd>
              </div>
              <div>
                <dt>Skickade Twist och ej spårade poäng</dt>
                <dd>{unclassifiedPoints} p</dd>
              </div>
            </dl>
            <p className="leaderboard-score-note">
              Öppningar räknas från sparade läsmarkeringar. Spelpoäng uppskattas
              från sparade spelmeddelanden till och med 29 november 2026.
              Spel mot bot och spel utan sparad slutstatus saknas, så den
              uppdelningen kan vara ofullständig. Skickade videors längd finns
              inte sparad som poänghistorik och visas därför tillsammans med
              övriga ej spårade poäng.
            </p>
          </>
        )}
      </section>
    </div>
  )
}
