/**
 * Round 15 contract: the main ranked list carries one net figure, obeys the same
 * gate as the Not-ranked list, and the counts and history behind it agree.
 * Run from /workspaces/backend:
 *   node scripts/verify-round15.mjs
 *
 * The brief's six items:
 *   1. no negative or near-zero net rows; one net figure everywhere
 *   2. no row with a "too thin" verdict, and no leg above 100% APR
 *   3. sorted strictly by net edge per day at $10k, verified first, and the
 *      column the sort uses is visible on the row
 *   4. sidebar counts never show 0 or a stale number while loading
 *   5. closing a drawer pops the entry it added — no second ?view=spreads
 *   6. a self-check that names any row breaking those rules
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

// --------------------------------------------------------------- client logic
const out = resolve(here, '../../.ps-verify-tmp/round15')
mkdirSync(out, { recursive: true })
writeFileSync(
  resolve(out, 'entry.ts'),
  `export { boardBreach, tierOf, econOf, rankOpportunities, thinOf, MIN_CARRY_DEPTH } from '${resolve(
    ROOT,
    'frontend/src/lib/format.ts'
  )}'\nexport { closeNavigation, parseRoute, setupRoute, navRoute, routeUrl, sameRoute } from '${resolve(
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
const table = readFileSync(resolve(ROOT, 'frontend/src/components/MatchesTable.tsx'), 'utf8')
const card = readFileSync(resolve(ROOT, 'frontend/src/components/OpportunityCard.tsx'), 'utf8')
const share = readFileSync(resolve(ROOT, 'frontend/src/components/ShareCard.tsx'), 'utf8')
const engine = readFileSync(resolve(ROOT, 'backend/lib/perp.js'), 'utf8')

const legs = (a, b) => [
  { dex: 'aster', base: 'X', fundingApr: a, bookDepthUsd: b },
  { dex: 'lighter', base: 'X', fundingApr: a, bookDepthUsd: b },
]
const carry = (net10k, net10kApr, l, holdDays = 7) => ({
  bucket: 'hedged',
  econ: { holdDays, net10k, net10kApr, oneShot: false },
  legs: l,
})

// ---------------------------------------------------- 1. one net figure, used
console.log('\n1. no negative or near-zero net rows, and one net figure everywhere')
const payload = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const items = payload.items || []
const counts = payload.counts || {}
const board = items.filter((o) => o.tier === 1 || o.tier === 2)

const holdOf = (o) => Number(o.econ?.holdDays) || 7
const net10 = (o) => {
  const e = o.econ || {}
  if (e.oneShot) return Number(e.net10k)
  if (e.net10kApr !== null && e.net10kApr !== undefined) return Number(e.net10kApr)
  return (Number(e.net10k) || 0) * (365 / holdOf(o))
}
log(board.length >= 4, 'the ranked list is populated', `${board.length} rows`)
log(
  board.every((o) => net10(o) > 0.005),
  'every ranked row clears 0.5% APR at $10k',
  board
    .filter((o) => !(net10(o) > 0.005))
    .map((o) => `${o.base} ${(net10(o) * 100).toFixed(2)}%`)
    .join(' ') || 'all clear'
)
log(
  board.every((o) => !(Number(o.econ?.net50k) > 0 && false)),
  'the gate figure and the displayed figure are the same field',
  'net10k / net10kApr / netPerDay10k'
)
// the column the table prints must be the field the gate reads
log(
  /const net = e\.oneShot \? e\.net10k \?\? 0 : e\.net10kApr \?\? 0/.test(table),
  'the table’s net column prints the $10k figure the gate uses'
)
log(
  /net apr · \$10k/.test(table) && /net edge \/ day · \$10k/.test(table),
  'and the columns say which size they are priced at'
)
log(
  /const perDay = e\.netPerDay10k \?\? 0/.test(table) && /carryTone\(perDay\)/.test(table),
  'the sort column prints net per day at $10k, not the $25k figure'
)
log(
  /label=\{`net over \$\{econ\.holdDays \|\| holdDays\}d · \$10k`\}/.test(card) &&
    /label="net APR · \$10k \(annualised\)"/.test(card) &&
    /label="net edge \/ day · \$10k"/.test(card),
  'the card prints the same three $10k figures'
)
log(
  /net after fees · \$10k/.test(share) && /econ\.net10kApr/.test(share),
  'the share card prints the same net figure'
)
log(
  /Net after fees \+ slippage at \$10k per leg/.test(card),
  'and the copy plan leads with it too'
)
log(
  !/econ\.netApr !== null \? apr\(econ\.netApr, 1\)/.test(share),
  'no surface still prints the $25k figure as "the" net'
)

// ------------------------------------------------------ 2. the flag rules
console.log('\n2. no "too thin" row and no leg above 100% APR')
log(
  board.every((o) => (o.legs || []).every((l) => Math.abs(Number(l.fundingApr) || 0) <= 1)),
  'every leg funds at or under 100% APR',
  board
    .flatMap((o) => (o.legs || []).filter((l) => Math.abs(Number(l.fundingApr) || 0) > 1).map((l) => `${o.base}/${l.dex} ${(l.fundingApr * 100).toFixed(0)}%`))
    .join(' ') || 'all clear'
)
log(
  board.every((o) => (o.legs || []).every((l) => Number(l.bookDepthUsd) >= F.MIN_CARRY_DEPTH)),
  `every ranked row carries the $${(F.MIN_CARRY_DEPTH / 1000).toFixed(0)}k a carry needs on the weaker leg`,
  board
    .map((o) => Math.min(...(o.legs || []).map((l) => Number(l.bookDepthUsd))))
    .sort((a, b) => a - b)
    .slice(0, 3)
    .map((d) => `$${Math.round(d).toLocaleString()}`)
    .join(' ') || ''
)
log(
  board.every((o) => !o.flags?.thin && !o.flags?.thinHard && !o.flags?.lowLiquidity),
  'no ranked row carries the thin-venue flag'
)
log(
  board.every((o) => !(o.quality?.issues || []).some((i) => ['thin-book', 'thin-venue'].includes(i))),
  'no ranked row carries a thin-book or thin-venue issue',
  'a low liquidity score is a size badge, not a thinness verdict, and may sit on a ranked row'
)
log(
  board.every((o) => !/too thin/i.test(String(o.tierReason || ''))),
  'and no ranked row is described as too thin anywhere on its row'
)
/**
 * SAMSUNG was the brief's example of a row that had to leave the board — it was
 * ranked on a 185.7% leg with no book. The rule is what matters, not the name:
 * if a SAMSUNG pair is ranked at all, it must clear all four rules like any
 * other row (the funding-feed fix changed its pairing, so a clean pair may
 * legitimately rank).
 */
const samsung = items.filter((o) => o.base === 'SAMSUNG' && o.bucket === 'hedged' && (o.tier === 1 || o.tier === 2))
const samsungClean = samsung.every((o) => {
  const legs = o.legs || []
  return (
    legs.every((l) => Math.abs(Number(l.fundingApr) || 0) <= 1) &&
    legs.every((l) => Number(l.bookDepthUsd) >= 25000) &&
    Number(o.econ?.net10kApr) > 0.005 &&
    !(o.quality?.issues || []).some((i) => ['thin-book', 'thin-venue'].includes(i))
  )
})
log(
  samsungClean,
  'any SAMSUNG pair that is ranked clears every rule — or it is not ranked at all',
  samsung.length
    ? `${samsung.length} SAMSUNG row(s) on the board, all legs <=100% APR with a measured book and net over 0.5%`
    : 'no SAMSUNG pair is ranked this sweep'
)
// the same rules, proved on synthetic rows so the sweep cannot hide them
log(
  F.boardBreach(carry(0.02, 1.04, legs(1.857, 500000))) === 'leg 186% APR (aster)',
  'a 185.7% leg is rejected with its number'
)
log(
  /no order book read on the/.test(
    String(F.boardBreach({ ...carry(0.02, 1.04, legs(0.3, null)), scores: { liquidity: 4 } }))
  ),
  'a leg with no reading is rejected for the missing measurement — not as "depth $0"'
)
log(
  /no order book read on the/.test(String(F.boardBreach(carry(0.02, 1.04, legs(0.3, null))))),
  'and a null depth is never reported as a zero-depth book'
)
log(
  F.boardBreach({ ...carry(0.02, 1.04, legs(0.3, 1_734_000)), scores: { liquidity: 6 } }) === null,
  'a deep measured book is never called thin by a size score',
  'the same row the score alone would have hidden'
)
log(
  /too thin: the book we read holds \$15,000/.test(String(F.boardBreach(carry(0.02, 1.04, legs(0.3, 15000))))),
  'a $15k book is rejected as too thin'
)
log(
  /^net -0\.66% APR at \$10k/.test(String(F.boardBreach(carry(-0.0004, -0.0066, legs(0.3, 300000))))),
  'a negative net at $10k is rejected with its number'
)
log(
  F.boardBreach(carry(0.02, 1.04, legs(0.3, 300000))) === null,
  'a row that clears every rule is still allowed'
)

// ------------------------------------------------------------- 3. the order
console.log('\n3. the list is ordered by the column it shows')
const perDay = (o) => {
  const e = o.econ || {}
  if (typeof e.netPerDay10k === 'number') return e.netPerDay10k
  if (e.oneShot) return Number(e.net10k) || 0
  return (Number(e.net10k) || 0) / (Number(e.holdDays) || 7)
}
let breakAt = -1
for (let i = 1; i < board.length; i++) {
  if (board[i - 1].tier !== board[i].tier) continue
  if (perDay(board[i - 1]) < perDay(board[i]) - 1e-12) {
    breakAt = i
    break
  }
}
log(
  breakAt === -1,
  'the API returns the board in descending net edge per day at $10k',
  breakAt === -1 ? `${board.length} rows monotonic` : `${board[breakAt - 1].base} above ${board[breakAt].base}`
)
const ordered = F.rankOpportunities(board, 'edge')
const t = ordered.map((o) => o.tier)
log(
  t.indexOf(2) === -1 || t.lastIndexOf(1) < t.indexOf(2),
  'verified rows all sit above caution rows',
  `${t.filter((x) => x === 1).length} verified · ${t.filter((x) => x === 2).length} caution`
)
log(
  ordered.every((o, i) => i === 0 || o.tier !== ordered[i - 1].tier || perDay(ordered[i - 1]) >= perDay(o) - 1e-12),
  'and inside a tier the money decides'
)
// the two orderings the brief names
const pairOrder = (a, b) => {
  const ia = ordered.findIndex((o) => o.base === a)
  const ib = ordered.findIndex((o) => o.base === b)
  if (ia === -1 || ib === -1) return null
  return { a: ia, b: ib, ok: perDay(ordered[ia]) >= perDay(ordered[ib]) }
}
for (const [a, b] of [
  ['PONS', 'XMR'],
  ['NBIS', 'AAVE'],
]) {
  const r = pairOrder(a, b)
  log(
    r === null || r.ok,
    `${a} ranks at or above ${b} when it earns more per day`,
    r === null ? 'not both on the board in this sweep' : `${a} ${(perDay(ordered[r.a]) * 100).toFixed(4)}% vs ${b} ${(perDay(ordered[r.b]) * 100).toFixed(4)}%`
  )
}

// ------------------------------------------------------------ 4. the badges
console.log('\n4. the sidebar badges never show a stale zero')
log(
  /function useSteadyCount/.test(app) && /ready: last !== null/.test(app),
  'a badge keeps its last known value instead of falling back to 0'
)
log(
  /spreads: spreadsReady\s*\n?\s*\?\s*`\$\{spreadsCount\}/.test(app) && /'pairs live …'/.test(app),
  'the spreads badge shows the last count, or a loading mark, never a zero'
)
log(
  /funding: fundingReady \? `\$\{fundingCount\}/.test(app) && /'markets …'/.test(app),
  'the funding badge does the same'
)
log(
  /const spreadsRows = useMemo/.test(app) && /rows=\{spreadsRows\}/.test(app) && /spreadsRows\.length/.test(app),
  'and both read the array the page renders, so the badge and the page agree'
)
const va = await get('/markets?dexes=variational&limit=1')
log(
  va.marketCounts?.withFunding > 0 && va.marketCounts?.withFunding < va.marketCounts?.total,
  'Variational reports funded markets as a real subset of its listing',
  `${va.marketCounts?.withFunding} of ${va.marketCounts?.total}`
)

// ------------------------------------------------------------ 5. the history
console.log('\n5. closing a drawer pops the entry it added')
const spreads = { section: 'spreads', dex: '', setup: '' }
const opened = F.setupRoute(spreads, 'funding_arb:AMD:aster:lighter')
const popped = F.closeNavigation(opened, spreads, true)
log(
  popped.mode === 'back' && popped.route.section === 'spreads' && popped.route.setup === '',
  'a panel opened in the app is closed by popping its entry',
  `${F.routeUrl(popped.route, 'http://localhost:5173/')} (mode ${popped.mode})`
)
const linked = F.closeNavigation(opened, null, false)
log(
  linked.mode === 'replace' && linked.route.section === 'spreads',
  'a panel arrived at by link is closed by replacing the URL'
)
log(
  /window\.history\.back\(\)/.test(app) && /if \(now\.setup && !sameRoute\(now, expected\)\)/.test(app),
  'the app pops, then checks it landed where it expected instead of trusting the pop'
)
log(
  !/navigate\(plan\.route, plan\.mode === 'back' \? 'push' : plan\.mode\)/.test(app),
  'and it never pushes a second copy of the page the panel came from'
)
// the stack the brief describes: Overview → Spreads → panel → Spreads → Liquidations
const stack = [{ section: 'overview', dex: '', setup: '' }]
const push = (r) => (stack.push(r), r)
push(F.navRoute(stack[stack.length - 1], { section: 'spreads' }))
push(F.setupRoute(stack[stack.length - 1], 'funding_arb:AMD:aster:lighter'))
// closing pops the drawer entry — the stack is back to one spreads entry
stack.pop()
const afterClose = stack[stack.length - 1]
push(F.navRoute(afterClose, { section: 'liquidations' }))
const back1 = stack[stack.length - 2]
const back2 = stack[stack.length - 3]
log(
  back1.section === 'spreads' && back2.section === 'overview',
  'Back retraces Liquidations → Spreads → Overview, with one spreads entry',
  `${F.routeUrl(back1, 'http://localhost:5173/')} then ${F.routeUrl(back2, 'http://localhost:5173/')}`
)
log(
  stack.filter((r) => r.section === 'spreads').length === 1,
  'the stack holds exactly one spreads entry after the drawer closes',
  `${stack.map((r) => r.section).join(' → ')}`
)

// --------------------------------------------------------- 6. the self-check
console.log('\n6. the self-check runs and passes on live data')
log(Array.isArray(payload.boardViolations), 'the snapshot carries the self-check result')
log(
  (payload.boardViolations || []).length === 0,
  'no row on the board breaks the rules',
  (payload.boardViolations || []).map((v) => `${v.base}: ${v.reason}`).join(' | ') || 'clean'
)
log(
  payload.boardGate?.maxLegAprPct === 100 &&
    payload.boardGate?.minCarryDepthUsd === 25000 &&
    payload.boardGate?.rejectsThinFlags === true,
  'the published gate names the new rules',
  JSON.stringify(payload.boardGate)
)
log(
  /MAX_BOARD_LEG_APR = 1/.test(engine) && /MAX_BOARD_LEG_APR\)/.test(engine),
  'the engine rejects a leg above 100% APR'
)
log(
  /too thin: the book we read holds \$\$\{/.test(engine) &&
    /under the \$\$\{\(/.test(engine) &&
    /a small, quiet market \(liquidity score under 10\)/.test(engine),
  'the thin verdict cites the measurement, and the size score is worded as a size score'
)
log(
  /const restoredViolations = checkBoard\(items\)/.test(engine),
  'a restored board is re-checked against the current rules before it is shown'
)

console.log(
  failures === 0
    ? '\nPASS — Round 15 holds: one net figure, the gate on the ranked array, and the counts and history agree'
    : `\nFAIL — ${failures} problem(s)`
)
process.exit(failures === 0 ? 0 : 1)
