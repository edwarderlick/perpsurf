/**
 * Renders the share panel and every card type with real sweep data and fails
 * loudly if anything throws. Also asserts the hook-order rule that crashed the
 * board with React error #310: no hook may appear after an early return.
 *
 *   node scripts/verify-share.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const API = 'http://localhost:3001/api/perp'
const require = createRequire(import.meta.url)

Object.defineProperty(globalThis, 'window', {
  value: {
    location: { origin: 'https://perp.surf', pathname: '/' },
    open: () => null,
    setTimeout,
    clearTimeout,
  },
  configurable: true,
})
Object.defineProperty(globalThis, 'navigator', {
  value: {
    clipboard: { writeText: async () => {} },
    userAgent: 'node',
    platform: 'node',
    language: 'en',
  },
  configurable: true,
})
// the share modal renders through a portal into <body>, so the harness needs a
// body element — the same one React would find in a browser
const fakeBody = {
  nodeType: 1,
  tagName: 'BODY',
  style: {},
  appendChild() {},
  removeChild() {},
  addEventListener() {},
  removeEventListener() {},
}
Object.defineProperty(globalThis, 'document', {
  value: {
    body: fakeBody,
    createElement: () => ({ getContext: () => null, style: {}, setAttribute() {}, appendChild() {} }),
    documentElement: { style: {} },
    addEventListener() {},
    removeEventListener() {},
  },
  configurable: true,
})

const dir = join(process.cwd(), '.ps-verify')
mkdirSync(dir, { recursive: true })
const entry = join(dir, 'entry.tsx')
const out = join(dir, 'bundle.cjs')

writeFileSync(
  entry,
  `
import { ShareSheet, ShareBoundary } from '${process.cwd()}/src/components/ShareCard'
import { OpportunityCard } from '${process.cwd()}/src/components/OpportunityCard'
import { MatchesTable } from '${process.cwd()}/src/components/MatchesTable'
import { DetailDrawer } from '${process.cwd()}/src/components/DetailDrawer'
export { ShareSheet, ShareBoundary, OpportunityCard, MatchesTable, DetailDrawer }
`
)

execFileSync(
  join(process.cwd(), 'node_modules/.bin/esbuild'),
  [
    entry,
    '--bundle',
    '--format=cjs',
    '--platform=node',
    '--jsx=automatic',
    '--loader:.tsx=tsx',
    // every package stays a runtime require so the app and this test share one
    // React instance — two copies would make every hook call fail
    '--packages=external',
    '--outfile=' + out,
    '--log-level=error',
  ],
  { stdio: 'inherit' }
)

const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
const mod = require(out)

// the drawer reads live series through react-query, exactly like in the app
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const wrap = (el) => React.createElement(QueryClientProvider, { client: qc }, el)

let failed = 0
const log = (ok, label, detail = '') => {
  if (!ok) failed += 1
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`)
}

// ---------------------------------------------------------------- hook order
// A hook below an early return changes the hook count when the component
// re-renders with data, which is React error #310 — the crash the board had.
function hookOrderViolations(src, label) {
  const lines = src.split('\n')
  const hook = /\b(use[A-Z][A-Za-z0-9]*)\s*\(/
  const out = []
  let comp = null
  let depth = 0
  let earlyReturn = null
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const fn = line.match(/^(?:export\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\(/)
    if (fn) {
      comp = fn[1]
      depth = 0
      earlyReturn = null
    }
    if (!comp) continue
    const before = depth
    depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length
    // inside the component's own body: a return here is an early return
    if (before === 1 && /(^|\s)return(\s|;|$)/.test(line) && !/=>/.test(line)) {
      if (earlyReturn === null) earlyReturn = i + 1
    }
    // …and a hook below it changes the hook count between renders (#310)
    if (earlyReturn && before === 1 && hook.test(line)) {
      out.push(`${label}:${i + 1} ${comp} — hook after the return on line ${earlyReturn}`)
    }
    if (depth <= 0) comp = null
  }
  return out
}

const files = [
  'src/components/ShareCard.tsx',
  'src/components/OpportunityCard.tsx',
  'src/components/DetailDrawer.tsx',
  'src/components/MatchesTable.tsx',
  'src/components/FundingTable.tsx',
  'src/components/Simulator.tsx',
  'src/components/LiveFeed.tsx',
  'src/components/DexMatrix.tsx',
  'src/components/VenueDiagnosis.tsx',
  'src/components/DexTabs.tsx',
  'src/components/SectionRail.tsx',
]
const violations = files.flatMap((f) => hookOrderViolations(readFileSync(f, 'utf8'), f.split('/').pop()))
// the check has to catch the bug it exists for, or it proves nothing
const fixture = `import { useState } from 'react'
export function ShareSheet({ opp }: { opp: any }) {
  const [copied, setCopied] = useState(false)
  if (!opp) return null
  const [copiedLink, setCopiedLink] = useState(false)
  return <div>{copied}{copiedLink}</div>
}
`
const selfTest = hookOrderViolations(fixture, 'fixture.tsx')
log(selfTest.length > 0, 'hook order — self-test on the old broken pattern', selfTest.join(' | ') || 'MISSED the bug')
log(violations.length === 0, `hook order — ${files.length} components scanned`, violations.join(' | '))

// ------------------------------------------------------------------ renders
const data = await (await fetch(`${API}/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0`)).json()
const items = data.items || []
const ranked = items.filter((o) => (o.quality || {}).verified && o.profitable)
const unverified = items.filter((o) => !(o.quality || {}).verified)
const spreads = items.filter((o) => o.kind === 'spread')

const cases = []
if (ranked[0]) cases.push(['hero (top of board)', ranked[0]])
if (ranked[1]) cases.push(['verified card', ranked[1]])
if (unverified[0]) cases.push(['unverified card', unverified[0]])
if (spreads[0]) cases.push(['spread card', spreads[0]])
if (items[0]) cases.push(['first sweep row', items[0]])

console.log(`\nrenders · ${cases.length} real setups from a ${items.length}-setup sweep`)

for (const [label, opp] of cases) {
  for (const [stateLabel, state] of [['closed', null], ['open', opp]]) {
    try {
      const html = renderToStaticMarkup(
        React.createElement(mod.ShareBoundary, null, React.createElement(mod.ShareSheet, { opp: state, onClose: () => {} }))
      )
      const okOpen = state === null ? html === '' : html.includes('ps-share-link') && html.includes('copy summary')
      log(okOpen, `share panel (${stateLabel}) · ${label}`, okOpen ? '' : 'missing link field or summary button')
    } catch (err) {
      log(false, `share panel (${stateLabel}) · ${label}`, err.message)
    }
  }
  try {
    const html = renderToStaticMarkup(
      React.createElement(mod.OpportunityCard, { opp, rank: 1, onShare: () => {}, onExpand: () => {}, onPin: () => {} })
    )
    log(html.length > 200, `card · ${label}`, html.length > 200 ? `${html.length} chars` : 'rendered nothing')
  } catch (err) {
    log(false, `card · ${label}`, err.message)
  }
  try {
    const html = renderToStaticMarkup(
      wrap(React.createElement(mod.DetailDrawer, { opp, onClose: () => {}, onShare: () => {}, onSimulate: () => {} }))
    )
    log(html.length > 200, `drawer · ${label}`, html.length > 200 ? `${html.length} chars` : 'rendered nothing')
  } catch (err) {
    log(false, `drawer · ${label}`, err.message)
  }
}

try {
  const html = renderToStaticMarkup(
    wrap(
      React.createElement(mod.MatchesTable, {
        rows: items.slice(0, 60),
        total: items.length,
        rankMode: 'edge',
        filterSummary: [],
        ranked: ranked.length,
        verified: ranked.length,
        onSelect: () => {},
        onSimulate: () => {},
      })
    )
  )
  log(html.length > 200, `ranked table · ${Math.min(60, items.length)} rows`, `${html.length} chars`)
} catch (err) {
  log(false, 'ranked table', err.message)
}

console.log(
  failed
    ? `\nFAIL — ${failed} problem(s)`
    : '\nPASS — no conditional hooks, and share panel, cards, drawer and table render for every card type'
)
process.exit(failed ? 1 : 0)
