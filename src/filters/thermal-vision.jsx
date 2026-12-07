const THERMAL_STOPS = [
  [0, [5, 12, 49]],
  [0.2, [20, 35, 136]],
  [0.42, [105, 34, 157]],
  [0.62, [194, 36, 102]],
  [0.8, [245, 48, 34]],
  [0.92, [255, 137, 27]],
  [1, [255, 249, 57]],
]

function createThermalPalette() {
  const palette = new Uint8Array(256 * 3)

  for (let value = 0; value < 256; value++) {
    const intensity = value / 255
    const stopIndex = THERMAL_STOPS.findIndex(
      ([position]) => position >= intensity
    )
    const nextStopIndex = Math.max(1, stopIndex)
    const [startPosition, startColor] = THERMAL_STOPS[nextStopIndex - 1]
    const [endPosition, endColor] = THERMAL_STOPS[nextStopIndex]
    const amount = (intensity - startPosition) / (endPosition - startPosition)

    for (let channel = 0; channel < 3; channel++) {
      palette[value * 3 + channel] = Math.round(
        startColor[channel] +
        (endColor[channel] - startColor[channel]) * amount
      )
    }
  }

  return palette
}

const THERMAL_PALETTE = createThermalPalette()

let outputImage = null

export function drawThermalVision(source, context) {
  if (!source || !context) return

  const { width, height } = source
  if (!width || !height) return

  const sourceContext = source.getContext('2d', {
    willReadFrequently: true,
  })
  if (!sourceContext) return

  const input = sourceContext.getImageData(0, 0, width, height).data

  if (
    !outputImage ||
    outputImage.width !== width ||
    outputImage.height !== height
  ) {
    outputImage = context.createImageData(width, height)
  }

  const output = outputImage.data

  for (let index = 0; index < input.length; index += 4) {
    const luminance = Math.round(
      0.299 * input[index] +
      0.587 * input[index + 1] +
      0.114 * input[index + 2]
    )
    const paletteIndex = luminance * 3

    output[index] = THERMAL_PALETTE[paletteIndex]
    output[index + 1] = THERMAL_PALETTE[paletteIndex + 1]
    output[index + 2] = THERMAL_PALETTE[paletteIndex + 2]
    output[index + 3] = input[index + 3]
  }

  context.putImageData(outputImage, 0, 0)
}
