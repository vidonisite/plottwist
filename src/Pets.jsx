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
import Camera from './Camera.jsx'
import './Pets.css'

const PETS_CONVERSATION_ID = 'plot-twist-pets'
const PET_TIME_ZONE = 'Europe/Stockholm'
const MEAL_HOURS = [8, 13, 15]
const LEGACY_PET_TYPES = {
  cat: '🐱',
  dog: '🐶',
  rabbit: '🐰',
  hamster: '🐹',
  bird: '🐦',
}

function imageExists(src) {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image.naturalWidth > 0)
    image.onerror = () => resolve(false)
    image.src = src
  })
}

async function findPetTypes() {
  const petTypes = []

  for (let number = 1; ; number += 1) {
    const image = `/pets/pet${number}.png`
    if (!await imageExists(image)) break

    petTypes.push({
      id: `pet${number}`,
      name: `Djur ${number}`,
      emoji: '🐾',
      image,
    })
  }

  return petTypes
}

function getPetType(animalId, petTypes) {
  return petTypes.find((petType) => petType.id === animalId) || {
    id: animalId,
    name: animalId,
    emoji: LEGACY_PET_TYPES[animalId] || '🐾',
    image: `/pets/${animalId}.png`,
  }
}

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
    (
      typeof pet.animalId !== 'string' ||
      (!/^pet[1-9]\d*$/.test(pet.animalId) &&
        !Object.hasOwn(LEGACY_PET_TYPES, pet.animalId))
    ) ||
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
  const [loadingPetTypes, setLoadingPetTypes] = useState(true)
  const [savingPet, setSavingPet] = useState(false)
  const [feedingCameraPet, setFeedingCameraPet] = useState(null)
  const [feedingPetId, setFeedingPetId] = useState('')
  const [feedingFood, setFeedingFood] = useState(null)
  const [petTypes, setPetTypes] = useState([])
  const [selectedAnimalId, setSelectedAnimalId] = useState('')
  const [petName, setPetName] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const feedingTimeoutRef = useRef(null)
  const feedingFoodUrlRef = useRef('')
  const currentUserId = currentUser?.$id
  const ownPet = pets.find((pet) => pet.ownerId === currentUserId)

  useEffect(() => {
    let cancelled = false

    async function loadPetTypes() {
      try {
        const foundPetTypes = await findPetTypes()
        if (cancelled) return
        setPetTypes(foundPetTypes)
        setSelectedAnimalId(foundPetTypes[0]?.id || '')
      } catch (error) {
        console.error('Djurbilder kunde inte hämtas:', error)
        if (!cancelled) {
          setErrorMessage(
            `Djurbilder kunde inte hämtas: ${error.message || 'Okänt fel'}`
          )
        }
      } finally {
        if (!cancelled) setLoadingPetTypes(false)
      }
    }

    loadPetTypes()
    return () => {
      cancelled = true
    }
  }, [])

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
    if (feedingFoodUrlRef.current) {
      URL.revokeObjectURL(feedingFoodUrlRef.current)
    }
  }, [])

  async function createPet(event) {
    event.preventDefault()
    const name = petName.trim()
    if (
      !currentUserId ||
      !name ||
      !petTypes.some((petType) => petType.id === selectedAnimalId) ||
      savingPet
    ) return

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

  function openFeedingCamera(pet) {
    if (
      pet.ownerId !== currentUserId ||
      !getDueMealKeys(pet, new Date()).length ||
      feedingCameraPet
    ) return

    setErrorMessage('')
    setFeedingCameraPet(pet)
  }

  async function feedPet(pet, capture) {
    if (!capture?.blob || capture.blob.size === 0) {
      throw new Error('Ta en bild i Twist-kameran innan du matar.')
    }

    const currentTime = new Date()
    const dueMealKeys = getDueMealKeys(pet, currentTime)
    if (!dueMealKeys.length) return

    setErrorMessage('')
    setLoadFailed(false)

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
      if (feedingFoodUrlRef.current) {
        URL.revokeObjectURL(feedingFoodUrlRef.current)
      }
      const foodUrl = URL.createObjectURL(capture.blob)
      feedingFoodUrlRef.current = foodUrl
      setFeedingFood({ petId: pet.rowId, url: foodUrl })
      setFeedingPetId(pet.rowId)
      window.clearTimeout(feedingTimeoutRef.current)
      feedingTimeoutRef.current = window.setTimeout(
        () => {
          setFeedingPetId('')
          setFeedingFood(null)
          URL.revokeObjectURL(foodUrl)
          if (feedingFoodUrlRef.current === foodUrl) {
            feedingFoodUrlRef.current = ''
          }
        },
        1800
      )
    } catch (error) {
      console.error('Husdjuret kunde inte matas:', error)
      setErrorMessage(
        `Husdjuret kunde inte matas: ${error.message || 'Okänt fel'}`
      )
      throw error
    }
  }

  return (
    <section className="workspace-view pets-view">
      <div
        className="pets-world"
        role="region"
        aria-label="Den gemensamma husdjursgården"
      >
        <div className="pets-sky" />
        <div className="pets-sun" aria-hidden="true" />
        <div className="pets-cloud pets-cloud-one" aria-hidden="true" />
        <div className="pets-cloud pets-cloud-two" aria-hidden="true" />
        <div className="pets-hills" aria-hidden="true" />
        <div className="pets-treeline" aria-hidden="true">
          <span className="pets-tree pets-tree-one" />
          <span className="pets-tree pets-tree-two" />
          <span className="pets-tree pets-tree-three" />
          <span className="pets-tree pets-tree-four" />
        </div>
        <div className="pets-fence pets-fence-back" aria-hidden="true" />
        <div className="pets-grass-plane" aria-hidden="true" />
        <div className="pets-fence pets-fence-front" aria-hidden="true" />
        <span className="pets-flower pets-flower-one" aria-hidden="true">✿</span>
        <span className="pets-flower pets-flower-two" aria-hidden="true">✿</span>
        <span className="pets-flower pets-flower-three" aria-hidden="true">✿</span>
        <span className="pets-rock pets-rock-one" aria-hidden="true" />
        <span className="pets-rock pets-rock-two" aria-hidden="true" />

        <header className="pets-hud">
          <button
            type="button"
            className="pets-back-button"
            onClick={onExit}
            aria-label="Tillbaka"
            title="Tillbaka"
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <div className="pets-hud-title">
            <p>PLOT TWIST · DJURGÅRDEN</p>
            <h1>Husdjur</h1>
          </div>
          <div className="pets-hud-info">
            <PawPrint aria-hidden="true" />
            <span>
              {loadingPets
                ? 'Hämtar gården...'
                : `${pets.length} husdjur på gården`}
            </span>
            <small>Mat kl. 08 · 13 · 15</small>
          </div>
        </header>

        <div className="pets-world-caption" aria-hidden="true">
          <span>En liten värld för allas djur</span>
          <i />
        </div>

        {pets.map((pet, index) => {
          const petType = getPetType(pet.animalId, petTypes)
          const dueMeals = getDueMealKeys(pet, now)
          const isOwnPet = pet.ownerId === currentUserId
          const isFeeding = feedingPetId === pet.rowId
          const canFeed = isOwnPet && dueMeals.length > 0
          const lane = index % 4
          const left = 8 + ((index * 29) % 76)
          const top = 43 + lane * 11
          const scale = 0.7 + lane * 0.12

          return (
            <button
              type="button"
              key={pet.rowId}
              className={[
                'pets-animal-track',
                canFeed ? 'can-feed' : '',
                isFeeding ? 'is-feeding' : '',
              ].filter(Boolean).join(' ')}
              style={{
                '--pet-left': `${left}%`,
                '--pet-top': `${top}%`,
                '--pet-scale': scale,
                '--pet-run-delay': `${(index % 7) * -1.7}s`,
                '--pet-run-duration': `${14 + (index % 4) * 2.5}s`,
                '--pet-layer': lane,
              }}
              onClick={() => canFeed && openFeedingCamera(pet)}
              aria-disabled={!canFeed}
              aria-label={`${pet.name}, skapat av ${pet.ownerName || 'en användare'}${canFeed ? '. Klicka för att öppna kameran och mata.' : ''}`}
              title={`${pet.name} · skapat av ${pet.ownerName || 'en användare'}`}
            >
              <span className="pets-animal-shadow" aria-hidden="true" />
              <span className="pets-animal-sprite">
                <img
                  src={petType.image}
                  alt=""
                  draggable="false"
                  className="pets-animal-image"
                />
                {isFeeding && (
                  <img
                    className="pets-twist-bite"
                    src={feedingFood?.petId === pet.rowId ? feedingFood.url : ''}
                    alt=""
                    aria-hidden="true"
                  />
                )}
              </span>
              <span className="pets-animal-tooltip">
                <strong>{pet.name}</strong>
                <span>Skapat av {pet.ownerName || 'en användare'}</span>
                {canFeed && <em>Öppna Twist-kameran för att mata</em>}
                {isOwnPet && !dueMeals.length && (
                  <em>{getNextMealLabel(now)}</em>
                )}
              </span>
            </button>
          )
        })}

        {!loadingPets && !loadFailed && !ownPet && (
          <div className="pets-create-overlay">
            <form className="pets-create-card" onSubmit={createPet}>
              <span className="pets-create-paw" aria-hidden="true">🐾</span>
              <div>
                <h2>Skaffa ett husdjur</h2>
                <p>Välj ett djur och ge det ett namn.</p>
              </div>
              <fieldset className="pets-animal-options">
                <legend>Välj ett djur</legend>
                {loadingPetTypes ? (
                  <p className="pets-image-status" role="status">
                    Hämtar djurbilder...
                  </p>
                ) : petTypes.length ? petTypes.map((petType) => (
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
                )) : (
                  <p className="pets-image-status" role="alert">
                    Inga bilder hittades. Lägg till `pet1.png` i `public/pets`.
                  </p>
                )}
              </fieldset>
              <label className="pets-name-label" htmlFor="pet-name">
                Namn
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
                disabled={
                  savingPet ||
                  loadingPetTypes ||
                  !selectedAnimalId ||
                  !petName.trim()
                }
              >
                {savingPet ? 'Skapar...' : 'Skapa husdjur'}
              </button>
            </form>
          </div>
        )}

        {errorMessage && (
          <div className="pets-error" role="alert">
            <span>{errorMessage}</span>
            {loadFailed && (
              <button type="button" onClick={retryLoadingPets}>
                Försök igen
              </button>
            )}
          </div>
        )}

        {feedingCameraPet && (
          <div className="pets-camera-overlay">
            <Camera
              currentUser={currentUser}
              captureOnly
              onCaptureOnly={(capture) => feedPet(feedingCameraPet, capture)}
              onClose={() => setFeedingCameraPet(null)}
            />
          </div>
        )}
      </div>
    </section>
  )
}
