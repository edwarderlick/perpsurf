#!/usr/bin/env node
/**
 * Adds marks to the logo pack.
 *
 * Sources, in order of preference for a brand: the issuer's own icon, then the
 * brand's official file on Wikimedia Commons. Crypto tickers use the verified
 * CoinGecko id. Commodities with no brand at all are drawn in the same
 * medallion style the pack already uses for gold, silver and copper.
 *
 * Every mark is normalised the same way: 128x128, transparent, and readable on
 * the app's near-black board (a dark monochrome mark is lightened, never
 * recoloured, and the shape is never redrawn).
 *
 * Usage: node scripts/fetch-marks.mjs [--only TICKER,TICKER] [--dry]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const here = path.dirname(fileURLToPath(import.meta.url))
const packDir = path.resolve(here, '..', 'public', 'logos')
const MANIFEST = path.join(packDir, 'manifest.json')
const UA = 'PerpSurfLogoPack/1.0 (https://perpsurf.com; contact: ops@perpsurf.com)'
const SIZE = 128
const MIN_LUM = 62 // readable on #121A24

const only = (() => {
  const i = process.argv.indexOf('--only')
  return i > -1 ? new Set(process.argv[i + 1].split(',').map((s) => s.trim().toUpperCase())) : null
})()
const dry = process.argv.includes('--dry')

/** brand → the company's own domain (their icon is the mark they publish) */
const DOMAINS = {
  SONY: 'sony.com',
  KO: 'coca-cola.com',
  XOM: 'exxonmobil.com',
  HD: 'homedepot.com',
  SHELL: 'shell.com',
  NAVER: 'naver.com',
  LGELECTRONICS: 'lg.com',
  SAMSUNGEM: 'samsungelectro-mechanics.com',
  SMIC: 'smics.com',
  SOFI: 'sofi.com',
  GLXY: 'galaxy.com',
  GRAB: 'grab.com',
  EQIX: 'www.equinix.com',
  IBKR: 'interactivebrokers.com',
  GTLB: 'gitlab.com',
  TEAM: 'atlassian.com',
  SPCE: 'virgingalactic.com',
  TQQQ: 'proshares.com',
  IWM: 'www.ishares.com',
  PSNL: 'personalis.com',
  ABSI: 'absci.com',
  CGNX: 'cognex.com',
  TAC: 'transalta.com',
  CHYM: 'chime.com',
  FCEL: 'fuelcellenergy.com',
  ABCL: 'abcellera.com',
  NCLD: 'nucleusradio.com',
}

/**
 * ticker → how to get its mark. `brand` searches Commons for the company's own
 * logo file; `crypto` uses the verified CoinGecko id; `medallion` draws the
 * commodity in the pack's existing style.
 */
const WANT = [
  { t: 'SONY', kind: 'brand', search: 'Sony logo', kw: /sony/i },
  { t: 'KO', kind: 'brand', search: 'Coca-Cola logo', kw: /coca/i },
  { t: 'XOM', kind: 'brand', search: 'ExxonMobil logo', kw: /exxon/i },
  { t: 'HD', kind: 'brand', search: 'Home Depot logo', kw: /home\s*depot/i },
  { t: 'SHELL', kind: 'brand', search: 'Shell logo', kw: /^file:shell/i },
  { t: 'NAVER', kind: 'brand', search: 'Naver logo', kw: /naver/i },
  { t: 'LGELECTRONICS', kind: 'brand', search: 'LG logo', kw: /^file:lg/i },
  { t: 'SAMSUNGEM', kind: 'brand', search: 'Samsung Electro-Mechanics logo', kw: /samsung/i },
  { t: 'SMIC', kind: 'brand', search: 'Semiconductor Manufacturing International logo', kw: /(smic|semiconductor manufacturing)/i },
  { t: 'SOFI', kind: 'brand', search: 'SoFi logo', kw: /sofi/i },
  { t: 'GLXY', kind: 'brand', search: 'Galaxy Digital logo', kw: /galaxy/i },
  { t: 'GRAB', kind: 'brand', search: 'Grab Holdings logo', kw: /grab/i },
  { t: 'EQIX', kind: 'brand', search: 'Equinix logo', kw: /equinix/i },
  { t: 'IBKR', kind: 'brand', search: 'Interactive Brokers logo', kw: /interactive brokers/i },
  { t: 'GTLB', kind: 'brand', search: 'GitLab logo', kw: /gitlab/i },
  { t: 'TEAM', kind: 'brand', search: 'Atlassian logo', kw: /atlassian/i },
  { t: 'SPCE', kind: 'brand', search: 'Virgin Galactic logo', kw: /virgin galactic/i },
  { t: 'TQQQ', kind: 'brand', search: 'ProShares logo', kw: /proshares/i },
  { t: 'IWM', kind: 'brand', search: 'iShares logo', kw: /ishares|blackrock/i },
  { t: 'PSNL', kind: 'brand', search: 'Personalis logo', kw: /personalis/i },
  { t: 'ABSI', kind: 'brand', search: 'Absci logo', kw: /absci/i },
  { t: 'CGNX', kind: 'brand', search: 'Cognex logo', kw: /cognex/i },
  { t: 'TAC', kind: 'brand', search: 'TransAlta logo', kw: /transalta/i },
  { t: 'CHYM', kind: 'brand', search: 'Chime Financial logo', kw: /chime/i },
  { t: 'FCEL', kind: 'brand', search: 'FuelCell Energy logo', kw: /fuelcell/i },
  { t: 'ABCL', kind: 'brand', search: 'AbCellera logo', kw: /abcellera/i },
  { t: 'RARE', kind: 'crypto', id: 'superrare' },
  { t: 'AIA', kind: 'crypto', id: 'aia' },
  { t: 'BSP', kind: 'crypto', id: 'bespincoin' },
  { t: 'DYM', kind: 'crypto', id: 'dymension' },
  { t: 'URANIUM', kind: 'medallion', label: 'URANIUM', from: '#3ee08a', to: '#0f6b4a' },
  { t: 'XOM', kind: 'brand', search: 'ExxonMobil logo', kw: /exxon/i },
  { t: 'EQIX', kind: 'brand', search: 'Equinix logo', kw: /equinix/i },
  { t: 'IBKR', kind: 'brand', search: 'Interactive Brokers logo', kw: /interactive brokers/i },
  { t: 'IWM', kind: 'brand', search: 'iShares logo', kw: /ishares|blackrock/i },
  { t: 'CGNX', kind: 'brand', search: 'Cognex logo', kw: /cognex/i },
  { t: 'ABCL', kind: 'brand', search: 'AbCellera logo', kw: /abcellera/i },
]

const api = (url) => fetch(url, { headers: { 'user-agent': UA, accept: '*/*' } })

/** Commons titles known to be the right mark (tried in order, before a search) */
const FILES = {
  XOM: ['File:XOM square.svg', 'File:Exxon Mobil Logo.svg'],
  EQIX: ['File:Equinix logo (variant).svg', 'File:Equinix logo.png', 'File:Equinix logo.svg'],
  SMIC: ['File:SMIC logo.svg'],
}

async function commonsFile(search, kw) {
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&srnamespace=6&srlimit=12&list=search&srsearch=' +
    encodeURIComponent(search)
  const res = await api(url)
  if (!res.ok) throw new Error(`commons search ${res.status}`)
  const data = await res.json()
  const hits = (data?.query?.search || []).map((h) => h.title)
  const pick =
    hits.find((t) => kw.test(t) && /\.svg$/i.test(t)) ||
    hits.find((t) => kw.test(t) && /\.png$/i.test(t)) ||
    hits.find((t) => /\.svg$/i.test(t)) ||
    hits.find((t) => /\.png$/i.test(t))
  if (!pick) throw new Error('no commons file')
  return pick
}

async function fetchBuffer(url) {
  const res = await api(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

/** issuer sites frequently block a non-browser agent on their icon paths */
async function fetchIcon(url) {
  const res = await fetch(url, {
    headers: {
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8',
    },
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

/** mean luminance and coverage of the pixels a user actually sees */
async function measure(buf) {
  const { data, info } = await sharp(buf).resize(SIZE, SIZE, { fit: 'contain' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let vis = 0
  let sum = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) continue
    vis += 1
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
  }
  return { lum: vis ? sum / vis : 0, cover: vis / (info.width * info.height), pixels: data, info }
}

/** dark monochrome marks are lightened toward white; colour and shape are kept */
async function lighten(buf) {
  const img = sharp(buf).resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).ensureAlpha()
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true })
  const out = Buffer.from(data)
  // a mark that is essentially one dark colour is inverted to white (the shape
  // and the lettering are untouched); a dark *coloured* mark keeps its hue and
  // is scaled up into the readable range
  let mono = 0
  let monoDark = 0
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] < 40) continue
    mono += 1
    const hi = Math.max(out[i], out[i + 1], out[i + 2])
    const lo = Math.min(out[i], out[i + 1], out[i + 2])
    if (hi < 90 && hi - lo < 40) monoDark += 1
  }
  const invert = mono > 0 && monoDark / mono > 0.85
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3]
    if (a < 8) continue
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
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer()
}

/** commodities with no brand: the same medallion the pack draws for metals */
function medallion(label, from, to) {
  const text = label.length > 7 ? label.slice(0, 7) : label
  return Buffer.from(
    `<svg width="256" height="256" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="g" cx="38%" cy="30%" r="78%">
          <stop offset="0%" stop-color="${from}" stop-opacity="1"/>
          <stop offset="100%" stop-color="${to}" stop-opacity="1"/>
        </radialGradient>
      </defs>
      <circle cx="128" cy="128" r="118" fill="url(#g)"/>
      <circle cx="128" cy="128" r="118" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="6"/>
      <path d="M86 74 V150 a42 42 0 0 0 84 0 V74" fill="none" stroke="#ffffff" stroke-opacity="0.95"
            stroke-width="26" stroke-linecap="round"/>
    </svg>`
  )
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
const results = []

for (const want of WANT) {
  if (only && !only.has(want.t)) continue
  const file = path.join(packDir, `${want.t}.png`)
  const before = fs.existsSync(file)
  let source = ''
  let buf = null
  const tried = []
  try {
    if (want.kind === 'crypto') {
      let d = null
      for (let attempt = 0; attempt < 3 && !d; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 6000 * attempt))
        const res = await api(`https://api.coingecko.com/api/v3/coins/${want.id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`)
        if (res.ok) d = await res.json()
        else if (res.status !== 429) throw new Error(`coingecko ${res.status}`)
      }
      if (!d) throw new Error('coingecko rate limited')
      source = `coingecko:${want.id}`
      buf = await fetchBuffer(d.image.large || d.image.small)
    } else if (want.kind === 'medallion') {
      source = 'drawn:medallion'
      buf = medallion(want.label, want.from, want.to)
    } else {
      const domain = DOMAINS[want.t]
      if (domain) {
        for (const u of [
          `https://${domain}/apple-touch-icon.png`,
          `https://www.${domain.replace(/^www\./, '')}/apple-touch-icon.png`,
          `https://${domain}/favicon.ico`,
          `https://${domain}/favicon.png`,
        ]) {
          try {
            const b = await fetchIcon(u)
            const m = await measure(b)
            if (m.cover > 0.25 && m.lum > 40) {
              buf = b
              source = `issuer:${u}`
              break
            }
            tried.push(`issuer ${u} (cover ${(m.cover * 100).toFixed(0)}% lum ${m.lum.toFixed(0)})`)
          } catch (err) {
            tried.push(`issuer ${u}: ${err.message}`)
          }
        }
      }
      if (!buf) {
        const titles = FILES[want.t] || [await commonsFile(want.search, want.kw)]
        for (const title of titles) {
          try {
            const b = await fetchBuffer(`https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(title)}?width=512`)
            const m = await measure(b)
            if (m.cover > 0.05) {
              buf = b
              source = `commons:${title}`
              break
            }
            tried.push(`commons ${title} (cover ${(m.cover * 100).toFixed(0)}%)`)
          } catch (err) {
            tried.push(`commons ${title}: ${err.message}`)
          }
        }
        if (!buf) throw new Error('no usable file on Commons')
      }
    }

    const png = await sharp(buf).resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9 }).toBuffer()
    let out = png
    let m = await measure(out)
    let lightened = false
    if (m.lum < MIN_LUM) {
      out = await lighten(buf)
      m = await measure(out)
      lightened = true
    }
    if (m.cover < 0.04) throw new Error(`mark covers only ${(m.cover * 100).toFixed(1)}% of the tile`)
    // a black mark has to be lightened (it is, above); a coloured brand mark that
    // is dark by design only has to clear a lower bar
    if (m.lum < 45) throw new Error(`mark is still too dark (lum ${m.lum.toFixed(0)})`)

    if (!dry) {
      fs.writeFileSync(file, out)
      manifest.logos[want.t] = {
        file: `png/${want.t}.png`,
        source,
        name: want.t,
        kind: want.kind === 'crypto' ? 'crypto' : want.kind === 'medallion' ? 'commodity' : 'stock',
        method: source.split(':')[0],
        lightened,
        bytes: out.length,
      }
    }
    results.push(`  ok   ${want.t.padEnd(15)} ${source.slice(0, 54).padEnd(56)} lum ${m.lum.toFixed(0).padStart(3)} cover ${(m.cover * 100).toFixed(0)}%${lightened ? ' (lightened)' : ''}${before ? ' [replaced]' : ''}`)
  } catch (err) {
    results.push(`  FAIL ${want.t.padEnd(15)} ${err.message}${tried.length ? ` — ${tried.join(' | ').slice(0, 120)}` : ''}`)
  }
}

if (!dry) fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n')
console.log(results.join('\n'))
const added = results.filter((r) => r.includes('  ok  ')).length
console.log(`\n${added} of ${results.length} marks written${dry ? ' (dry run)' : ''}`)
