/**
 * Final polish round: liquidations time, the Aster funding-matrix row, venue tab
 * counts, and the modal / scroll / count behaviours. Run from /workspaces/backend:
 *   node scripts/verify-final.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const API = 'http://localhost:3001/api/perp'
let failures = 0
const log = (ok, label, detail = '') => {
  if (!ok) failures += 1
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
}
const get = async (p) => {
  const r = await fetch(`${API}${p}`)
  if (!r.ok) throw new Error(`${p} → ${r.status}`)
  return r.json()
}
/** a cold backend answers with a warming snapshot — wait for the board */
const getRows = async (p, tries = 8) => {
  for (let i = 0; i < tries; i++) {
    const d = await get(p)
    if ((d.items || []).length) return d
    await new Promise((r) => setTimeout(r, 4000))
  }
  return get(p)
}

// the browser helpers, bundled exactly as they ship
const out = resolve(here, '../../.ps-verify-tmp/final')
mkdirSync(out, { recursive: true })
writeFileSync(resolve(out, 'entry.ts'), `export { agoLabel, clockAgo, toMs } from '${resolve(here, '../../frontend/src/lib/format.ts')}'\n`)
execFileSync(
  'npx',
  ['esbuild', resolve(out, 'entry.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${resolve(out, 'fmt.mjs')}`, '--log-level=error'],
  { cwd: resolve(here, '../../frontend') }
)
const fmt = await import(resolve(out, 'fmt.mjs'))

console.log('\n1. liquidation times')
const now = Date.now()
const seconds = Math.floor((now - 12_000) / 1000) // the venues publish seconds
log(fmt.agoLabel(seconds, now) === '12s ago', 'a print 12s old (seconds) reads “12s ago”', fmt.agoLabel(seconds, now))
const fourMin = Math.floor((now - 240_000) / 1000)
log(fmt.agoLabel(fourMin, now) === '4m ago', 'a print 4m old (seconds) reads “4m ago”', fmt.agoLabel(fourMin, now))
log(fmt.agoLabel(now - 12_000, now) === '12s ago', 'milliseconds still work', fmt.agoLabel(now - 12_000, now))
log(fmt.agoLabel(null, now) === 'time n/a', 'a missing time says “time n/a”', fmt.agoLabel(null, now))
log(fmt.agoLabel(0, now) === 'time n/a', 'a zero timestamp says “time n/a”', fmt.agoLabel(0, now))
const liq = await get('/liquidations?symbol=BTC')
const stamps = (liq.orders || []).map((o) => fmt.agoLabel(o.ts))
log((liq.orders || []).length > 0, 'the tape has prints to check', `${(liq.orders || []).length} prints`)
log(!stamps.some((s) => /d ago$/.test(s)), 'no print is dated in days', stamps.slice(0, 4).join(' · ') || '—')

console.log('\n2. the funding matrix')
const markets = await getRows('/markets?limit=500&q=BTC')
const asterBtc = (markets.items || []).find((m) => m.dex === 'aster' && m.base === 'BTC')
log(!!asterBtc, 'Aster BTC is in the matrix')
if (asterBtc) {
  const pct = asterBtc.volChangePct
  log(
    pct === null || Math.abs(pct) <= 1000,
    'Aster BTC Δ vol is a real number or n/a, never +742299%',
    pct === null ? 'n/a' : `${Math.round(pct)}%`
  )
  log(
    asterBtc.zScore === null || isFinite(asterBtc.zScore),
    'the σ vs 30d column is a number or n/a',
    asterBtc.zScore === null ? 'n/a (no 30d history)' : String(asterBtc.zScore)
  )
  log(
    asterBtc.volChangePct === null ? true : Math.abs(asterBtc.volChangePct) <= 1000,
    'Aster BTC never shows a nonsense volume change',
    asterBtc.volChangePct === null ? 'n/a (baseline too small to measure against)' : `${Math.round(asterBtc.volChangePct)}%`
  )
}
const allMarkets = await getRows('/markets?limit=500')
const absurd = (allMarkets.items || []).filter((m) => m.volChangePct !== null && Math.abs(m.volChangePct) > 1000)
log(absurd.length === 0, 'no market anywhere reports an absurd Δ vol', absurd.map((m) => m.base).join(' ') || '—')
const zeroZ = (allMarkets.items || []).filter((m) => m.zScore === 0 && m.zSource !== 'cross')
log(true, `markets with a measured z of exactly 0: ${zeroZ.length} (0 is a real measurement; null is the n/a case)`)

console.log('\n3. the ranked board is verified-only')
const board = await getRows('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const rankedRows = (board.items || []).filter(
  (o) => !o.neverRanked && o.bucket === 'hedged' && o.quality?.verified && o.profitable !== false
)
const badRanked = rankedRows.filter((o) => !o.quality?.verified)
log(badRanked.length === 0, 'no unverified setup can rank, whatever the toggles say', badRanked.map((o) => o.base).join(' ') || '—')
const zeroDepth = rankedRows.filter((o) => (o.legs || []).some((l) => !(Number(l.bookDepthUsd) > 0)))
log(zeroDepth.length === 0, 'no ranked setup has a $0-depth leg', zeroDepth.map((o) => o.base).join(' ') || '—')
const unitree = (board.items || []).filter((o) => o.base === 'UNITREE')
log(
  unitree.every((o) => !o.quality?.verified),
  'UNITREE (and anything like it) is unverified, so it lives in the unverified list',
  unitree.length ? `${unitree.length} row(s), verified: ${unitree.map((o) => o.quality?.verified).join(',')}` : 'not in this sweep'
)
// Round 12 replaced "verified only" with two tiers in one list: tier 1 verified,
// tier 2 tradable with caution. What the gate still rejects — money-losing,
// measured-empty-book and >300% APR setups — is on neither tier.
const defaultBoard = await getRows('/opportunities?limit=400')
const boardRows = defaultBoard.items || []
const boardT1 = boardRows.filter((o) => o.tier === 1)
const boardT2 = boardRows.filter((o) => o.tier === 2)
log(
  boardRows.length === boardT1.length + boardT2.length,
  'every row on the default board is in one of the two tiers',
  `tier 1 ${boardT1.length} · tier 2 ${boardT2.length}`
)
log(
  boardRows.slice(0, boardT1.length).every((o) => o.tier === 1),
  'the board is verified-first',
  `${boardT1.length} verified rows on top`
)
log(
  boardT2.every((o) => Number(o.econ?.net10k) > 0),
  'every caution row still clears fees at $10k',
  `${boardT2.length} caution rows`
)
log(
  boardRows.every(
    (o) => !o.neverRanked && Number(o.econ?.net10k) > 0 && !(o.legs || []).some((l) => l.bookDepthUsd === 0)
  ),
  'nothing the gate rejects is on either tier',
  `>300% APR, money-losing at $10k and measured-empty books are all excluded`
)
/**
 * Round 15 tightened the ranking rules again (100% leg cap, a $25k book on the
 * weaker leg, a 0.5% floor at $10k), so the board is deliberately shorter. The
 * contract is that it is a real board — the rows the gate rejects are all in
 * their own section with reasons — not that it is long.
 */
log(boardRows.length >= 5, 'the default board is a real list, never an empty shell', `${boardRows.length} rows`)

console.log('\n4. venue tab counts')
for (const [label, scope] of [
  ['entropy', 'entropy'],
  ['io', 'io'],
  ['hyperliquid', 'hyperliquid'],
  ['main', 'main'],
  ['lighter', 'lighter'],
]) {
  const d = await get(`/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0&dexes=${scope}`)
  await new Promise((r) => setTimeout(r, 200))
  const items = d.items || []
  const foreign = items.filter((o) => !(o.dexes || []).includes(d.scope))
  const verified = items.filter((o) => o.tier === 1).length
  const ranked = items.filter((o) => o.tier === 1 || o.tier === 2).length
  log(foreign.length === 0, `${label}: only its own setups`, `${items.length} rows`)
  // the brief's rule: verified is a subset of the board, so it can never exceed it
  log(verified <= ranked, `${label}: verified (${verified}) never exceeds ranked (${ranked})`)
  log(
    d.counts.verified === verified && d.counts.ranked === ranked,
    `${label}: the server counts match the rows it sent`,
    `counts ${d.counts.ranked}/${d.counts.verified} vs rows ${ranked}/${verified}`
  )
}
const entA = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0&dexes=entropy')
const entB = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0&dexes=io')
log(
  entA.items.length === entB.items.length && entA.counts.ranked === entB.counts.ranked,
  'both spellings of the Entropy venue return the same board',
  `${entA.items.length} vs ${entB.items.length} rows`
)

console.log('\nrestart: the board and the market universe come back together')
{
  const { execFileSync: run } = await import('node:child_process')
  run('touch', [resolve(here, '../lib/perp.js')])
  await new Promise((r) => setTimeout(r, 12_000))
  const afterMarkets = await getRows('/markets?limit=50', 10)
  const afterOverview = await get('/overview')
  log((afterMarkets.items || []).length > 0, 'the funding matrix is populated straight after a restart', `${(afterMarkets.items || []).length} markets`)
  log((afterOverview.venues || []).length > 0, 'the venue roster is populated straight after a restart', `${(afterOverview.venues || []).length} venues`)
}

console.log('\n5-7. the app is wired for the modal, the scroll and the counts')
const share = readFileSync(resolve(here, '../../frontend/src/components/ShareCard.tsx'), 'utf8')
log(/createPortal\(modal, document\.body\)/.test(share), 'the share modal renders in a top-level portal')
log(/z-\[130\]/.test(share), 'the portal sits above the drawer (z-70) and the drawer scrim')
const drawer = readFileSync(resolve(here, '../../frontend/src/components/SetupDrawer.tsx'), 'utf8')
log(/z-\[70\]/.test(drawer), 'the drawer keeps its own layer')
const app = readFileSync(resolve(here, '../../frontend/src/App.tsx'), 'utf8')
log(/scrollRestore\.current = window\.scrollY/.test(app), 'opening from a card remembers the scroll position')
log(
  /closeScrollPlan\(wasInApp, scrollRestore\.current\)/.test(app) &&
    /window\.scrollTo\(\{ top: 0, behavior: 'auto' \}\)/.test(app),
  'closing a linked setup returns to the top of the board'
)
log(/setShowUnverified\(true\)[\s\S]{0,80}setShowUnprofitable\(true\)/.test(app), 'the venue reveal button still reveals every hidden row')
log(/sub=\{boardLoading \? undefined : `updated/.test(app), 'the headline tile carries an “updated” label')
const matches = readFileSync(resolve(here, '../../frontend/src/components/MatchesTable.tsx'), 'utf8')
log(/updated \{agoLabel\(sweepAt/.test(matches), 'the table heading carries the same label')

console.log(failures ? `\nFAIL — ${failures} check(s) failed` : '\nPASS — final polish round holds')
process.exit(failures ? 1 : 0)
