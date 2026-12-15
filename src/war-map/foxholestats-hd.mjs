// drawLeaflet.php's `hd` (imm) layer: CRS.Simple square tiles around a vertically centered 10242 × 6216 frame.
// The current atlas lays out the same cells (1024 × 888 source pixels each), not the extra 2 px east pad.
const tileFrame = 10242
const paddingY = 2013
const maxZoom = 6
const origin = 'https://foxholestats.com/tiles/worldmap_imm.jpg-tiles'
export function hdTiles({ width, height, hexWidth, hexHeight }, view, pixelsPerUnit, density = 1) {
  if (!view || !(pixelsPerUnit > 0) || !(hexWidth > 0) || !(hexHeight > 0)) return []
  const scaleX = 1024 / hexWidth, scaleY = 888 / hexHeight
  const [x,y,w,h] = view
  const z = Math.max(1, Math.min(maxZoom, Math.ceil(Math.log2(pixelsPerUnit * tileFrame / scaleX * density / 256))))
  const count = 2 ** z, span = tileFrame / count
  const start = px => Math.max(0, Math.floor(px / span))
  const end = px => Math.min(count, Math.ceil(px / span))
  const left = start(Math.max(0, x) * scaleX), right = end(Math.min(width, x + w) * scaleX)
  const top = start(paddingY + Math.max(0, y) * scaleY), bottom = end(paddingY + Math.min(height, y + h) * scaleY)
  const tiles = []
  for (let ty = top; ty < bottom; ty++) for (let tx = left; tx < right; tx++) {
    const id = `${z}_${tx}_${ty}`
    tiles.push({ id, href: `${origin}/${id}.jpg?v=14`, x: tx * span / scaleX, y: (ty * span - paddingY) / scaleY,
      width: span / scaleX, height: span / scaleY })
  }
  return tiles
}
