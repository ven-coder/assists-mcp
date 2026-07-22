/**
 * 从 PNG 二进制解析 IHDR 宽高（无需完整解码）
 */

export type PngSize = {
  width: number
  height: number
}

/**
 * 解析 PNG IHDR：签名(8) + IHDR 长度(4) + "IHDR"(4) + width(4) + height(4)
 */
export function readPngSize(buffer: ArrayBuffer | Uint8Array): PngSize {
  const bytes =
    buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)

  if (bytes.length < 24) {
    throw new Error('PNG data too short to read IHDR')
  }

  // PNG signature
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== sig[i]) {
      throw new Error('Invalid PNG signature')
    }
  }

  // chunk type at offset 12 must be "IHDR"
  const type = String.fromCharCode(
    bytes[12]!,
    bytes[13]!,
    bytes[14]!,
    bytes[15]!,
  )
  if (type !== 'IHDR') {
    throw new Error(`Expected IHDR chunk, got "${type}"`)
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)

  if (width === 0 || height === 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`)
  }

  return { width, height }
}
