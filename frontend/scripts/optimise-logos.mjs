#!/usr/bin/env node
/**
 * Shrinks the logo pack for the web.
 *
 * The pack ships 256x256 masters; the app renders them between 14px (table
 * rows) and 44px (drawer hero), so 128px still covers a 2x display of the
 * largest use. Transparency is preserved and every file keeps its name, so the
 * resolver and the pack's manifest stay valid. Provenance is untouched: the
 * manifest records the original source URL for every mark.
 *
 * Usage: node scripts/optimise-logos.mjs [--size 128]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const here = path.dirname(fileURLToPath(import.meta.url))
const dir = path.resolve(here, '..', 'public', 'logos')
const arg = process.argv.indexOf('--size')
const size = arg > -1 ? Number(process.argv[arg + 1]) : 128

const files = fs.readdirSync(dir).filter((f) => /\.png$/i.test(f))
let before = 0
let after = 0
let resized = 0
let skipped = 0

for (const file of files) {
  const full = path.join(dir, file)
  const src = fs.statSync(full).size
  before += src
  try {
    const img = sharp(full, { failOn: 'none' })
    const meta = await img.metadata()
    if (!meta.width || !meta.height || Math.max(meta.width, meta.height) <= size) {
      after += src
      skipped += 1
      continue
    }
    const out = await img
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, withoutEnlargement: true })
      // truecolour, not palette: quantising a mark with a gradient bands it,
      // and the whole pack still lands around 4MB
      .png({ compressionLevel: 9 })
      .toBuffer()
    // only replace when it is genuinely smaller — a re-encode must not grow a file
    if (out.length < src) {
      fs.writeFileSync(full, out)
      after += out.length
      resized += 1
    } else {
      after += src
      skipped += 1
    }
  } catch (err) {
    after += src
    skipped += 1
    console.warn(`  kept ${file} — ${err.message}`)
  }
}

const mb = (n) => (n / 1024 / 1024).toFixed(1)
console.log(
  `logo pack: ${files.length} files, ${resized} resized to ${size}px, ${skipped} kept as-is — ` +
    `${mb(before)}MB → ${mb(after)}MB`
)
