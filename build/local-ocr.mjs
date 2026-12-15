import { spawn } from 'node:child_process'
import { HttpError, errorResponse, json, readBody, requireSameOrigin } from '../netlify/functions/_shared/http.mjs'

const IMAGE_LIMIT = 4 * 1024 * 1024
const OUTPUT_LIMIT = 128 * 1024
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const tag = (buffer, start) => buffer.toString('latin1', start, start + 4)

function jpegSize(data) {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return
  for (let offset = 2; offset + 3 < data.length;) {
    if (data[offset++] !== 0xff) return
    while (data[offset] === 0xff) offset++
    const marker = data[offset++]
    if (offset + 2 > data.length || marker === 0xda || marker === 0xd9) return
    const size = data.readUInt16BE(offset)
    if (size < 2 || offset + size > data.length) return
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (size >= 8) return [data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3)]
      return
    }
    offset += size
  }
}

function webpSize(data) {
  if (data.length < 20 || tag(data, 0) !== 'RIFF' || tag(data, 8) !== 'WEBP'
    || data.readUInt32LE(4) !== data.length - 8) return
  let canvas, size
  for (let offset = 12; offset + 8 <= data.length;) {
    const type = tag(data, offset), length = data.readUInt32LE(offset + 4)
    const start = offset + 8, end = start + length + (length % 2)
    if (end > data.length) return
    if (type === 'VP8X') {
      if (offset !== 12 || length !== 10 || (data[start] & 2)) return
      canvas = [1 + data.readUIntLE(start + 4, 3), 1 + data.readUIntLE(start + 7, 3)]
    } else if (type === 'VP8 ' && length >= 10 && !(data[start] & 1)
      && data.readUIntBE(start + 3, 3) === 0x9d012a && !size) {
      size = [data.readUInt16LE(start + 6) & 0x3fff, data.readUInt16LE(start + 8) & 0x3fff]
    } else if (type === 'VP8L' && length >= 5 && data[start] === 0x2f && !size) {
      const bits = data.readUInt32LE(start + 1)
      size = [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)]
    } else if (!['ICCP', 'ALPH', 'EXIF', 'XMP '].includes(type)) return
    if (end === data.length) return size && (!canvas || canvas.every((n, i) => n === size[i])) ? size : undefined
    offset = end
  }
}

function imageSize(type, data) {
  if (type === 'image/png' && data.length >= 33 && data.subarray(0, 8).equals(PNG_MAGIC)
    && data.readUInt32BE(8) === 13 && tag(data, 12) === 'IHDR') {
    return [data.readUInt32BE(16), data.readUInt32BE(20)]
  }
  if (type === 'image/jpeg') return jpegSize(data)
  if (type === 'image/webp') return webpSize(data)
}

function recognize(bytes, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn('tesseract', ['stdin', 'stdout', '--psm', '6'], {
      shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, OMP_THREAD_LIMIT: '1' },
    })
    const chunks = []
    let outputLength = 0, failure
    const abort = error => {
      failure ??= error
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => abort(new HttpError(504, 'OCR timed out')), timeout)
    child.on('error', () => { failure ??= new HttpError(503, 'Local tesseract is unavailable') })
    child.stdout.on('data', chunk => {
      outputLength += chunk.length
      if (outputLength > OUTPUT_LIMIT) abort(new HttpError(422, 'OCR output is too large'))
      else chunks.push(chunk)
    })
    child.stdin.on('error', () => {})
    child.on('close', (status) => {
      clearTimeout(timer)
      if (failure) return reject(failure)
      if (status !== 0) return reject(new HttpError(422, 'Image could not be read by tesseract'))
      resolve(Buffer.concat(chunks).toString('utf8').trim())
    })
    child.stdin.end(bytes)
  })
}

export function localOCR({ timeout = 8_000 } = {}) {
  let busy = false
  return async request => {
    try {
      if (request.method !== 'POST') return json(405, { error: 'Method not allowed' }, { allow: 'POST' })
      requireSameOrigin(request)
      if (new URL(request.url).search) throw new HttpError(400, 'Unexpected query parameters')
      const type = request.headers.get('content-type')?.toLowerCase()
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) throw new HttpError(415, 'Expected PNG, JPEG or WebP')
      if (busy) throw new HttpError(429, 'Local OCR is busy')
      busy = true
      try {
        const bytes = await readBody(request, IMAGE_LIMIT, 3_000)
        const size = imageSize(type, bytes)
        if (!size) throw new HttpError(415, 'Image content does not match the supported format')
        if (size.some(n => n < 1 || n > 6000) || size[0] * size[1] > 12_000_000) throw new HttpError(413, 'Image dimensions are too large')
        return json(200, { text: await recognize(bytes, timeout) })
      } finally {
        busy = false
      }
    } catch (error) {
      return errorResponse(error)
    }
  }
}
