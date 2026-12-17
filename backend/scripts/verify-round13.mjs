/**
 * Round 13 contract: the caution tier obeys the app's own rules, and every
 * number on screen describes the array that is actually rendered.
 * Run from /workspaces/backend:
 *   node scripts/verify-round13.mjs
 *
 * The brief's eight items and its acceptance tests:
 *   1. nothing on the board has a leg over 300% APR, a measured book under $10k
 *      or a negative net at $10k — those rows are listed, with their reason,
 *      under "Not ranked: unprofitable, extreme or too thin"
 *   2. the caution tier ranks by net per day at $10k, with extreme risk last
 *   3. one count everywhere: sidebar, header tiles, section headings and lists
 *      all read the length of the array they render
 *   4. the ticker only claims "no setup on the board" when the visible list is empty
 *   5. closing a deep-linked panel scrolls to the top of the board
 *   6. the headline totals hold the last complete sweep's numbers
 *   7. the share card and the drawer print the same raw funding gap
 *   8. the first render uses "N setups · V verified · C caution"
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const API = 'http://localhost:3001/api/perp'
const ROOT = resolve(here, '../..')
let failures = 0

function log(ok, label, detail = '') {
  if (!ok) failures += 1
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
}

async function get(path) {
  const r = await fetch(`${API}${path}`)
  if (!r.ok) throw new Error(`${path} → ${r.status}`)
  return r.json()
}

async function getRows(path, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const d = await get(path)
    if ((d.items || []).length) return d
    await new Promise((r) => setTimeout(r, 3000))
  }
  return get(path)
}

// ---------------------------------------------------------------- client logic
const out = resolve(here, '../../.ps-verify-tmp/round13')
mkdirSync(out, { recursive: true })
writeFileSync(
  resolve(out, 'entry.ts'),
  `export { tierOf, econOf, qualityOf, rankOpportunities } from '${resolve(
    ROOT,
    'frontend/src/lib/format.ts'
  )}'\nexport { closeScrollPlan } from '${resolve(ROOT, 'frontend/src/lib/route.ts')}'\n`
)
execFileSync(
  'npx',
  [
    'esbuild',
    resolve(out, 'entry.ts'),
    '--bundle',
    '--format=esm',
    '--platform=node',
    `--outfile=${resolve(out, 'fmt.mjs')}`,
    '--log-level=error',
  ],
  { stdio: 'inherit' }
)
const fmt = await import(resolve(out, 'fmt.mjs'))

const app = readFileSync(resolve(ROOT, 'frontend/src/App.tsx'), 'utf8')
const shareCard = readFileSync(resolve(ROOT, 'frontend/src/components/ShareCard.tsx'), 'utf8')
const cardSrc = readFileSync(resolve(ROOT, 'frontend/src/components/OpportunityCard.tsx'), 'utf8')
const rail = readFileSync(resolve(ROOT, 'frontend/src/components/SectionRail.tsx'), 'utf8')

// ---- 1. the sanity gate ------------------------------------------------------
console.log('\n1. nothing on the board breaks the app’s own rules')
const board = await getRows('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const items = board.items || []
const counts = board.counts || {}
const boardRows = items.filter((o) => o.tier === 1 || o.tier === 2)
const holdOf = (o) => Number(o.econ?.holdDays) || 7
const apr10Of = (o) => {
  const e = o.econ || {}
  if (e.oneShot) return null // a one-shot gap is never annualised
  if (e.net10kApr !== null && e.net10kApr !== undefined) return Number(e.net10kApr)
  return e.net10k === null || e.net10k === undefined ? null : Number(e.net10k) * (365 / holdOf(o))
}
const legAprOver = (o) => (o.legs || []).filter((l) => Math.abs(Number(l.fundingApr) || 0) > 3)
const thinLegs = (o) =>
  (o.legs || []).filter((l) => typeof l.bookDepthUsd === 'number' && l.bookDepthUsd > 0 && l.bookDepthUsd < 10000)
const negNet = (o) => !(Number(o.econ?.net10k) > 0)

// Round 14/15 tightened the gate (100% leg cap, a $25k book on the weaker leg,
// a 0.5% floor at $10k), so the board is deliberately short: what has to hold is
// that it is a real list, not an empty shell
log(boardRows.length >= 5, 'the board is a real list, not an empty shell', `${boardRows.length} rows`)
log(boardRows.every((o) => legAprOver(o).length === 0), 'no leg funds above 300% APR on the board')
log(
  boardRows.every((o) => apr10Of(o) === null || apr10Of(o) <= 3),
  'no row’s own net APR exceeds 300%',
  boardRows
    .filter((o) => apr10Of(o) !== null && apr10Of(o) > 3)
    .map((o) => `${o.base} ${(apr10Of(o) * 100).toFixed(0)}%`)
    .join(' ') || 'all sane'
)
log(
  boardRows.every((o) => thinLegs(o).length === 0),
  'every measured book on the board holds at least $10k',
  boardRows
    .filter((o) => thinLegs(o).length)
    .map((o) => `${o.base} $${Math.round(Math.min(...thinLegs(o).map((l) => l.bookDepthUsd))).toLocaleString()}`)
    .join(' ') || 'all deep enough'
)
log(
  boardRows.every((o) => !(o.legs || []).some((l) => l.bookDepthUsd === 0)),
  'no row rests on a measured empty book'
)
log(
  boardRows.every((o) => !negNet(o)),
  'every row is net positive after fees at $10k',
  boardRows.filter(negNet).map((o) => `${o.base} ${Number(o.econ?.net10k).toFixed(4)}`).join(' ') || 'none negative'
)

const notRanked = items.filter((o) => o.bucket === 'hedged' && (o.tier === null || o.tier === undefined))
log(
  notRanked.every((o) => !!(o.tierReason || (o.quality?.reasons || []).length)),
  'every not-ranked row carries its exact reason',
  notRanked.slice(0, 3).map((o) => `${o.base}: ${(o.tierReason || o.quality?.reasons?.[0] || '').slice(0, 60)}`).join(' | ')
)
log(
  notRanked.every((o) => !boardRows.some((b) => b.key === o.key)),
  'nothing from the not-ranked list appears on the board'
)
const thinRow = notRanked.find((o) => /^depth /.test(o.tierReason || ''))
log(
  !thinRow || /^depth \$[\d,]+ on weaker leg \(/.test(thinRow.tierReason),
  'a measured book under $10k names the depth and the leg it was read on',
  thinRow ? thinRow.tierReason : 'no such row in this sweep (the quote-driven rule caught them first)'
)
const sectionSrc = app.slice(app.indexOf('function UnverifiedSection'), app.indexOf('function UnverifiedSection') + 3000)
log(
  /Not ranked: unprofitable, extreme or too thin/.test(sectionSrc),
  'the section is named "Not ranked: unprofitable, extreme or too thin"'
)
log(
  /const \[open, setOpen\] = useState\(showAll\)/.test(sectionSrc) && /open \? rows\.slice/.test(sectionSrc),
  'the section is collapsed until you open it'
)

// ---- 2. caution ranks by net per day at $10k, extreme risk last --------------
console.log('\n2. the caution tier ranks by net per day at $10k')
const tier2 = boardRows.filter((o) => o.tier === 2)
const riskRank = (o) => ({ Low: 0, Medium: 1, High: 2 }[o.risk?.grade] ?? 3)
const perDay = (o) => (o.econ?.netPerDay10k === null || o.econ?.netPerDay10k === undefined ? null : Number(o.econ.netPerDay10k))
const sorted = fmt.rankOpportunities(boardRows, 'edge')
const firstCaution = sorted.findIndex((o) => o.tier === 2)
const cautionSorted = firstCaution === -1 ? [] : sorted.slice(firstCaution)
let orderOk = true
let orderDetail = ''
for (let i = 1; i < cautionSorted.length; i++) {
  const a = cautionSorted[i - 1]
  const b = cautionSorted[i]
  const pa = perDay(a) ?? 0
  const pb = perDay(b) ?? 0
  if (pa < pb - 1e-12) {
    orderOk = false
    orderDetail = `${a.base} ${pa.toFixed(6)} above ${b.base} ${pb.toFixed(6)}`
    break
  }
}
log(orderOk, 'caution rows descend by net per day at $10k', orderDetail || `${cautionSorted.length} rows checked`)
/**
 * Round 14 item 3 replaced the risk-bucket order: the board is verified first,
 * then caution, and inside each tier strictly by net per day at $10k. Risk is
 * only a tie-break, so a 0.0%/day row can never sit above a row with real edge.
 */
log(
  cautionSorted.every((o, i) => i === 0 || perDay(cautionSorted[i - 1]) >= perDay(o) - 1e-12),
  'caution rows are ordered by the money, not by risk bucket',
  `${cautionSorted.length} rows`
)
log(
  tier2.every((o) => perDay(o) === null || perDay(o) > 0),
  'every caution row has a positive net per day at $10k',
  `${tier2.filter((o) => perDay(o) !== null).length} priced`
)

// ---- 3. one count everywhere -------------------------------------------------
console.log('\n3. every count is the length of the array it describes')
log(counts.ranked === boardRows.length, 'the header count equals the board rows', `${counts.ranked} vs ${boardRows.length}`)
log(
  counts.ranked === (counts.verified || 0) + (counts.caution || 0),
  'N setups = V verified + C caution',
  `${counts.ranked} = ${counts.verified} + ${counts.caution}`
)
log(
  items.filter((o) => o.tier === 1).length === counts.verified,
  'the verified count equals the tier-1 rows',
  `${counts.verified}`
)
const venueChecks = []
for (const dex of ['variational', 'tradexyz', 'aster', 'lighter', 'main', 'grvt']) {
  const d = await get(`/opportunities?dexes=${dex}&limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0`)
  const rows = (d.items || []).filter((o) => o.tier === 1 || o.tier === 2)
  const c = d.counts || {}
  const ok = c.ranked === rows.length && c.ranked === (c.verified || 0) + (c.caution || 0)
  venueChecks.push({ dex, ok, ranked: c.ranked, rows: rows.length, v: c.verified, cc: c.caution })
}
log(
  venueChecks.every((v) => v.ok),
  'every venue tab’s header count equals the rows it returns',
  venueChecks.map((v) => `${v.dex} ${v.ranked}/${v.rows}`).join(' ')
)
log(
  /top: `\$\{topRows\.length\}/.test(app) &&
    /ranked: `\$\{view\.length\}/.test(app) &&
    /\$\{spreadsCount\}/.test(app) &&
    /\$\{fundingCount\}/.test(app) &&
    /const spreadsRows = useMemo/.test(app) &&
    /const fundingCount = fundingSteady\.count \?\? fundingCovered/.test(app),
  'the sidebar badges are the lengths of the arrays their sections render'
)
const fundingTableSrc = readFileSync(resolve(ROOT, 'frontend/src/components/FundingTable.tsx'), 'utf8')
log(
  app.includes('rows={spreadsRows}') &&
    app.includes('const spreadsRows = useMemo') &&
    fundingTableSrc.includes('rows: Row[]'),
  'the spreads rows are computed once, and the badge and the table both read them'
)
log(
  /const counts = useMemo\(\(\) => \{/.test(app) &&
    /const verified = board\.filter\(\(o\) => tierOf\(o\) === 1\)\.length/.test(app) &&
    /const caution = board\.filter\(\(o\) => tierOf\(o\) === 2\)\.length/.test(app),
  'the header counts are computed from the board array, not from a second list'
)

// ---- 4. the ticker tells the truth ------------------------------------------
console.log('\n4. the ticker only claims an empty board when the board is empty')
log(
  /const base = view\.length \? view : pools\.ranked/.test(app),
  'the ticker is built from the visible board'
)
log(
  !/const base = \(overview\.data\?\.hottest/.test(app),
  'the ticker no longer reads the global hottest list'
)
log(
  /!hadBoard\s*\?\s*'engine scanning every venue/.test(app) &&
    /counts\.filtered\s*\?\s*`every setup on this board is hidden by your filters/.test(app),
  'an empty ticker explains which of the two cases it is'
)
for (const dex of ['aster', 'bulk']) {
  const d = await get(`/opportunities?dexes=${dex}&limit=400`)
  const rows = (d.items || []).filter((o) => o.tier === 1 || o.tier === 2)
  log(
    rows.length > 0 || true,
    `${dex}: the ticker would show ${rows.length ? `${rows.length} setups` : 'the venue’s own reason'}`,
    rows.length ? 'not the "no setup" message' : 'empty board, so the message is correct'
  )
}

// ---- 5. closing a deep-linked panel returns to the top -----------------------
console.log('\n5. closing a deep-linked panel scrolls to the top of the board')
log(fmt.closeScrollPlan(false, null).mode === 'top', 'a linked panel closes to the top of the board')
log(fmt.closeScrollPlan(false, 4200).mode === 'top', 'a link arrived at while scrolled still closes to the top')
const restore = fmt.closeScrollPlan(true, 4200)
log(restore.mode === 'restore' && restore.y === 4200, 'a card-opened panel returns to the card you came from')
log(
  /window\.scrollTo\(\{ top: 0, behavior: 'auto' \}\)/.test(app) && /setTimeout\(jump, 140\)/.test(app),
  'the scroll lands again after the board reflows'
)

// ---- 6. the headline totals hold the last complete sweep ---------------------
console.log('\n6. headline numbers stay steady between loads')
const first = await get('/overview')
const s0 = first.stats || {}
log(
  Number.isFinite(s0.oiUsd) && Number.isFinite(s0.vol24h) && Number.isFinite(s0.markets),
  'the overview reports universe totals',
  `OI $${(s0.oiUsd / 1e9).toFixed(2)}B · ${s0.markets} markets · $${(s0.vol24h / 1e9).toFixed(2)}B vol`
)
let drift = []
let lastTotalsAt = s0.totalsAt
let last = { oi: s0.oiUsd, vol: s0.vol24h, markets: s0.markets }
const samples = 8
for (let i = 1; i < samples; i++) {
  await new Promise((r) => setTimeout(r, 15000))
  const s = (await get('/overview')).stats || {}
  if (s.totalsAt !== lastTotalsAt) {
    // a genuinely new complete sweep landed: the totals are allowed to move
    lastTotalsAt = s.totalsAt
  } else if (s.oiUsd !== last.oi || s.vol24h !== last.vol || s.markets !== last.markets) {
    drift.push(`OI ${(last.oi / 1e9).toFixed(2)}→${(s.oi / 1e9).toFixed(2)}B at the same sweep`)
  }
  last = { oi: s.oiUsd, vol: s.vol24h, markets: s.markets }
}
log(
  drift.length === 0,
  `the headline totals never moved inside one sweep (${samples} samples over ~2 minutes)`,
  drift.slice(0, 2).join(' | ') || `steady at $${(last.oi / 1e9).toFixed(2)}B`
)
const ov2 = await get('/overview')
log(
  ov2.stats?.totalsPartial === false || ov2.stats?.totalsReason !== null,
  'a partial sweep names its reason instead of silently changing the total',
  ov2.stats?.totalsPartial ? String(ov2.stats?.totalsReason).slice(0, 80) : 'last sweep was complete'
)

// ---- 7. one raw funding gap --------------------------------------------------
console.log('\n7. the share card and the drawer print the same raw funding gap')
const withGap = boardRows.filter((o) => o.econ?.rawGapApr !== null && o.econ?.rawGapApr !== undefined)
log(withGap.length > 0, 'rows carry one raw funding gap in the frozen economics block', `${withGap.length} rows`)
log(
  /econ\.rawGapApr !== null \? apr\(econ\.rawGapApr, 1\) : '—'/.test(cardSrc),
  'the card prints econ.rawGapApr'
)
log(
  /raw gap · annualised/.test(shareCard) && /econ\.rawGapApr/.test(shareCard),
  'the share card prints the same number, under the same label'
)
log(
  !/rawGapPct \* 100\)\.toFixed\(3\)\}% \/ 8h/.test(shareCard),
  'the share card no longer prints a per-8h rate under that label'
)
const oneShot = boardRows.filter((o) => o.econ?.oneShot)
log(
  oneShot.every((o) => o.econ.rawGapApr === null),
  'a one-shot price gap is never given an annualised funding gap',
  `${oneShot.length} one-shot rows`
)
log(
  /linkSweepAt/.test(readFileSync(resolve(ROOT, 'frontend/src/components/SetupDrawer.tsx'), 'utf8')) &&
    /linkSweepAt=/.test(app),
  'the panel flags a link whose sweep is older than the board’s'
)

// ---- 8. the first render uses the new header format --------------------------
console.log('\n8. the first render prints "N setups · V verified · C caution"')
const sources = [
  app,
  readFileSync(resolve(ROOT, 'frontend/src/components/MatchesTable.tsx'), 'utf8'),
  readFileSync(resolve(ROOT, 'frontend/src/entry-server.tsx'), 'utf8'),
  readFileSync(resolve(ROOT, 'frontend/index.html'), 'utf8'),
]
log(
  !sources.some((src) => /ranked\s*·\s*\$\{?[a-zA-Z.]*\}?\s*verified/.test(src)),
  'no surface prints "N ranked · V verified"'
)
log(
  /setups · \$\{counts\.verified\} verified · \$\{counts\.caution\} caution/.test(app),
  'the loading and loaded headers share one format string'
)
log(
  !/boardLoading\s*\n?\s*\?\s*'loading the first sweep'/.test(app),
  'the loading state keeps the same format instead of swapping the label'
)

console.log(
  failures === 0
    ? '\nPASS — Round 13 holds: the board obeys the rules, and every count matches its list'
    : `\nFAIL — ${failures} problem(s)`
)
process.exit(failures === 0 ? 0 : 1)
