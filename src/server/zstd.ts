import { createZstdDecompress, constants } from 'node:zlib'
import { Readable } from 'node:stream'

// Node 24 can return only the first frame of concatenated Zstandard data.
// Split at real block boundaries (RFC 8878 §3.1), never by searching for
// magic bytes in the compressed payload. Keep an incomplete tail detectable.
export async function* decodeFrames(input: AsyncIterable<Buffer>) {
  const cursor = input[Symbol.asyncIterator]()
  let pending: Buffer = Buffer.alloc(0)
  async function take(n: number, allowEnd = false): Promise<Buffer> {
    if (!n) return Buffer.alloc(0)
    const parts: Buffer[] = []
    while (n > 0) {
      if (!pending.length) {
        const next = await cursor.next()
        if (next.done) {
          if (allowEnd && !parts.length) return Buffer.alloc(0)
          throw Error('Incomplete Zstandard frame')
        }
        pending = next.value
      }
      const bytes = pending.subarray(0, n)
      parts.push(bytes)
      n -= bytes.length
      pending = pending.subarray(bytes.length)
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts)
  }
  async function* frame(magic: Buffer) {
    const descriptor = await take(1)
    const flags = descriptor[0]
    const single = Boolean(flags & 32)
    const dictBytes = [0, 1, 2, 4][flags & 3]
    const sizeBytes = [single ? 1 : 0, 2, 4, 8][flags >>> 6]
    const header = await take((single ? 0 : 1) + dictBytes + sizeBytes)
    yield Buffer.concat([magic, descriptor, header])
    for (;;) {
      const block = await take(3)
      const word = block.readUIntLE(0, 3)
      const type = (word >> 1) & 3
      const length = type === 1 ? 1 : word >>> 3
      if (type === 3 || length > 131072) throw Error('Invalid Zstandard block')
      yield block
      if (length) yield await take(length)
      if (word & 1) break
    }
    if (flags & 4) yield await take(4)
  }
  for (let count = 0; ; count++) {
    const magic = await take(4, true)
    if (!magic.length) return
    if (count >= 100000) throw Error('Too many Zstandard frames')
    const code = magic.readUInt32LE()
    // Skippable frames include seek tables. They contribute no JSONL bytes.
    if (code >>> 4 === 0x184d2a5) {
      let size = (await take(4)).readUInt32LE()
      while (size > 0) size -= (await take(Math.min(size, 65536))).length
      continue
    }
    if (code !== 0xfd2fb528) throw Error('Invalid Zstandard header')
    const source = Readable.from(frame(magic), { objectMode: false })
    const decoder = createZstdDecompress({ params: { [constants.ZSTD_d_windowLogMax]: 27 } })
    source.on('error', (e) => decoder.destroy(e))
    try {
      for await (const chunk of source.pipe(decoder)) yield chunk as Buffer
    } finally {
      source.destroy()
      decoder.destroy()
    }
  }
}
