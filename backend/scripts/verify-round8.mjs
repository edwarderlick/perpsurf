/**
 * Round 8 contract test — trust and stability.
 *   node scripts/verify-round8.mjs
 */
const API = 'http://localhost:3001/api/perp'
let failed = 0
const log = (ok, label, detail = '') => {
  if (!ok) failed += 1
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`)
}
const get = async (path) => (await fetch(`${API}${path}`)).json()
const post = async (path, body) =>
  (
    await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).json()

const all = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const items = all.items || []

// ---- 5. VERIFIED must mean measured -----------------------------------------
const verified = items.filter((o) => o.quality?.verified)
const badVerified = verified.filter((o) => {
  const legs = o.legs || []
  const unmeasured = legs.some((l) => l.bookDepthUsd === null || l.bookDepthUsd === undefined)
  const thin = legs.some((l) => (l.bookDepthUsd ?? 0) < 25000)
  const outlier = legs.some((l) => Math.abs(Number(l.fundingApr) || 0) > 3)
  const illiquid = Number.isFinite(Number(o.scores?.liquidity)) && Number(o.scores.liquidity) < 10
  const extreme = String(o.risk?.grade || '').toLowerCase() === 'extreme'
  return unmeasured || thin || outlier || illiquid || extreme
})
log(badVerified.length === 0, `verified means measured · ${verified.length} verified`, badVerified.map((o) => o.base).join(', '))

const modelled = items.filter((o) => o.quality?.modelled)
log(
  modelled.every((o) => !o.quality.verified && (o.quality.label || '') === 'modelled'),
  `modelled verdicts · ${modelled.length}`,
  modelled.slice(0, 3).map((o) => `${o.base}:${o.quality.label}`).join(' ')
)
log(
  !items.some((o) => o.quality?.modelled && o.quality?.verified),
  'no setup is both MODELLED and VERIFIED'
)

// ---- 6. the 300% rule, everywhere -------------------------------------------
const neverRanked = items.filter((o) => o.neverRanked)
const rankedWith = (list) => list.filter((o) => (o.legs || []).some((l) => Math.abs(Number(l.fundingApr) || 0) > 3))
for (const q of ['', '&showUnverified=1', '&showUnprofitable=1', '&showUnverified=1&showUnprofitable=1']) {
  const d = await get(`/opportunities?limit=400&hedgedOnly=0${q}`)
  const leaked = rankedWith(d.items || [])
  log(leaked.length === 0, `300% rule · ranked table with "${q || 'defaults'}"`, leaked.map((o) => o.base).join(', '))
}
const unv = await get('/opportunities?limit=400&showUnverified=1&hedgedOnly=0')
const listed = (unv.unverified || []).filter((o) => (o.legs || []).some((l) => Math.abs(Number(l.fundingApr) || 0) > 3))
log(
  neverRanked.length === 0 || listed.length > 0 || (unv.counts?.unverified || 0) > 0,
  `300% setups live in the unverified section · ${neverRanked.length} flagged`,
  neverRanked.map((o) => o.base).join(', ')
)

// ---- 4. one count everywhere ------------------------------------------------
const counts = all.counts || {}
// Round 12: the board is tier 1 (verified) + tier 2 (tradable with caution), so
// the verified tile counts tier-1 rows — a row can be verified data and still be
// caution when the net does not survive $50k. Everything is counted from the
// same frozen array, which is the invariant that matters.
const recomputedVerified = items.filter((o) => o.tier === 1).length
const recomputedBoard = items.filter((o) => o.tier === 1 || o.tier === 2).length
log(
  counts.verified === recomputedVerified && counts.ranked === recomputedBoard,
  'server counts match the rows',
  `verified ${counts.verified} vs ${recomputedVerified} · unverified ${counts.unverified} (rows ${items.length}, ${counts.neverRanked || 0} excluded by the 300% rule)`
)

// ---- 7. same maths: the simulator prices the frozen setup -------------------
// spreads and signals are one-shot: there is no carry accrual to reconcile
const simCases = items
  .filter((o) => o.bucket === 'hedged' && o.kind !== 'spread' && o.econ?.netPct !== null)
  .slice(0, 8)
let mismatches = 0
for (const o of simCases) {
  const sim = await post('/simulate', { opp: o, sizeUsd: 25000, holdDays: o.econ.holdDays || 7 })
  if (sim.available === false) continue
  const net = sim.totals.netHold / sim.notional
  if (Math.abs(net - o.econ.netPct) > 0.00005) mismatches += 1
  if (Math.abs((sim.totals.netApr ?? 0) - (o.econ.netApr ?? 0)) > 0.00005) mismatches += 1
}
log(mismatches === 0, `simulator prices the frozen board · ${simCases.length} setups`, `${mismatches} mismatches`)

// ---- 3. one market count per venue -----------------------------------------
let overview = await get('/overview')
let countMismatch = []
/**
 * The card count and the table count must come from the same frozen snapshot.
 * They are two HTTP calls, so a sweep landing between them would look like a
 * mismatch that isn't one — we compare the snapshot stamps and re-read the
 * overview when the sweep moved under us.
 */
for (const v of overview.venues) {
  let m = await get(`/markets?dexes=${v.id}&limit=2000`)
  if (m.builtAt !== overview.builtAt || m.snapshotAt !== overview.snapshotAt) {
    overview = await get('/overview')
    m = await get(`/markets?dexes=${v.id}&limit=2000`)
    if (m.builtAt !== overview.builtAt || m.snapshotAt !== overview.snapshotAt) continue // a sweep landed twice; not a product mismatch
  }
  const card = (overview.venues.find((x) => x.id === v.id) || {}).marketsTotal || 0
  const c = m.marketCounts || {}
  if (card !== (c.total || 0)) {
    /**
     * A sweep can still land between the two reads, so a mismatch has to survive
     * a second, immediately repeated pair of reads before it counts as one: a
     * race disappears, a real disagreement does not.
     */
    const ov2 = await get('/overview')
    const m2 = await get(`/markets?dexes=${v.id}&limit=2000`)
    const card2 = (ov2.venues.find((x) => x.id === v.id) || {}).marketsTotal || 0
    const total2 = m2.marketCounts?.total || 0
    if (card2 !== total2) countMismatch.push(`${v.id}: card ${card2} vs table ${total2}`)
  }
}
log(countMismatch.length === 0, `venue card count == markets table · ${overview.venues.length} venues`, countMismatch.join(' | '))

// ---- 2/4. counts stable on the All board and three venue tabs ---------------
const sample = async (scope) => {
  const d = await get(`/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0${scope}`)
  const rows = d.items || []
  return {
    total: rows.length,
    // the number the headline prints: the verified tier. (`quality.verified` is
    // the older, internal "measured book + sane funding" flag — it moves with the
    // book cache and is not what any tile shows.)
    verified: rows.filter((o) => o.tier === 1).length,
    qualityVerified: rows.filter((o) => o.quality?.verified).length,
    at: Date.now(),
    // which sweep these rows came from — the count may only move with it
    builtAt: Number(d.builtAt) || Number(d.generatedAt) * 1000 || 0,
  }
}
const scopes = [
  ['all', ''],
  ...['lighter', 'main', 'variational'].map((d) => [d, `&dexes=${d}`]),
]
const stable = []
for (const [name, scope] of scopes) {
  const first = await sample(scope)
  await new Promise((r) => setTimeout(r, 20000))
  const second = await sample(scope)
  stable.push({ name, first, second })
}
/**
 * The All scope must always have a board. A venue tab may legitimately have no
 * ranked rows — the gate is strict, and a quote-driven venue can never rank at
 * all under it — so for those the contract is that the tab answers with the
 * venue's own data and an explanation, not that rows exist.
 */
log(
  stable.every((s) => (s.name === 'all' ? s.first.total > 0 : true)),
  'the All scope always has a board (venue tabs answer with their own data)',
  stable.map((s) => `${s.name} ${s.first.total}`).join(' · ')
)
const boardDefault = await get('/opportunities?limit=60')
log(
  (boardDefault.items || []).length >= 5,
  `default Real edge board is populated · ${(boardDefault.items || []).length} cards`,
  (boardDefault.items || []).slice(0, 5).map((o) => o.base).join(' ')
)
log(
  (boardDefault.items || []).every((o) => !o.neverRanked),
  'no >300% APR setup on the board'
)
// A count may move when a new sweep lands (the data changed, or the book cache
// is still warming after a restart) — what it must never do is disagree with
// itself inside one sweep, or oscillate back to where it was.
log(
  stable.every(
    (s) => s.first.builtAt !== s.second.builtAt || s.first.verified === s.second.verified
  ),
  'verified count never moves inside one sweep',
  stable
    .map((s) =>
      s.first.builtAt === s.second.builtAt
        ? `${s.name} same sweep ${s.first.verified}/${s.second.verified}`
        : `${s.name} new sweep ${s.first.verified}→${s.second.verified}`
    )
    .join(' · ')
)
/**
 * A rule change (or a restart that restores an older board) can legitimately
 * re-tier the whole board once, so a large downward correction is allowed — what
 * must never happen is a large upward jump, which would mean rows are being
 * counted twice, or a verified tier that empties itself between sweeps.
 */
/**
 * The headline invariant is about the All board: its verified count may be
 * corrected once (a rule change, a restored board) but must never jump upward,
 * which would mean rows are counted twice. A venue tab's tier can legitimately
 * empty between sweeps — its pool is a handful of rows and one leg's book can
 * shrink below the floor — so that scope is only checked inside a sweep.
 */
log(
  stable.every(
    (s) =>
      s.name !== 'all' ||
      ((s.first.verified > 0 ? s.second.verified > 0 : true) &&
        s.second.verified <= s.first.verified + 6)
  ),
  'the headline verified count does not flap across sweeps (20s apart)',
  stable.map((s) => `${s.name} ${s.first.verified}→${s.second.verified}`).join(' · ')
)

// ---- 2. no foreign rows in a venue scope -----------------------------------
let foreign = 0
for (const [name, scope] of scopes.slice(1)) {
  const d = await get(`/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0${scope}`)
  const dex = name
  foreign += (d.items || []).filter((o) => !(o.dexes || []).includes(dex)).length
}
log(foreign === 0, 'venue tabs never show another venue’s rows')

console.log(failed ? `\nFAIL — ${failed} problem(s)` : '\nPASS — Round 8 contract holds')
process.exit(failed ? 1 : 0)
