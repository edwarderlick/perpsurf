#!/usr/bin/env node
/**
 * Keeps the shipped pack readable on the app's near-black board, and copies
 * marks for tickers that are the same instrument under another symbol.
 *
 * Two passes:
 *   1. visibility — a mark whose visible pixels sit below the readable range is
 *      lightened: a monochrome (black-on-transparent) mark is inverted to white,
 *      a dark coloured mark keeps its hue and is scaled up. The shape, the
 *      lettering and the filename never change.
 *   2. aliases — e.g. `GOLD.png` is a copy of `XAU.png`, `US500S.png` a copy of
 *      `US500.png`, `HOILP.png` a copy of `HOIL.png`. A copy is only made when
 *      the target exists and the source does not, so nothing is overwritten.
 *
 * Usage: node scripts/fix-pack-visibility.mjs [--dry]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const here = path.dirname(fileURLToPath(import.meta.url))
const packDir = path.resolve(here, '..', 'public', 'logos')
const MANIFEST = path.join(packDir, 'manifest.json')
const SIZE = 128
const MIN_LUM = 62
const FLOOR = 45
const dry = process.argv.includes('--dry')

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))

/** a mark that fills the tile (an app-style icon) is readable as it is */
async function isTile(buf) {
  const { data, info } = await sharp(buf).resize(SIZE, SIZE, { fit: 'contain' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const px = (x, y) => data[(y * info.width + x) * 4 + 3]
  const corners = [px(2, 2), px(info.width - 3, 2), px(2, info.height - 3), px(info.width - 3, info.height - 3)]
  return corners.filter((a) => a > 200).length >= 3
}

async function stats(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let vis = 0
  let sum = 0
  let mono = 0
  let monoDark = 0
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (a < 40) continue
    vis += 1
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    const hi = Math.max(data[i], data[i + 1], data[i + 2])
    const lo = Math.min(data[i], data[i + 1], data[i + 2])
    if (hi < 90 && hi - lo < 40) monoDark += 1
    mono += 1
  }
  return { lum: vis ? sum / vis : 0, cover: vis / (info.width * info.height), monoRatio: vis ? monoDark / vis : 0 }
}

async function lighten(file) {
  const img = sharp(file).resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).ensureAlpha()
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true })
  const { monoRatio } = await stats(await sharp(file).resize(SIZE, SIZE, { fit: 'contain' }).png().toBuffer())
  const invert = monoRatio > 0.85
  const out = Buffer.from(data)
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] < 8) continue
    const l = 0.2126 * out[i] + 0.7152 * out[i + 1] + 0.0722 * out[i + 2]
    if (l >= MIN_LUM) continue
    if (invert) {
      out[i] = 255 - out[i]
      out[i + 1] = 255 - out[i + 1]
      out[i + 2] = 255 - out[i + 2]
    } else {
      const k = Math.min(16, (MIN_LUM + 80) / Math.max(10, l))
      out[i] = Math.min(255, Math.round(out[i] * k))
      out[i + 1] = Math.min(255, Math.round(out[i + 1] * k))
      out[i + 2] = Math.min(255, Math.round(out[i + 2] * k))
    }
  }
  return { buf: await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer(), invert }
}

// ---------- 1. visibility ----------
const files = fs.readdirSync(packDir).filter((f) => /\.png$/i.test(f) && !/^(contact_sheet|review_sheet)\./i.test(f))
const fixed = []
const hopeless = []
for (const file of files) {
  const full = path.join(packDir, file)
  const s = await stats(await sharp(full).resize(SIZE, SIZE, { fit: 'contain' }).png().toBuffer())
  if (s.lum >= FLOOR || s.cover === 0) continue
  const ticker = file.slice(0, -4)
  // a filled tile (a dark app icon with a light glyph) is already readable —
  // inverting it would turn the tile white and destroy the mark
  if (await isTile(full)) continue
  // a black wordmark that covers a small part of the tile is still a mark that
  // has to be readable — only a genuinely empty file is left alone
  if (s.cover < 0.005) {
    hopeless.push(ticker)
    continue
  }
  const { buf, invert } = await lighten(full)
  const after = await stats(buf)
  if (after.lum < FLOOR) {
    hopeless.push(ticker)
    continue
  }
  if (!dry) {
    fs.writeFileSync(full, buf)
    const entry = manifest.logos[ticker]
    if (entry) entry.readable = invert ? 'inverted for the dark board' : 'brightened for the dark board'
  }
  fixed.push(`${ticker}(${Math.round(s.lum)}→${Math.round(after.lum)}${invert ? ', inverted' : ''})`)
}

// ---------- 2. aliases ----------
const have = new Set(fs.readdirSync(packDir).filter((f) => /\.(png|svg)$/i.test(f)).map((f) => f.replace(/\.[^.]+$/, '').toUpperCase()))
const has = (t) => have.has(t)
/**
 * Tickers that are the same instrument as a mark the pack already carries —
 * the same contract under another symbol (copper as XCU and COPPER, heating oil
 * as HOIL and HOILP). Only identity, never resemblance.
 */
const EXPLICIT_ALIASES = { XCU: 'COPPER', GASOLP: 'GASOL', HOILP: 'HOIL', GOLD: 'XAU', SILVER: 'XAG' }

const copies = Object.entries(EXPLICIT_ALIASES)
  .filter(([ticker, base]) => !has(ticker) && has(base))
  .map(([ticker, base]) => [ticker, base])
for (const ticker of [...have].sort()) {
  if (copies.some(([t]) => t === ticker)) continue
  if (!/\d$/.test(ticker) && !/[SPX]$/.test(ticker)) continue
  for (const base of [ticker.replace(/S$/, ''), ticker.replace(/P$/, ''), ticker.replace(/X$/, ''), ticker.replace(/USD1$/, '')]) {
    if (base === ticker || base.length < 2) continue
    if (!has(base)) continue
    if (has(ticker)) continue
    copies.push([ticker, base])
    break
  }
}
for (const [ticker, base] of copies) {
  const src = path.join(packDir, `${base}.png`)
  const dst = path.join(packDir, `${ticker}.png`)
  if (!fs.existsSync(src)) continue
  if (!dry) {
    fs.copyFileSync(src, dst)
    manifest.logos[ticker] = { ...(manifest.logos[base] || {}), file: `png/${ticker}.png`, name: ticker, method: `alias:${base}`, bytes: fs.statSync(dst).size }
  }
  have.add(ticker)
}

if (!dry) {
  manifest.count = Object.keys(manifest.logos).length
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n')
}

console.log(`visibility: ${fixed.length} marks made readable on the board`)
if (fixed.length) console.log('  ' + fixed.slice(0, 30).join(' '))
if (hopeless.length) console.log(`  still too faint (left as-is): ${hopeless.slice(0, 20).join(' ')}${hopeless.length > 20 ? ` … +${hopeless.length - 20}` : ''}`)
console.log(`aliases: ${copies.length} copies — ${copies.map(([t, b]) => `${t}=${b}`).join(' ')}`)
