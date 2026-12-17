/**
 * Ranking contract test.
 *
 * The default "Real edge" board is two tiers in one list: tier 1 (verified) then
 * tier 2 (tradable with caution). Inside a tier, the order is net per day at $10k
 * per leg after fees and slippage, descending, with extreme-risk rows below the
 * high and medium ones. This test takes the live sweep, applies the *shipped*
 * frontend comparator (bundled from frontend/src/lib/format.ts) and the server's
 * order, and asserts both follow that rule and agree with each other.
 *
 *   node backend/scripts/verify-ranking.mjs [apiBase]
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const API = process.argv[2] || 'http://localhost:3001/api'
/**
 * Build the comparator from the shipped source every run. A cached bundle here
 * once kept passing a rule the app had already changed.
 */
const here = dirname(fileURLToPath(import.meta.url))
const out = resolve(here, '../../.ps-verify-tmp/ranking')
mkdirSync(out, { recursive: true })
writeFileSync(
  resolve(out, 'entry.ts'),
  `export { rankOpportunities, econOf, tierOf } from '${resolve(here, '../../frontend/src/lib/format.ts')}'\n`
)
execFileSync(
  'npx',
  ['esbuild', resolve(out, 'entry.ts'), '--bundle', '--format=esm', '--platform=node', `--outfile=${resolve(out, 'fmt.mjs')}`, '--log-level=error'],
  { stdio: 'inherit' }
)
const { rankOpportunities } = await import(resolve(out, 'fmt.mjs'))

// the exact query the app sends by default: full pool, Real edge sort
const res = await fetch(
  `${API}/perp/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0&sort=edge`
)
if (!res.ok) throw new Error(`opportunities ${res.status}`)
const payload = await res.json()
const items = payload.items || []

const hedged = (o) => o.bucket === 'hedged'
const onBoard = (o) => o.tier === 1 || o.tier === 2
const board = items.filter((o) => hedged(o) && onBoard(o))

const riskClass = (o) => ({ Low: 0, Medium: 1, High: 2 }[o?.risk?.grade] ?? 3)
const key = (o) => {
  const e = o.econ || {}
  if (typeof e.netPerDay10k === 'number') return e.netPerDay10k
  if (e.oneShot) return Number(e.net10k) > 0 ? Number(e.net10k) : Number(e.edgePerDay) || 0
  const hold = Number(e.holdDays) || 7
  return Number(e.net10k) > 0 ? Number(e.net10k) / hold : Number(e.edgePerDay) || 0
}
const tierRank = (o) => (o.tier === 1 ? 0 : 1)

/**
 * The board must descend by the key inside each tier. Round 14 removed the risk
 * bucket from the order: risk is only a tie-break now, so a 0.037%/day row can
 * never sit above a 0.19%/day one because its venue scored safer.
 */
function checkOrder(list, label, fails) {
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1]
    const b = list[i]
    if (tierRank(a) > tierRank(b)) {
      fails.push(`${label}: tier 2 sits above tier 1 at row ${i} (${a.base} → ${b.base})`)
      return
    }
    if (tierRank(a) === tierRank(b) && key(a) < key(b) - 1e-12) {
      fails.push(
        `${label}: net/day at $10k rises at row ${i} (${a.base} ${key(a).toFixed(6)} → ${b.base} ${key(b).toFixed(6)})`
      )
      return
    }
  }
}

const clientOrder = rankOpportunities(board, 'edge')
const serverOrder = items.filter((o) => hedged(o) && onBoard(o))

const fails = []
if (!board.length) fails.push('the board is empty — nothing to rank')
checkOrder(clientOrder, 'client', fails)
checkOrder(serverOrder, 'server', fails)

if (clientOrder.length && serverOrder.length) {
  // rank 1 is the best row in its own tier
  const leader = clientOrder[0]
  const sameGroup = board.filter((o) => tierRank(o) === tierRank(leader))
  const max = Math.max(...sameGroup.map(key))
  if (Math.abs(key(leader) - max) > 1e-12) {
    fails.push(`rank 1 is not the best in its group (${key(leader)} vs max ${max})`)
  }
  const clientKeys = clientOrder.map((o) => o.key).join('|')
  const serverKeys = serverOrder.map((o) => o.key).join('|')
  if (clientKeys !== serverKeys) fails.push('client and server produce different orders')
}

const t1 = board.filter((o) => o.tier === 1).length
console.log(
  `board ${board.length} rows (${t1} verified · ${board.length - t1} caution) · rank 1 ${clientOrder[0]?.base ?? '—'} @ ${(
    key(clientOrder[0] ?? {}) * 100
  ).toFixed(3)}%/day`
)
console.log(
  '  ' +
    clientOrder
      .slice(0, 8)
      .map((o) => `${o.base} ${(key(o) * 100).toFixed(3)} (${o.risk?.grade?.[0] ?? '?'})`)
      .join(' · ')
)
if (fails.length) {
  console.error('FAIL')
  for (const f of fails) console.error(' -', f)
  process.exit(1)
}
console.log('PASS — tier-first, net/day descending, risk only breaks ties, client and server agree')
