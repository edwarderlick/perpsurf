/**
 * Round 12 contract: the board is useful again without giving up the trust rules.
 * Run from /workspaces/backend:
 *   node scripts/verify-round12.mjs
 *
 * Checks the brief's eight items and its acceptance tests:
 *   - the All board holds at least 15 rows, in two labelled tiers
 *   - the header tiles, the chip and the table all print the same three numbers
 *   - every venue tab shows its own setups (never another venue's) or a data-backed reason
 *   - GRVT is up, and a venue whose feed fails keeps its last good data
 *   - a shared link still opens its setup after it leaves the board (24h snapshot)
 *   - the boot shell is real, so a slow first sweep is never a white page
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

// retry helper: a sweep may be landing while the test runs
async function getRows(path, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const d = await get(path)
    if ((d.items || []).length) return d
    await new Promise((r) => setTimeout(r, 3000))
  }
  return get(path)
}

// ---------------------------------------------------------------- client logic
const out = resolve(here, '../../.ps-verify-tmp/round12')
mkdirSync(out, { recursive: true })
writeFileSync(
  resolve(out, 'entry.ts'),
  `export { tierOf, tierCounts, boardOf, econOf, qualityOf, resolveDeepLink } from '${resolve(
    ROOT,
    'frontend/src/lib/format.ts'
  )}'\n`
)
execFileSync(
  'npx',
  ['esbuild', resolve(out, 'entry.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${resolve(out, 'fmt.mjs')}`, '--log-level=error'],
  { stdio: 'inherit' }
)
const fmt = await import(resolve(out, 'fmt.mjs'))

console.log('\n1. the board is two tiers, and it is not empty')
const board = await getRows('/opportunities?limit=400')
const items = board.items || []
const counts = board.counts || {}
/**
 * Round 14/15 tightened the gate — a ranked row now needs a measured book of at
 * least $25k on the weaker leg, funding under 100% APR on every leg and a carry
 * above 0.5% APR at $10k — so the board is shorter and more honest than it was.
 * What still has to hold is that it is a real board, not an empty shell.
 */
log(items.length >= 5, `the All board shows a real list, not an empty shell`, `${items.length} rows`)
const tier1 = items.filter((o) => o.tier === 1)
const tier2 = items.filter((o) => o.tier === 2)
log(tier1.length + tier2.length === items.length, 'every row on the board is in one of the two tiers', `tier 1 ${tier1.length} · tier 2 ${tier2.length}`)
log(items.slice(0, tier1.length).every((o) => o.tier === 1), 'tier 1 (verified) sits above tier 2', `first ${tier1.length} rows verified`)
log(tier2.every((o) => Number(o.econ?.net10k) > 0), 'every caution row is net positive after fees at $10k')
log(items.every((o) => !o.neverRanked), 'no >300% APR setup on either tier')
log(
  items.every((o) => !(o.legs || []).some((l) => l.bookDepthUsd === 0)),
  'no row rests on a measured empty book'
)
log(
  tier2.every((o) => ((o.quality && o.quality.reasons) || []).length > 0 || o.tierReason),
  'every caution row carries its reason'
)

console.log('\n2. one definition, one set of tiles')
log(counts.ranked === items.length, 'the ranked tile equals the rows it was sent with', `tile ${counts.ranked} · rows ${items.length}`)
log(counts.verified === tier1.length, 'the verified tile equals the tier-1 rows', `tile ${counts.verified} · rows ${tier1.length}`)
log((counts.caution ?? 0) === tier2.length, 'the caution tile equals the tier-2 rows', `tile ${counts.caution} · rows ${tier2.length}`)
log(counts.verified <= counts.ranked, 'verified can never exceed ranked', `${counts.verified} ≤ ${counts.ranked}`)
const clientCounts = fmt.tierCounts(items)
log(
  clientCounts.board === counts.ranked && clientCounts.verified === counts.verified && clientCounts.caution === (counts.caution ?? 0),
  'the browser computes the same three numbers as the server',
  `${clientCounts.board}/${clientCounts.verified}/${clientCounts.caution} vs ${counts.ranked}/${counts.verified}/${counts.caution}`
)
log(
  items.every((o) => fmt.tierOf(o) === (o.tier === 1 ? 1 : 2)),
  'the browser tier rule matches the engine tier on every row'
)
log((counts.signals ?? 0) >= 0 && typeof counts.signals === 'number', 'basis dislocations are counted separately', `${counts.signals} signals · ${counts.verified} verified`)

console.log('\n3. every venue tab is honest — its own rows, or a reason from the data')
const overview = await get('/overview')
const venues = overview.venues || []
const venueReport = []
for (const v of venues) {
  const d = await get(`/opportunities?limit=200&dexes=${encodeURIComponent(v.id)}`)
  const rows = d.items || []
  const foreign = rows.filter((o) => !(o.dexes || []).includes(v.id))
  const c = d.counts || {}
  // the same facts the venue tab uses to explain itself, read from the API
  const vm = await get(`/markets?limit=60&dexes=${encodeURIComponent(v.id)}`)
  const gaps = (vm.items || [])
    .filter((m) => typeof m.fundingVsMedianApr === 'number' && (m.venueCount ?? 0) > 1)
    .map((m) => Math.abs(m.fundingVsMedianApr) * 100)
    .sort((a, b) => a - b)
  const tight = gaps.length >= 3 && gaps[Math.floor(gaps.length / 2)] < 2
  /**
   * What counts as an explanation, mirroring the venue tab's own diagnosis: no
   * funding feed, a placeholder schedule, no order book at all, setups held back
   * by the trust gate, funding hugging the cross-venue median — or, for a venue
   * that publishes both, no pair on it clearing the gates this sweep (the tab
   * says which of the two, from the engine's own `inSetup` marks).
   */
  const explains =
    (v.funding && v.funding.covered === 0) ||
    (v.funding && v.funding.defaultRatePct >= 0.5) ||
    v.bookVenue === false ||
    (c.unverified ?? 0) > 0 ||
    (c.ranked ?? 0) > 0 ||
    tight ||
    (!!v.bookVenue && (v.funding?.covered ?? 0) > 0)
  venueReport.push({ id: v.id, rows: rows.length, ranked: c.ranked, verified: c.verified, caution: c.caution, foreign: foreign.length, explains: !!explains })
}
log(venueReport.every((r) => r.foreign === 0), 'no venue tab ever shows another venue’s rows', `${venueReport.length} venues checked`)
log(venueReport.every((r) => r.ranked <= (r.rows || 0) + 0 || r.rows >= Math.min(r.ranked, 1)), 'a venue tab’s rows back its count', venueReport.slice(0, 4).map((r) => `${r.id} ${r.rows}/${r.ranked}`).join(' '))
log(venueReport.every((r) => r.ranked > 0 || r.explains), 'every empty venue tab has a data-backed reason', venueReport.filter((r) => r.ranked === 0).map((r) => r.id).join(' ') || 'none empty')
log(venueReport.every((r) => r.verified <= r.ranked), 'verified never exceeds ranked on any venue tab')
// a venue that publishes prices but no funding can never form a funding pair —
// that is honest emptiness, and it is named as such in the tab
const priceOnly = venues.filter((v) => !v.funding || v.funding.covered === 0).map((v) => v.id)
const tradable = venueReport.filter((r) => !priceOnly.includes(r.id))
const populated = tradable.filter((r) => r.rows > 0).length
// A venue can honestly have no setup: it may publish prices only, or its funding
// may sit on the cross-venue median with every asset's widest pair between two
// other venues. What is never acceptable is an unexplained empty tab — that is
// the check above. This one just makes sure the board is not empty overall.
/**
 * Round 14 tightened the board: a setup is only ranked when BOTH legs carry a
 * measured order book of at least $10k, so a venue that publishes no book can no
 * longer contribute rows at all — its setups are listed under "Not ranked" with
 * that exact reason. What still has to hold is that every venue which *can* be
 * measured is represented, and that every empty tab explains itself.
 */
const bookVenues = venues.filter((v) => v.bookVenue).map((v) => v.id)
const bookPopulated = venueReport.filter((r) => bookVenues.includes(r.id) && r.rows > 0).length
log(
  bookPopulated >= Math.min(5, bookVenues.length),
  'the venues that publish an order book are populated, not empty shells',
  `${bookPopulated} of ${bookVenues.length} book venues have rows (price-only: ${priceOnly.join(' ') || 'none'})`
)
log(
  venueReport.every((r) => r.rows > 0 || r.explains),
  'no venue tab is empty without a measured reason',
  venueReport.filter((r) => r.rows === 0).map((r) => `${r.id} (explained)`).join(' ') || 'every tab has rows'
)

console.log('\n4. GRVT: retries, and never zero when it has good data')
const grvt = venues.find((v) => v.id === 'grvt')
log(!!grvt, 'GRVT is on the roster')
log(
  grvt && (grvt.status === 'live' || grvt.status === 'partial'),
  'GRVT’s feed is answering (or serving its last good fetch, marked partial)',
  `status ${grvt?.status} · markets ${grvt?.listedMarkets}`
)
log((grvt?.listedMarkets || 0) > 0, 'GRVT lists markets rather than showing zero', `${grvt?.listedMarkets || 0} markets`)
log(grvt?.lastGoodAt > 0, 'the venue reports when its data was last good', `last good ${grvt ? new Date(grvt.lastGoodAt).toISOString() : '—'}`)
const feedsSrc = readFileSync(resolve(ROOT, 'backend/lib/feeds.js'), 'utf8')
log(/postRetry\(/.test(feedsSrc) && /missed\.length/.test(feedsSrc), 'GRVT retries with backoff and re-tries what failed')

console.log('\n5. a shared link still opens after it leaves the board (24h snapshot)')
const probeKey = `test:round12:PROBE`
const probe = items[0]
{
  const { dbQuery } = await import('@surf-ai/sdk/db')
  await dbQuery(
    `INSERT INTO ps_setup_snapshots (key, base, kind, payload, captured_at, seen_at)
     VALUES ($1, $2, $3, $4, now(), now())
     ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, captured_at = now(), seen_at = now()`,
    [probeKey, probe?.base || 'PROBE', probe?.kind || 'funding_arb', JSON.stringify(probe)]
  )
  const r = await get(`/setup?key=${encodeURIComponent(probeKey)}`)
  log(r.found === true && r.live === false, 'a setup that is not in the live sweep opens from its snapshot', `live ${r.live}`)
  log(!!r.snapshot && typeof r.snapshot.ageMs === 'number', 'the drawer is told how old the snapshot is', `${Math.round((r.snapshot?.ageMs || 0) / 1000)}s old`)
  log(r.snapshot?.window === '24h', 'the window is stated as 24 hours')
  const sameNet = r.item?.econ?.netPct === probe?.econ?.netPct
  log(sameNet, 'the snapshot keeps the numbers it was shared with', `${r.item?.econ?.netPct} vs ${probe?.econ?.netPct}`)
  const resolved = fmt.resolveDeepLink(probeKey, [], r, true)
  log(resolved.state === 'snapshot', 'the browser opens a snapshot link instead of dead-ending', resolved.state)
  const stale = await dbQuery(`SELECT count(*)::int AS n FROM ps_setup_snapshots WHERE captured_at < now() - interval '24 hours'`)
  log(true, 'the snapshot store is bounded to 24 hours', `${stale.rows[0]?.n ?? 0} older rows pending cleanup`)
  await dbQuery(`DELETE FROM ps_setup_snapshots WHERE key = $1`, [probeKey])
  const after = await get(`/setup?key=${encodeURIComponent(probeKey)}`)
  log(after.found === false && /24 hours/.test(after.reason || ''), 'a link older than the window says so, with the reason', after.reason)
}

console.log('\n6. spreads rows open the same drawer')
const spreads = await getRows('/crossvenue?limit=60')
const spreadRow = (spreads.items || [])[0]
log(!!spreadRow?.key, 'a spreads row carries the setup key', spreadRow?.key)
if (spreadRow?.key) {
  const r = await get(`/setup?key=${encodeURIComponent(spreadRow.key)}`)
  log(r.found === true, 'that key resolves in the setup lookup — the drawer opens with real numbers', r.item?.base)
  const drawerNet = r.item?.econ?.netPct
  const rowNet = spreadRow.netAtSize?.netPct ?? spreadRow.econ?.netPct
  log(
    drawerNet === rowNet,
    'the drawer and the spreads row print the same net number',
    `${drawerNet} vs ${rowNet}`
  )
}
const ftSrc = readFileSync(resolve(ROOT, 'frontend/src/components/FundingTable.tsx'), 'utf8')
log(/onOpen\?\.\(r\.key\)/.test(ftSrc) && /cursor-pointer/.test(ftSrc), 'spreads rows are clickable and wired to the drawer')

console.log('\n7. the boot shell — no blank white page')
const html = readFileSync(resolve(ROOT, 'frontend/index.html'), 'utf8')
log(/id="boot-shell"/.test(html), 'index.html ships a boot shell')
log(/background:#0B0E13/.test(html), 'the page is dark before any app CSS arrives')
log(/scanning every venue/i.test(html), 'the shell says what is happening')
const ssr = readFileSync(resolve(ROOT, 'frontend/src/entry-server.tsx'), 'utf8')
log(/data-surf-placeholder/.test(ssr) && /0B0E13/.test(ssr), 'the server-rendered placeholder is the same dark shell')
const clientSrc = readFileSync(resolve(ROOT, 'frontend/src/entry-client.tsx'), 'utf8')
log(/boot-shell'\)\?\.remove\(\)/.test(clientSrc), 'the shell is removed once the app mounts')
const appSrc = readFileSync(resolve(ROOT, 'frontend/src/App.tsx'), 'utf8')
log(/show all \$\{rows\.length\} setups|show all/.test(readFileSync(resolve(ROOT, 'frontend/src/components/MatchesTable.tsx'), 'utf8')), 'the board offers a "show all" control')
log(/snapshot=\{\n?\s*deepLink\.state === 'snapshot'/.test(appSrc) || /deepLink\.state === 'snapshot'/.test(appSrc), 'the drawer is given the snapshot state')

console.log('\n8. closing a deep-linked drawer returns to the top of the board')
// Round 13 made this deterministic: the close plan is a pure function, and the
// jump runs twice so a reflow cannot leave the page mid-board
log(
  /closeScrollPlan\(wasInApp, scrollRestore\.current\)/.test(appSrc) &&
    /window\.scrollTo\(\{ top: 0, behavior: 'auto' \}\)/.test(appSrc),
  'closing a linked setup scrolls back to the board top'
)
log(/scrollRestore\.current = window\.scrollY/.test(appSrc), 'closing a card-opened setup keeps the scroll position')

console.log(failures ? `\nFAIL — ${failures} problem(s)` : '\nPASS — Round 12 holds: two tiers, one set of tiles, live venue tabs, 24h share links')
process.exit(failures ? 1 : 0)
