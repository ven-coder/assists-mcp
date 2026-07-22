/**
 * PNG 矩形裁剪（pngjs）
 */

import { PNG } from 'pngjs'
import { readPngSize } from './png-size.js'

export type CropRect = {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 将矩形 clamp 到图像范围内；无有效区域时返回 null
 */
export function clampCropRect(
  rect: CropRect,
  imageWidth: number,
  imageHeight: number,
): CropRect | null {
  let x = Math.floor(rect.x)
  let y = Math.floor(rect.y)
  let width = Math.ceil(rect.width)
  let height = Math.ceil(rect.height)

  if (width <= 0 || height <= 0) return null

  if (x < 0) {
    width += x
    x = 0
  }
  if (y < 0) {
    height += y
    y = 0
  }

  if (x >= imageWidth || y >= imageHeight) return null

  width = Math.min(width, imageWidth - x)
  height = Math.min(height, imageHeight - y)

  if (width <= 0 || height <= 0) return null
  return { x, y, width, height }
}

/**
 * 按矩形裁剪 PNG，返回新的 PNG 字节
 */
export function cropPng(
  pngBytes: Uint8Array,
  rect: CropRect,
): { png: Uint8Array; crop: CropRect } {
  const size = readPngSize(pngBytes)
  const clamped = clampCropRect(rect, size.width, size.height)
  if (!clamped) {
    throw new Error(
      `Invalid crop rect ${rect.width}x${rect.height} at (${rect.x},${rect.y}) ` +
        `for image ${size.width}x${size.height}`,
    )
  }

  const src = PNG.sync.read(Buffer.from(pngBytes))
  const dst = new PNG({ width: clamped.width, height: clamped.height })

  for (let row = 0; row < clamped.height; row++) {
    for (let col = 0; col < clamped.width; col++) {
      const sx = clamped.x + col
      const sy = clamped.y + row
      const srcIdx = (src.width * sy + sx) << 2
      const dstIdx = (dst.width * row + col) << 2
      dst.data[dstIdx] = src.data[srcIdx]!
      dst.data[dstIdx + 1] = src.data[srcIdx + 1]!
      dst.data[dstIdx + 2] = src.data[srcIdx + 2]!
      dst.data[dstIdx + 3] = src.data[srcIdx + 3]!
    }
  }

  const out = PNG.sync.write(dst)
  return { png: new Uint8Array(out), crop: clamped }
}
