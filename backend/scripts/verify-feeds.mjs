/**
 * Data-feed round: TxFlow, QFEX, HertzFlow, the order-book coverage and the
 * smaller fixes found in the audit.
 *
 *   node scripts/verify-feeds.mjs
 *
 * Every check here is against live data from the running backend: the point of
 * this round is that these venues publish real numbers, and a fixture could not
 * tell us that.
 */
const API = 'http://localhost:3001/api/perp'
let failures = 0

function log(ok, label, detail = '') {
  if (!ok) failures += 1
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
}

const get = async (p) => {
  const r = await fetch(`${API}${p}`)
  if (!r.ok) throw new Error(`${p} → ${r.status}`)
  return r.json()
}

// ------------------------------------------------------------------- 1. feeds
console.log('\n1. the three venues that had no data now feed the board')
const ov = await get('/overview')
const byId = Object.fromEntries((ov.venues || []).map((v) => [v.id, v]))

const tx = byId.txflow
log(!!tx && tx.status === 'live', 'TxFlow is live', `${tx?.status} · ${tx?.marketsTotal} markets`)
log(
  !!tx && tx.marketsTotal >= 200,
  'TxFlow lists the ~240 instruments its perpMeta publishes',
  `${tx?.marketsTotal} markets`
)
log(
  !!tx && (tx.fields?.funding || 0) > 0 && (tx.fields?.oi || 0) > 0,
  'TxFlow publishes funding and open interest',
  `funding ${tx?.fields?.funding} · oi ${tx?.fields?.oi} · volume ${tx?.fields?.volume}`
)

const qf = byId.qfx
log(!!qf && qf.status === 'live', 'QFEX is live', `${qf?.status} · ${qf?.marketsTotal} markets`)
log(
  !!qf && qf.fields?.funding === 238 && qf.fields?.oi === 238 && qf.fields?.volume === 238,
  'QFEX reports funding, open interest and volume on all 238 markets',
  JSON.stringify(qf?.fields)
)

const qfMarkets = await get('/markets?dexes=qfx&limit=400')
const qfRows = qfMarkets.items || []
const sessionClosed = qfRows.filter((m) => m.fundingSessionClosed)
const fxQuoted = qfRows.filter((m) => m.fxQuote)
log(
  sessionClosed.length > 0,
  'QFEX markets whose session is closed are flagged instead of reading as 0% funding',
  `${sessionClosed.length} of ${qfRows.length} markets flagged today (weekend)`
)
log(
  fxQuoted.length === 10,
  'the ten non-USD QFEX tickers are marked with their quote currency',
  fxQuoted.map((m) => `${m.base}-${m.fxQuote}`).slice(0, 4).join(', ') + '…'
)

const hz = byId.hertzflow
log(!!hz && hz.status === 'live', 'HertzFlow is live', `${hz?.status} · ${hz?.marketsTotal} markets`)
log(hz?.marketsTotal === 4, 'HertzFlow lists its 4 real markets, not 66 oracle tokens', `${hz?.marketsTotal}`)
log(hz?.chain === 'BNB Chain', 'HertzFlow is on BNB Chain, not Solana', String(hz?.chain))
log(
  (hz?.fields?.funding || 0) === 4 && (hz?.fields?.oi || 0) === 4 && (hz?.fields?.volume || 0) === 4,
  'HertzFlow publishes funding, open interest and volume for all 4',
  JSON.stringify(hz?.fields)
)
const hzMarkets = await get('/markets?dexes=hertzflow&limit=50')
const hzBtc = (hzMarkets.items || []).find((m) => m.base === 'BTC')
log(
  !!hzBtc && hzBtc.fundingApr !== null && Math.abs(hzBtc.fundingApr) < 3,
  'its funding is a real rate, not a units artefact',
  hzBtc ? `${(hzBtc.fundingApr * 100).toFixed(2)}% APR from ${hzBtc.ratePerInterval} / ${hzBtc.intervalHours}h` : 'no BTC row'
)

const liveCount = (ov.venues || []).filter((v) => v.status === 'live').length
log(liveCount === 18, 'all 18 venues are live — the coverage strip reads "18 live"', `${liveCount} live`)

// ------------------------------------------------------------- 2. order books
console.log('\n2. every venue with a public book is wired to it')
const opp = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
const legs = (opp.items || []).flatMap((o) => o.legs || [])
const byDex = {}
for (const l of legs) {
  const k = String(l.dex)
  byDex[k] = byDex[k] || { total: 0, l2: 0, rfq: 0, measured: 0 }
  byDex[k].total += 1
  if (l.bookSource === 'l2') byDex[k].l2 += 1
  if (l.bookSource === 'rfq') byDex[k].rfq += 1
  if (typeof l.bookDepthUsd === 'number' && l.bookDepthUsd > 0) byDex[k].measured += 1
}
const wired = ['grvt', 'arcus', 'bulk', 'n1', 'ondo', 'popdex', 'qfex', 'txflow', 'variational']
for (const dex of wired) {
  const row = byDex[dex]
  if (!row) {
    console.log(`  --   ${dex}: no legs in this sweep (nothing to check)`)
    continue
  }
  const expected = dex === 'variational' ? 'rfq' : 'l2'
  log(
    row[expected] > 0 && row.measured > 0,
    `${dex} legs carry bookSource "${expected}" with measured depth`,
    `${row[expected]} of ${row.total} legs labelled · ${row.measured} measured`
  )
}
const withDepth = legs.filter((l) => typeof l.bookDepthUsd === 'number' && l.bookDepthUsd > 0)
log(
  withDepth.every((l) => l.bookSource === 'l2' || l.bookSource === 'rfq'),
  'every leg that carries a measured depth is labelled with how it was measured',
  [...new Set(withDepth.map((l) => l.bookSource))].join(', ')
)
/**
 * The rest of the legs are read by the background warmer: the sweep has a time
 * budget, so a cold process fills in over the next couple of sweeps. The bar is
 * "most of the board, not all of it" — the alternative would be holding the
 * board until every book has answered.
 */
// a cold process fills the cache over its first couple of sweeps (the boot
// warmer starts the moment the process is up), so give it that moment before
// measuring — the same grace the app's own first paint gets
let legsNow = legs
let depthNow = withDepth
for (let attempt = 0; attempt < 4 && depthNow.length / Math.max(1, legsNow.length) < 0.7; attempt++) {
  await new Promise((r) => setTimeout(r, 12_000))
  const again = await get('/opportunities?limit=400&showUnverified=1&showUnprofitable=1&hedgedOnly=0')
  legsNow = (again.items || []).flatMap((o) => o.legs || [])
  depthNow = legsNow.filter((l) => Number(l.bookDepthUsd) > 0)
}
log(
  depthNow.length / Math.max(1, legsNow.length) >= 0.7,
  'most legs carry a measured book',
  `${withDepth.length} of ${legs.length} (the rest are picked up by the background warmer)`
)

// ------------------------------------------------------------------ 3. units
console.log('\n3. no funding figure is a units artefact')
const extreme = legs.filter((l) => l.fundingApr !== null && Math.abs(l.fundingApr) > 3)
log(extreme.length === 0, 'no leg funds above 300% APR', extreme.map((l) => `${l.base}/${l.dex}`).join(' ') || 'none')
const txBtc = (await get('/markets?dexes=txflow&limit=400')).items.find((m) => m.base === 'BTC')
log(
  !!txBtc && txBtc.fundingApr !== null && Math.abs(txBtc.fundingApr) < 0.6,
  'TxFlow BTC funding is a plausible rate (its funding is published in percent)',
  txBtc ? `${(txBtc.fundingApr * 100).toFixed(2)}% APR · ${txBtc.ratePerInterval} / ${txBtc.intervalHours}h` : 'no row'
)
const boards = (opp.items || []).filter((o) => o.tier === 1 || o.tier === 2)
log((opp.boardViolations || []).length === 0, 'the board self-check is clean', `${boards.length} ranked rows`)
log(
  boards.every((o) => (o.legs || []).every((l) => Math.abs(l.fundingApr || 0) <= 1)),
  'no ranked row has a leg above 100% APR'
)

// -------------------------------------------------------------- 4. small fixes
console.log('\n4. the smaller fixes from the audit')
const all = await get('/markets?dexes=all&limit=5')
log((all.total || 0) > 1000, '`dexes=all` means "no filter", not a venue called all', `${all.total} markets`)
const bare = await get('/markets?limit=5')
log(
  Math.abs((all.total || 0) - (bare.total || 0)) < 50,
  'and it matches the unfiltered call',
  `${all.total} vs ${bare.total}`
)
const aster = byId.aster
log((aster?.fields?.oi || 0) > 0, 'Aster open interest is read, not reported as unpublished', `${aster?.fields?.oi} markets with OI`)
log(
  !/not published yet/i.test(String(tx?.blurb || '') + String(qf?.blurb || '') + String(hz?.blurb || '')),
  'no venue still claims its data is "not published yet"'
)
const reason = String(ov.stats?.totalsReason || '')
log(
  !/txflow/.test(reason) || byId.txflow?.status === 'live',
  'a venue that has never answered is never described as serving its previous fetch',
  reason || '(no partial-totals note)'
)

// ------------------------------------- the book readers themselves (per venue)

/**
 * A leg only appears when a setup exists, so a quiet sweep can leave a venue
 * with no legs at all — which would make the acceptance check pass by accident.
 * These are the readers themselves, asked for each venue's busiest market.
 */
const { createRequire } = await import('node:module')
const feeds = createRequire(import.meta.url)('../lib/feeds.js')
const BOOK_VENUES = ['grvt', 'arcus', 'bulk', 'n1', 'ondo', 'popdex', 'qfx', 'txflow', 'variational']
const readerReport = []
for (const dex of BOOK_VENUES) {
  try {
    const rows = await feeds.FETCHERS[dex]()
    // the busiest markets by whatever the venue publishes (a venue whose volume
    // warm has not finished yet still has to answer the book reader)
    const tradable = rows.filter((r) => r.base && r.status !== 'PreTrading')
    const byVolume = tradable
      .slice()
      .sort((a, b) => (b.vol24h || b.oiUsd || 0) - (a.vol24h || a.oiUsd || 0))
    // a venue may quote a book for only some of its listings (Variational quotes
    // RFQ sizes for a subset), so the question is whether the reader works at all:
    // the busiest markets first, then the majors as a fallback
    const majors = tradable.filter((r) => ['BTC', 'ETH'].includes(String(r.base).toUpperCase()))
    const candidates = [...byVolume.slice(0, 8), ...majors].filter(
      (r, i, arr) => arr.findIndex((x) => x.base === r.base) === i
    )
    if (!candidates.length) {
      readerReport.push(`${dex}: no tradable market`)
      continue
    }
    // an RFQ venue only quotes some of its listings, so walk a few markets —
    // the venue is only unreadable if none of them answers
    let book = null
    for (const row of candidates) {
      book = await feeds.bookDepth(dex, row, [10000])
      if (book && book.depthUsd > 0) break
    }
    readerReport.push(
      book && book.depthUsd > 0
        ? `${dex}: $${Math.round(book.depthUsd / 1000)}k ${book.source}`
        : `${dex}: NO BOOK`
    )
  } catch (err) {
    readerReport.push(`${dex}: ${err.message.slice(0, 40)}`)
  }
}
log(
  readerReport.every((r) => /\$[\d.]+k (l2|rfq|pool)/.test(r)),
  'every venue with a public book answers with measured depth',
  readerReport.join(' · ')
)

// -------------------------------------------- launch blockers (second audit)

console.log('\n7. the launch blockers from the second audit')

// the React app asks for exactly this URL; `dexes=all` must mean "no filter"
const allMarkets = await get('/markets?dexes=all&sort=vol24h&limit=5')
const plainMarkets = await get('/markets?sort=vol24h&limit=5')
log(
  allMarkets.total > 0 && allMarkets.total === plainMarkets.total,
  'dexes=all returns the whole board, not an empty page',
  `${allMarkets.total} markets (unfiltered: ${plainMarkets.total})`
)

// paging: the tail of a big venue has to be reachable, and page two must not
// repeat page one
const bigVenue = (ov.venues || []).slice().sort((a, b) => (b.listedMarkets || 0) - (a.listedMarkets || 0))[0]
let page1 = await get(`/markets?dexes=${bigVenue.id}&sort=vol24h&limit=500&offset=0`)
let page2 = await get(`/markets?dexes=${bigVenue.id}&sort=vol24h&limit=500&offset=500`)
let overlap = 0
/**
 * Both pages have to describe the same sweep. Paging a live board is only
 * meaningful inside one snapshot — if a sweep lands between the two calls the
 * order legitimately moves (volume changed), so the pair is re-read once and the
 * check is made on a matching pair.
 */
for (let attempt = 0; attempt < 3; attempt++) {
  if (page1.generatedAt === page2.generatedAt) break
  page1 = await get(`/markets?dexes=${bigVenue.id}&sort=vol24h&limit=500&offset=0`)
  page2 = await get(`/markets?dexes=${bigVenue.id}&sort=vol24h&limit=500&offset=500`)
}
const keys1 = new Set((page1.items || []).map((m) => m.key))
overlap = (page2.items || []).filter((m) => keys1.has(m.key)).length
log(
  page1.total === page2.total && page1.items.length > 0 && (page2.items.length === 0 || overlap === 0),
  'a venue larger than one page can be paged through without repeats',
  `${bigVenue.id}: page 1 = ${page1.items.length}, page 2 = ${page2.items.length}, overlap ${overlap}, total ${page1.total} (same sweep: ${page1.generatedAt === page2.generatedAt})`
)

/**
 * The tape may be empty — "no large liquidations in the window" is a real
 * answer. What must never happen is an empty tape because a venue did not
 * answer: then the last good prints have to stay on screen, labelled stale.
 */
const liq = await get('/liquidations?symbol=BTC')
const liqPrints = (liq.orders || []).length
const liqQuiet = (liq.byVenue || []).filter((v) => v.error).map((v) => v.exchange)
const liqNamed = (liq.errored || []).length
log(
  // an empty tape is only allowed to look empty when the venues really answered:
  // otherwise it must keep the last good prints, or name the feeds that are quiet
  liqPrints > 0 || liq.stale === true || liqQuiet.length === 0 || liqNamed === liqQuiet.length,
  'an empty liquidation tape never hides a feed that did not answer',
  liqPrints
    ? `${liqPrints} prints`
    : liqQuiet.length
      ? `quiet venues named: ${(liq.errored || []).join(', ') || 'NONE'} · stale ${liq.stale}`
      : 'every venue answered, and none had a large print in the window'
)

// the simulator must not invent a verdict about a setup it could not price
const simUnknown = await get('/simulate?key=__not_a_setup__')
log(
  simUnknown.available === false && !/cover fees/i.test(String(simUnknown.reason || '')),
  'the simulator never says "funding does not cover fees" about a setup it could not price',
  String(simUnknown.reason || '')
)

// launch packaging: the SERVED html carries the real metadata and no staging badges
const base = 'http://localhost:5173/preview/production/9a53d95c-ac31-4fba-b12a-564822b3a6a4/'
const html = await (await fetch(base)).text()
// the title may carry an attribute (the deploy host rewrites a plain <title>
// with the project's name), and it must not be that generic name
const titleTag = (html.match(/<title\b[^>]*>([^<]*)<\/title>/) || [])[1] || ''
const hasTitle = /PerpSurf/.test(titleTag) && !/Project Overview/i.test(titleTag)
const hasDesc = /name="description"[\s\S]{0,40}content="[^"]{40,}/.test(html)
const hasOg = /og:title/.test(html) && /og:image/.test(html) && /twitter:card/.test(html)
const badges = /surf-badge|plaza-badge/.test(html)
log(
  hasTitle && hasDesc && hasOg && !badges,
  'the served HTML has a real title, description and social card, and no staging badges',
  `title "${titleTag.trim()}" · description ${hasDesc ? 'ok' : 'missing'} · og ${hasOg ? 'ok' : 'missing'} · badges ${badges ? 'PRESENT' : 'none'}`
)
const assetNames = ['favicon.svg', 'apple-touch-icon.png', 'og.png', 'robots.txt', 'sitemap.xml']
const assets = []
for (const f of assetNames) {
  const r = await fetch(base + f)
  assets.push(`${f}:${r.status}`)
}
log(assets.every((a) => a.endsWith(':200')), 'the launch assets are served', assets.join(' '))

console.log(
  failures === 0
    ? '\nPASS — every audited venue now feeds real data, and the books are wired'
    : `\nFAIL — ${failures} problem(s)`
)
process.exit(failures === 0 ? 0 : 1)
