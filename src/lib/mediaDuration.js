function readVint(bytes, offset, includeMarker) {
  const firstByte = bytes[offset]
  if (firstByte === undefined || firstByte === 0) return null

  let marker = 0x80
  let length = 1
  while (!(firstByte & marker)) {
    marker >>= 1
    length += 1
  }
  if (length > 8 || offset + length > bytes.length) return null

  let value = BigInt(includeMarker ? firstByte : firstByte & (marker - 1))
  for (let index = 1; index < length; index += 1) {
    value = (value << 8n) | BigInt(bytes[offset + index])
  }

  const unknownValue = (1n << BigInt(7 * length)) - 1n
  return {
    value,
    length,
    unknown: !includeMarker && value === unknownValue,
  }
}

function readEbmlElement(bytes, offset, parentEnd) {
  const id = readVint(bytes, offset, true)
  if (!id) return null
  const size = readVint(bytes, offset + id.length, false)
  if (!size) return null

  const dataStart = offset + id.length + size.length
  const dataLength = size.unknown
    ? parentEnd - dataStart
    : Number(size.value)
  const end = dataStart + dataLength
  if (!Number.isSafeInteger(end) || end > parentEnd || end < dataStart) return null

  return { id: Number(id.value), dataStart, end }
}

function findEbmlElement(bytes, start, end, targetId) {
  let offset = start
  while (offset < end) {
    const element = readEbmlElement(bytes, offset, end)
    if (!element) return null
    if (element.id === targetId) return element
    if (element.end <= offset) return null
    offset = element.end
  }
  return null
}

function readUnsigned(bytes, start, end) {
  let value = 0
  for (let offset = start; offset < end; offset += 1) {
    value = value * 256 + bytes[offset]
  }
  return value
}

function readWebmDuration(bytes) {
  const segment = findEbmlElement(bytes, 0, bytes.length, 0x18538067)
  if (!segment) return null
  const info = findEbmlElement(bytes, segment.dataStart, segment.end, 0x1549a966)
  if (!info) return null

  const durationElement = findEbmlElement(
    bytes,
    info.dataStart,
    info.end,
    0x4489
  )
  if (!durationElement) return null

  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset + durationElement.dataStart,
    durationElement.end - durationElement.dataStart
  )
  const duration = view.byteLength === 4
    ? view.getFloat32(0, false)
    : view.byteLength === 8
      ? view.getFloat64(0, false)
      : NaN
  const scaleElement = findEbmlElement(bytes, info.dataStart, info.end, 0x2ad7b1)
  const timecodeScale = scaleElement
    ? readUnsigned(bytes, scaleElement.dataStart, scaleElement.end)
    : 1_000_000
  const seconds = duration * timecodeScale / 1_000_000_000

  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

function readMp4Box(bytes, offset, parentEnd) {
  if (offset + 8 > parentEnd) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, parentEnd - offset)
  const size32 = view.getUint32(0, false)
  if (size32 === 1 && offset + 16 > parentEnd) return null
  const type = String.fromCharCode(
    bytes[offset + 4],
    bytes[offset + 5],
    bytes[offset + 6],
    bytes[offset + 7]
  )
  const headerSize = size32 === 1 ? 16 : 8
  const size = size32 === 1
    ? Number(view.getBigUint64(8, false))
    : size32 === 0
      ? parentEnd - offset
      : size32
  const end = offset + size
  if (!Number.isSafeInteger(end) || size < headerSize || end > parentEnd) return null
  return { type, dataStart: offset + headerSize, end }
}

function findMp4Box(bytes, start, end, type) {
  let offset = start
  while (offset < end) {
    const box = readMp4Box(bytes, offset, end)
    if (!box) return null
    if (box.type === type) return box
    if (box.end <= offset) return null
    offset = box.end
  }
  return null
}

function readMp4Duration(bytes) {
  const moov = findMp4Box(bytes, 0, bytes.length, 'moov')
  if (!moov) return null
  const header = findMp4Box(bytes, moov.dataStart, moov.end, 'mvhd')
  if (!header || header.dataStart + 20 > header.end) return null

  const version = bytes[header.dataStart]
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const timescaleOffset = header.dataStart + (version === 1 ? 20 : 12)
  const durationOffset = timescaleOffset + 4
  if (durationOffset + (version === 1 ? 8 : 4) > header.end) return null

  const timescale = view.getUint32(timescaleOffset, false)
  const duration = version === 1
    ? Number(view.getBigUint64(durationOffset, false))
    : view.getUint32(durationOffset, false)
  const seconds = duration / timescale
  return timescale > 0 && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : null
}

function readVideoElementDuration(blob) {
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

export async function getMediaDuration(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const duration = readWebmDuration(bytes) || readMp4Duration(bytes)
  if (duration) return duration
  return readVideoElementDuration(blob)
}
