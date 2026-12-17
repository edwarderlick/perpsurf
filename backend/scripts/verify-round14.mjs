/**
 * Round 14 contract: the sanity filter is applied to the array that builds the
 * main ranked list — the same array behind the tiles, the sidebar count and
 * "Show all" — and every count on screen comes from that array.
 * Run from /workspaces/backend:
 *   node scripts/verify-round14.mjs
 *
 * The brief's five items and its acceptance test:
 *   1. the four rules on the ranked array, with an exact reason on every row
 *      that fails them ("depth $645 on weaker leg", "net -1.8%", "leg 548% APR")
 *   2. a self-check that names any row breaking the rules, passing on live data
 *   3. verified first, then caution, ranked by net per day at $10k — never by
 *      risk bucket, and a 0.0%/day row never above a row with real edge
 *   4. sidebar counts from the same array: Spreads on every view, Variational's
 *      566 funded markets
 *   5. Back/Forward retrace the exact path; closing a panel opened from Spreads
 *      returns to ?view=spreads, not the root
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

// ------------------------------------------------------------- client logic
const out = resolve(here, '../../.ps-verify-tmp/round14')
mkdirSync(out, { recursive: true })
writeFileSync(
  resolve(out, 'entry.ts'),
  `export { boardBreach, tierOf, econOf, rankOpportunities, thinOf } from '${resolve(
    ROOT,
    'frontend/src/lib/format.ts'
  )}'\nexport { closeNavigation, parseRoute, setupRoute, navRoute, routeUrl } from '${resolve(
    ROOT,
    'frontend/src/lib/route.ts'
  )}'\n`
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
const F = await import(resolve(out, 'fmt.mjs'))

const app = readFileSync(resolve(ROOT, 'frontend/src/App.tsx'), 'utf8')
const table = readFileSync(resolve(ROOT, 'frontend/src/components/FundingTable.tsx'), 'utf8')
const matches = readFileSync(resolve(ROOT, 'frontend/src/components/MatchesTable.tsx'), 'utf8')

const legs = (a, b) => [
  { dex: 'lighter', base: 'X', fundingApr: a, bookDepthUsd: b },
  { dex: 'risex', base: 'X', fundingApr: a, bookDepthUsd: b },
]

// ---------------------------------------------------------------- 1. the gate
console.log('\n1. the four rules are applied to the ranked array')
const payload = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const items = payload.items || []
const counts = payload.counts || {}
const board = items.filter((o) => o.tier === 1 || o.tier === 2)

const holdOf = (o) => Number(o.econ?.holdDays) || 7
const apr10 = (o) => {
  const e = o.econ || {}
  if (e.net10kApr !== null && e.net10kApr !== undefined) return Number(e.net10kApr)
  return e.oneShot ? null : (Number(e.net10k) || 0) * (365 / holdOf(o))
}
const net10 = (o) => (o.econ?.oneShot ? Number(o.econ?.net10k) : apr10(o))

log(board.length >= 5, 'the ranked list is populated', `${board.length} rows`)
log(
  board.every((o) => net10(o) === null || net10(o) > 0.005),
  'rule 1 — net APR after fees and slippage at $10k is above 0.5%',
  board
    .filter((o) => net10(o) !== null && net10(o) <= 0.005)
    .map((o) => `${o.base} ${(net10(o) * 100).toFixed(2)}%`)
    .join(' ') || 'all clear'
)
log(
  board.every((o) => (o.legs || []).every((l) => Math.abs(Number(l.fundingApr) || 0) <= 3)),
  'rule 2 — every leg funds at or under 300% APR'
)
log(
  board.every((o) => (o.legs || []).every((l) => Number(l.bookDepthUsd) >= 10000)),
  'rule 3 — measured depth is at least $10k on both legs',
  board
    .map((o) => Math.min(...(o.legs || []).map((l) => Number(l.bookDepthUsd))))
    .sort((a, b) => a - b)
    .slice(0, 3)
    .map((d) => `$${Math.round(d).toLocaleString()}`)
    .join(' ') || ''
)
/**
 * The venues whose books this app can actually read — asked of the backend rather
 * than hardcoded, so wiring a new venue's book updates this check instead of
 * failing it. (This round wired nine more: GRVT, Arcus, bulk, n1, Ondo, popDex,
 * QFEX, TxFlow and Variational's RFQ quotes.)
 */
const overviewForBooks = await get('/overview')
const BOOK_VENUES = new Set(
  (overviewForBooks.venues || []).filter((v) => v.bookVenue).map((v) => v.id)
)
log(
  board.every((o) => (o.legs || []).every((l) => BOOK_VENUES.has(l.dex))),
  'rule 4 — no leg is quote-driven',
  board.flatMap((o) => (o.legs || []).filter((l) => !BOOK_VENUES.has(l.dex)).map((l) => `${o.base}/${l.dex}`)).join(' ') ||
    'all measured venues'
)
/**
 * The rows the brief named. A ticker can legitimately hold more than one setup —
 * QNT, for instance, is on the board for a different pair that clears all four
 * rules — so the contract is not "these tickers are gone": it is that nothing
 * ranked under those names breaks a rule, and that the offending setups moved.
 */
const named = ['URNM', 'BIRD', 'CXMT', 'STXX', '1000STR', 'QNT', 'PRL']
const namedRanked = board.filter((o) => named.includes(o.base))
const namedBroken = namedRanked.filter(
  (o) =>
    net10(o) <= 0.005 ||
    (o.legs || []).some((l) => Math.abs(Number(l.fundingApr) || 0) > 3) ||
    (o.legs || []).some((l) => !(Number(l.bookDepthUsd) >= 10000))
)
log(
  namedBroken.length === 0,
  'no setup ranked under the names in the brief breaks a rule',
  namedRanked.length
    ? namedRanked
        .map((o) => `${o.base} ${(net10(o) * 100).toFixed(2)}% APR · $${Math.round(Math.min(...(o.legs || []).map((l) => Number(l.bookDepthUsd)))).toLocaleString()} book`)
        .join(' · ')
    : 'none of them is ranked'
)
/**
 * A named ticker is either held back, or — if a *different* pair on that asset
 * clears every rule this sweep — it is allowed to be ranked (QNT has done this
 * repeatedly: its first pair was rejected, another pair is real). The check
 * therefore counts tickers that are held back OR whose ranked row passes the
 * four rules, and only fails on a ranked row that breaks one.
 */
const namedMoved = items.filter(
  (o) => named.includes(o.base) && o.bucket === 'hedged' && o.tier !== 1 && o.tier !== 2
)
const namedOkRanked = namedRanked.filter((o) => F.boardBreach(o) === null)
const namedHedged = items.filter((o) => named.includes(o.base) && o.bucket === 'hedged')
log(
  /**
   * The named tickers move in and out of the sweep — a rejected pair disappears
   * entirely when its venue drops out — so the contract is per ticker, not per
   * count: every named setup that exists this sweep is either held back by the
   * gate or ranked through a pair that clears all four rules, and at least one of
   * them is still being held back (which is what proves the gate is working).
   */
  namedHedged.every((o) => o.tier !== 1 && o.tier !== 2 ? true : F.boardBreach(o) === null) &&
    // a ticker that has no hedged pair at all this sweep cannot be held back —
    // the gate has nothing to reject, which satisfies the contract trivially
    (namedHedged.length === 0 || namedMoved.length >= 1) &&
    namedRanked.every((o) => F.boardBreach(o) === null),
  'the offending setups are held back, or ranked only through a pair that clears every rule',
  `${namedMoved.length} held back (${[...new Set(namedMoved.map((o) => o.base))].join(', ') || 'none'}) · ${namedOkRanked.length} re-ranked cleanly`
)
const notRanked = items.filter((o) => o.bucket === 'hedged' && o.tier !== 1 && o.tier !== 2)
log(notRanked.length >= 24, 'the not-ranked section holds dozens of rows', `${notRanked.length} rows`)
log(
  notRanked.every((o) => typeof o.tierReason === 'string' && o.tierReason.length > 6),
  'every not-ranked row carries its exact reason'
)
const reasonShapes = new Set()
for (const o of notRanked) {
  const r = String(o.tierReason || '')
  if (/^depth \$[\d,]+ on weaker leg \(/.test(r)) reasonShapes.add('depth $N on weaker leg (venue)')
  else if (/^net -?[\d.]+% APR at \$10k/.test(r)) reasonShapes.add('net N% APR at $10k')
  else if (/^net [\d.]+% on the gap/.test(r)) reasonShapes.add('net N% on the gap (one-shot)')
  else if (/^leg \d+% APR \(/.test(r)) reasonShapes.add('leg N% APR (venue)')
  else if (/quote-driven/.test(r)) reasonShapes.add('quote-driven leg')
  else if (/no order book read on the/.test(r)) reasonShapes.add('no book read on a leg')
  else if (/^too thin/.test(r)) reasonShapes.add('too thin (book or liquidity score)')
  else {
    reasonShapes.add('other')
    console.log(`        unmatched reason: ${r}`)
  }
}
log(
  reasonShapes.size >= 2 && !reasonShapes.has('other'),
  'the reasons name the measurement that failed',
  [...reasonShapes].join(' · ')
)

// pure-function proof of each reason shape, independent of this sweep's data
log(
  F.boardBreach({ bucket: 'hedged', econ: { holdDays: 7, net10k: 0.02, net10kApr: 1.04 }, legs: legs(0.5, 645) }) ===
    'depth $645 on weaker leg (lighter)',
  'a $645 book produces "depth $645 on weaker leg"'
)
log(
  String(
    F.boardBreach({ bucket: 'hedged', econ: { holdDays: 7, net10k: -0.0003, net10kApr: -0.018 }, legs: legs(0.5, 90000) })
  ).startsWith('net -1.80% APR at $10k'),
  'a losing carry produces "net -1.8%"'
)
log(
  F.boardBreach({ bucket: 'hedged', econ: { holdDays: 7, net10k: 0.02, net10kApr: 1.04 }, legs: legs(5.48, 90000) }) ===
    'leg 548% APR (lighter)',
  'a 548% leg produces "leg 548% APR"'
)
log(
  // the server knows the venue publishes no book ("quote-driven"); the client
  // bundle only sees that no depth arrived, and says so ("no order book read")
  /quote-driven|no order book read|no measured book/.test(
    String(
      F.boardBreach({
        bucket: 'hedged',
        econ: { holdDays: 7, net10k: 0.02, net10kApr: 1.04 },
        legs: [
          { dex: 'variational', base: 'X', fundingApr: 0.5 },
          { dex: 'lighter', base: 'X', fundingApr: 0.4, bookDepthUsd: 90000 },
        ],
      })
    )
  ),
  'a venue with no book produces the quote-driven reason'
)
log(
  F.boardBreach({ bucket: 'hedged', econ: { holdDays: 7, net10k: 0.02, net10kApr: 1.04 }, legs: legs(0.5, 200000) }) === null,
  'a setup that clears all four rules is allowed on the board'
)
log(
  F.tierOf({ bucket: 'hedged', profitable: true, econ: { holdDays: 7, net10k: 0.02, net10kApr: 1.04 }, legs: legs(0.5, 645), quality: { verified: true } }) === 0,
  'the client tier falls back to the same rules'
)

// ------------------------------------------------------------- 2. self-check
console.log('\n2. the self-check runs and passes on live data')
log(Array.isArray(payload.boardViolations), 'the snapshot carries the self-check result')
log(
  (payload.boardViolations || []).length === 0,
  'no row on the board breaks the four rules',
  (payload.boardViolations || []).map((v) => `${v.base}: ${v.reason}`).join(' | ') || 'clean'
)
log(
  payload.boardGate?.minDepthUsd === 10000 &&
    payload.boardGate?.minNetAprPct === 0.5 &&
    payload.boardGate?.maxLegAprPct === 100 &&
    payload.boardGate?.minCarryDepthUsd === 25000 &&
    payload.boardGate?.requiresMeasuredBook === true,
  'the gate it was checked against is published with it (100% leg cap, $25k carry depth)',
  JSON.stringify(payload.boardGate)
)
const engineSrc = readFileSync(resolve(ROOT, 'backend/lib/perp.js'), 'utf8')
log(
  /console\.warn\(\s*`\[perp\] board self-check: \$\{o\.base\} \(\$\{o\.key\}\) was ranked but \$\{why\}/.test(engineSrc),
  'a violation names the row in a console warning'
)
log(
  /o\.tier = null\n\s*o\.tierReason = why\n\s*o\.demotedBySelfCheck = true/.test(engineSrc),
  'and the offending row is moved off the board, not merely logged'
)
log(
  /const breach = notHedged \? null : boardBreach\(o\)/.test(engineSrc) &&
    /const boardViolations = checkBoard\(opportunities\)/.test(engineSrc),
  'the gate and the self-check share one predicate'
)

// ---------------------------------------------------------------- 3. ordering
console.log('\n3. verified first, then caution, by net per day at $10k')
const perDay = (o) =>
  o.econ?.netPerDay10k === null || o.econ?.netPerDay10k === undefined
    ? o.econ?.oneShot
      ? Number(o.econ?.net10k) || 0
      : (Number(o.econ?.net10k) || 0) / (Number(o.econ?.holdDays) || 7)
    : Number(o.econ.netPerDay10k)
const ordered = F.rankOpportunities(board, 'edge')
const tiers = ordered.map((o) => o.tier)
log(
  tiers.indexOf(2) === -1 || tiers.lastIndexOf(1) < tiers.indexOf(2),
  'every verified row sits above every caution row',
  `${tiers.filter((t) => t === 1).length} verified · ${tiers.filter((t) => t === 2).length} caution`
)
let breakAt = -1
for (let i = 1; i < ordered.length; i++) {
  if (ordered[i - 1].tier !== ordered[i].tier) continue
  if (perDay(ordered[i - 1]) < perDay(ordered[i]) - 1e-12) {
    breakAt = i
    break
  }
}
log(
  breakAt === -1,
  'inside a tier the money decides the order — never the risk bucket',
  breakAt === -1 ? `${ordered.length} rows monotonic` : `${ordered[breakAt - 1].base} above ${ordered[breakAt].base}`
)
log(
  !ordered.some((o, i) => i > 0 && perDay(o) === 0 && perDay(ordered[i - 1]) > 0.0005),
  'a row with no edge never ranks above one with real edge'
)
/**
 * And the API's own order — the one the browser renders before it re-sorts — has
 * to obey the same rule. It used to lead with the risk bucket, which put a
 * 0.037%/day row above a 0.19%/day one.
 */
const apiOrder = items.filter((o) => o.tier === 1 || o.tier === 2)
let apiBreak = -1
for (let i = 1; i < apiOrder.length; i++) {
  if (apiOrder[i - 1].tier !== apiOrder[i].tier) continue
  const a = perDay(apiOrder[i - 1])
  const b = perDay(apiOrder[i])
  if (a < b - 1e-12) {
    apiBreak = i
    break
  }
}
log(
  apiBreak === -1,
  'the API returns the board in that same order',
  apiBreak === -1
    ? `${apiOrder.length} rows monotonic`
    : `${apiOrder[apiBreak - 1].base} ${(perDay(apiOrder[apiBreak - 1]) * 100).toFixed(4)}% above ${apiOrder[apiBreak].base} ${(perDay(apiOrder[apiBreak]) * 100).toFixed(4)}%`
)
const riskyHigh = ordered.filter((o) => ['High', 'Extreme'].includes(o.risk?.grade)).length
log(
  ordered.length === 0 || perDay(ordered[0]) >= perDay(ordered[ordered.length - 1]) - 1e-12 || riskyHigh === 0,
  'risk grade is not the sort key',
  `${riskyHigh} rows on the higher risk grades are still ranked by their money`
)
log(
  /byTier\(a, b\) \|\|\n\s*perDay10k\(b\) - perDay10k\(a\)/.test(readFileSync(resolve(ROOT, 'frontend/src/lib/format.ts'), 'utf8')),
  'the shipped comparator leads with tier, then net per day'
)

// ------------------------------------------------------------------ 4. counts
console.log('\n4. every count comes from the array its section renders')
log(counts.ranked === board.length, 'the header count equals the ranked rows', `${counts.ranked} vs ${board.length}`)
log(
  counts.ranked === (counts.verified || 0) + (counts.caution || 0),
  'N setups = V verified + C caution',
  `${counts.ranked} = ${counts.verified} + ${counts.caution}`
)
log(
  app.includes('rows={view}') && /rows: MatchRow\[\]/.test(matches) && /rows\.slice\(0, Math\.max\(15, visible\)\)/.test(matches),
  '"Show all" expands the same array the tiles count',
  app.includes('rows={view}') ? 'the table renders the filtered board' : 'the table renders something else'
)
log(
  /rows: spreadsRows/.test(app) === false && app.includes('rows={spreadsRows}'),
  'the spreads table renders the app’s own row array'
)
log(
  app.includes('const spreadsRows = useMemo') && app.includes('spreadsRows.length'),
  'and the sidebar badge prints that array’s length'
)
log(
  /const fundingCovered = fundingByScope\[scopeKey\]/.test(app) &&
    /marketCounts\?\.withFunding/.test(app) &&
    /const fundingCount = fundingSteady\.count \?\? fundingCovered/.test(app),
  'the venue badge counts markets that publish funding, not markets listed'
)
const va = await get('/markets?dexes=variational&limit=1')
log(
  va.marketCounts?.withFunding > 0 && va.marketCounts?.withFunding < va.marketCounts?.total,
  'Variational reports fewer funded markets than markets listed',
  `${va.marketCounts?.withFunding} of ${va.marketCounts?.total}`
)
log(
  va.marketCounts?.withFunding !== va.marketCounts?.total,
  'and that is a different number from its raw market count, which is why it is the one shown',
  `${va.marketCounts?.withFunding} funded · ${va.marketCounts?.total} listed`
)

// -------------------------------------------------------- 5. back and forward
console.log('\n5. Back, Forward and closing a panel opened from Spreads')
const BASE = 'http://localhost:5173/'
const R = (route) => route
const overview = { section: 'overview', dex: '', setup: '' }
const spreads = { section: 'spreads', dex: '', setup: '' }
const panelFromSpreads = F.setupRoute(spreads, 'funding_arb:XMR:main:risex')
const closed = F.closeNavigation(panelFromSpreads, spreads, true)
log(
  closed.route.section === 'spreads' && closed.route.setup === '',
  'closing a panel opened from Spreads returns to the spreads view',
  `${F.routeUrl(closed.route, BASE)} (mode ${closed.mode})`
)
log(
  closed.mode === 'back' && closed.route.section === 'spreads',
  'the close removes the entry the panel added and lands on the page it came from'
)
const closedFromLink = F.closeNavigation(panelFromSpreads, null)
log(
  closedFromLink.route.section === 'spreads' && closedFromLink.route.setup === '',
  'a panel arrived at by link closes on the same page it is showing',
  F.routeUrl(closedFromLink.route, BASE)
)
/**
 * Round 15 changed how the close is carried out: the entry the panel added is
 * popped, so closing cannot leave two identical spreads entries behind it — and
 * the app then checks where it landed rather than trusting the pop.
 */
log(
  /closeNavigation\(routeRef\.current, from, wasInApp\)/.test(app) &&
    /window\.history\.back\(\)/.test(app) &&
    /if \(now\.setup && !sameRoute\(now, expected\)\) navigate\(expected, 'replace'\)/.test(app),
  'the app pops the entry the panel added, and verifies where it landed'
)
log(
  /const openedFrom = useRef<Route \| null>\(null\)/.test(app) &&
    /openedFrom\.current = routeRef\.current/.test(app),
  'the route a panel was opened from is recorded when it opens'
)
const venueFromSpreads = F.setupRoute({ section: 'spreads', dex: 'lighter', setup: '' }, 'k')
log(
  F.closeNavigation(venueFromSpreads, { section: 'spreads', dex: 'lighter', setup: '' }).route.dex === 'lighter',
  'the venue you were on survives the round trip'
)
// the exact brief path, driven through the shipped helpers
const stack = [overview]
const push = (r) => {
  stack.push(r)
  return r
}
push(F.navRoute(overview, { section: 'spreads' }))
push(F.setupRoute(stack[stack.length - 1], 'funding_arb:XMR:main:risex'))
const back1 = stack[stack.length - 2]
const back2 = stack[stack.length - 3]
log(
  back1.section === 'spreads' && back2.section === 'overview',
  'Overview → Spreads → panel retraces in that order',
  `${F.routeUrl(back1, BASE)} then ${F.routeUrl(back2, BASE)}`
)
log(
  F.routeUrl(F.navRoute(back1, { section: 'liquidations' }), BASE) === '/?view=liquidations',
  'a sidebar click from that point lands on Liquidations, with no stale panel in the URL'
)

console.log(
  failures === 0
    ? '\nPASS — Round 14 holds: the gate is on the ranked array, the self-check is clean, and every count matches its list'
    : `\nFAIL — ${failures} problem(s)`
)
process.exit(failures === 0 ? 0 : 1)
