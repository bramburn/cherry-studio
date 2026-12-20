#!/usr/bin/env node
/**
 * Regenerate every app-icon variation for the fork from one source image.
 *
 * Source of truth: scripts/app-icon-source.png (1024x1024, transparent squircle corners).
 * To rebrand the art, replace that file and run: `node scripts/generate-app-icons.mjs`
 * Optionally pass a different source: `node scripts/generate-app-icons.mjs path/to/icon.png`.
 *
 * Outputs:
 *  - build/icon.png                  window icon (BrowserWindow / SubWindow, dev + packaged)
 *  - build/logo.png                  build-time logo asset
 *  - build/icons/<n>x<n>.png          linux window/tray sizes (16..1024)
 *  - build/icon.ico                  windows exe/window icon (16..256, PNG-compressed entries)
 *  - build/icon.icns                 macOS icon (32..1024, PNG entries)
 *  - build/tray_icon.png             windows/linux color tray icon (66x66)
 *  - build/tray_icon_light.png       macOS menu-bar silhouette (white, dark menu bars)
 *  - build/tray_icon_dark.png        macOS menu-bar silhouette (black, light menu bars)
 *  - src/renderer/assets/images/logo.png  renderer logo (splash, about, help, toolbar)
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceArg = process.argv[2]
const sourcePath = sourceArg
  ? isAbsolute(sourceArg)
    ? sourceArg
    : resolve(process.cwd(), sourceArg)
  : join(root, 'scripts', 'app-icon-source.png')

const out = (relative) => join(root, relative)
const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024]
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
/** OSType -> pixel size; PNG payloads, mirroring the sizes the upstream icon ships. */
const ICNS_ENTRIES = [
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 128],
  ['ic14', 512],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024]
]
const TRAY_SIZE = 66

function pngAt(size) {
  return sharp(sourcePath).resize(size, size, { kernel: 'lanczos3' }).png({ compressionLevel: 9 }).toBuffer()
}

/** Windows .ico container: 6-byte header, 16-byte directory entries, then PNG payloads. */
function buildIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  let offset = 6 + 16 * entries.length
  const directories = entries.map(({ size, png }) => {
    const dir = Buffer.alloc(16)
    dir.writeUInt8(size >= 256 ? 0 : size, 0)
    dir.writeUInt8(size >= 256 ? 0 : size, 1)
    dir.writeUInt8(0, 2)
    dir.writeUInt8(0, 3)
    dir.writeUInt16LE(1, 4)
    dir.writeUInt16LE(32, 6)
    dir.writeUInt32LE(png.length, 8)
    dir.writeUInt32LE(offset, 12)
    offset += png.length
    return dir
  })
  return Buffer.concat([header, ...directories, ...entries.map((entry) => entry.png)])
}

/** macOS .icns container: 'icns' header + per-size chunks ('type' + length + PNG). */
function buildIcns(entries) {
  const chunks = entries.map(({ type, png }) => {
    const chunk = Buffer.alloc(8)
    chunk.write(type, 0, 4, 'ascii')
    chunk.writeUInt32BE(8 + png.length, 4)
    return Buffer.concat([chunk, png])
  })
  const head = Buffer.alloc(8)
  head.write('icns', 0, 4, 'ascii')
  head.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4)
  return Buffer.concat([head, ...chunks])
}

function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * Monochrome mark silhouette for the macOS template tray: the source is a bright
 * purple mark on a near-black squircle, so saturation + luminance separate the
 * mark from the background better than the alpha channel (which is just the square).
 */
async function buildSilhouette(color) {
  const { data, info } = await sharp(sourcePath).raw().toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const offset = i * channels
    const r = data[offset]
    const g = data[offset + 1]
    const b = data[offset + 2]
    const a = channels === 4 ? data[offset + 3] : 255
    const saturation = Math.max(r, g, b) - Math.min(r, g, b)
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b
    const coverage = Math.min(1, smoothstep(12, 30, saturation) + smoothstep(52, 85, luminance))
    const alpha = Math.round(a * smoothstep(0.22, 0.6, coverage))
    const target = i * 4
    rgba[target] = color[0]
    rgba[target + 1] = color[1]
    rgba[target + 2] = color[2]
    rgba[target + 3] = alpha
  }
  return sharp(rgba, { raw: { width, height, channels: 4 } })
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .resize(TRAY_SIZE, TRAY_SIZE, { fit: 'inside', kernel: 'lanczos3' })
    .png({ compressionLevel: 9 })
    .toBuffer()
}

async function main() {
  const writes = []

  // Full-color square variants (1024).
  const full = await pngAt(1024)
  for (const target of ['build/icon.png', 'build/logo.png', 'src/renderer/assets/images/logo.png']) {
    writes.push([target, full])
  }

  // Linux window icon sizes.
  for (const size of LINUX_SIZES) {
    writes.push([`build/icons/${size}x${size}.png`, await pngAt(size)])
  }

  // Windows exe icon.
  const icoEntries = []
  for (const size of ICO_SIZES) {
    icoEntries.push({ size, png: await pngAt(size) })
  }
  writes.push(['build/icon.ico', buildIco(icoEntries)])

  // macOS icon.
  const icnsEntries = []
  for (const [type, size] of ICNS_ENTRIES) {
    icnsEntries.push({ type, png: await pngAt(size) })
  }
  writes.push(['build/icon.icns', buildIcns(icnsEntries)])

  // Tray icons: color squircle for windows/linux, mark silhouettes for the macOS menu bar.
  writes.push(['build/tray_icon.png', await pngAt(TRAY_SIZE)])
  writes.push(['build/tray_icon_light.png', await buildSilhouette([255, 255, 255])])
  writes.push(['build/tray_icon_dark.png', await buildSilhouette([28, 28, 30])])

  for (const [target, buffer] of writes) {
    const path = out(target)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, buffer)
    console.log(`wrote ${target} (${buffer.length} bytes)`)
  }
  console.log(`source: ${sourcePath}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
