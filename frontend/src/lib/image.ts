// Screenshots and layout photos for Amazon Nova: read, show a thumbnail, keep them small.

const MAX_BYTES = 1.5 * 1024 * 1024
const MAX_SIDE = 1400
export interface Shot { url: string; format: string; data: string; name: string; kb: number; w: number; h: number; resized: boolean }

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((ok, bad) => {
    const img = new Image()
    img.onload = () => ok(img)
    img.onerror = () => bad(new Error("That file doesn't look like an image."))
    img.src = url
  })
}

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((ok, bad) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result))
    r.onerror = () => bad(new Error("Couldn't read that file."))
    r.readAsDataURL(blob)
  })
}

/** Keep screenshots small for the API: big ones become a ≤1400 px JPEG. */
export async function prepareShot(blob: Blob, name: string, formats = ['png', 'jpeg', 'webp', 'gif']): Promise<Shot> {
  if (!blob.type.startsWith('image/')) throw new Error('Please drop an image (PNG, JPEG or WebP screenshot).')
  const src = URL.createObjectURL(blob)
  try {
    const img = await loadImage(src)
    const w = img.naturalWidth, h = img.naturalHeight
    let format = blob.type.split('/')[1].replace('jpg', 'jpeg')
    let dataUrl: string
    const resize = blob.size > MAX_BYTES || Math.max(w, h) > 2 * MAX_SIDE || !formats.includes(format)
    if (resize) {
      const k = Math.min(1, MAX_SIDE / Math.max(w, h))
      const c = document.createElement('canvas')
      c.width = Math.round(w * k); c.height = Math.round(h * k)
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      dataUrl = c.toDataURL('image/jpeg', 0.85)
      format = 'jpeg'
    } else {
      dataUrl = await readDataUrl(blob)
    }
    const data = dataUrl.slice(dataUrl.indexOf(',') + 1)
    return { url: dataUrl, format, data, name, kb: Math.round((data.length * 3) / 4 / 1024), w, h, resized: resize }
  } finally {
    URL.revokeObjectURL(src)
  }
}

/** Fetch a bundled sample image (e.g. the demo screenshot) and prepare it like an upload. */
export async function sampleShot(path: string, name: string, formats?: string[]): Promise<Shot> {
  const res = await fetch(`${import.meta.env.BASE_URL || './'}${path}`)
  if (!res.ok) throw new Error("Couldn't load the sample image.")
  return prepareShot(await res.blob(), name, formats)
}
