/**
 * PerpSurf API — multi-venue perpetual DEX command center.
 * Mounted at /api/perp (file name drives the mount path).
 */
const { Router } = require('express')
const { dbQuery } = require('../lib/db')
const { writeTicks } = require('../lib/tape')
const engine = require('../lib/perp')
const feeds = require('../lib/feeds')

/** run jobs with bounded concurrency — used for per-leg book lookups */
/** ordered market arrays, keyed by the sweep they were built from */
const marketOrder = new Map()

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      out[index] = await fn(items[index], index)
    }
  })
  await Promise.all(workers)
  return out
}

const LIQ_ID_BY_NAME = { Hyperliquid: 'main', Aster: 'aster', Lighter: 'lighter' }
const VENUE_NAME = {}
for (const v of engine.REQUESTED_VENUES) VENUE_NAME[v.id] = v.name

const router = Router()

// Keep the opportunity log and session ticks warm without competing with user
// requests for the SQL gateway.
let telemetryStarted = false
let cycleCount = 0
let lastRequestAt = 0

router.use((_req, _res, next) => {
  lastRequestAt = Date.now()
  startTelemetry()
  next()
})

// Warm the board before anyone asks for it. This is what keeps the first
// request after a deploy from sitting on a 30-second cold sweep and timing out
// at the proxy.
try {
  engine.startSweeper?.()
} catch (err) {
  console.warn('[perp] sweeper start failed', err.message)
}

function startTelemetry() {
  if (telemetryStarted || process.env.VERCEL) return
  telemetryStarted = true
  const cycle = async () => {
    try {
      cycleCount += 1
      const snap = await engine.getSnapshot()
      // ticks only — opportunity seen_count is owned by the sweep tape so a
      // 60s idle cycle cannot inflate "X sweeps" while the board is still
      await writeTicks(snap.universe?.markets)
    } catch (err) {
      console.warn('[perp] telemetry cycle failed', err.message)
    }
  }
  setTimeout(cycle, 4000)
  setInterval(cycle, 60 * 1000)
}


// ------------------------------------------------------------------- helpers

function riskOrder(grade) {
  return { Low: 0, Medium: 1, High: 2, Extreme: 3 }[grade] ?? 2
}

function filterOpportunities(list, query, dexOverride) {
  const kind = (query.kind || '').split(',').filter(Boolean)
  // the caller normalises venue ids (entropy → io); filtering on the raw string
  // here is how a venue tab could return nothing while its counts said eight
  const dexes = dexOverride || normaliseDexes((query.dexes || '').split(',').filter(Boolean))
  const q = (query.q || '').trim().toLowerCase()
  const minApy = query.minApy ? Number(query.minApy) / 100 : null
  const maxRisk = query.maxRisk ? riskOrder(query.maxRisk) : null

  return list.filter((o) => {
    if (kind.length && !kind.includes(o.kind)) return false
    if (dexes.length && !o.dexes.some((d) => dexes.includes(d))) return false
    if (q && !engine.searchHaystack(o).includes(q)) return false
    if (minApy !== null && o.kind !== 'flow') {
      const apy = o.metrics.netApr ?? 0
      if (apy < minApy) return false
    }
    if (maxRisk !== null && riskOrder(o.risk.grade) > maxRisk) return false
    return true
  })
}

/** tradable depth on the weaker leg of a setup — the number traders size against */
function depthOf(o) {
  const m = o.metrics || {}
  // measured book depth always wins over an OI/volume estimate
  const books = (o.legs || []).map((l) => (l.bookDepthUsd === null || l.bookDepthUsd === undefined ? null : l.bookDepthUsd))
  if (books.length && books.every((d) => d !== null)) return Math.min(...books)
  if (m.weakDepth !== null && m.weakDepth !== undefined) return m.weakDepth
  if (m.depthUsd !== null && m.depthUsd !== undefined) return m.depthUsd
  if (m.oiUsd !== null && m.oiUsd !== undefined) return m.oiUsd
  if (m.vol24h !== null && m.vol24h !== undefined) return m.vol24h / 10
  return null
}

/** does this setup have real funding history behind it? */
function hasFundingHistory(o) {
  const m = o.metrics || {}
  return Boolean(m.seriesSource) || (m.hours ?? 0) >= 24
}

/**
 * The five board ranking modes. Kept in lockstep with rankOpportunities() in
 * the frontend, which applies the identical comparators for instant re-ranking.
 */
/** setups whose numbers we do not trust sink below every verified setup */
/** below this the weaker leg cannot carry a real position */
const MIN_TRADABLE_DEPTH = 25000
/** depth that comfortably carries a $50k leg on both sides */
const SIZEABLE_DEPTH = 100000

function trustRank(o) {
  if (o.flags?.unverified) return 2
  if (o.flags?.checkData) return 1
  return 0
}

function sortList(list, sort) {
  const copy = [...list]
  const depth = (o) => depthOf(o) ?? -1
  // verified setups first, always — then the requested ordering
  const byTrust = (a, b) => trustRank(a) - trustRank(b)
  // a setup that loses money after fees can never outrank one that makes money
  const byProfit = (a, b) => Number(!!b.profitable) - Number(!!a.profitable)
  /**
   * Trust first, always: verified setups whose legs all have measured book depth
   * rank above everything else in every mode, so a quote-driven, thin or
   * outlandish setup can never take the #1 slot. Mirrors the browser exactly.
   */
  const sizeable = (o) => {
    if (!o?.quality?.verified) return 2
    const legs = o?.legs || []
    if (!legs.length) return 2
    // a book that carries the trade twice over is the meaty end of the board;
    // it ranks above verified setups whose books only just clear the floor
    return legs.every((l) => (l?.bookDepthUsd ?? 0) >= SIZEABLE_DEPTH) ? 0 : 1
  }
  const bySizeable = (a, b) => sizeable(a) - sizeable(b)
  /**
   * The board's two tiers, verified first — in every sort mode. A trader should
   * never have to scroll past a quote-driven setup to reach a measured one.
   */
  const tierRank = (o) => (o?.tier === 1 ? 0 : o?.tier === 2 ? 1 : 2)
  const byTier = (a, b) => tierRank(a) - tierRank(b)
  /**
   * Net per day at $10k per leg — the board's ranking key, mirroring the
   * browser. Not the annualised APR: a 40% APR that needs a week to close is
   * worth less than a 20% APR that closes tomorrow. A one-shot price gap is
   * priced by the gap itself and is never annualised.
   */
  const perDay10k = (o) => {
    const e = o?.econ || {}
    if (typeof e.netPerDay10k === 'number') return e.netPerDay10k
    if (e.oneShot) return Number(e.net10k) > 0 ? Number(e.net10k) : Number(e.edgePerDay) || 0
    const hold = Number(e.holdDays) || 7
    return Number(e.net10k) > 0 ? Number(e.net10k) / hold : Number(e.edgePerDay) || 0
  }
  /** the same edge on a measurable book beats it on an extreme-risk venue */
  const riskClass = (o) => {
    const g = String(o?.risk?.grade || 'Extreme')
    return g === 'Low' ? 0 : g === 'Medium' ? 1 : g === 'High' ? 2 : 3
  }
  switch (sort) {
    case 'edge':
      // The mode names its key, so the key is the sort: net per day at $10k after
      // fees and slippage, strictly descending, best first. Depth only breaks
      // ties. Quality gating happens before this (the board is the two tiers),
      // and every row that is shown anyway carries its own badge — so a monotonic
      // order is also an honest one.
      /**
       * Verified first, then caution — and inside each of those, strictly by what
       * the trade earns per day at $10k. Not by risk bucket: a 0.0%/day row must
       * never sit above a row with real edge because its venue scored better.
       * Character for character the browser's comparator, so the list a client
       * re-sorts and the list the API returns are the same list.
       */
      copy.sort(
        (a, b) =>
          byTier(a, b) ||
          perDay10k(b) - perDay10k(a) ||
          depth(b) - depth(a) ||
          riskClass(a) - riskClass(b) ||
          String(a.base).localeCompare(String(b.base))
      )
      break
    case 'apy':
      copy.sort(
        (a, b) =>
          byTier(a, b) ||
          bySizeable(a, b) ||
          (b.metrics?.netApr ?? b.metrics?.realEdgePerDay ?? 0) - (a.metrics?.netApr ?? a.metrics?.realEdgePerDay ?? 0) ||
          depth(b) - depth(a) ||
          String(a.base).localeCompare(String(b.base))
      )
      break
    case 'risk':
      // safest: fewest risk points, then deepest books, then best score
      copy.sort(
        (a, b) =>
          byTier(a, b) ||
          bySizeable(a, b) ||
          (a.risk?.points ?? 99) - (b.risk?.points ?? 99) ||
          depth(b) - depth(a) ||
          (b.scores?.total ?? 0) - (a.scores?.total ?? 0)
      )
      break
    case 'liquidity':
      // deepest book on the weaker leg
      copy.sort(
        (a, b) =>
          byTier(a, b) ||
          bySizeable(a, b) ||
          depth(b) - depth(a) ||
          (b.scores?.total ?? 0) - (a.scores?.total ?? 0)
      )
      break
    case 'reliability':
      // strongest funding history first, then deepest books
      copy.sort(
        (a, b) =>
          byTier(a, b) ||
          Number(hasFundingHistory(b)) - Number(hasFundingHistory(a)) ||
          (b.scores?.reliability ?? 0) - (a.scores?.reliability ?? 0) ||
          depth(b) - depth(a)
      )
      break
    case 'rank':
      copy.sort((a, b) => byTier(a, b) || byTrust(a, b) || (b.rank ?? 0) - (a.rank ?? 0))
      break
    default:
      copy.sort((a, b) => byTier(a, b) || byTrust(a, b) || (b.rank ?? b.scores.total) - (a.rank ?? a.scores.total))
  }
  return copy
}

// ------------------------------------------------------------ real book depth

/**
 * Attach real order-book metrics to the legs of the rows we are about to show.
 * Only venues with a public L2 snapshot are read; everything else keeps the
 * labelled volume-based estimate, so the depth column never mixes truth and
 * guesswork without saying which is which.
 */
async function attachBookDepth(snap, rows, budgetMs = 6000) {
  const byKey = new Map(snap.universe.markets.map((m) => [m.key, m]))
  const legs = []
  for (const row of rows) for (const leg of row.legs || []) legs.push(leg)
  const wanted = legs.filter((l) => feeds.BOOK_VENUES.has(l.dex))
  const started = Date.now()
  const out = new Map()
  await mapLimit(wanted, 6, async (leg) => {
    if (Date.now() - started > budgetMs) return
    const m = byKey.get(leg.key)
    if (!m) return
    try {
      const book = await feeds.bookDepth(leg.dex, m)
      if (book) out.set(leg.key, book)
    } catch {
      /* a venue without a reachable book keeps its estimate */
    }
  })
  return out
}

// ----------------------------------------------------------------------- warm

router.get('/warm', async (req, res) => {
  try {
    const secret = (process.env.CRON_SECRET || '').trim()
    if (secret) {
      const auth = String(req.headers.authorization || '')
      const qs = String(req.query.secret || '')
      if (auth !== `Bearer ${secret}` && qs !== secret) {
        return res.status(401).json({ error: 'unauthorized' })
      }
    }
    const summary = await engine.warmSnapshot()
    res.json(summary)
  } catch (err) {
    console.error('[perp] warm failed', err)
    res.status(500).json({ error: 'warm_failed', message: err.message })
  }
})

// -------------------------------------------------------------------- overview

router.get('/overview', async (_req, res) => {
  try {
    const { snap, meta } = await engine.getSnapshotWithMeta()
    const multi = snap.universe.markets.filter((m) => m.tradable || m.hasPrice)
    /**
     * The headline totals come from the last complete sweep, never from a
     * partial one — see buildUniverse. A venue answering from its previous fetch
     * must not move the universe OI by billions between two loads.
     */
    const t = snap.universe.totals || {}
    const oiUsd = Number.isFinite(t.oiUsd) ? t.oiUsd : multi.reduce((s, m) => s + (m.oiUsd || 0), 0)
    const vol24h = Number.isFinite(t.vol24h) ? t.vol24h : multi.reduce((s, m) => s + (m.vol24h || 0), 0)
    const marketCount = Number.isFinite(t.markets) ? t.markets : multi.length
    const positive = multi.filter((m) => m.fundingRaw > 0).length
    const extreme = multi.filter((m) => Math.abs(m.zHistory ?? 0) > 2).length

    // venue objects already carry their own liquidation blocks (Surf API for
    // Hyperliquid / Aster / Lighter, Hyperliquid tape for the HIP-3 venues)
    const venues = snap.universe.venues.map((v) => ({
      ...v,
      share: vol24h ? (v.vol24h || 0) / vol24h : 0,
    }))

    res.json({
      generatedAt: snap.generatedAt,
      ...meta,
      snapshotAt: snap.universe.snapshotAt,
      stats: {
        // the last complete sweep's market count — the same array the OI and
        // volume totals were summed from
        markets: marketCount,
        marketsNow: multi.length,
        totalsAt: Number(t.at) || null,
        totalsPartial: !!snap.universe.totalsPartial,
        totalsReason: snap.universe.totalsReason || null,
        sweepComplete: !!snap.universe.complete,
        venues: venues.filter((v) => v.status !== 'no-feed' && (v.listedMarkets || 0) > 0).length,
        venuesLive: venues.filter((v) => v.status === 'live').length,
        venuesPartial: venues.filter((v) => v.status === 'partial').length,
        venuesWithFunding: venues.filter((v) => v.status === 'live').length,
        partialVenues: venues.filter((v) => v.status === 'partial').length,
        pairBases: snap.universe.multiDexBases.length,
        oiUsd,
        vol24h,
        avgFundingApr: Number.isFinite(t.avgFundingApr)
          ? t.avgFundingApr
          : multi.length
            ? multi.reduce((s, m) => s + m.fundingApr, 0) / multi.length
            : 0,
        positiveShare: multi.length ? positive / multi.length : 0,
        extremeCount: extreme,
        multiDexBases: snap.universe.multiDexBases.length,
        opportunityCount: snap.opportunities.length,
      },
      venues,
      liquidationBoard: snap.universe.liquidationBoard || null,
      top: snap.opportunities.slice(0, 4),
      hottest: snap.opportunities.slice(0, 14),
    })
  } catch (err) {
    console.error('[perp] overview failed', err)
    res.status(500).json({ error: 'overview_unavailable', message: err.message })
  }
})

/**
 * Venue ids are the feed keys (Entropy is `io`, Hyperliquid is `main`, trade.xyz
 * is `tradexyz`). A link, a bookmark or a search box can reasonably spell them
 * the other way, so both spellings resolve to the same venue instead of quietly
 * returning nothing.
 */
const DEX_ALIASES = {
  entropy: 'io',
  hyperliquid: 'main',
  'trade.xyz': 'tradexyz',
  tradexyz: 'tradexyz',
  popdex: 'popdex',
  hertzflow: 'hertzflow',
  risex: 'risex',
  qfex: 'qfx',
  qfx: 'qfx',
}

function normaliseDexes(list) {
  const out = (list || []).map((d) => {
    const raw = String(d || '').trim().toLowerCase()
    return DEX_ALIASES[raw] || raw
  })
  /**
   * `dexes=all` means "no filter" — the frontend asks for the whole board that
   * way, and treating "all" as a venue id returned an empty list instead.
   */
  if (!out.length || out.includes('all')) return []
  return out.filter((d) => d && d !== 'all')
}

// --------------------------------------------------------------- opportunities

router.get('/opportunities', async (req, res) => {
  try {
    const { snap, meta } = await engine.getSnapshotWithMeta()
    const showUnverified = req.query.showUnverified === '1' || req.query.showUnverified === 'true'
    const showUnprofitable = req.query.showUnprofitable === '1' || req.query.showUnprofitable === 'true'
    const dexes = normaliseDexes((req.query.dexes || '').split(',').filter(Boolean))

    // ONE snapshot, one moment: every count below comes from these arrays, so the
    // header tile, the result chip, the table heading and the badges cannot
    // disagree with each other.
    const all = snap.opportunities
    // A leg funding above 300% APR is a data problem, not an opportunity. Those
    // setups are listed in the unverified section with their reason and are never
    // ranked — not on the default board, not behind a toggle.
    const rankable = all.filter((o) => !o.neverRanked)
    const verifiedList = rankable.filter((o) => o.quality?.verified)
    const unverifiedList = all.filter((o) => !o.quality?.verified)

    // the ranking universe: verified setups that clear their costs. Unprofitable
    // and unverified setups are reachable through their own toggles, never as a
    // "top opportunity right now".
    // the Real edge board is hedged arbs only — single-leg funding outliers are
    // a different trade and get their own "Outliers (unhedged)" section
    const hedgedOnly = req.query.hedgedOnly !== '0'
    // The ranked board is verified setups only. An unverified setup is listed in
    // the unverified section with its reasons — it never takes a rank, whatever
    // the toggles say, because a rank is a claim we cannot back.
    // The board is two tiers in one list: tier 1 (verified) and tier 2 (tradable
    // with caution). Both are on the board by default — a board that looks empty
    // teaches a trader nothing. What stays off it is what the trust gate rejects:
    // setups that lose money after fees, rest on a measured empty book, or fund
    // above 300% APR on a leg. Those live in their own sections below.
    let pool = rankable.filter((o) => o.tier === 1 || o.tier === 2)
    // "show unverified" opens the whole rankable universe; "show unprofitable"
    // adds back the setups that lose money after fees — which is exactly what the
    // tier gate removed, so the tile count and the rows below it stay in step
    if (showUnverified) pool = rankable
    if (showUnprofitable) {
      const seen = new Set(pool.map((o) => o.key))
      pool = [...pool, ...rankable.filter((o) => o.profitable === false && !seen.has(o.key))]
    }
    // single-leg outliers have their own section; hedged pairs and basis signals
    // both belong on the board (a signal is priced by its dislocation)
    if (hedgedOnly) pool = pool.filter((o) => o.bucket !== 'unhedged')

    const filtered = filterOpportunities(pool, req.query, dexes)
    // the board's default order is Real edge — net edge per day, best first
    const sorted = sortList(filtered, req.query.sort || 'edge')
    const limit = Math.min(Number(req.query.limit) || 60, 400)

    // Everything below describes the scope this request asked for. A venue tab
    // showing "5 ranked · 10 verified" while the tab itself holds two setups was
    // a global count next to a scoped one.
    const scoped = dexes.length ? all.filter((o) => (o.dexes || []).some((d) => dexes.includes(d))) : all
    const scopedRankable = scoped.filter((o) => !o.neverRanked)
    const scopedVerified = scopedRankable.filter((o) => o.quality?.verified)

    // One definition, one set of numbers. The board is two tiers in one list:
    // verified first, then tradable-with-caution. Everything the header prints
    // is counted from these same arrays, so the tiles can never disagree with
    // the rows, and `verified` can never exceed `ranked`.
    const tier1 = scopedRankable.filter((o) => o.tier === 1)
    const tier2 = scopedRankable.filter((o) => o.tier === 2)
    const counts = {
      kind: {},
      risk: {},
      /** the board: tier 1 + tier 2 */
      ranked: tier1.length + tier2.length,
      /** tier 1 — verified, measured book, clears costs at $10k and $50k */
      verified: tier1.length,
      /** tier 2 — unverified/thin/quote-driven but still net positive at $10k */
      caution: tier2.length,
      board: tier1.length + tier2.length,
      unverified: scoped.filter((o) => !o.quality?.verified).length,
      profitable: scopedRankable.filter((o) => o.profitable === true).length,
      rankable: scopedRankable.length,
      neverRanked: scoped.filter((o) => o.neverRanked).length,
      hedged: scoped.filter((o) => o.bucket === 'hedged').length,
      unhedged: scoped.filter((o) => o.bucket === 'unhedged').length,
      signals: scoped.filter((o) => o.bucket === 'signal').length,
      total: scoped.length,
    }
    for (const o of filtered) {
      counts.kind[o.kind] = (counts.kind[o.kind] || 0) + 1
      const g = o.risk?.grade ?? 'Extreme'
      counts.risk[g] = (counts.risk[g] || 0) + 1
    }

    // the separate "Unverified / thin" list — same snapshot, honest badges
    const unverified = [...unverifiedList]
      .sort((a, b) => (b.scores?.total ?? 0) - (a.scores?.total ?? 0))
      .slice(0, 24)
      .map((o) => ({
        key: o.key,
        base: o.base,
        kind: o.kind,
        kindLabel: o.kindLabel,
        headline: o.headline,
        subline: o.subline,
        legs: o.legs,
        metrics: o.metrics,
        scores: o.scores,
        risk: o.risk,
        flags: o.flags,
        quality: o.quality,
        profitable: o.profitable,
        unprofitable50k: o.unprofitable50k,
        econ: o.econ,
        confidence: o.confidence,
        confidenceLabel: o.confidenceLabel,
        detectedAt: o.detectedAt,
      }))

    res.json({
      generatedAt: snap.generatedAt,
      ...meta,
      // which venue scope these rows describe — the browser caches one board per
      // scope and must never paint another venue's numbers while it waits
      scope: dexes.join(',') || 'all',
      total: filtered.length,
      pool: pool.length,
      counts,
      // the board's own self-check: the rows that broke one of the four ranking
      // rules and were moved off the board this sweep. Empty is the only good
      // answer, and it travels with the snapshot so a test can assert it.
      boardViolations: snap.boardViolations || [],
      boardGate: {
        minDepthUsd: 10000,
        minCarryDepthUsd: 25000,
        minNetAprPct: 0.5,
        maxLegAprPct: 100,
        requiresMeasuredBook: true,
        rejectsThinFlags: true,
      },
      unverified,
      // assets listed on more than one venue with a market feed — the raw
      // material for cross-venue funding arb and spread legs
      crossVenuePairs: snap.universe.multiDexBases.length,
      liveVenues: snap.universe.venues.filter((v) => v.status === 'live').map((v) => v.name),
      items: sorted.slice(0, limit),
    })
  } catch (err) {
    console.error('[perp] opportunities failed', err)
    res.status(500).json({ error: 'opportunities_unavailable', message: err.message })
  }
})

// -------------------------------------------------------------------- markets

router.get('/markets', async (req, res) => {
  try {
    const { snap, meta } = await engine.getSnapshotWithMeta()
    // a pasted trade plan is not a search — cap what we will match on
    const q = (req.query.q || '').trim().slice(0, 60).toLowerCase()
    const dexes = normaliseDexes((req.query.dexes || '').split(',').filter(Boolean))
    const sort = req.query.sort || 'vol24h'
    const scope0 = dexes.join(',') || 'all'
    const minVol = Number(req.query.minVol) || 0
    // the venue's full market list — the same rows the venue card counts. Rows
    // with no funding feed are kept and labelled, never silently dropped.
    let list = Array.isArray(snap.universe?.markets) ? snap.universe.markets.slice() : []
    if (minVol > 0) list = list.filter((m) => m.vol24h === null || m.vol24h >= minVol)
    if (req.query.tradable === '1') list = list.filter((m) => m.tradable)
    if (dexes.length) list = list.filter((m) => dexes.includes(m.dex))
    if (q) {
      // ticker, key, any alias for the asset ("spacex" must find SPCX) — or a
      // venue name, so searching "entropy" behaves the same here as it does on
      // the board (the venue tab and the search box must agree)
      const aliases = new Set(engine.aliasTickers(q).map((t) => t.toUpperCase()))
      const venueHit = new Set(
        (snap.universe.venues || [])
          .filter((v) => v.id.toLowerCase().includes(q) || String(v.name || '').toLowerCase().includes(q))
          .map((v) => v.id)
      )
      list = list.filter(
        (m) =>
          m.base.toLowerCase().includes(q) ||
          m.key.toLowerCase().includes(q) ||
          String(m.dexName || '').toLowerCase().includes(q) ||
          venueHit.has(m.dex) ||
          aliases.has(String(m.base || '').toUpperCase())
      )
    }
    const sorters = {
      vol24h: (a, b) => (b.vol24h || 0) - (a.vol24h || 0),
      oiUsd: (a, b) => (b.oiUsd || 0) - (a.oiUsd || 0),
      fundingApr: (a, b) => b.fundingApr - a.fundingApr,
      fundingLow: (a, b) => a.fundingApr - b.fundingApr,
      absFunding: (a, b) => Math.abs(b.fundingApr) - Math.abs(a.fundingApr),
      zScore: (a, b) => Math.abs(b.zScore ?? 0) - Math.abs(a.zScore ?? 0),
      volChange: (a, b) => (b.volChangePct || 0) - (a.volChangePct || 0),
      pxChange: (a, b) => (b.pxChange24h || 0) - (a.pxChange24h || 0),
    }
    /**
     * One ordered array per sweep. `offset` walks this exact array, so two pages
     * fetched a moment apart cannot repeat or skip rows because a new sweep
     * landed in between. The key is the sweep id, not the feed timestamp: after
     * a restart the restored universe keeps the old feed timestamp while its
     * rows have moved, and keying on that would have mixed two boards.
     */
    const orderKey = `${snap.generatedAt}|${scope0}|${sort}`
    const cachedOrder = marketOrder.get(orderKey)
    if (cachedOrder && cachedOrder.length === list.length) {
      list = cachedOrder
    } else {
      list = [...list].sort(sorters[sort] || sorters.vol24h)
      marketOrder.set(orderKey, list)
      if (marketOrder.size > 24) marketOrder.delete(marketOrder.keys().next().value)
    }
    /**
     * Real paging. `limit` is capped at 1000 per page so a 700+ market venue
     * (Aster) and a 600+ one (variational) fit in one or two responses, and
     * `offset` walks the rest — the all-venues matrix is ~2k rows.
     */
    const limit = Math.min(Math.max(Number(req.query.limit) || 80, 1), 1000)
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0))
    const page = list.slice(offset, offset + limit)
    res.json({
      generatedAt: snap.generatedAt,
      ...meta,
      snapshotAt: snap.universe.snapshotAt,
      // which venue scope these rows describe — the browser files them per venue
      // and never paints one venue's markets under another venue's header
      scope: dexes.join(',') || 'all',
      total: list.length,
      offset,
      pageSize: page.length,
      hasMore: offset + page.length < list.length,
      nextOffset: offset + page.length < list.length ? offset + page.length : null,
      // one count, with the reasons some rows have no funding — the venue card
      // reads exactly these numbers
      marketCounts: {
        total: list.length,
        withFunding: list.filter((m) => m.fundingApr !== null && m.fundingApr !== undefined).length,
        noFunding: list.filter((m) => m.fundingApr === null || m.fundingApr === undefined).length,
        tradable: list.filter((m) => m.tradable).length,
        noPrice: list.filter((m) => !m.hasPrice).length,
        withBook: list.filter((m) => m.hasBook).length,
      },
      items: page.map((m) => ({
        key: m.key,
        dex: m.dex,
        dexName: m.dexName,
        base: m.base,
        mark: m.mark,
        fundingApr: m.fundingApr,
        hasFunding: m.fundingApr !== null && m.fundingApr !== undefined,
        hasPrice: !!m.hasPrice,
        tradable: !!m.tradable,
        funding8h: m.funding8h,
        fundingRaw: m.fundingRaw,
        // the venue's own rate over its own interval — what the matrix cell labels
        ratePerInterval: m.ratePerInterval ?? null,
        intervalHours: m.intervalHours ?? null,
        nextFundingAt: m.nextFundingAt ?? null,
        // venue publishing one identical rate across hundreds of markets
        defaultRate: !!m.defaultRate,
        atNeutral: !!m.atNeutral,
        // a market whose session is closed publishes a real zero, and a market
        // quoted in another currency cannot be paired with USD venues — both are
        // published so the UI can say which is which
        fundingSessionClosed: m.fundingSessionClosed === true,
        fxQuote: m.fxQuote ?? null,
        fields: m.fields || null,
        premiumBps: m.premiumBps,
        basisPct: m.basisPct,
        zScore: m.zHistory ?? null,
        oiUsd: m.oiUsd,
        vol24h: m.vol24h,
        volChangePct: m.volChangePct,
        pxChange24h: m.pxChange24h,
        maxLeverage: m.maxLeverage,
        spreadVsMedianPct: m.spreadVsMedianPct ?? null,
        // funding against the cross-venue median for the same asset, in APR
        // points — the number that says whether a venue's rates can pay for a
        // round trip at all
        // funding8h is already an 8-hour rate, so it annualises with 24/8 × 365 —
        // using the venue's own interval here overstated hourly venues eightfold
        fundingVsMedianApr:
          m.funding8h !== null && m.funding8h !== undefined && m.crossMedian8h !== null && m.crossMedian8h !== undefined
            ? (m.funding8h - m.crossMedian8h) * 3 * 365
            : null,
        venueCount: m.venueCount ?? null,
        inSetup: !!m.inSetup,
        takerFee: m.takerFee,
        zSource: m.zSource,
        // the venue-native identifiers and the venue's own status word, so the
        // market table can say "pool" / "active" instead of "no price"
        marketId: m.marketId ?? null,
        symbol: m.symbol ?? null,
        status: m.status ?? null,
        bookSource: m.bookSource ?? null,
      })),
    })
  } catch (err) {
    console.error('[perp] markets failed', err)
    res.status(500).json({ error: 'markets_unavailable', message: err.message })
  }
})

// ---------------------------------------------------------------------- asset

router.get('/asset', async (req, res) => {
  try {
    const key = String(req.query.key || '').trim()
    if (!key) return res.status(400).json({ error: 'key_required' })
    const detail = await engine.getAssetDetail(key)
    if (!detail) return res.status(404).json({ error: 'market_not_found', key })
    const symbol = detail.market.base
    const liquidations = await engine
      .getLiquidations(symbol)
      .catch(() => ({ symbol, byVenue: [], orders: [] }))
    const { snap, meta } = await engine.getSnapshotWithMeta()
    const related = snap.opportunities.filter((o) => o.base === detail.market.base).slice(0, 8)
    res.json({ ...detail, liquidations, related, ...meta })
  } catch (err) {
    // the drawer degrades to a retry chip rather than an error screen
    console.warn(`[perp] asset failed: ${err.message}`)
    res.status(err.retryable ? 503 : 200).json({
      error: 'asset_unavailable',
      message: err.message,
      retryable: true,
    })
  }
})

// ----------------------------------------------------------------- simulator

function normCdf(z) {
  // Abramowitz–Stegun approximation
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const d = 0.3989423 * Math.exp((-z * z) / 2)
  const p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  return z > 0 ? 1 - p : p
}

/**
 * The simulator. It answers both GET (query string) and POST (JSON body) — the
 * numbers are identical either way, so a shared trade-plan link works and a
 * plain GET can never 404.
 */
/**
 * One setup by key, straight out of the current sweep — the endpoint a shared
 * link (?setup=basis:APT) asks about. It deliberately ignores every gate and
 * filter: the point is to tell the visitor the truth about the setup they were
 * sent, including "it is not on the board, and here is why".
 */
router.get('/setup', async (req, res) => {
  try {
    const raw = String(req.query.key || '').trim()
    if (!raw) return res.json({ found: false, reason: 'no key given' })
    const snap = await engine.getSnapshot(2500)
    const all = snap?.opportunities || []
    const norm = raw.toLowerCase()
    let item = all.find((o) => String(o.key).toLowerCase() === norm)
    if (!item) {
      // a forgiving fallback: "basis:APT" may be stored as "basis:main:APT".
      // Only accepted when exactly one setup can match — never guess between two.
      const tail = norm.includes(':') ? norm.slice(norm.indexOf(':') + 1) : norm
      const cands = all.filter((o) => String(o.key).toLowerCase().endsWith(`:${tail}`))
      if (cands.length === 1) item = cands[0]
    }
    if (!item) {
      // A shared link is a promise. If the setup has rotated off the board, the
      // snapshot we kept for 24 hours still opens it — with the numbers it was
      // shared with, clearly labelled, and a button to refresh onto live data.
      const kept = await engine.getSetupSnapshot(raw)
      if (kept) {
        return res.json({
          found: true,
          live: false,
          snapshot: { capturedAt: kept.capturedAt, ageMs: kept.ageMs, window: '24h' },
          item: kept.item,
          sweep: { builtAt: snap?.builtAt || null, generatedAt: snap?.generatedAt || null, stale: !!snap?.stale },
        })
      }
      return res.json({
        found: false,
        reason: 'this setup is not in the current sweep, and the last snapshot of it is more than 24 hours old',
        sweep: { builtAt: snap?.builtAt || null, generatedAt: snap?.generatedAt || null, stale: !!snap?.stale },
      })
    }
    res.json({
      found: true,
      live: true,
      item,
      sweep: { builtAt: snap?.builtAt || null, generatedAt: snap?.generatedAt || null, stale: !!snap?.stale },
    })
  } catch (e) {
    res.status(200).json({ found: false, reason: 'the engine is busy — try again in a moment', retryable: true })
  }
})

router.get('/simulate', (req, res) => simulate(req, res, req.query || {}))
router.post('/simulate', (req, res) => simulate(req, res, req.body || {}))

async function simulate(req, res, input) {
  try {
    const { snap, meta } = await engine.getSnapshotWithMeta()
    const {
      oppKey,
      opp: frozen,
      sizeUsd = 25000,
      holdDays = 7,
      takerBps,
      slippageBps,
      direction,
    } = input || {}

    // The board is frozen on purpose: card, drawer, copy plan and simulator must
    // price the SAME sweep. The browser sends the setup object it is showing, and
    // we price that one rather than whatever the newest sweep happens to hold.
    let opp =
      frozen && Array.isArray(frozen.legs) && frozen.legs.length
        ? { ...frozen, key: frozen.key || oppKey }
        : null
    if (!opp) opp = snap.opportunities.find((o) => o.key === oppKey)
    if (!opp && oppKey) {
      // deep links and pasted keys can be short ("BMT") or from an older sweep —
      // resolve what we can instead of failing the request
      const short = String(oppKey).split(':').pop()
      const matches = snap.opportunities.filter((o) => o.base === oppKey || o.base === short)
      if (matches.length === 1) opp = matches[0]
      else if (matches.length > 1) opp = matches.sort((a, b) => (b.scores?.total ?? 0) - (a.scores?.total ?? 0))[0]
    }
    if (!opp) {
      /**
       * No frozen setup and no sweep yet: that is the engine warming, not a
       * verdict about the trade. Saying "funding does not cover fees" here would
       * invent a conclusion from a missing answer.
       */
      const warming = !snap?.opportunities?.length
      return res.json({
        available: false,
        warming,
        retryable: warming,
        reason: warming
          ? 'the engine is still on its first sweep — this setup prices as soon as it lands'
          : 'this setup is not in the current sweep',
        oppKey,
        ...meta,
      })
    }

    const notional = Math.max(Number(sizeUsd) || 0, 0)
    const days = Math.min(Math.max(Number(holdDays) || 7, 1), 90)
    const overrideTaker = takerBps !== undefined && takerBps !== null ? Number(takerBps) / 10000 : null

    const legs = opp.legs.map((l) => {
      const taker = overrideTaker !== null ? overrideTaker : l.takerFee ?? 0.00045
      const flip = direction === 'flip' ? (l.side === 'long' ? 'short' : 'long') : l.side
      const cashflow8h = (flip === 'long' ? -1 : 1) * l.funding8h * notional
      return {
        ...l,
        side: flip,
        taker,
        feeEntry: taker * notional,
        feeExit: taker * notional,
        income8h: cashflow8h,
        income24h: cashflow8h * 3,
        income7d: cashflow8h * 21,
        incomeHold: cashflow8h * 3 * days,
      }
    })

    const funding8h = legs.reduce((s, l) => s + l.income8h, 0)
    const feesEntry = legs.reduce((s, l) => s + l.feeEntry, 0)
    const feesExit = legs.reduce((s, l) => s + l.feeExit, 0)
    const slipBps = slippageBps !== undefined && slippageBps !== null ? Number(slippageBps) : null
    // identical slippage model to the engine: entry + exit on every leg
    // the same measured-first slippage the board's own numbers use, so a
    // simulator run at $10k/$25k/$50k reproduces the card exactly
    const slipPct = slipBps !== null ? (slipBps / 100) * 2 : engine.slipForSize(opp, sizeUsd)
    const slipUsd = (slipPct / 100) * notional
    const totalCost = feesEntry + feesExit + slipUsd

    const income8hTotal = funding8h
    const income24hTotal = funding8h * 3
    const income7dTotal = funding8h * 21
    const incomeHold = funding8h * 3 * days

    const sdHourly = opp.metrics.sdHourly || 0
    const sigmaHold = sdHourly * Math.sqrt(24 * days) * notional
    const expectedNet = incomeHold - totalCost
    const zScore = sigmaHold > 0 ? expectedNet / sigmaHold : 6
    const historyAvailable = !(opp.flags?.noHistory)
    const pLoss = historyAvailable ? clamp01(1 - normCdf(zScore)) : null
    const flipRate = historyAvailable ? opp.metrics.flipRate ?? null : null

    const perHour = funding8h / 8
    const breakevenHours = perHour > 0 ? totalCost / perHour : null
    const breakevenDays = breakevenHours !== null ? breakevenHours / 24 : null

    // how far the funding differential can decay before the hold turns negative
    const hours = 24 * days
    const tolerancePer8h = hours > 0 ? totalCost / (notional * (hours / 8)) : 0
    const reference = Math.abs(opp.metrics.fundingSpread8h ?? 0) || Math.abs(funding8h)
    const tolerancePct = reference ? clamp01(tolerancePer8h / reference) * 100 : 0

    const checkpoints = [1, 4, 8, 24, 72, 168, 336, 720].filter((h) => h <= Math.max(hours, 24))
    const timeline = checkpoints.map((h) => {
      const gross = perHour * h
      const sigma = sdHourly * Math.sqrt(h) * notional
      return {
        hours: h,
        gross,
        net: gross - totalCost,
        low: gross - 1.28 * sigma - totalCost,
        high: gross + 1.28 * sigma - totalCost,
      }
    })

    const waterfall = [
      { label: `Funding carry (${days}d)`, value: incomeHold, kind: 'gain' },
      { label: 'Entry fees', value: -feesEntry, kind: 'cost' },
      { label: 'Exit fees', value: -feesExit, kind: 'cost' },
      { label: 'Est. slippage', value: -slipUsd, kind: 'cost' },
      { label: `Net (${days}d)`, value: incomeHold - totalCost, kind: 'net' },
    ]

    res.json({
      ...meta,
      oppKey: opp.key,
      // which sweep these numbers were priced from — the browser compares this
      // with the board's timestamp to label "same maths" honestly
      pricedFrom: frozen ? 'board' : 'live',
      frozen: !!frozen,
      kind: opp.kind,
      base: opp.base,
      notional,
      holdDays: days,
      legs,
      totals: {
        income8h: income8hTotal,
        income24h: income24hTotal,
        income7d: income7dTotal,
        incomeHold,
        feesEntry,
        feesExit,
        slipUsd,
        totalCost,
        netHold: incomeHold - totalCost,
        netApr: notional > 0 ? ((incomeHold - totalCost) / notional) * (365 / days) : 0,
        grossApr: notional > 0 ? (incomeHold / notional) * (365 / days) : 0,
      },
      breakeven: { hours: breakevenHours, days: breakevenDays, tolerancePer8h, tolerancePct },
      risk: {
        sigmaHold,
        pLoss,
        historyAvailable,
        flipRate,
        sdHourly,
        adverseMove8h: sdHourly * 3,
        note:
          'Loss probability is a normal approximation over the historical hourly funding differential for this exact venue pair.',
      },
      timeline,
      waterfall,
    })
  } catch (err) {
    console.error('[perp] simulate failed', err)
    res.status(500).json({ error: 'simulate_failed', message: err.message })
  }
}

function clamp01(v) {
  return Math.min(1, Math.max(0, v))
}

// --------------------------------------------------------------------- feed

router.get('/feed', async (req, res) => {
  try {
    const { snap, meta } = await engine.getSnapshotWithMeta()
    const limit = Math.min(Number(req.query.limit) || 40, 100)
    const items = []

    // funding flips + extremes + spikes straight off the engine output —
    // setups whose numbers we do not trust never make the feed
    for (const o of snap.opportunities) {
      if (o.flags?.unverified || o.flags?.checkData) continue
      if (o.flags?.recentFlip) {
        items.push({
          id: `flip:${o.key}`,
          kind: 'funding_flip',
          severity: 'alert',
          title: `Funding differential flipped · ${o.base}`,
          detail: `${o.headline} — the spread changed sign inside the last 8 hours`,
          at: o.detectedAt,
          ref: o.key,
          base: o.base,
          score: o.scores.total,
          dexes: (o.legs || []).map((l) => l.dex),
        })
      }
      if (o.kind === 'funding_outlier' && Math.abs(o.metrics.zScore || 0) > 2.5) {
        items.push({
          id: `extreme:${o.key}`,
          kind: 'extreme_funding',
          severity: 'hot',
          title: `Extreme funding · ${o.base}`,
          detail: `${o.headline} at ${o.metrics.zScore.toFixed(1)}σ — ${(
            (o.metrics.fundingApr || 0) * 100
          ).toFixed(1)}% annualised`,
          at: o.detectedAt,
          ref: o.key,
          base: o.base,
          score: o.scores.total,
          dexes: (o.legs || []).map((l) => l.dex),
        })
      }
      if (
        o.kind === 'funding_arb' &&
        (o.metrics.netApr || 0) >= 0.3 &&
        o.scores.total >= 55 &&
        !o.flags?.thinHard
      ) {
        items.push({
          id: `arb:${o.key}`,
          kind: 'funding_arb',
          severity: (o.metrics.netApr || 0) >= 1 ? 'alert' : 'hot',
          title: `Funding spread · ${o.base}`,
          detail: `${o.headline} · ${(o.metrics.netApr * 100).toFixed(0)}% net APR, pays back in ${Math.max(
            0.1,
            o.metrics.breakevenHours || 0
          ).toFixed(1)}h`,
          at: o.detectedAt,
          ref: o.key,
          base: o.base,
          score: o.scores.total,
          dexes: (o.legs || []).map((l) => l.dex),
        })
      }
      if (o.kind === 'flow' && (o.metrics.volChangePct || 0) > 250) {
        items.push({
          id: `spike:${o.key}`,
          kind: 'volume_spike',
          severity: 'watch',
          title: `Volume spike · ${o.base}`,
          detail: `${o.headline} · $${fmtUsd(o.metrics.vol24h)} traded in 24h`,
          at: o.detectedAt,
          ref: o.key,
          base: o.base,
          score: o.scores.total,
          dexes: (o.legs || []).map((l) => l.dex),
        })
      }
      if (o.kind === 'spread' && (o.metrics.spreadPercentile || 0) > 0.9) {
        items.push({
          id: `spread:${o.key}`,
          kind: 'spread_wide',
          severity: 'hot',
          title: `Widest spread this week · ${o.base}`,
          detail: `${o.headline} — ${(o.metrics.spreadPct || 0).toFixed(3)}% apart (top decile of 7d range)`,
          at: o.detectedAt,
          ref: o.key,
          base: o.base,
          score: o.scores.total,
          dexes: (o.legs || []).map((l) => l.dex),
        })
      }
    }

    // large cross-venue liquidations (Surf liquidation feed, cached 60s)
    try {
      const liq = await engine.getLiquidations('BTC')
      for (const o of (liq.orders || []).slice(0, 6)) {
        items.push({
          id: `liqx:${o.exchange}:${o.ts}:${o.usd}`,
          kind: 'liquidation',
          severity: o.usd > 50000 ? 'alert' : 'hot',
          title: `${o.side === 'long' ? 'Long' : 'Short'} liquidated · BTC`,
          detail: `${o.exchange} · $${fmtUsd(o.usd)} at ${Number(o.price).toFixed(1)}`,
          at: o.ts,
          ref: null,
          base: 'BTC',
          score: null,
          dexes: [LIQ_ID_BY_NAME[o.exchange] || 'main'],
        })
      }
    } catch (err) {
      console.warn('[perp] cross-venue liquidation feed unavailable', err.message)
    }

    // keep every stream represented instead of letting one flood the feed
    const caps = {
      funding_arb: 8,
      funding_flip: 6,
      extreme_funding: 8,
      volume_spike: 8,
      spread_wide: 4,
      liquidation: 14,
    }
    const seen = {}
    const capped = []
    for (const item of items) {
      seen[item.kind] = (seen[item.kind] || 0) + 1
      if (seen[item.kind] > (caps[item.kind] ?? 6)) continue
      capped.push(item)
    }
    items.length = 0
    items.push(...capped)

    const severityRank = { alert: 0, hot: 1, watch: 2 }
    items.sort((a, b) => {
      const s = (severityRank[a.severity] ?? 3) - (severityRank[b.severity] ?? 3)
      if (s !== 0) return s
      return (b.at || 0) - (a.at || 0)
    })

    // newest opportunities detected by the engine (persisted log)
    let detected = []
    try {
      const { rows } = await dbQuery(
        `SELECT dedupe_key, kind, base, score, best_score, net_apy, risk_grade, first_seen, last_seen, seen_count
         FROM ps_opportunities
         ORDER BY first_seen DESC LIMIT 25`
      )
      const live = new Map((snap.opportunities || []).map((o) => [o.key, o]))
      detected = rows
        .map((r) => {
          const o = live.get(r.dedupe_key)
          // a row that is not in the current sweep is history, not a signal —
          // and its stored numbers may predate a fix, so never show them
          if (!o) return null
          const m = o.metrics || {}
          const trusted = o.quality?.verified && !o.quality?.checked
          return {
            key: r.dedupe_key,
            kind: r.kind,
            base: r.base,
            score: Number(r.score),
            bestScore: r.best_score === null ? null : Number(r.best_score),
            // real value from this sweep, or nothing at all when we do not trust it
            netApy: trusted ? (m.netApr ?? m.realEdgePerDay ?? null) : null,
            oneShotPct: m.oneShotPct ?? null,
            unverified: !trusted,
            qualityLabel: o.quality?.label ?? null,
            riskGrade: r.risk_grade,
            firstSeen: r.first_seen,
            lastSeen: r.last_seen,
            seenCount: Number(r.seen_count),
          }
        })
        .filter(Boolean)
        // trustworthy entries first, then newest (first_seen is an ISO stamp from sqlite)
        .sort((a, b) => {
          const trust = Number(a.unverified) - Number(b.unverified)
          if (trust !== 0) return trust
          const tb = Date.parse(b.firstSeen) || 0
          const ta = Date.parse(a.firstSeen) || 0
          return tb - ta
        })
    } catch (err) {
      console.warn('[perp] opportunity log unavailable', err.message)
    }

    res.json({ generatedAt: snap.generatedAt, ...meta, items: items.slice(0, limit), detected })
  } catch (err) {
    console.error('[perp] feed failed', err)
    res.status(500).json({ error: 'feed_unavailable', message: err.message })
  }
})

function fmtUsd(v) {
  const n = Number(v) || 0
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return n.toFixed(0)
}

// ------------------------------------------------- cross-DEX funding table

router.get('/crossvenue', async (req, res) => {
  try {
    const { snap, meta } = await engine.getSnapshotWithMeta()
    const limit = Math.min(Number(req.query.limit) || 60, 200)
    const minNet = Number(req.query.minNet) || 0
    const q = (req.query.q || '').trim().toLowerCase()
    let rows = snap.opportunities.filter((o) => o.kind === 'funding_arb')
    if (minNet > 0) rows = rows.filter((o) => (o.metrics.netApr || 0) * 100 >= minNet)
    if (q) rows = rows.filter((o) => o.base.toLowerCase().includes(q))
    // score first (it already prices liquidity and stability), net APR as the tie-break
    rows = [...rows].sort(
      (a, b) =>
        b.scores.total - a.scores.total ||
        (b.metrics.netApr || 0) - (a.metrics.netApr || 0)
    )
    // ONE source of truth. The audit already measured these books and priced
    // this trade; reading the books again here (or re-running the carry maths
    // at a different size) is what made the Spreads table disagree with the
    // board on the same setup. We reuse the audit's numbers and label where
    // they came from.
    const shown = rows.slice(0, limit)
    res.json({
      generatedAt: snap.generatedAt,
      ...meta,
      total: rows.length,
      venues: snap.universe.venues.map((v) => ({
        id: v.id,
        name: v.name,
        status: v.status,
        fields: v.fields,
        listedMarkets: v.listedMarkets,
      })),
      items: shown.map((o) => {
        const longLeg = o.legs.find((l) => l.side === 'long')
        const shortLeg = o.legs.find((l) => l.side === 'short')
        const m = o.metrics || {}
        const measuredBoth = longLeg?.bookSource === 'l2' && shortLeg?.bookSource === 'l2'
        const depthLong = m.depthLong ?? longLeg?.bookDepthUsd ?? null
        const depthShort = m.depthShort ?? shortLeg?.bookDepthUsd ?? null
        const depthUsd =
          depthLong !== null && depthShort !== null
            ? Math.min(depthLong, depthShort)
            : (m.depthUsd ?? depthLong ?? depthShort ?? null)
        const slip10k =
          longLeg?.bookSlip10k !== null && longLeg?.bookSlip10k !== undefined &&
          shortLeg?.bookSlip10k !== null && shortLeg?.bookSlip10k !== undefined
            ? longLeg.bookSlip10k + shortLeg.bookSlip10k
            : null
        const slip50k =
          longLeg?.bookSlip50k !== null && longLeg?.bookSlip50k !== undefined &&
          shortLeg?.bookSlip50k !== null && shortLeg?.bookSlip50k !== undefined
            ? longLeg.bookSlip50k + shortLeg.bookSlip50k
            : null
        // the same ladder the card, drawer and simulator read
        const net50 = m.net50k || null
        const measured = measuredBoth && net50
          ? {
              netApr: net50.netApr ?? null,
              netHold: net50.netPct ?? null,
              breakevenHours: net50.breakevenHours ?? null,
              costPct: m.costPct ?? null,
              slipPct: net50.slipPct ?? (slip50k !== null ? slip50k / 100 : null),
              sizeUsd: net50.sizeUsd ?? 50000,
              uneconomic: (net50.netPct ?? 0) <= 0,
            }
          : null
        return {
          book: {
            long: null,
            short: null,
            both: measuredBoth,
            depthUsd,
            depthLong,
            depthShort,
            slip10k,
            slip50k,
            measured,
            // say which depth we are quoting — never a silent mix of both
            source: measuredBoth ? 'measured book' : depthUsd !== null ? '24h vol est' : 'unknown',
            depthSource: measuredBoth ? 'measured book' : '24h vol est',
          },
          // the audit's own numbers, so the table and the board cannot disagree
          netAtSize: m.netAtSize || null,
          net10k: m.net10k || null,
          net50k: m.net50k || null,
          realEdgePerDay: m.realEdgePerDay ?? null,
          econ: o.econ || null,
          key: o.key,
          base: o.base,
          longVenue: longLeg?.dexName,
          longDex: longLeg?.dex,
          shortVenue: shortLeg?.dexName,
          shortDex: shortLeg?.dex,
          longRate8h: o.metrics.longRate8h,
          shortRate8h: o.metrics.shortRate8h,
          // the venue's OWN per-interval rate, so a cell labelled "/ 1h" can
          // never be showing an 8h-normalised (or annualised) number
          longRatePerInterval: longLeg?.ratePerInterval ?? null,
          shortRatePerInterval: shortLeg?.ratePerInterval ?? null,
          longIntervalHours: longLeg?.intervalHours ?? null,
          shortIntervalHours: shortLeg?.intervalHours ?? null,
          longApr: o.metrics.longApr,
          shortApr: o.metrics.shortApr,
          spread8h: o.metrics.fundingSpread8h,
          grossApr: o.metrics.grossApr,
          grossAprNow: o.metrics.grossAprNow,
          netApr: o.metrics.netApr,
          breakevenHours: o.metrics.breakevenHours,
          feePct: o.metrics.feePct,
          holdDays: o.metrics.holdDays,
          venues: o.metrics.venues,
          oiUsd: o.metrics.oiUsd,
          vol24h: o.metrics.vol24h,
          depthUsd: o.metrics.depthUsd ?? null,
          depthLong: o.metrics.depthLong ?? null,
          depthShort: o.metrics.depthShort ?? null,
          series: o.metrics.series || [],
          seriesSource: o.metrics.seriesSource ?? null,
          // one quality verdict, identical to the cards and the unverified list
          quality: o.quality ?? null,
          profitable: o.profitable ?? null,
          unprofitable50k: o.unprofitable50k ?? null,
          flipRate: o.metrics.flipRate,
          score: o.scores.total,
          risk: o.risk?.grade || null,
          flags: o.flags,
          intervalHours: longLeg?.intervalHours ?? null,
          nextFundingAt: Math.min(
            ...[longLeg?.nextFundingAt, shortLeg?.nextFundingAt].filter((x) => typeof x === 'number')
          ) || null,
        }
      }),
    })
  } catch (err) {
    console.error('[perp] crossvenue failed', err)
    res.status(500).json({ error: 'crossvenue_unavailable', message: err.message })
  }
})

// -------------------------------------------------------------- liquidations

router.get('/liquidations', async (req, res) => {
  try {
    const symbol = String(req.query.symbol || 'BTC').toUpperCase()
    const data = await engine.getLiquidations(symbol)
    res.json({ ...data, dexFlow: {} })
  } catch (err) {
    console.error('[perp] liquidations failed', err)
    res.status(500).json({ error: 'liquidations_unavailable', message: err.message })
  }
})

// ------------------------------------------------------------ session ticks

router.get('/ticks', async (req, res) => {
  try {
    const dex = String(req.query.dex || '').trim()
    const base = String(req.query.base || '').trim()
    const limit = Math.min(Number(req.query.limit) || 200, 500)
    const { rows } = await dbQuery(
      `SELECT dex, base, funding_apr, mark_px, oi_usd, vol_24h, captured_at
       FROM ps_ticks
       WHERE ($1 = '' OR dex = $1) AND ($2 = '' OR base = $2)
       ORDER BY captured_at DESC LIMIT $3`,
      [dex, base, limit]
    )
    res.json({ items: rows.reverse() })
  } catch (err) {
    console.error('[perp] ticks failed', err)
    res.status(500).json({ error: 'ticks_unavailable', message: err.message })
  }
})

// --------------------------------------------------------------------- pins

router.get('/pins', async (_req, res) => {
  try {
    const { rows } = await dbQuery('SELECT * FROM ps_pins ORDER BY created_at DESC')
    res.json({ items: rows })
  } catch (err) {
    // a database hiccup must not break the page: no pins is a valid answer, and
    // the client retries on its own schedule
    console.warn(`[perp] pins unavailable: ${err.message}`)
    res.json({ items: [], degraded: true, reason: err.message })
  }
})

router.post('/pins', async (req, res) => {
  try {
    const { kind = 'opportunity', ref, label, sub = null } = req.body || {}
    if (!ref || !label) return res.status(400).json({ error: 'ref_and_label_required' })
    const existing = await dbQuery('SELECT id FROM ps_pins WHERE ref = $1 AND kind = $2', [ref, kind])
    if (existing.rows.length) {
      await dbQuery('DELETE FROM ps_pins WHERE ref = $1 AND kind = $2', [ref, kind])
      return res.json({ pinned: false })
    }
    const { rows } = await dbQuery(
      'INSERT INTO ps_pins (kind, ref, label, sub) VALUES ($1, $2, $3, $4) RETURNING *',
      [kind, ref, label, sub]
    )
    res.json({ pinned: true, pin: rows[0] })
  } catch (err) {
    console.warn(`[perp] pin failed: ${err.message}`)
    res.status(503).json({ error: 'pin_failed', message: err.message, retryable: true })
  }
})

router.delete('/pins/:id', async (req, res) => {
  try {
    await dbQuery('DELETE FROM ps_pins WHERE id = $1', [Number(req.params.id)])
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: 'unpin_failed', message: err.message })
  }
})

// ---------------------------------------------------------------- telemetry

/**
 * One upsert for the whole batch. The previous version issued a SELECT and an
 * INSERT/UPDATE for every row — 80 SQL round-trips per cycle — which is what
 * kept tripping the gateway's 200-requests-per-minute limit. When that limit
 * tripped, the sweep's own history reads could fail with it.
 */
module.exports = router
