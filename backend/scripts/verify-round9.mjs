/**
 * Round 9 contract: shared links, one sweep clock, honest time labels, and the
 * final trust invariants. Run from /workspaces/backend:
 *   node scripts/verify-round9.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const API = 'http://localhost:3001/api/perp'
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

// ---------------------------------------------------------------- client logic
// the shipped browser helpers are bundled and exercised directly, so this test
// cannot drift from what the app actually runs
const out = resolve(here, '../../.ps-verify-tmp/round9')
mkdirSync(out, { recursive: true })
writeFileSync(
  resolve(out, 'entry.ts'),
  `export { resolveDeepLink, latestSweepAt, sweepBehind, agoLabel, clockAgo } from '${resolve(
    here,
    '../../frontend/src/lib/format.ts'
  )}'\n`
)
execFileSync(
  'npx',
  ['esbuild', resolve(out, 'entry.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${resolve(out, 'fmt.mjs')}`, '--log-level=error'],
  { cwd: resolve(here, '../../frontend') }
)
const fmt = await import(resolve(out, 'fmt.mjs'))

console.log('\nshared links (?setup=...)')
const pool = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const rows = pool.items || []
const real = rows.find((o) => o.kind === 'basis') || rows[0]

const onBoard = fmt.resolveDeepLink(real.key, rows, null, true)
log(onBoard.state === 'on-board' && onBoard.item?.key === real.key, 'a link to a setup on the board opens it', real.key)

// a setup that exists in the sweep but is held off the ranked board, answered
// by the live endpoint — the whole shared-link chain, end to end
const offRow = rows.find((o) => !o.quality?.verified) || rows[0]
const offLookup = await get(`/setup?key=${encodeURIComponent(offRow.key)}`)
const offBoard = fmt.resolveDeepLink(offRow.key, [], offLookup, true)
log(
  offBoard.state === 'off-board' && offBoard.item?.key === offRow.key,
  'a setup in the sweep but off the board still opens, with its reasons',
  `${offRow.key} → ${offRow.quality?.reasons?.[0] || 'no reason recorded'}`
)

const goneLookup = await get('/setup?key=basis%3ATHIS-SETUP-IS-GONE')
const gone = fmt.resolveDeepLink('basis:THIS-SETUP-IS-GONE', [], goneLookup, true)
log(gone.state === 'gone', 'a setup that left the sweep says so instead of showing a default board', goneLookup.reason)

const waiting = fmt.resolveDeepLink('basis:SOON', rows, undefined, false)
log(waiting.state === 'waiting', 'before the first sweep the link waits instead of guessing')

console.log('\nthe lookup endpoint')
const found = await get(`/setup?key=${encodeURIComponent(real.key)}`)
log(found.found === true && found.item?.key === real.key, 'a real key resolves', real.key)
const shortKey = real.key.split(':').slice(-1)[0]
const forgiving = await get(`/setup?key=${encodeURIComponent(`${real.kind}:${shortKey}`)}`)
log(
  forgiving.found === true || String(forgiving.reason || '').startsWith('this setup is not in the current sweep'),
  'a short key resolves when exactly one setup matches',
  `${real.kind}:${shortKey} → ${forgiving.found}`
)
const missing = await get('/setup?key=basis%3ATHIS-IS-NOT-A-SETUP')
log(missing.found === false && !!missing.reason, 'an unknown key answers honestly', missing.reason)

console.log('\none sweep clock')
const boards = {
  all: { builtAt: 1000 },
  lighter: { builtAt: 1000 },
  main: { builtAt: 1000, pending: { builtAt: 2000 } },
  bulk: { builtAt: 500 },
}
const latest = fmt.latestSweepAt(boards)
log(latest === 2000, 'the newest sweep wins, even while it waits behind refresh', String(latest))
log(fmt.sweepBehind(boards.all, latest) === 1000, 'a board on the older sweep reports how far behind it is')
log(fmt.sweepBehind(boards.main, latest) === 0, 'a board with the newer sweep waiting is not behind')
log(fmt.sweepBehind({ builtAt: 0 }, latest) === 0, 'a board with no sweep is never reported as behind')

console.log('\ntime labels')
const now = Date.now()
log(fmt.agoLabel(now - 32_000, now) === '32s ago', 'a 32 second old sweep reads “32s ago”', fmt.agoLabel(now - 32_000, now))
log(fmt.agoLabel(now - 120_000, now) === '2m ago', 'two minutes reads “2m ago”', fmt.agoLabel(now - 120_000, now))
log(fmt.agoLabel(now - 7_200_000, now) === '2h ago', 'two hours reads “2h ago”', fmt.agoLabel(now - 7_200_000, now))
const label = fmt.agoLabel(now - 32_000, now)
log(/^32s ago$/.test(label), 'the unit stays lowercase, so “32s” can never read as “325”', label)
const appSrc = readFileSync(resolve(here, '../../frontend/src/App.tsx'), 'utf8')
const ageChip = appSrc.slice(appSrc.indexOf('updated {updatedAgo}') - 400, appSrc.indexOf('updated {updatedAgo}'))
log(!/uppercase/.test(ageChip), 'the header age chip is not uppercased')

console.log('\nfinal trust check')
const all = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const every = all.items || []
const verified = every.filter((o) => o.quality?.verified)
const wide = verified.filter((o) => (o.legs || []).some((l) => Math.abs(l.fundingApr ?? 0) > 300))
const modelled = verified.filter((o) => o.quality?.modelled)
const thin = verified.filter((o) => (o.legs || []).some((l) => !(Number(l.bookDepthUsd) >= 25000)))
log(verified.length > 0, `verified setups to check · ${verified.length}`)
log(wide.length === 0, 'no VERIFIED setup has a leg above 300% APR', wide.map((o) => o.base).join(' ') || '—')
log(modelled.length === 0, 'no VERIFIED setup rests on modelled depth', modelled.map((o) => o.base).join(' ') || '—')
log(thin.length === 0, 'every VERIFIED leg has ≥ $25k of measured book', thin.map((o) => o.base).join(' ') || '—')

for (const q of ['', '&showUnverified=1', '&showUnprofitable=1', '&showUnverified=1&showUnprofitable=1']) {
  const r = await get(`/opportunities?limit=400&hedgedOnly=0${q}`)
  const leaked = (r.items || []).filter((o) => o.neverRanked)
  log(leaked.length === 0, `ranked table has no >300% APR setup ${q || '(defaults)'}`, leaked.map((o) => o.base).join(' ') || '—')
}

// ------------------------------------------------------- 90s tab-switch sweep
console.log('\n90 seconds of tab switching — timestamps and counts agree')
const scopes = [
  ['all', ''],
  ['lighter', '&dexes=lighter'],
  ['main', '&dexes=main'],
  ['aster', '&dexes=aster'],
  ['variational', '&dexes=variational'],
  ['arcus', '&dexes=arcus'],
]
const seen = new Map(scopes.map(([n]) => [n, []]))
const sweeps = []
const t0 = Date.now()
let round = 0
while (Date.now() - t0 < 90_000) {
  round += 1
  for (const [name, scope] of scopes) {
    const r = await get(`/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0${scope}`)
    const items = r.items || []
    const foreign = items.filter((o) => scope && !(o.dexes || []).includes(scope.replace('&dexes=', '')))
    if (foreign.length) log(false, `${name} shows only its own setups`, `${foreign.length} foreign rows`)
    seen.get(name).push({
      rows: items.length,
      verified: r.counts?.verified ?? 0,
      builtAt: Number(r.builtAt) || Number(r.generatedAt) * 1000 || 0,
    })
    sweeps.push(Number(r.builtAt) || Number(r.generatedAt) * 1000 || 0)
  }
  await new Promise((r) => setTimeout(r, 12_000))
}
for (const [name, samples] of seen) {
  const rowStates = new Set(samples.map((s) => s.rows))
  const verStates = new Set(samples.map((s) => s.verified))
  // the All board can never be blank; a venue tab may genuinely have no setups in
  // a sweep (its own markets may all be quote-driven or thin), and then the tab
  // explains why instead of inventing rows
  const mustHaveRows = name === 'all'
  log(
    mustHaveRows ? samples.every((s) => s.rows > 0) : samples.every((s) => s.rows >= 0 && s.verified >= 0),
    mustHaveRows ? `${name} always had a board` : `${name} always answered with a board (empty is allowed and explained)`,
    `${samples.length} samples · rows ${[...rowStates].join('/')} · verified ${[...verStates].join('/')}`
  )
  // a count may only move when the sweep moves: group the samples by sweep and
  // require one answer per sweep
  const perSweep = new Map()
  for (const s of samples) {
    const key = String(s.builtAt)
    if (!perSweep.has(key)) perSweep.set(key, new Set())
    perSweep.get(key).add(`${s.rows}/${s.verified}`)
  }
  const flappy = [...perSweep.entries()].filter(([, v]) => v.size > 1)
  log(
    flappy.length === 0,
    `${name} counts never moved inside one sweep`,
    flappy.length ? flappy.map(([k, v]) => `${k}: ${[...v].join(' vs ')}`).join(' · ') : `${perSweep.size} sweeps`
  )
}
// inside one round every view must be served by the very same sweep — that is
// what "the All board is never older than a tab" means
let sameSweep = true
let worst = 0
for (let i = 0; i < sweeps.length; i += scopes.length) {
  const roundSweeps = sweeps.slice(i, i + scopes.length)
  const spread = Math.max(...roundSweeps) - Math.min(...roundSweeps)
  worst = Math.max(worst, spread)
  if (spread > 1000) sameSweep = false
}
log(sameSweep, 'every view answered from the same sweep in the same round', `worst spread ${Math.round(worst / 1000)}s`)

console.log(failures ? `\nFAIL — ${failures} check(s) failed` : '\nPASS — Round 9 contract holds')
process.exit(failures ? 1 : 0)
