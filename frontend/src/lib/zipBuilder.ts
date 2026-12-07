export interface ZipInputEntry {
  relativePath: string
  data: Uint8Array
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

async function deflateRaw(bytes: Uint8Array): Promise<{ data: Uint8Array; method: number }> {
  if (typeof CompressionStream === 'undefined' || bytes.length < 64) {
    return { data: bytes, method: 0 }
  }
  try {
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const compressedStream = new Blob([copy]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    const compressed = new Uint8Array(await new Response(compressedStream).arrayBuffer())
    if (compressed.length < bytes.length) {
      return { data: compressed, method: 8 }
    }
  } catch {
    return { data: bytes, method: 0 }
  }
  return { data: bytes, method: 0 }
}

/**
 * Package browser-selected files into a compressed .zip File under the target byte budget.
 */
export async function buildZipArchiveFromEntries(
  repoName: string,
  entries: ZipInputEntry[],
  maxZipBytes = 3_800_000,
): Promise<{ file: File; includedCount: number }> {
  const enc = new TextEncoder()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let localOffset = 0
  let includedCount = 0

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.relativePath)
    const crc = crc32(entry.data)
    const { data: compData, method } = await deflateRaw(entry.data)

    const estimatedRecordSize = 30 + nameBytes.length + compData.length + 46 + nameBytes.length + 22
    if (localOffset + estimatedRecordSize > maxZipBytes) {
      if (includedCount > 0) break
      throw new Error('Selected file is too large for serverless upload (limit 3.8 MB compressed).')
    }

    const lfh = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(lfh.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true)
    lv.setUint16(8, method, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, compData.length, true)
    lv.setUint32(22, entry.data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lfh.set(nameBytes, 30)

    const cdh = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(cdh.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, method, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, compData.length, true)
    cv.setUint32(24, entry.data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, localOffset, true)
    cdh.set(nameBytes, 46)

    localParts.push(lfh, compData)
    centralParts.push(cdh)
    localOffset += lfh.length + compData.length
    includedCount += 1
  }

  let cdSize = 0
  for (const part of centralParts) cdSize += part.length

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, includedCount, true)
  ev.setUint16(10, includedCount, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, localOffset, true)

  const blobParts: BlobPart[] = [
    ...localParts.map((u) => new Uint8Array(u)),
    ...centralParts.map((u) => new Uint8Array(u)),
    new Uint8Array(eocd),
  ]
  const safeName = repoName.replace(/[^A-Za-z0-9_.-]/g, '_') || 'uploaded-folder'
  const file = new File(blobParts, `${safeName}.zip`, { type: 'application/zip' })
  return { file, includedCount }
}
