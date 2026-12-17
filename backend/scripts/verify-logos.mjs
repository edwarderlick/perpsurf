/**
 * Logo pack contract.
 *
 * The app must never hotlink an icon CDN, must never request a mark it does not
 * have, and must resolve every ticker in the live universe to either a shipped
 * file or the letter avatar.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..', '..')
const out = path.resolve(here, '..', '.ps-verify', 'logos')
const API = 'http://localhost:3001/api'
let pass = 0
let fail = 0
const ok = (label, extra = '') => {
  pass += 1
  console.log(`  ok   ${label}${extra ? ` — ${extra}` : ''}`)
}
const bad = (label, extra = '') => {
  fail += 1
  console.log(`  FAIL ${label}${extra ? ` — ${extra}` : ''}`)
}

fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(
  path.join(out, 'entry.ts'),
  `export { localMark, normaliseBase, avatarLabel, isDocumentedGap, coinGeckoId, logoCandidates } from '${path.join(root, 'frontend/src/lib/logo-pack').replace(/\\/g, '/')}'\n` +
    `export { assetSources } from '${path.join(root, 'frontend/src/lib/logos').replace(/\\/g, '/')}'\n`
)
execFileSync('npx', ['esbuild', path.join(out, 'entry.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${path.join(out, 'pack.mjs')}`, '--log-level=error', '--define:import.meta.env.BASE_URL="/preview/production/x/"'], { stdio: 'inherit', cwd: path.resolve(here, '..') })
const pack = await import(path.join(out, 'pack.mjs'))
// sharp lives with the frontend, where the pack scripts run
const sharp = createRequire(path.join(root, 'frontend', 'package.json'))('sharp')

console.log('\n1. the pack is on disk and complete')
const dir = path.join(root, 'frontend', 'public', 'logos')
const png = fs.readdirSync(dir).filter((f) => /\.png$/i.test(f))
const svg = fs.readdirSync(dir).filter((f) => /\.svg$/i.test(f))
png.length >= 700 ? ok('marks shipped', `${png.length} png + ${svg.length} svg`) : bad('marks shipped', String(png.length))
const biggest = Math.max(...png.map((f) => fs.statSync(path.join(dir, f)).size))
biggest <= 60 * 1024 ? ok('marks are web-sized', `largest ${Math.round(biggest / 1024)}KB`) : bad('marks are web-sized', `${Math.round(biggest / 1024)}KB`)
fs.existsSync(path.join(dir, 'manifest.json')) ? ok('provenance manifest shipped') : bad('provenance manifest shipped')

console.log('\n2. resolution rules')
const cases = [
  ['BTC', 'BTC.png'],
  ['xyz:SPACEX', 'SPACEX.png'],
  ['1000BONK', '1000BONK.png'],
  ['1000000MOG', 'MOG.png'],
  ['KPEPE', 'PEPE.png'],
  ['PLASMA', 'XPL.png'],
  ['EUR', 'EUR.png'],
  ['io:ANTH', 'ANTH.png'],
]
for (const [base, expect] of cases) {
  const got = pack.localMark(base)
  got && got.endsWith(expect) ? ok(`${base} → ${expect}`) : bad(`${base} → ${expect}`, String(got))
}
const gap = pack.localMark('XIAOMI')
gap === null ? ok('a documented gap falls to the avatar', 'no request') : bad('a documented gap falls to the avatar', String(gap))
pack.avatarLabel('1000AIA') === 'AIA' ? ok('the avatar shows the underlying symbol', '1000AIA → AI') : bad('the avatar shows the underlying symbol', pack.avatarLabel('1000AIA'))
pack.isDocumentedGap('BTC') === false && pack.isDocumentedGap('CXMT') === true ? ok('the documented gap list is honoured') : bad('the documented gap list is honoured')

console.log('\n2b. the marks added for the liquid board names resolve')
const added = ['SONY','KO','XOM','HD','SHELL','NAVER','LGELECTRONICS','SAMSUNGEM','SMIC','SOFI','GLXY','GRAB','IBKR','GTLB','TEAM','SPCE','TQQQ','IWM','PSNL','ABSI','CGNX','TAC','CHYM','FCEL','RARE','AIA','BSP','DYM','URANIUM','XCU','GASOLP','HOILP']
const unresolved = added.filter((t) => !pack.localMark(t))
unresolved.length === 0 ? ok('every added ticker has a shipped mark', `${added.length} tickers`) : bad('added tickers without a mark', unresolved.join(', '))
const dark = []
for (const t of added) {
  const f = path.join(root, 'frontend', 'public', 'logos', `${t}.png`)
  if (!fs.existsSync(f)) continue
  const { data, info } = await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let vis = 0
  let sum = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) continue
    vis += 1
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
  }
  if (vis && sum / vis < 45) dark.push(`${t}(${Math.round(sum / vis)})`)
}
dark.length === 0 ? ok('every added mark is readable on the dark board') : bad('added marks that are too dark', dark.join(' '))

console.log('\n3. no third-party icon CDN is hotlinked')
const src = ['frontend/src/lib/logos.tsx', 'frontend/src/lib/logo-pack.ts', 'frontend/src/lib/logos.gen.ts']
  .map((f) => fs.readFileSync(path.join(root, f), 'utf8'))
  .join('\n')
const banned = ['cdn.jsdelivr.net', 'assets.coincap.io', 'assets.parqet.com', 'logo.clearbit.com'].filter((h) => src.includes(h))
banned.length === 0 ? ok('jsDelivr / CoinCap / parqet / clearbit are gone') : bad('a banned host is still referenced', banned.join(', '))

console.log('\n4. every ticker in the live universe resolves')
const bases = new Set()
for (let off = 0; off < 3000; off += 500) {
  const r = await fetch(`${API}/perp/markets?limit=500&offset=${off}`)
  if (!r.ok) break
  const d = await r.json()
  const items = d.items || []
  if (!items.length) break
  for (const m of items) bases.add(String(m.base || '').toUpperCase())
}
let shipped = 0
let avatar = 0
let leaked = 0
for (const b of bases) {
  const sources = pack.assetSources(b)
  if (sources.length === 0) avatar += 1
  else if (sources[0].includes('/logos/')) shipped += 1
  else leaked += 1
  for (const u of sources) if (/jsdelivr|coincap|parqet|clearbit/.test(u)) leaked += 1
}
bases.size > 500 ? ok('universe read', `${bases.size} bases`) : bad('universe read', String(bases.size))
leaked === 0 ? ok('no unresolved third-party source', 'every mark is local or the avatar') : bad('a source is neither local nor the avatar', String(leaked))
shipped / bases.size >= 0.5 ? ok('most tickers are self-hosted', `${shipped} of ${bases.size} (${avatar} avatar)`) : bad('coverage', `${shipped} of ${bases.size}`)

console.log('\n5. the marks are served by the app')
const preview = execFileSync('bash', ['-lc', "curl -s -o /dev/null -w '%{redirect_url}' http://localhost:5173/"], { encoding: 'utf8' }).trim() || 'http://localhost:5173/'
for (const file of ['BTC.png', 'SPACEX.png', 'XPL.png']) {
  const res = execFileSync('bash', ['-lc', `curl -s -o /dev/null -w '%{http_code} %{content_type}' ${preview}logos/${file}`], { encoding: 'utf8' }).trim()
  res.startsWith('200 image/') ? ok(`/logos/${file} served`, res) : bad(`/logos/${file} served`, res)
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} — logo pack: ${pass} checks passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
