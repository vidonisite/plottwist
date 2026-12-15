import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, PawPrint } from 'lucide-react'
import { Permission, Query, Role } from 'appwrite'

import {
  client,
  tablesDB,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
} from './lib/appwrite.js'
import { stableId } from './lib/stableId.js'
import './Pets.css'

const PETS_CONVERSATION_ID = 'plot-twist-pets'
const PET_TIME_ZONE = 'Europe/Stockholm'
const MEAL_HOURS = [8, 13, 15]
const PET_TYPES = [
  { id: 'cat', name: 'Katt', emoji: '🐱', image: '/pets/cat.png' },
  { id: 'dog', name: 'Hund', emoji: '🐶', image: '/pets/dog.png' },
  { id: 'rabbit', name: 'Kanin', emoji: '🐰', image: '/pets/rabbit.png' },
  { id: 'hamster', name: 'Hamster', emoji: '🐹', image: '/pets/hamster.png' },
  { id: 'bird', name: 'Fågel', emoji: '🐦', image: '/pets/bird.png' },
]
const PET_TYPE_IDS = new Set(PET_TYPES.map((petType) => petType.id))

function getStockholmClock(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: PET_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))

  return {
    dateKey: `${values.year}-${values.month}-${values.day}`,
    hour: Number(values.hour),
  }
}

function getDueMealKeys(pet, date) {
  const { dateKey, hour } = getStockholmClock(date)
  const fedMealKeys = new Set(pet.fedMealKeys || [])

  return MEAL_HOURS
    .filter((mealHour) => hour >= mealHour)
    .map((mealHour) => `${dateKey}-${mealHour}`)
    .filter((mealKey) => !fedMealKeys.has(mealKey))
}

function getNextMealLabel(date) {
  const { hour } = getStockholmClock(date)
  const nextMealHour = MEAL_HOURS.find((mealHour) => hour < mealHour)

  return nextMealHour
    ? `Nästa mat kl. ${String(nextMealHour).padStart(2, '0')}:00`
    : 'Nästa mat kl. 08:00 i morgon'
}

function parsePetRow(row) {
  if (
    row?.type !== 'pet' ||
    row.conversationId !== PETS_CONVERSATION_ID ||
    typeof row.text !== 'string'
  ) return null

  let pet
  try {
    pet = JSON.parse(row.text)
  } catch (error) {
    console.error('Ett husdjur kunde inte läsas:', error)
    return null
  }

  if (
    !pet ||
    typeof pet.ownerId !== 'string' ||
    !PET_TYPE_IDS.has(pet.animalId) ||
    typeof pet.name !== 'string' ||
    !pet.name.trim()
  ) return null

  return {
    ...pet,
    name: pet.name.trim(),
    ownerName: typeof pet.ownerName === 'string' ? pet.ownerName : '',
    fedMealKeys: Array.isArray(pet.fedMealKeys) ? pet.fedMealKeys : [],
    rowId: row.$id,
  }
}

function sortPets(pets) {
  return pets.sort((first, second) =>
    first.name.localeCompare(second.name, 'sv')
  )
}

function updatePetList(pets, pet) {
  return sortPets([
    ...pets.filter((currentPet) => currentPet.ownerId !== pet.ownerId),
    pet,
  ])
}

function getStoredPet(pet) {
  const { rowId: _rowId, ...storedPet } = pet
  return storedPet
}

function PetImage({ petType }) {
  return (
    <span className="pet-animal-art" aria-hidden="true">
      <span>{petType.emoji}</span>
      <img
        src={petType.image}
        alt=""
        draggable="false"
        onError={(event) => event.currentTarget.remove()}
      />
    </span>
  )
}

export default function Pets({ currentUser, profile, onExit }) {
  const [pets, setPets] = useState([])
  const [loadingPets, setLoadingPets] = useState(true)
  const [savingPet, setSavingPet] = useState(false)
  const [busyPetId, setBusyPetId] = useState('')
  const [feedingPetId, setFeedingPetId] = useState('')
  const [selectedAnimalId, setSelectedAnimalId] = useState(PET_TYPES[0].id)
  const [petName, setPetName] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const feedingTimeoutRef = useRef(null)
  const currentUserId = currentUser?.$id
  const ownPet = pets.find((pet) => pet.ownerId === currentUserId)

  const refreshPets = useCallback(async () => {
    const rows = []
    let cursor

    while (true) {
      const queries = [
        Query.equal('conversationId', [PETS_CONVERSATION_ID]),
        Query.equal('type', ['pet']),
        Query.orderAsc('$createdAt'),
        Query.limit(500),
      ]
      if (cursor) queries.push(Query.cursorAfter(cursor))

      const response = await tablesDB.listRows({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        queries,
      })
      rows.push(...response.rows)

      if (response.rows.length < 500) break
      cursor = response.rows[response.rows.length - 1].$id
    }

    return rows.map(parsePetRow).filter(Boolean)
  }, [])

  useEffect(() => {
    if (!currentUserId) return undefined

    let cancelled = false
    let snapshotInProgress = false
    const queuedRows = new Map()
    setLoadingPets(true)

    const unsubscribe = client.subscribe(
      `databases.${DATABASE_ID}.tables.${MESSAGES_TABLE_ID}.rows`,
      ({ payload }) => {
        if (
          payload?.type !== 'pet' ||
          payload.conversationId !== PETS_CONVERSATION_ID
        ) return

        if (snapshotInProgress) {
          queuedRows.set(payload.$id, payload)
          return
        }

        const pet = parsePetRow(payload)
        if (pet) setPets((currentPets) => updatePetList(currentPets, pet))
      }
    )

    async function loadPets() {
      if (snapshotInProgress) return
      snapshotInProgress = true

      try {
        const loadedPets = await refreshPets()
        if (cancelled) return

        const petsByOwner = new Map(
          loadedPets.map((pet) => [pet.ownerId, pet])
        )
        queuedRows.forEach((row) => {
          const pet = parsePetRow(row)
          if (pet) petsByOwner.set(pet.ownerId, pet)
        })
        setPets(sortPets([...petsByOwner.values()]))
        setErrorMessage('')
        setLoadFailed(false)
      } catch (error) {
        console.error('Husdjur kunde inte hämtas:', error)
        if (!cancelled) {
          setLoadFailed(true)
          setErrorMessage(
            `Gården kunde inte hämtas: ${error.message || 'Okänt fel'}`
          )
        }
      } finally {
        snapshotInProgress = false
        queuedRows.clear()
        if (!cancelled) setLoadingPets(false)
      }
    }

    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') loadPets()
    }
    window.addEventListener('focus', loadPets)
    window.addEventListener('online', loadPets)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    loadPets()

    return () => {
      cancelled = true
      unsubscribe()
      window.removeEventListener('focus', loadPets)
      window.removeEventListener('online', loadPets)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [currentUserId, refreshPets])

  async function retryLoadingPets() {
    setLoadingPets(true)
    setErrorMessage('')

    try {
      const loadedPets = await refreshPets()
      setPets((currentPets) =>
        sortPets(loadedPets.reduce(updatePetList, currentPets))
      )
      setLoadFailed(false)
    } catch (error) {
      console.error('Husdjur kunde inte hämtas:', error)
      setLoadFailed(true)
      setErrorMessage(
        `Gården kunde inte hämtas: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setLoadingPets(false)
    }
  }

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(new Date()), 30_000)
    const refreshClock = () => setNow(new Date())
    window.addEventListener('focus', refreshClock)
    document.addEventListener('visibilitychange', refreshClock)

    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refreshClock)
      document.removeEventListener('visibilitychange', refreshClock)
    }
  }, [])

  useEffect(() => () => {
    if (feedingTimeoutRef.current) {
      window.clearTimeout(feedingTimeoutRef.current)
    }
  }, [])

  async function createPet(event) {
    event.preventDefault()
    const name = petName.trim()
    if (!currentUserId || !name || savingPet) return

    setSavingPet(true)
    setErrorMessage('')
    setLoadFailed(false)

    const newPet = {
      ownerId: currentUserId,
      ownerName: profile?.username || currentUser.name || 'En användare',
      animalId: selectedAnimalId,
      name: name.slice(0, 32),
      fedMealKeys: [],
    }

    try {
      const rowId = await stableId(`pet:${currentUserId}`)
      let row

      try {
        row = await tablesDB.getRow({
          databaseId: DATABASE_ID,
          tableId: MESSAGES_TABLE_ID,
          rowId,
        })
      } catch (error) {
        if (error.code !== 404) throw error

        try {
          row = await tablesDB.createRow({
            databaseId: DATABASE_ID,
            tableId: MESSAGES_TABLE_ID,
            rowId,
            data: {
              conversationId: PETS_CONVERSATION_ID,
              senderId: currentUserId,
              text: JSON.stringify(newPet),
              type: 'pet',
            },
            permissions: [
              Permission.read(Role.users()),
              Permission.update(Role.user(currentUserId)),
              Permission.delete(Role.user(currentUserId)),
            ],
          })
        } catch (createError) {
          if (createError.code !== 409) throw createError
          row = await tablesDB.getRow({
            databaseId: DATABASE_ID,
            tableId: MESSAGES_TABLE_ID,
            rowId,
          })
        }
      }

      const savedPet = parsePetRow(row)
      if (!savedPet) {
        throw new Error('Husdjursposten kunde inte verifieras.')
      }
      setPets((currentPets) => updatePetList(currentPets, savedPet))
      setPetName('')
    } catch (error) {
      console.error('Husdjuret kunde inte skapas:', error)
      setErrorMessage(
        `Husdjuret kunde inte skapas: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setSavingPet(false)
    }
  }

  async function feedPet(pet) {
    if (pet.ownerId !== currentUserId || busyPetId) return

    const currentTime = new Date()
    const dueMealKeys = getDueMealKeys(pet, currentTime)
    if (!dueMealKeys.length) return

    setBusyPetId(pet.rowId)
    setErrorMessage('')
    setLoadFailed(false)
    setFeedingPetId(pet.rowId)
    window.clearTimeout(feedingTimeoutRef.current)
    feedingTimeoutRef.current = window.setTimeout(
      () => setFeedingPetId(''),
      900
    )

    const { dateKey } = getStockholmClock(currentTime)
    const todaysFedMeals = pet.fedMealKeys.filter((key) =>
      key.startsWith(`${dateKey}-`)
    )
    const updatedPet = {
      ...pet,
      fedMealKeys: [...new Set([...todaysFedMeals, dueMealKeys[0]])],
    }

    try {
      await tablesDB.updateRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE_ID,
        rowId: pet.rowId,
        data: { text: JSON.stringify(getStoredPet(updatedPet)) },
      })
      setPets((currentPets) => updatePetList(currentPets, updatedPet))
    } catch (error) {
      console.error('Husdjuret kunde inte matas:', error)
      setErrorMessage(
        `Husdjuret kunde inte matas: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setBusyPetId('')
    }
  }

  return (
    <section className="workspace-view pets-view">
      <header className="pets-header">
        <button
          type="button"
          className="pets-back-button"
          onClick={onExit}
          aria-label="Tillbaka"
          title="Tillbaka"
        >
          <ArrowLeft aria-hidden="true" />
        </button>
        <div>
          <p className="pets-eyebrow">PLOT TWIST</p>
          <h1>Husdjur</h1>
        </div>
        <PawPrint className="pets-header-icon" aria-hidden="true" />
      </header>

      <p className="pets-intro">
        En gemensam gård för allas husdjur. Matningstiderna är kl. 08, 13 och 15
        svensk tid.
      </p>

      {errorMessage && (
        <p className="pets-error" role="alert">
          {errorMessage}
          {loadFailed && (
            <button type="button" onClick={retryLoadingPets}>
              Försök igen
            </button>
          )}
        </p>
      )}

      {loadingPets ? (
        <p className="pets-loading" role="status">Hämtar gården...</p>
      ) : !ownPet ? (
        <form className="pets-create-card" onSubmit={createPet}>
          <div className="pets-section-heading">
            <span className="pets-heading-icon" aria-hidden="true">🐾</span>
            <div>
              <h2>Skaffa ditt första husdjur</h2>
              <p>Välj ett djur och hitta på ett namn.</p>
            </div>
          </div>

          <fieldset className="pets-animal-options">
            <legend>Välj ett djur</legend>
            {PET_TYPES.map((petType) => (
              <button
                type="button"
                key={petType.id}
                className={`pets-animal-option ${
                  selectedAnimalId === petType.id ? 'is-selected' : ''
                }`}
                onClick={() => setSelectedAnimalId(petType.id)}
                aria-pressed={selectedAnimalId === petType.id}
              >
                <PetImage petType={petType} />
                <span>{petType.name}</span>
              </button>
            ))}
          </fieldset>

          <label className="pets-name-label" htmlFor="pet-name">
            Vad ska den heta?
            <input
              id="pet-name"
              type="text"
              value={petName}
              onChange={(event) => setPetName(event.target.value.slice(0, 32))}
              maxLength={32}
              autoComplete="off"
              placeholder="Skriv ett namn"
              required
            />
          </label>

          <button
            type="submit"
            className="pets-primary-button"
            disabled={savingPet || !petName.trim()}
          >
            {savingPet ? 'Skapar...' : 'Skapa husdjur'}
          </button>
        </form>
      ) : (
        <section className="pets-farm-section">
          <div className="pets-section-heading">
            <span className="pets-heading-icon" aria-hidden="true">🌿</span>
            <div>
              <h2>Alla husdjur på gården</h2>
              <p>
                {pets.length === 1
                  ? 'En liten gårdskompis springer runt.'
                  : `${pets.length} gårdskompisar springer runt.`}
              </p>
            </div>
          </div>

          <div className="pets-farmyard">
            <span className="pets-farm-decoration pets-farm-decoration-one" aria-hidden="true">🌳</span>
            <span className="pets-farm-decoration pets-farm-decoration-two" aria-hidden="true">🌼</span>
            <span className="pets-farm-decoration pets-farm-decoration-three" aria-hidden="true">🌾</span>
            {pets.map((pet, index) => {
              const petType = PET_TYPES.find((type) => type.id === pet.animalId)
              const dueMeals = getDueMealKeys(pet, now)
              const isOwnPet = pet.ownerId === currentUserId
              const isFeeding = feedingPetId === pet.rowId

              return (
                <article
                  className={`pets-pet-spot ${isOwnPet ? 'is-own-pet' : ''}`}
                  key={pet.rowId}
                  style={{ '--pet-run-delay': `${(index % 5) * -0.3}s` }}
                >
                  <span className="pets-owner-name">
                    @{pet.ownerName || 'användare'}
                  </span>
                  <div className="pets-pet-runway">
                    <span
                      className={`pets-pet-runner ${isFeeding ? 'is-eating' : ''}`}
                    >
                      <PetImage petType={petType} />
                    </span>
                    {isFeeding && (
                      <span className="pets-twist-bite" aria-hidden="true">✳</span>
                    )}
                  </div>
                  <strong className="pets-pet-name">{pet.name}</strong>
                  {isOwnPet && dueMeals.length ? (
                    <button
                      type="button"
                      className="pets-feed-button"
                      onClick={() => feedPet(pet)}
                      disabled={Boolean(busyPetId)}
                    >
                      {busyPetId === pet.rowId
                        ? 'Äter...'
                        : 'Ta en twist och mata'}
                    </button>
                  ) : (
                    <span
                      className={`pets-meal-status ${
                        dueMeals.length ? 'needs-food' : ''
                      }`}
                    >
                      {dueMeals.length ? 'Behöver mat' : getNextMealLabel(now)}
                    </span>
                  )}
                  {isOwnPet && dueMeals.length > 1 && (
                    <small className="pets-meals-left">
                      {dueMeals.length - 1} måltid(er) kvar att mata
                    </small>
                  )}
                </article>
              )
            })}
          </div>
          <p className="pets-farm-note">
            Twist-maten syns bara här en kort stund och skickas inte i chatten.
          </p>
        </section>
      )}
    </section>
  )
}
