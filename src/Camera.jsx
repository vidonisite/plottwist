import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ID,
  Query,
  Permission,
  Role,
} from 'appwrite'
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

import {
  account,
  tablesDB,
  storage,
  DATABASE_ID,
  USERS_TABLE_ID,
  CONTACTS_TABLE_ID,
  CONVERSATIONS_TABLE_ID,
  CONVERSATION_MEMBERS_TABLE_ID,
  MESSAGES_TABLE_ID,
  TWISTS_BUCKET_ID,
} from './lib/appwrite.js'

import { drawBigEyes } from './filters/bigeyes.jsx'
import { drawBadVibes } from './filters/badvibes.jsx'
import { drawFishEye } from './filters/fisheye.jsx'
import { drawAlien } from './filters/alien.jsx'
import { drawKaleidoscope } from './filters/kaleidoscope.jsx'
import { startGlam } from './filters/glam.jsx'
import { startNoLips } from './filters/nolips.jsx'
import { startBigNose } from './filters/bignose.jsx'
import { startSad } from './filters/sad.jsx'
import { createTimeWarp } from './filters/timewarp.jsx'
import { drawSquareFace } from './filters/squareface.jsx'
import { FACE_EMOJIS, drawFaceEmoji } from './filters/emoji.jsx'
import { createRainbowMouth } from './filters/rainbow-mouth.jsx'
import { drawThermalVision } from './filters/thermal-vision.jsx'
import {
  createTwistReference,
  uploadTwistVideoVersion,
} from './lib/twistMedia.js'
import { encodeVideoAtSpeed } from './lib/videoSpeed.js'
import { CAMERA_FILTERS } from './lib/cameraFilters.js'
import ProfileAvatar from './components/ProfileAvatar.jsx'
import ProfileUsername from './components/ProfileUsername.jsx'
import GroupAvatar from './components/GroupAvatar.jsx'
import { addLatestMessageTimes } from './lib/groupMembers.js'
import cameraReferenceImageUrl from './assets/Kamerabild.jpg'

import './Camera.css'

const SIZE = 640
const PUZZLE_GRID_SIZE = 3
const DETECTION_INTERVAL = 1000 / 30
const MAX_RECORDING_TIME = 7000
const HOLD_DELAY = 250
const IMAGE_MATCH_SAMPLE_SIZE = 64
const IMAGE_MATCH_MAX_AVERAGE_DIFFERENCE = 10

function shuffle(items) {
  const shuffled = [...items]

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    const currentItem = shuffled[index]
    shuffled[index] = shuffled[swapIndex]
    shuffled[swapIndex] = currentItem
  }

  return shuffled
}

function createPuzzleTiles() {
  const tiles = shuffle(
    Array.from(
      { length: PUZZLE_GRID_SIZE ** 2 },
      (_, index) => index
    )
  )

  if (tiles.every((tile, index) => tile === index)) {
    const firstTile = tiles[0]
    tiles[0] = tiles[1]
    tiles[1] = firstTile
  }

  return tiles
}

let cameraReferenceImagePromise

function loadCameraReferenceImage() {
  if (!cameraReferenceImagePromise) {
    cameraReferenceImagePromise = new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('Referensbilden kunde inte läsas.'))
      image.src = cameraReferenceImageUrl
    })
  }

  return cameraReferenceImagePromise
}

async function matchesCameraReference(sourceCanvas) {
  const referenceImage = await loadCameraReferenceImage()
  const sampleCanvas = document.createElement('canvas')
  sampleCanvas.width = IMAGE_MATCH_SAMPLE_SIZE
  sampleCanvas.height = IMAGE_MATCH_SAMPLE_SIZE

  const context = sampleCanvas.getContext('2d', { willReadFrequently: true })
  if (!context) {
    throw new Error('Bilden kunde inte jämföras med referensbilden.')
  }

  context.drawImage(
    sourceCanvas,
    0,
    0,
    IMAGE_MATCH_SAMPLE_SIZE,
    IMAGE_MATCH_SAMPLE_SIZE
  )
  const capturedPixels = context.getImageData(
    0,
    0,
    IMAGE_MATCH_SAMPLE_SIZE,
    IMAGE_MATCH_SAMPLE_SIZE
  ).data

  context.setTransform(-1, 0, 0, 1, IMAGE_MATCH_SAMPLE_SIZE, 0)
  context.drawImage(
    sourceCanvas,
    0,
    0,
    IMAGE_MATCH_SAMPLE_SIZE,
    IMAGE_MATCH_SAMPLE_SIZE
  )
  context.setTransform(1, 0, 0, 1, 0, 0)
  const mirroredPixels = context.getImageData(
    0,
    0,
    IMAGE_MATCH_SAMPLE_SIZE,
    IMAGE_MATCH_SAMPLE_SIZE
  ).data

  context.clearRect(0, 0, IMAGE_MATCH_SAMPLE_SIZE, IMAGE_MATCH_SAMPLE_SIZE)
  context.drawImage(
    referenceImage,
    0,
    0,
    IMAGE_MATCH_SAMPLE_SIZE,
    IMAGE_MATCH_SAMPLE_SIZE
  )
  const referencePixels = context.getImageData(
    0,
    0,
    IMAGE_MATCH_SAMPLE_SIZE,
    IMAGE_MATCH_SAMPLE_SIZE
  ).data

  function averageDifference(pixels) {
    let difference = 0

    for (let index = 0; index < pixels.length; index += 4) {
      difference += Math.abs(pixels[index] - referencePixels[index])
      difference += Math.abs(pixels[index + 1] - referencePixels[index + 1])
      difference += Math.abs(pixels[index + 2] - referencePixels[index + 2])
    }

    return difference / (pixels.length / 4 * 3)
  }

  return Math.min(
    averageDifference(capturedPixels),
    averageDifference(mirroredPixels)
  ) <= IMAGE_MATCH_MAX_AVERAGE_DIFFERENCE
}

function clearCanvas(canvas) {
  if (!canvas) return

  // OpenMakeup använder WebGL och får inte tilldelas en 2D-context.
  if (canvas.classList.contains('makeup-canvas')) return

  const context = canvas.getContext('2d')
  context?.clearRect(0, 0, canvas.width, canvas.height)
}

function drawDreamy(source, context) {
  const { width, height } = source
  const now = performance.now() / 1000

  context.clearRect(0, 0, width, height)

  // En mjuk, färgstark grundton med ett separat glow-lager ger filtret
  // ett tydligare drömmigt uttryck utan att sudda ut ansiktet helt.
  context.save()
  context.filter = 'saturate(1.5) brightness(1.08) contrast(1.03)'
  context.drawImage(source, 0, 0, width, height)
  context.restore()

  context.save()
  context.globalCompositeOperation = 'screen'
  context.globalAlpha = 0.48
  context.filter = 'blur(18px) brightness(1.2)'
  context.drawImage(source, 0, 0, width, height)
  context.restore()

  // Rosa/lila ljusläckage ger en tydlig pastellig ton över bilden.
  context.save()
  context.globalCompositeOperation = 'soft-light'
  const wash = context.createLinearGradient(0, 0, width, height)
  wash.addColorStop(0, 'rgba(255, 183, 218, 0.62)')
  wash.addColorStop(0.48, 'rgba(197, 157, 255, 0.3)')
  wash.addColorStop(1, 'rgba(255, 214, 174, 0.48)')
  context.fillStyle = wash
  context.fillRect(0, 0, width, height)
  context.restore()

  // Lätta, pulserande stjärnglitter – synliga i både foto och video.
  const sparkles = [
    [0.2, 0.22, 0.85],
    [0.78, 0.18, 2.1],
    [0.84, 0.58, 3.2],
    [0.18, 0.76, 4.4],
    [0.63, 0.84, 5.3],
  ]

  context.save()
  context.globalCompositeOperation = 'screen'
  context.fillStyle = 'rgba(255, 255, 255, 0.9)'
  context.shadowColor = 'rgba(255, 220, 255, 0.95)'
  context.shadowBlur = 12

  sparkles.forEach(([x, y, phase]) => {
    const pulse = (Math.sin(now * 2.2 + phase) + 1) / 2
    const radius = 2 + pulse * 2.2
    const centerX = x * width
    const centerY = y * height

    context.globalAlpha = 0.35 + pulse * 0.55
    context.beginPath()
    context.moveTo(centerX, centerY - radius * 2.4)
    context.lineTo(centerX + radius * 0.45, centerY - radius * 0.45)
    context.lineTo(centerX + radius * 2.4, centerY)
    context.lineTo(centerX + radius * 0.45, centerY + radius * 0.45)
    context.lineTo(centerX, centerY + radius * 2.4)
    context.lineTo(centerX - radius * 0.45, centerY + radius * 0.45)
    context.lineTo(centerX - radius * 2.4, centerY)
    context.lineTo(centerX - radius * 0.45, centerY - radius * 0.45)
    context.closePath()
    context.fill()
  })

  context.restore()
}

async function stopAndDisposeMakeup(instance) {
  if (!instance) return

  try {
    await instance.stop()
  } catch (error) {
    console.warn('Kunde inte stoppa makeup-filtret:', error)
  }

  try {
    instance.dispose()
  } catch (error) {
    console.warn('Kunde inte frigöra makeup-filtret:', error)
  }
}

function getVideoMimeType() {
  if (!window.MediaRecorder) return ''

  const types = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]

  return types.find((type) => MediaRecorder.isTypeSupported(type)) || ''
}

// Samma stabila ID-metod som används i AddPeople.jsx.
async function stableId(value) {
  const bytes = new TextEncoder().encode(value)
  const hash = await crypto.subtle.digest('SHA-256', bytes)

  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32)
}

export default function Camera({
  currentUser,
  cameraImageNotice = '',
  onScore,
  onHangPhoto,
  onCameraActiveChange,
  targetConversation = null,
  initialFilter = 'none',
  onClose,
  captureOnly = false,
  onCaptureOnly,
}) {
  const videoRef = useRef(null)
  const captureVideoRef = useRef(null)
  const captureTextEditorRef = useRef(null)
  const canvasRef = useRef(null)
  const makeupCanvasRef = useRef(null)

  const streamRef = useRef(null)
  const landmarkerRef = useRef(null)
  const animationRef = useRef(null)
  const makeupInstanceRef = useRef(null)

  const validInitialFilter = CAMERA_FILTERS.some(
    (item) => item.id === initialFilter
  )
    ? initialFilter
    : 'none'
  const filterRef = useRef(validInitialFilter)
  const selectedEmojiRef = useRef('😍')
  const makeupLifecycleRef = useRef(Promise.resolve())
  const makeupStartRef = useRef(false)

  const timeWarpRef = useRef(null)

  const holdTimerRef = useRef(null)
  const recordingTimerRef = useRef(null)
  const pointerDownRef = useRef(false)
  const recordingStartedRef = useRef(false)
  const pointerClickHandledRef = useRef(false)
  const mediaRecorderRef = useRef(null)
  const recordedChunksRef = useRef([])
  const recordingStreamRef = useRef(null)

  const captureRef = useRef(null)
  const puzzleCanvasRef = useRef(null)
  const puzzleBoardRef = useRef(null)
  const draggedPuzzleTileRef = useRef(null)

  const [cameraState, setCameraState] = useState('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [captureNotice, setCaptureNotice] = useState('')
  const [filter, setFilter] = useState(validInitialFilter)
  const [selectedEmoji, setSelectedEmoji] = useState('😍')
  const [capture, setCapture] = useState(null)
  const [capturePlaybackRate, setCapturePlaybackRate] = useState(1)
  const [captureText, setCaptureText] = useState('')
  const [captureTextPosition, setCaptureTextPosition] = useState(0.5)
  const [showCaptureTextEditor, setShowCaptureTextEditor] = useState(false)
  const [showCaptureSpeedControl, setShowCaptureSpeedControl] = useState(false)
  const [puzzleCountdown, setPuzzleCountdown] = useState(null)
  const [puzzleImageUrl, setPuzzleImageUrl] = useState('')
  const [puzzleTiles, setPuzzleTiles] = useState(null)
  const [selectedPuzzleTile, setSelectedPuzzleTile] = useState(null)
  const [draggedPuzzleTile, setDraggedPuzzleTile] = useState(null)
  const [hoveredPuzzleTile, setHoveredPuzzleTile] = useState(null)

  const [isRecording, setIsRecording] = useState(false)
  const [recordingTime, setRecordingTime] = useState(0)
  const [selectedFilterIndex, setSelectedFilterIndex] = useState(0)

  // Skickaflödet
  const [showRecipients, setShowRecipients] = useState(false)
  const [acceptedContacts, setAcceptedContacts] = useState([])
  const [groupConversations, setGroupConversations] = useState([])
  const [selectedRecipientIds, setSelectedRecipientIds] = useState([])
  const [selectedGroupIds, setSelectedGroupIds] = useState([])
  const [loadingContacts, setLoadingContacts] = useState(false)
  const [sendingTwist, setSendingTwist] = useState(false)
  const [sendMessage, setSendMessage] = useState('')
  const [hasSent, setHasSent] = useState(false)

  const currentUserId = currentUser?.$id
  const [visibleFilters] = useState(() => {
    const noFilter = CAMERA_FILTERS.find((item) => item.id === 'none')
    const newFilters = CAMERA_FILTERS.filter((item) => item.isNew)
    const otherFilters = CAMERA_FILTERS.filter(
      (item) => item.id !== 'none' && !item.isNew
    )

    return [
      noFilter,
      ...shuffle(newFilters),
      ...shuffle(otherFilters),
    ].filter(Boolean)
  })

  useEffect(() => {
    onCameraActiveChange?.(
      cameraState === 'loading' ||
      cameraState === 'live' ||
      cameraState === 'preview'
    )
  }, [cameraState, onCameraActiveChange])

  useEffect(() => () => {
    onCameraActiveChange?.(false)
  }, [onCameraActiveChange])

  useEffect(() => {
    filterRef.current = filter
    setSelectedFilterIndex(
      visibleFilters.findIndex((item) => item.id === filter)
    )
  }, [filter])

  useEffect(() => {
    captureRef.current = capture
  }, [capture])

  useEffect(() => {
    if (filter !== 'puzzle') {
      setPuzzleCountdown(null)
      setPuzzleTiles(null)
      setSelectedPuzzleTile(null)
      setPuzzleImageUrl('')
    }
  }, [filter])

  useEffect(() => {
    if (captureVideoRef.current) {
      captureVideoRef.current.playbackRate = capturePlaybackRate
    }
  }, [capture, capturePlaybackRate])

  useEffect(() => {
    if (showCaptureTextEditor) {
      captureTextEditorRef.current?.focus()
    }
  }, [showCaptureTextEditor])

  useEffect(() => {
    if (!captureNotice) return undefined

    const timeout = window.setTimeout(() => setCaptureNotice(''), 5000)
    return () => window.clearTimeout(timeout)
  }, [captureNotice])

  const stopRecordingTimers = useCallback(() => {
    window.clearTimeout(holdTimerRef.current)
    window.clearTimeout(recordingTimerRef.current)

    holdTimerRef.current = null
    recordingTimerRef.current = null
  }, [])

  const releaseRecordingStream = useCallback(() => {
    recordingStreamRef.current?.getTracks().forEach((track) => {
      track.stop()
    })

    recordingStreamRef.current = null
  }, [])

  const getVisibleCanvas = useCallback(() => {
    return ['glam', 'nolips', 'big-nose', 'sad'].includes(filterRef.current)
      ? makeupCanvasRef.current
      : canvasRef.current
  }, [])

  useEffect(() => {
    if (
      cameraState !== 'live' ||
      filter !== 'puzzle' ||
      puzzleCountdown === null
    ) {
      return undefined
    }

    const timeout = window.setTimeout(() => {
      if (puzzleCountdown > 0) {
        setPuzzleCountdown(puzzleCountdown - 1)
        return
      }

      const sourceCanvas = getVisibleCanvas()
      if (!sourceCanvas?.width || !sourceCanvas?.height) {
        setErrorMessage('Kamerabilden är inte redo ännu. Försök igen.')
        setPuzzleCountdown(null)
        return
      }

      const snapshotCanvas = document.createElement('canvas')
      snapshotCanvas.width = sourceCanvas.width
      snapshotCanvas.height = sourceCanvas.height

      const context = snapshotCanvas.getContext('2d')
      if (!context) {
        setErrorMessage('Bilden kunde inte bearbetas. Försök igen.')
        setPuzzleCountdown(null)
        return
      }

      try {
        context.drawImage(sourceCanvas, 0, 0)
        const imageUrl = snapshotCanvas.toDataURL('image/jpeg', 0.92)
        puzzleCanvasRef.current = snapshotCanvas
        setPuzzleImageUrl(imageUrl)
        setPuzzleTiles(createPuzzleTiles())
        setErrorMessage('')
      } catch (error) {
        console.error('Pusselbilden kunde inte skapas:', error)
        setErrorMessage('Pusselbilden kunde inte skapas. Försök igen.')
      } finally {
        setPuzzleCountdown(null)
      }
    }, puzzleCountdown === 0 ? 450 : 1000)

    return () => window.clearTimeout(timeout)
  }, [cameraState, filter, getVisibleCanvas, puzzleCountdown])

  const takePhoto = useCallback((sourceCanvasOverride) => {
    setCaptureNotice('')
    const sourceCanvas = sourceCanvasOverride || getVisibleCanvas()

    if (!sourceCanvas) {
      setErrorMessage('Kamerabilden kunde inte hittas. Försök igen.')
      return
    }

    if (!sourceCanvas.width || !sourceCanvas.height) {
      setErrorMessage('Kamerabilden är inte redo ännu. Försök igen.')
      return
    }

    // Kopiera den synliga kamerabilden till en separat 2D-canvas.
    // Det gör exporten oberoende av kamerans vanliga canvas och WebGL-canvasen.
    const exportCanvas = document.createElement('canvas')
    exportCanvas.width = sourceCanvas.width
    exportCanvas.height = sourceCanvas.height

    const exportContext = exportCanvas.getContext('2d')

    if (!exportContext) {
      setErrorMessage('Bilden kunde inte bearbetas. Försök igen.')
      return
    }

    try {
      exportContext.drawImage(
        sourceCanvas,
        0,
        0,
        exportCanvas.width,
        exportCanvas.height
      )
    } catch (error) {
      console.error('Kunde inte kopiera kamerabilden:', error)
      setErrorMessage('Bilden kunde inte kopieras. Försök igen.')
      return
    }

    exportCanvas.toBlob(
      async (blob) => {
        if (!blob || blob.size === 0) {
          console.error('Bilden blev tom vid export:', {
            sourceWidth: sourceCanvas.width,
            sourceHeight: sourceCanvas.height,
            exportWidth: exportCanvas.width,
            exportHeight: exportCanvas.height,
            activeFilter: filterRef.current,
          })
          setErrorMessage('Bilden blev tom. Försök ta bilden igen.')
          return
        }

        let isReferenceImage = false
        try {
          isReferenceImage = await matchesCameraReference(exportCanvas)
        } catch (error) {
          console.error('Kunde inte jämföra fotot med referensbilden:', error)
          setErrorMessage('Fotot kunde inte kontrolleras mot referensbilden.')
        }

        console.log('FOTO SKAPAT:', blob.size, blob.type)

        const url = URL.createObjectURL(blob)

        setCapture({
          type: 'photo',
          blob,
          url,
          filter: filterRef.current,
        })

        setCapturePlaybackRate(1)
        setHasSent(false)
        setSendMessage('')
        setShowRecipients(false)
        setCameraState('preview')

        if (isReferenceImage && cameraImageNotice.trim()) {
          setCaptureNotice(cameraImageNotice.trim())
        }
      },
      'image/jpeg',
      0.92
    )
  }, [cameraImageNotice, getVisibleCanvas])

  const finishRecording = useCallback(() => {
    stopRecordingTimers()

    const recorder = mediaRecorderRef.current

    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
  }, [stopRecordingTimers])

  const startRecording = useCallback(() => {
    const canvas = getVisibleCanvas()

    if (!canvas) {
      setErrorMessage('Kamerabilden är inte redo ännu.')
      return
    }

    if (!canvas.captureStream || !window.MediaRecorder) {
      setErrorMessage('Videoinspelning stöds inte i den här webbläsaren.')
      return
    }

    try {
      recordedChunksRef.current = []

      const recordingStream = canvas.captureStream(30)
      recordingStreamRef.current = recordingStream

      const mimeType = getVideoMimeType()

      const recorder = new MediaRecorder(
        recordingStream,
        mimeType ? { mimeType } : undefined
      )

      mediaRecorderRef.current = recorder
      const startedAt = Date.now()

      recorder.ondataavailable = (event) => {
        if (event.data?.size > 0) {
          recordedChunksRef.current.push(event.data)
        }
      }

      recorder.onerror = () => {
        setErrorMessage('Videon kunde inte spelas in. Försök igen.')
        setIsRecording(false)
        releaseRecordingStream()
      }

      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || 'video/webm',
        })

        releaseRecordingStream()
        mediaRecorderRef.current = null
        setIsRecording(false)
        setRecordingTime(0)

        if (!blob.size) {
          setErrorMessage('Videon blev tom. Försök spela in igen.')
          return
        }

        const url = URL.createObjectURL(blob)

        setCapture({
          type: 'video',
          blob,
          url,
          durationMs: Date.now() - startedAt,
        })

        setCapturePlaybackRate(1)
        setHasSent(false)
        setSendMessage('')
        setShowRecipients(false)
        setCameraState('preview')
      }

      recorder.start()
      setIsRecording(true)
      setRecordingTime(0)

      const updateRecordingTime = () => {
        const elapsed = Math.min(
          Date.now() - startedAt,
          MAX_RECORDING_TIME
        )

        setRecordingTime(elapsed)

        if (
          elapsed < MAX_RECORDING_TIME &&
          recorder.state === 'recording'
        ) {
          recordingTimerRef.current = window.setTimeout(
            updateRecordingTime,
            100
          )
        }
      }

      updateRecordingTime()

      recordingTimerRef.current = window.setTimeout(
        finishRecording,
        MAX_RECORDING_TIME
      )
    } catch (error) {
      console.error('Videoinspelningen kunde inte starta:', error)
      setErrorMessage('Videoinspelningen kunde inte starta.')
      setIsRecording(false)
      releaseRecordingStream()
    }
  }, [
    finishRecording,
    getVisibleCanvas,
    releaseRecordingStream,
  ])

  const handleShutterPointerDown = useCallback(
    (event) => {
      if (cameraState !== 'live' || isRecording) return

      event.preventDefault()

      pointerDownRef.current = true
      recordingStartedRef.current = false

      holdTimerRef.current = window.setTimeout(() => {
        if (!pointerDownRef.current) return

        recordingStartedRef.current = true
        startRecording()
      }, HOLD_DELAY)
    },
    [cameraState, isRecording, startRecording]
  )

  const handleShutterPointerUp = useCallback(() => {
    if (!pointerDownRef.current) return

    pointerDownRef.current = false

    window.clearTimeout(holdTimerRef.current)
    holdTimerRef.current = null

    if (recordingStartedRef.current) {
      finishRecording()
      recordingStartedRef.current = false
    } else {
      takePhoto()
    }
  }, [finishRecording, takePhoto])

  const handleShutterPointerCancel = useCallback(() => {
    pointerDownRef.current = false
    pointerClickHandledRef.current = false
    stopRecordingTimers()

    if (recordingStartedRef.current) {
      finishRecording()
      recordingStartedRef.current = false
    }
  }, [finishRecording, stopRecordingTimers])

  // Städa bara när komponenten avmonteras.
  // captureRef gör att ett nytt foto inte råkar stoppa kameran.
  useEffect(() => {
    return () => {
      stopRecordingTimers()

      if (mediaRecorderRef.current?.state !== 'inactive') {
        mediaRecorderRef.current?.stop()
      }

      releaseRecordingStream()

      if (captureRef.current?.url) {
        URL.revokeObjectURL(captureRef.current.url)
      }

      cancelAnimationFrame(animationRef.current)

      const instance = makeupInstanceRef.current
      makeupInstanceRef.current = null

      if (instance) {
        void stopAndDisposeMakeup(instance)
      }

      clearCanvas(canvasRef.current)
      clearCanvas(makeupCanvasRef.current)

      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null

      landmarkerRef.current?.close()
      landmarkerRef.current = null
    }
  }, [releaseRecordingStream, stopRecordingTimers])

  useEffect(() => {
    if (cameraState !== 'live') return

    const video = videoRef.current
    const stream = streamRef.current

    if (!video || !stream) return

    if (video.srcObject !== stream) {
      video.srcObject = stream
    }

    video.play().catch((error) => {
      console.error('Kamerabilden kunde inte återupptas:', error)
    })
  }, [cameraState])

  // Kamerans bild och filter.
  useEffect(() => {
    if (cameraState !== 'live') return

    const video = videoRef.current
    const canvas = canvasRef.current

    if (!video || !canvas) return

    canvas.width = SIZE
    canvas.height = SIZE
    clearCanvas(canvas)

    const context = canvas.getContext('2d')
    if (!context) return

    const sourceCanvas = document.createElement('canvas')
    sourceCanvas.width = SIZE
    sourceCanvas.height = SIZE

    const sourceContext = sourceCanvas.getContext('2d')
    if (!sourceContext) return

    let lastDetectionTime = 0
    let latestFace = null
    let stopped = false
    let landmarkerPromise = null
    let landmarkerFailed = false

    const timeWarp = createTimeWarp()
    const drawRainbowMouth = createRainbowMouth()
    timeWarpRef.current = timeWarp

    async function getLandmarker() {
      if (landmarkerRef.current) return landmarkerRef.current
      if (landmarkerFailed) return null

      if (!landmarkerPromise) {
        landmarkerPromise = (async () => {
          const vision = await FilesetResolver.forVisionTasks(
            'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
          )

          const landmarker = await FaceLandmarker.createFromOptions(
            vision,
            {
              baseOptions: {
                modelAssetPath:
                  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
              },
              runningMode: 'VIDEO',
              numFaces: 1,
            }
          )

          if (stopped) {
            landmarker.close()
            return null
          }

          landmarkerRef.current = landmarker
          return landmarker
        })().catch((error) => {
          console.error('Kunde inte ladda ansiktsigenkänning:', error)
          landmarkerFailed = true
          return null
        })
      }

      return landmarkerPromise
    }

    function drawFaceFilter(drawFilter) {
      const now = performance.now()

      if (now - lastDetectionTime >= DETECTION_INTERVAL) {
        lastDetectionTime = now

        getLandmarker().then((landmarker) => {
          if (stopped || !landmarker) return

          try {
            const result = landmarker.detectForVideo(
              video,
              performance.now()
            )

            latestFace = result.faceLandmarks?.[0] ?? null
          } catch (error) {
            console.error('Ansiktsigenkänning misslyckades:', error)
            latestFace = null
          }
        })
      }

      if (latestFace) {
        drawFilter(sourceCanvas, context, latestFace)
      } else {
        context.clearRect(0, 0, SIZE, SIZE)
        context.drawImage(sourceCanvas, 0, 0, SIZE, SIZE)
      }
    }

    function drawFrame() {
      if (stopped) return

      if (video.readyState < 2) {
        animationRef.current = requestAnimationFrame(drawFrame)
        return
      }

      sourceContext.clearRect(0, 0, SIZE, SIZE)
      sourceContext.save()
      sourceContext.translate(SIZE, 0)
      sourceContext.scale(-1, 1)
      sourceContext.drawImage(video, 0, 0, SIZE, SIZE)
      sourceContext.restore()

      const activeFilter = filterRef.current

      if (activeFilter === 'fisheye') {
        drawFishEye(sourceCanvas, context)
      } else if (activeFilter === 'kaleidoscope') {
        drawKaleidoscope(sourceCanvas, context)
      } else if (activeFilter === 'bad-vibes') {
        drawFaceFilter(drawBadVibes)
      } else if (activeFilter === 'big-eyes') {
        drawFaceFilter(drawBigEyes)
      } else if (activeFilter === 'square-face') {
        drawFaceFilter(drawSquareFace)
      } else if (activeFilter === 'alien') {
        drawAlien(sourceCanvas, context)
      } else if (activeFilter === 'emoji') {
        drawFaceFilter((source, targetContext, face) => {
          drawFaceEmoji(source, targetContext, face, selectedEmojiRef.current)
        })
      } else if (activeFilter === 'rainbow-mouth') {
        drawFaceFilter(drawRainbowMouth)
      } else if (activeFilter === 'time-warp') {
        timeWarp.draw(sourceCanvas, context)
      } else if (activeFilter === 'thermal-vision') {
        drawThermalVision(sourceCanvas, context)
      } else if (activeFilter === 'dreamy') {
        drawDreamy(sourceCanvas, context)
      } else if (activeFilter === 'none') {
        context.clearRect(0, 0, SIZE, SIZE)
        context.drawImage(sourceCanvas, 0, 0, SIZE, SIZE)
      } else if (!['glam', 'nolips', 'big-nose', 'sad'].includes(activeFilter)) {
        context.clearRect(0, 0, SIZE, SIZE)
        context.drawImage(sourceCanvas, 0, 0, SIZE, SIZE)
      }

      animationRef.current = requestAnimationFrame(drawFrame)
    }

    drawFrame()

    return () => {
      stopped = true
      cancelAnimationFrame(animationRef.current)
      clearCanvas(canvas)
    }
  }, [cameraState, filter])

  // OpenMakeup-filter: Glam och No Lips delar en WebGL-canvas och körs aldrig samtidigt.
  useEffect(() => {
    if (cameraState !== 'live') {
      const instance = makeupInstanceRef.current
      makeupInstanceRef.current = null
      makeupStartRef.current = false

      if (instance) {
        void stopAndDisposeMakeup(instance)
      }

      clearCanvas(makeupCanvasRef.current)
      clearCanvas(canvasRef.current)
      return
    }

    if (filter !== 'glam' && filter !== 'nolips' && filter !== 'big-nose' && filter !== 'sad') {
      const instance = makeupInstanceRef.current
      makeupInstanceRef.current = null
      makeupStartRef.current = false

      if (instance) {
        void stopAndDisposeMakeup(instance)
      }

      clearCanvas(makeupCanvasRef.current)
      return
    }

    const video = videoRef.current
    const canvas = makeupCanvasRef.current

    if (!video || !canvas) return
    if (makeupStartRef.current) return

    canvas.width = SIZE
    canvas.height = SIZE
    clearCanvas(canvas)

    let cancelled = false
    makeupStartRef.current = true

    async function initializeGlam() {
      try {
        await makeupLifecycleRef.current
        if (cancelled) return

        setErrorMessage('')

        const startFilter =
          filter === 'nolips'
            ? startNoLips
            : filter === 'big-nose'
              ? startBigNose
              : filter === 'sad'
                ? startSad
                : startGlam
        const instance = await startFilter(video, canvas)

        if (cancelled) {
          await stopAndDisposeMakeup(instance)
          return
        }

        makeupInstanceRef.current = instance
      } catch (error) {
        console.error('OpenMakeup-filtret kunde inte startas:', error)

        if (!cancelled) {
          const details =
            error instanceof Error ? error.message : String(error)

          setErrorMessage(
            `${filter === 'nolips' ? 'No Lips' : filter === 'big-nose' ? 'Big Nose' : filter === 'sad' ? 'Sad' : 'Glam Makeup'} kunde inte laddas: ${details}`
          )
        }
      } finally {
        if (!cancelled) {
          makeupStartRef.current = false
        }
      }
    }

    const startTask = initializeGlam()

    return () => {
      cancelled = true
      makeupStartRef.current = false

      const cleanupTask = (
        makeupLifecycleRef.current ?? Promise.resolve()
      ).then(async () => {
        await startTask

        const instance = makeupInstanceRef.current

        if (instance) {
          makeupInstanceRef.current = null
          await stopAndDisposeMakeup(instance)
        }

        clearCanvas(makeupCanvasRef.current)
      })

      makeupLifecycleRef.current = cleanupTask.catch((error) => {
        console.error('OpenMakeup cleanup misslyckades:', error)
      })
    }
  }, [cameraState, filter])

  async function startCamera() {
    if (cameraState === 'loading' || cameraState === 'live') return

    setErrorMessage('')
    setCameraState('loading')

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          'Kameran stöds inte här. Öppna appen via en säker HTTPS-adress.'
        )
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 640 },
        },
        audio: false,
      })

      streamRef.current = stream

      const video = videoRef.current

      if (!video) {
        throw new Error('Kamerafönstret kunde inte hittas.')
      }

      video.srcObject = stream
      await video.play()

      setCameraState('live')
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null

      if (videoRef.current) {
        videoRef.current.srcObject = null
      }

      landmarkerRef.current?.close()
      landmarkerRef.current = null

      console.error('Kameran kunde inte startas:', error)

      setErrorMessage(
        error?.message?.includes('HTTPS')
          ? error.message
          : 'Vi kunde inte starta kameran. Kontrollera kameratillståndet och försök igen.'
      )

      setCameraState('error')
    }
  }

  async function stopCamera() {
    if (cameraState === 'idle' || cameraState === 'error') return

    stopRecordingTimers()

    if (mediaRecorderRef.current?.state !== 'inactive') {
      mediaRecorderRef.current?.stop()
    }

    releaseRecordingStream()

    cancelAnimationFrame(animationRef.current)
    animationRef.current = null

    const instance = makeupInstanceRef.current
    makeupInstanceRef.current = null
    makeupStartRef.current = false

    if (instance) {
      await stopAndDisposeMakeup(instance)
    }

    clearCanvas(canvasRef.current)
    clearCanvas(makeupCanvasRef.current)

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null

    if (videoRef.current) {
      videoRef.current.srcObject = null
    }

    landmarkerRef.current?.close()
    landmarkerRef.current = null

    setIsRecording(false)
    setCameraState('idle')
  }

  function retakeCapture() {
    if (capture?.url) {
      URL.revokeObjectURL(capture.url)
    }

    setCapture(null)
    setCapturePlaybackRate(1)
    setCaptureText('')
    setCaptureTextPosition(0.5)
    setShowCaptureTextEditor(false)
    setShowCaptureSpeedControl(false)
    setShowRecipients(false)
    setSelectedRecipientIds([])
    setSelectedGroupIds([])
    setSendMessage('')
    setHasSent(false)
    setErrorMessage('')
    setCameraState('live')
    if (filter === 'puzzle') {
      setPuzzleCountdown(3)
    }
  }

  // Hämta bara accepterade kontakter när mottagarvyn öppnas.
  async function openRecipients() {
    console.log('SEND-KNAPPEN KLICKAD')

    if (!currentUserId || !capture || hasSent) {
      console.log('Avbruten:', {
        currentUserId,
        captureExists: !!capture,
        hasSent,
      })
      return
    }
    if (!currentUserId || !capture || hasSent) return

    setShowRecipients(true)
    setLoadingContacts(true)
    setErrorMessage('')
    setSendMessage('')
    setSelectedRecipientIds([])
    setSelectedGroupIds([])

    try {
      const [contactsResponse, membershipsResponse] = await Promise.all([
        tablesDB.listRows({
          databaseId: DATABASE_ID,
          tableId: CONTACTS_TABLE_ID,
          queries: [
            Query.equal('ownerId', [currentUserId]),
            Query.equal('status', ['accepted']),
            Query.limit(500),
          ],
        }),
        tablesDB.listRows({
          databaseId: DATABASE_ID,
          tableId: CONVERSATION_MEMBERS_TABLE_ID,
          queries: [
            Query.equal('userId', [currentUserId]),
            Query.limit(100),
          ],
        }),
      ])

      const contactUserIds = [...new Set(
        contactsResponse.rows
          .map((contact) => contact.contactUserId)
          .filter(Boolean)
      )]
      const membershipConversationIds = [...new Set(
        membershipsResponse.rows.map((membership) => membership.conversationId)
          .filter(Boolean)
      )]
      const [profilesResponse, conversationsResponse] = await Promise.all([
        contactUserIds.length
          ? tablesDB.listRows({
            databaseId: DATABASE_ID,
            tableId: USERS_TABLE_ID,
            queries: [
              Query.equal('userId', contactUserIds),
              Query.limit(contactUserIds.length),
            ],
          })
          : Promise.resolve({ rows: [] }),
        membershipConversationIds.length
          ? tablesDB.listRows({
            databaseId: DATABASE_ID,
            tableId: CONVERSATIONS_TABLE_ID,
            queries: [
              Query.equal('$id', membershipConversationIds),
              Query.limit(membershipConversationIds.length),
            ],
          })
          : Promise.resolve({ rows: [] }),
      ])
      const conversations = conversationsResponse.rows

      const membershipByConversationId = new Map(
        membershipsResponse.rows.map((membership) => [
          membership.conversationId,
          membership,
        ])
      )
      const acceptedContactsWithActivity = await Promise.all(
        contactsResponse.rows.map(async (contact) => {
          const directKey = [currentUserId, contact.contactUserId].sort().join(':')
          const directConversationId = await stableId(`direct:${directKey}`)
          const membership = membershipByConversationId.get(directConversationId)
          const conversation = conversations.find(
            (item) => item?.$id === directConversationId
          )
          let lastActivityAt = membership?.$createdAt ||
            contact.$updatedAt ||
            contact.$createdAt ||
            null

          if (conversation?.type === 'direct') {
            const latestMessageResponse = await tablesDB.listRows({
              databaseId: DATABASE_ID,
              tableId: MESSAGES_TABLE_ID,
              queries: [
                Query.equal('conversationId', [directConversationId]),
                Query.notEqual('type', ['typing']),
                Query.orderDesc('$createdAt'),
                Query.limit(1),
              ],
            })
            lastActivityAt =
              latestMessageResponse.rows[0]?.$createdAt || lastActivityAt
          }

          return {
            ...contact,
            lastActivityAt,
            profile: profilesResponse.rows.find(
              (profile) => profile.userId === contact.contactUserId
            ),
          }
        })
      )
      setAcceptedContacts(acceptedContactsWithActivity)

      const loadedGroupConversations = await Promise.all(
        conversations
          .filter((conversation) => conversation?.type === 'group')
          .map(async (conversation) => {
            const membersResponse = await tablesDB.listRows({
              databaseId: DATABASE_ID,
              tableId: CONVERSATION_MEMBERS_TABLE_ID,
              queries: [
                Query.equal('conversationId', [conversation.$id]),
                Query.limit(100),
              ],
            })
            const members = membersResponse.rows
            const memberCount = membersResponse.total ?? members.length
            const memberUserIds = members.map((member) => member.userId)
            let memberProfiles = profilesResponse.rows.filter((profile) =>
              memberUserIds.includes(profile.userId)
            )
            const missingProfileUserIds = memberUserIds.filter(
              (userId) => !memberProfiles.some((profile) => profile.userId === userId)
            )

            if (missingProfileUserIds.length > 0) {
              const additionalProfilesResponse = await tablesDB.listRows({
                databaseId: DATABASE_ID,
                tableId: USERS_TABLE_ID,
                queries: [
                  Query.equal('userId', missingProfileUserIds),
                  Query.limit(100),
                ],
              })
              memberProfiles = [...memberProfiles, ...additionalProfilesResponse.rows]
            }

            const groupMembers = members.map((member) => {
              const memberProfile = memberProfiles.find(
                (item) => item.userId === member.userId
              )

              return {
                userId: member.userId,
                username: memberProfile?.username || 'Okänd användare',
                avatarProfile: memberProfile || null,
              }
            })
            const groupMembersWithActivity = await addLatestMessageTimes(
              groupMembers,
              conversation.$id
            )
            const lastMessageAt = groupMembersWithActivity.reduce(
              (latest, member) => {
                if (!member.lastMessageAt) return latest
                return !latest || member.lastMessageAt > latest
                  ? member.lastMessageAt
                  : latest
              },
              null
            )

            return {
              ...conversation,
              memberCount,
              members: groupMembersWithActivity,
              lastActivityAt:
                lastMessageAt ||
                membershipByConversationId.get(conversation.$id)?.$createdAt ||
                conversation.$updatedAt ||
                conversation.$createdAt ||
                null,
            }
          })
      )

      setGroupConversations(loadedGroupConversations)
    } catch (error) {
      console.error('Kunde inte hämta kontakter:', error)

      setErrorMessage(
        `Kunde inte hämta dina kontakter: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setLoadingContacts(false)
    }
  }

  function toggleRecipient(userId) {
    setSelectedRecipientIds((previous) => {
      if (previous.includes(userId)) {
        return previous.filter((id) => id !== userId)
      }

      return [...previous, userId]
    })
  }

  function toggleGroupRecipient(conversationId) {
    setSelectedGroupIds((previous) => previous.includes(conversationId)
      ? previous.filter((id) => id !== conversationId)
      : [...previous, conversationId]
    )
  }

  // Skapar eller återanvänder exakt samma direktchatt som AddPeople.jsx.
  async function ensureDirectConversation(userAId, userBId) {
    if (!userAId || !userBId || userAId === userBId) {
      throw new Error('Ogiltiga användare för chatten.')
    }

    const directKey = [userAId, userBId].sort().join(':')
    const conversationId = await stableId(`direct:${directKey}`)

    let conversation

    try {
      conversation = await tablesDB.getRow({
        databaseId: DATABASE_ID,
        tableId: CONVERSATIONS_TABLE_ID,
        rowId: conversationId,
      })

      if (conversation.directKey !== directKey) {
        throw new Error(
          'Chattens ID matchar inte användarna.'
        )
      }
    } catch (error) {
      if (error.message?.includes('matchar inte användarna')) {
        throw error
      }

      if (error.code !== 404) {
        throw error
      }

      try {
        conversation = await tablesDB.createRow({
          databaseId: DATABASE_ID,
          tableId: CONVERSATIONS_TABLE_ID,
          rowId: conversationId,
          data: {
            type: 'direct',
            name: 'Privat chatt',
            createdBy: userAId,
            directKey,
          },
          permissions: [
            Permission.read(Role.users()),
            Permission.update(Role.users()),
            Permission.delete(Role.users()),
          ],
        })
      } catch (createError) {
        try {
          conversation = await tablesDB.getRow({
            databaseId: DATABASE_ID,
            tableId: CONVERSATIONS_TABLE_ID,
            rowId: conversationId,
          })
        } catch {
          throw createError
        }
      }
    }

    for (const userId of [userAId, userBId]) {
      const memberId = await stableId(
        `member:${conversation.$id}:${userId}`
      )

      try {
        await tablesDB.getRow({
          databaseId: DATABASE_ID,
          tableId: CONVERSATION_MEMBERS_TABLE_ID,
          rowId: memberId,
        })
      } catch (error) {
        if (error.code !== 404) {
          throw error
        }

        try {
          await tablesDB.createRow({
            databaseId: DATABASE_ID,
            tableId: CONVERSATION_MEMBERS_TABLE_ID,
            rowId: memberId,
            data: {
              userId,
              conversationId: conversation.$id,
            },
            permissions: [
              // Alla inloggade kan läsa medlemslistan, men varje användare
              // får bara uppdatera sin egen medlemsrad (t.ex. lastReadAt).
              Permission.read(Role.users()),
              Permission.update(Role.user(userId)),
            ],
          })
        } catch (createError) {
          try {
            await tablesDB.getRow({
              databaseId: DATABASE_ID,
              tableId: CONVERSATION_MEMBERS_TABLE_ID,
              rowId: memberId,
            })
          } catch {
            throw createError
          }
        }
      }
    }

    return conversation
  }

  async function sendTwist() {
    if (
      !capture ||
      !currentUserId ||
      (!targetConversation &&
        selectedRecipientIds.length === 0 &&
        selectedGroupIds.length === 0) ||
      sendingTwist
    ) {
      return
    }

    setSendingTwist(true)
    setErrorMessage('')
    setSendMessage('')

    let uploadedFileId = null
    let uploadedReference = null
    let sentCount = 0
    const selectedTargets = targetConversation
      ? [{
        type: 'conversation',
        conversationId: targetConversation.id,
        conversationType: targetConversation.type,
      }]
      : [
        ...selectedRecipientIds.map((recipientId) => ({
          type: 'direct',
          recipientId,
        })),
        ...selectedGroupIds.map((conversationId) => ({
          type: 'group',
          conversationId,
        })),
      ]

    try {
      // 1. Ladda upp filen EN gång.
      uploadedFileId = ID.unique()

      console.log('CAPTURE:', capture)
      console.log('BLOB SIZE:', capture?.blob?.size)
      console.log('BLOB TYPE:', capture?.blob?.type)

      if (!capture.blob || capture.blob.size === 0) {
        throw new Error('Filen är tom. Ta en ny bild eller spela in en ny video.')
      }

      const speedAdjustedVideo =
        capture.type === 'video' && capturePlaybackRate !== 1
          ? await encodeVideoAtSpeed(capture.blob, capturePlaybackRate)
          : null
      const scorePoints = capture.type === 'video'
        ? Math.max(1, Math.ceil(
          (capture.durationMs || 0) / capturePlaybackRate / 1000
        ))
        : 1

      const uploadFile = new File(
        [capture.blob],
        capture.type === 'video' ? 'twist.webm' : 'twist.jpg',
        {
          type: capture.blob.type || (
            capture.type === 'video' ? 'video/webm' : 'image/jpeg'
          ),
        }
      )

      if (uploadFile.size === 0) {
        throw new Error('Filen blev tom när den förbereddes för uppladdning.')
      }

      await storage.createFile({
        bucketId: TWISTS_BUCKET_ID,
        fileId: uploadedFileId,
        file: uploadFile,
        permissions: [
          Permission.read(Role.users()),
          Permission.update(Role.user(currentUserId)),
          Permission.delete(Role.user(currentUserId)),
        ],
      })

      const mediaFileId = speedAdjustedVideo
        ? await uploadTwistVideoVersion(speedAdjustedVideo, currentUserId)
        : uploadedFileId

      uploadedReference = await createTwistReference(
        uploadedFileId,
        currentUserId,
        {
          mediaFileId,
          playbackRate: capture.type === 'video' ? capturePlaybackRate : 1,
          scorePoints,
          text: captureText,
          position: captureTextPosition,
        }
      )

      // 2. Skapa ett Twist-meddelande i varje vald persons chatt.
      for (const target of selectedTargets) {
        const conversation = target.type === 'group' ||
          target.type === 'conversation'
          ? await tablesDB.getRow({
              databaseId: DATABASE_ID,
              tableId: CONVERSATIONS_TABLE_ID,
              rowId: target.conversationId,
            })
          : await ensureDirectConversation(currentUserId, target.recipientId)

        if (target.type === 'group' && conversation.type !== 'group') {
          throw new Error('Den valda gruppkonversationen finns inte längre.')
        }
        if (
          target.type === 'conversation' &&
          conversation.type !== target.conversationType
        ) {
          throw new Error('Den öppna konversationen finns inte längre.')
        }

        const twistMessage = await tablesDB.createRow({
          databaseId: DATABASE_ID,
          tableId: MESSAGES_TABLE_ID,
          rowId: ID.unique(),
          data: {
            conversationId: conversation.$id,
            senderId: currentUserId,
            text: uploadedReference,
            type: 'twist',
            ...(capture.type === 'photo' &&
            capture.filter &&
            capture.filter !== 'none'
              ? { filter: capture.filter }
              : {}),
          },
          permissions: [
            Permission.read(Role.users()),
            Permission.update(Role.user(currentUserId)),
            Permission.delete(Role.user(currentUserId)),
          ],
        })

        sentCount += 1

        if (onScore) {
          try {
            await onScore(scorePoints, `sent:${twistMessage.$id}`)
          } catch (error) {
            console.error(
              'Twist Score kunde inte uppdateras efter skickad Twist:',
              error
            )
          }
        }
      }

      retakeCapture()
      onClose?.()
    } catch (error) {
      console.error('Kunde inte skicka Twist:', error)

      if (sentCount > 0) {
        setErrorMessage(
          `Twist skickades till ${sentCount} av ${selectedTargets.length} mottagare. Ett fel uppstod: ${error.message || 'Okänt fel'}`
        )
      } else {
        setErrorMessage(
          `Twist kunde inte skickas: ${error.message || 'Okänt fel'}`
        )
      }
    } finally {
      setSendingTwist(false)
    }
  }

  async function completeCaptureOnly() {
    if (!capture || !onCaptureOnly || sendingTwist) return

    setSendingTwist(true)
    setErrorMessage('')

    try {
      await onCaptureOnly(capture)
      await stopCamera()
      onClose?.()
    } catch (error) {
      console.error('Twisten kunde inte användas:', error)
      setErrorMessage(
        `Twisten kunde inte användas: ${error.message || 'Okänt fel'}`
      )
    } finally {
      setSendingTwist(false)
    }
  }

  function selectFilter(item) {
    if (isRecording || cameraState !== 'live') return

    if (item.id === 'emoji') {
      selectedEmojiRef.current = FACE_EMOJIS[0]
      setSelectedEmoji(FACE_EMOJIS[0])
    }

    setFilter(item.id)
    if (item.id === 'puzzle') {
      setPuzzleCountdown(3)
    }
    setErrorMessage('')
  }

  function getPuzzleTileAtPosition(event) {
    const board = puzzleBoardRef.current
    if (!board) return null

    const bounds = board.getBoundingClientRect()
    if (
      event.clientX < bounds.left ||
      event.clientX >= bounds.right ||
      event.clientY < bounds.top ||
      event.clientY >= bounds.bottom
    ) {
      return null
    }

    const column = Math.max(
      0,
      Math.min(
        PUZZLE_GRID_SIZE - 1,
        Math.floor(((event.clientX - bounds.left) / bounds.width) * PUZZLE_GRID_SIZE)
      )
    )
    const row = Math.max(
      0,
      Math.min(
        PUZZLE_GRID_SIZE - 1,
        Math.floor(((event.clientY - bounds.top) / bounds.height) * PUZZLE_GRID_SIZE)
      )
    )

    return row * PUZZLE_GRID_SIZE + column
  }

  function swapPuzzleTiles(firstIndex, secondIndex) {
    if (!puzzleTiles || firstIndex === secondIndex) return

    const nextTiles = [...puzzleTiles]
    const firstTile = nextTiles[firstIndex]
    nextTiles[firstIndex] = nextTiles[secondIndex]
    nextTiles[secondIndex] = firstTile
    setPuzzleTiles(nextTiles)
    setSelectedPuzzleTile(null)

    if (nextTiles.every((tile, index) => tile === index)) {
      const completedCanvas = puzzleCanvasRef.current
      if (completedCanvas) {
        takePhoto(completedCanvas)
      } else {
        setErrorMessage('Pusselbilden kunde inte hittas. Försök igen.')
      }

      setPuzzleTiles(null)
      setPuzzleImageUrl('')
      puzzleCanvasRef.current = null
    }
  }

  function handlePuzzlePointerDown(event, index) {
    event.preventDefault()
    draggedPuzzleTileRef.current = index
    setDraggedPuzzleTile(index)
    setHoveredPuzzleTile(index)
    puzzleBoardRef.current?.setPointerCapture(event.pointerId)
  }

  function handlePuzzlePointerMove(event) {
    if (draggedPuzzleTileRef.current === null) return
    setHoveredPuzzleTile(getPuzzleTileAtPosition(event))
  }

  function handlePuzzlePointerUp(event) {
    const draggedIndex = draggedPuzzleTileRef.current
    if (draggedIndex === null) return

    const targetIndex = getPuzzleTileAtPosition(event)
    draggedPuzzleTileRef.current = null
    setDraggedPuzzleTile(null)
    setHoveredPuzzleTile(null)

    if (targetIndex !== null) {
      swapPuzzleTiles(draggedIndex, targetIndex)
    }
  }

  function handlePuzzlePointerCancel() {
    draggedPuzzleTileRef.current = null
    setDraggedPuzzleTile(null)
    setHoveredPuzzleTile(null)
  }

  function handlePuzzleTileClick(event, index) {
    if (event.detail !== 0 || !puzzleTiles) return

    if (selectedPuzzleTile === null) {
      setSelectedPuzzleTile(index)
    } else {
      swapPuzzleTiles(selectedPuzzleTile, index)
    }
  }

  function handleTimeWarpClick(event) {
    if (filterRef.current !== 'time-warp' || isRecording) return
  
    // Byt riktning utan att klicket påverkar andra kameraelement.
    event.stopPropagation()
  
    // Funktionen anropas av samma Time Warp-instans som ritar bilden.
    timeWarpRef.current?.toggleDirection()
  }

  function cycleFaceEmoji(event) {
    event.preventDefault()
    event.stopPropagation()

    const currentIndex = FACE_EMOJIS.indexOf(selectedEmojiRef.current)
    const nextEmoji = FACE_EMOJIS[(currentIndex + 1) % FACE_EMOJIS.length]

    selectedEmojiRef.current = nextEmoji
    setSelectedEmoji(nextEmoji)
  }

  function handleFilterPointerDown(event, item) {
    pointerClickHandledRef.current = true

    if (item.id === 'puzzle') {
      if (filter !== item.id) selectFilter(item)
      return
    }

    if (filter === item.id) {
      handleShutterPointerDown(event)
    } else {
      selectFilter(item)
    }
  }

  function handleFilterClick(item) {
    if (pointerClickHandledRef.current) {
      pointerClickHandledRef.current = false
      return
    }

    if (item.id === 'puzzle') {
      if (filter !== item.id) selectFilter(item)
      return
    }

    if (filter === item.id) {
      if (cameraState === 'live' && !isRecording) takePhoto()
      return
    }

    selectFilter(item)
  }

  const recordingProgress = Math.min(
    (recordingTime / MAX_RECORDING_TIME) * 100,
    100
  )

  const recipientOptions = [
    ...acceptedContacts.map((contact) => ({
      type: 'person',
      id: contact.contactUserId,
      sortAt: contact.lastActivityAt || contact.$updatedAt || contact.$createdAt,
      contact,
    })),
    ...groupConversations.map((conversation) => ({
      type: 'group',
      id: conversation.$id,
      sortAt: conversation.lastActivityAt ||
        conversation.$updatedAt ||
        conversation.$createdAt,
      conversation,
    })),
  ].sort((a, b) =>
    (Date.parse(b.sortAt || '') || 0) - (Date.parse(a.sortAt || '') || 0)
  )

  return (
    <section className={`page camera-page${onClose ? ' camera-overlay-page' : ''}`}>
      {onClose && (
        <button
          type="button"
          className="camera-overlay-close"
          onClick={onClose}
          disabled={sendingTwist}
          aria-label="Stäng kameran"
        >
          ×
        </button>
      )}
      <div className="camera-content">

        {/* FÖRHANDSVISNING */}
        {cameraState === 'preview' && capture && (
          <div className="capture-preview">

            <div className="capture-preview-stage">
              {capture.type === 'photo' ? (
                <img src={capture.url} alt="Din tagna bild" />
              ) : (
                <video
                  ref={captureVideoRef}
                  src={capture.url}
                  className="capture-preview-video"
                  autoPlay
                  playsInline
                  loop
                  muted
                  onLoadedMetadata={(event) => {
                    event.currentTarget.playbackRate = capturePlaybackRate
                  }}
                />
              )}

              {(captureText || showCaptureTextEditor) && (
                <div
                  className={`capture-text-overlay ${
                    showCaptureTextEditor ? 'is-editing' : ''
                  }`}
                  style={{ top: `${captureTextPosition * 100}%` }}
                  ref={captureTextEditorRef}
                  contentEditable={showCaptureTextEditor}
                  suppressContentEditableWarning
                  role="textbox"
                  aria-label="Text på din Twist"
                  aria-multiline="true"
                  data-placeholder="Skriv här..."
                  onInput={(event) =>
                    setCaptureText(event.currentTarget.innerText)
                  }
                />
              )}

              {!showRecipients && (
                <>
                  <button
                    type="button"
                    className={`capture-text-toggle ${
                      showCaptureTextEditor ? 'is-active' : ''
                    }`}
                    aria-label={showCaptureTextEditor ? 'Klar med text' : 'Lägg till text'}
                    aria-expanded={showCaptureTextEditor}
                    onClick={() =>
                      setShowCaptureTextEditor((isVisible) => !isVisible)
                    }
                  >
                    T
                  </button>

                  {capture.type === 'video' && (
                    <>
                      <button
                        type="button"
                        className={`capture-speed-toggle ${
                          showCaptureSpeedControl ? 'is-active' : ''
                        }`}
                        aria-label="Ändra videohastighet"
                        aria-expanded={showCaptureSpeedControl}
                        onClick={() =>
                          setShowCaptureSpeedControl((isVisible) => !isVisible)
                        }
                      >
                        ⏩
                      </button>

                      {showCaptureSpeedControl && (
                        <div className="capture-speed-control" role="group" aria-label="Videohastighet">
                          {[0.5, 1, 2].map((rate) => (
                            <button
                              key={rate}
                              type="button"
                              aria-pressed={capturePlaybackRate === rate}
                              onClick={() => {
                                setCapturePlaybackRate(rate)
                                setShowCaptureSpeedControl(false)
                              }}
                            >
                              {rate.toLocaleString('sv-SE')}x
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>

            {!showRecipients && showCaptureTextEditor && (
              <label className="capture-text-position">
                Placering upp / ner
                <input
                  type="range"
                  min="10"
                  max="90"
                  value={Math.round(captureTextPosition * 100)}
                  onChange={(event) =>
                    setCaptureTextPosition(Number(event.target.value) / 100)
                  }
                />
              </label>
            )}

            {!showRecipients ? (
              <>
                <div className="capture-preview-actions">
                  <button
                    className="capture-secondary-button"
                    onClick={retakeCapture}
                    disabled={sendingTwist}
                  >
                    Retake
                  </button>

                  {capture.type === 'photo' && onHangPhoto && (
                    <button
                      type="button"
                      className="capture-secondary-button capture-tree-button"
                      onClick={() => {
                        onHangPhoto(capture.blob)
                        retakeCapture()
                        void stopCamera()
                      }}
                      disabled={sendingTwist}
                    >
                      Häng på julgranen
                    </button>
                  )}

                  {captureOnly ? (
                    <button
                      type="button"
                      className="capture-send-button"
                      onClick={completeCaptureOnly}
                      disabled={sendingTwist}
                    >
                      {sendingTwist ? 'Matar...' : 'Mata med den här Twisten'}
                    </button>
                  ) : (
                    <button
                      className="capture-send-button"
                      onClick={targetConversation ? sendTwist : openRecipients}
                      disabled={hasSent || sendingTwist}
                    >
                      {sendingTwist
                        ? 'Sending...'
                        : hasSent
                          ? 'Sent ✓'
                          : targetConversation
                            ? 'Send to chat'
                            : 'Send'}
                    </button>
                  )}
                </div>

                {sendMessage && (
                  <p className="camera-send-message" role="status">
                    {sendMessage}
                  </p>
                )}
              </>
            ) : (
              <div
                className="twist-recipient-panel"
                style={{
                  width: '100%',
                  maxWidth: '480px',
                  margin: '18px auto 0',
                  padding: '22px',
                  borderRadius: '22px',
                  background: '#fff',
                  color: '#320E3B',
                  boxSizing: 'border-box',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                    marginBottom: '16px',
                  }}
                >
                  <div>
                    <h2 style={{ margin: 0 }}>Send to...</h2>
                    <p style={{ margin: '5px 0 0', opacity: 0.65 }}>
                      Choose who gets your Twist.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowRecipients(false)}
                    disabled={sendingTwist}
                    aria-label="Tillbaka"
                    style={{
                      border: 0,
                      borderRadius: '50%',
                      width: '38px',
                      height: '38px',
                      cursor: 'pointer',
                      background: '#F3EAF5',
                      color: '#320E3B',
                      fontSize: '22px',
                    }}
                  >
                    ×
                  </button>
                </div>

                {loadingContacts ? (
                  <p>Laddar dina kontakter...</p>
                ) : recipientOptions.length === 0 ? (
                  <p>
                    Du har inga accepterade kontakter eller grupper ännu.
                    Lägg till personer eller gå med i en grupp innan du skickar ett Twist.
                  </p>
                ) : (
                  <>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: '8px',
                        maxHeight: '260px',
                        overflowY: 'auto',
                      }}
                    >
                      {recipientOptions.map((option) => {
                        const isGroup = option.type === 'group'
                        const contact = option.contact
                        const conversation = option.conversation
                        const selected = isGroup
                          ? selectedGroupIds.includes(option.id)
                          : selectedRecipientIds.includes(option.id)
                        const username = contact?.contactUsername || 'Okänd användare'
                        const name = isGroup
                          ? conversation.name || 'Namnlös grupp'
                          : `@${username}`

                        return (
                          <label
                            key={`${option.type}-${option.id}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              minWidth: 0,
                              boxSizing: 'border-box',
                              padding: '10px',
                              borderRadius: '14px',
                              background: selected ? '#F3EAF5' : '#FAF7FB',
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => isGroup
                                ? toggleGroupRecipient(option.id)
                                : toggleRecipient(option.id)}
                              disabled={sendingTwist}
                              style={{
                                width: '18px',
                                height: '18px',
                                flexShrink: 0,
                                accentColor: '#8C52FF',
                              }}
                            />
                            {isGroup ? (
                              <GroupAvatar
                                members={conversation.members}
                                memberCount={conversation.memberCount}
                                name={conversation.name}
                                size={32}
                                className="twist-recipient-group-icon"
                              />
                            ) : (
                              <ProfileAvatar
                                profile={contact.profile}
                                userId={contact.contactUserId}
                                name={username}
                                size={32}
                                className="recipient-profile-avatar"
                              />
                            )}
                            <span style={{ minWidth: 0, overflow: 'hidden' }}>
                              <strong
                                style={{
                                  display: 'block',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {isGroup
                                  ? name
                                  : (
                                    <>
                                      @
                                      <ProfileUsername
                                        profile={contact.profile}
                                        name={username}
                                      />
                                    </>
                                  )}
                              </strong>
                              <small style={{ opacity: 0.65 }}>
                                {isGroup
                                  ? `Grupp · ${conversation.memberCount} medlemmar`
                                  : 'Person'}
                              </small>
                            </span>
                          </label>
                        )
                      })}
                    </div>

                    <p
                      style={{
                        margin: '14px 0',
                        fontSize: '13px',
                        opacity: 0.65,
                      }}
                    >
                      {selectedRecipientIds.length + selectedGroupIds.length} valda
                    </p>

                    <button
                      type="button"
                      className="capture-send-button"
                      onClick={sendTwist}
                      disabled={
                        (selectedRecipientIds.length === 0 && selectedGroupIds.length === 0) ||
                        sendingTwist
                      }
                      style={{
                        width: '100%',
                        opacity:
                          (selectedRecipientIds.length === 0 && selectedGroupIds.length === 0) ||
                          sendingTwist
                            ? 0.55
                            : 1,
                      }}
                    >
                      {sendingTwist
                        ? 'Sending Twist...'
                        : `Send Twist${selectedRecipientIds.length + selectedGroupIds.length > 0
                          ? ` to ${selectedRecipientIds.length + selectedGroupIds.length}`
                            : ''
                          }`}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* KAMERAN */}
        {cameraState !== 'preview' && (
          <>
            <div
              className={`camera-frame filter-${filter}`}
              onClick={filter === 'time-warp' ? handleTimeWarpClick : undefined}
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="camera-source-video"
              />

              {cameraState === 'live' ? (
                <>
                  <canvas
                    ref={canvasRef}
                    className="camera-canvas"
                    style={{
                      display: ['glam', 'nolips', 'big-nose', 'sad'].includes(filter) ? 'none' : 'block',
                    }}
                  />

                  <canvas
                    ref={makeupCanvasRef}
                    className="camera-canvas makeup-canvas"
                    style={{
                      display: ['glam', 'nolips', 'big-nose', 'sad'].includes(filter) ? 'block' : 'none',
                    }}
                  />

                  <span className="live-label">
                    <span />
                    LIVE
                  </span>

                  {filter === 'time-warp' && (
                    <>
                      <style>
                        {`
                          @keyframes timeWarpHintFade {
                            0% {
                              opacity: 0;
                              transform: translate(-50%, -44%);
                            }
                            15% {
                              opacity: 1;
                              transform: translate(-50%, -50%);
                            }
                            65% {
                              opacity: 1;
                              transform: translate(-50%, -50%);
                            }
                            100% {
                              opacity: 0;
                              transform: translate(-50%, -50%);
                            }
                          }
                        `}
                      </style>
                  
                      <div
                        key="time-warp-hint"
                        style={{
                          position: 'absolute',
                          zIndex: 6,
                          top: '50%',
                          left: '50%',
                          width: 'max-content',
                          maxWidth: '85%',
                          padding: '12px 18px',
                          borderRadius: '12px',
                          background: 'rgba(50, 14, 59, 0.78)',
                          color: '#FFFFFF',
                          fontSize: 'clamp(12px, 2.5vw, 17px)',
                          fontWeight: 800,
                          letterSpacing: '1.2px',
                          textAlign: 'center',
                          pointerEvents: 'none',
                          animation: 'timeWarpHintFade 1.5s ease forwards',
                        }}
                      >
                        KLICKA FÖR ATT BYTA RIKTNING
                      </div>
                    </>
                  )}

                  {filter === 'emoji' && (
                    <button
                      type="button"
                      aria-label={`Byt ansiktsemoji. Nuvarande emoji: ${selectedEmoji}`}
                      title="Tryck för att byta emoji"
                      disabled={isRecording}
                      onPointerDown={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                      }}
                      onClick={cycleFaceEmoji}
                      style={{
                        position: 'absolute',
                        zIndex: 5,
                        top: '16px',
                        right: '16px',
                        width: '58px',
                        height: '58px',
                        display: 'grid',
                        placeItems: 'center',
                        border: '2px solid rgba(255,255,255,0.85)',
                        borderRadius: '50%',
                        background: 'rgba(50,14,59,0.78)',
                        color: '#fff',
                        fontSize: '30px',
                        lineHeight: 1,
                        cursor: isRecording ? 'default' : 'pointer',
                        boxShadow: '0 3px 14px rgba(0,0,0,0.22)',
                        touchAction: 'manipulation',
                      }}
                    >
                      {selectedEmoji}
                    </button>
                  )}

                  {isRecording && (
                    <div className="recording-indicator">
                      <span />
                      REC

                      <div className="recording-progress">
                        <span
                          style={{
                            width: `${recordingProgress}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {puzzleCountdown !== null && (
                    <div className="puzzle-countdown" role="status" aria-live="assertive">
                      <span>Gör dig redo!</span>
                      <strong>{puzzleCountdown}</strong>
                    </div>
                  )}

                  {puzzleTiles && puzzleImageUrl && (
                    <div className="puzzle-overlay">
                      <p className="puzzle-instructions">
                        Dra rutorna tills bilden blir hel
                      </p>
                      <div
                        ref={puzzleBoardRef}
                        className="puzzle-board"
                        role="group"
                        aria-label="Pussel med nio rutor"
                        onPointerMove={handlePuzzlePointerMove}
                        onPointerUp={handlePuzzlePointerUp}
                        onPointerCancel={handlePuzzlePointerCancel}
                      >
                        {puzzleTiles.map((tile, index) => (
                          <button
                            key={index}
                            type="button"
                            className={`puzzle-tile${
                              draggedPuzzleTile === index ? ' is-dragged' : ''
                            }${
                              hoveredPuzzleTile === index ? ' is-hovered' : ''
                            }${
                              selectedPuzzleTile === index ? ' is-selected' : ''
                            }`}
                            style={{
                              backgroundImage: `url("${puzzleImageUrl}")`,
                              backgroundPosition: `${
                                (tile % PUZZLE_GRID_SIZE) * 50
                              }% ${
                                Math.floor(tile / PUZZLE_GRID_SIZE) * 50
                              }%`,
                            }}
                            aria-label={`Pusselruta ${index + 1}, bilddel ${
                              tile + 1
                            }`}
                            onPointerDown={(event) =>
                              handlePuzzlePointerDown(event, index)
                            }
                            onClick={(event) =>
                              handlePuzzleTileClick(event, index)
                            }
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <button
                  className="camera-start-area"
                  onClick={startCamera}
                  disabled={cameraState === 'loading'}
                  aria-label="Starta kameran"
                >
                  <span className="camera-start-circle">
                    {cameraState === 'loading' ? '…' : '📷'}
                  </span>

                  <span className="camera-start-text">
                    {cameraState === 'loading'
                      ? 'Startar kameran…'
                      : cameraState === 'error'
                        ? 'Försök starta kameran igen'
                        : 'Tryck för att öppna kameran'}
                  </span>
                </button>
              )}

              <span className="camera-corner corner-tl" />
              <span className="camera-corner corner-tr" />
              <span className="camera-corner corner-bl" />
              <span className="camera-corner corner-br" />
            </div>

            <div className="camera-controls">
              <div className="filter-carousel-window">
                <div
                  className="filter-carousel"
                  style={{
                    transform: `translateX(calc(50% - ${selectedFilterIndex * 64}px - 27px))`,
                  }}
                >
                  {visibleFilters.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`filter-option ${
                        filter === item.id ? 'selected' : ''
                      } ${filter === item.id && isRecording ? 'recording' : ''}`}
                      onPointerDown={(event) =>
                        handleFilterPointerDown(event, item)
                      }
                      onPointerUp={handleShutterPointerUp}
                      onPointerLeave={handleShutterPointerCancel}
                      onPointerCancel={handleShutterPointerCancel}
                      onClick={() => handleFilterClick(item)}
                      aria-label={filter === item.id
                        ? `Ta foto med ${item.label}; håll in för video`
                        : `Välj ${item.label}`}
                      aria-pressed={filter === item.id}
                      title={item.label}
                      disabled={
                        cameraState !== 'live' ||
                        (isRecording && !pointerDownRef.current)
                      }
                    >
                      {item.symbol && <span>{item.symbol}</span>}

                      {item.isNew && (
                        <span className="new-badge">NY</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {!['glam', 'nolips', 'big-nose', 'sad'].includes(filter) && cameraState === 'live' && (
              <p className="selected-filter-label">
                {CAMERA_FILTERS.find((item) => item.id === filter)?.label}
              </p>
            )}
          </>
        )}

        {errorMessage && (
          <p className="camera-error" role="alert">
            {errorMessage}
          </p>
        )}

        {captureNotice && (
          <p className="camera-notice" role="status">
            {captureNotice}
          </p>
        )}

        {cameraState === 'live' && (
          <button
            className="camera-close-button"
            onClick={stopCamera}
          >
            Stäng kameran
          </button>
        )}
      </div>
    </section>
  )
}
