/**
 * PerpSurf data engine.
 *
 * Everything here is computed from live Surf data:
 *  - agent.hyperliquid_market_data     → hourly per-coin snapshot (mark, oracle, OI, 24h volume, premium)
 *  - agent.hyperliquid_funding_rates   → hourly funding + premium history (233d) for 350+ markets
 *  - agent.hyperliquid_perp_meta       → max leverage per market (native dex)
 *  - agent.hyperliquid_perp_dexs       → HIP-3 builder-deployed perp DEX registry
 *  - exchange/markets?exchange=hyperliquid → real taker/maker fee schedule
 *  - market/liquidation/*              → liquidation flow for Hyperliquid / Aster / Lighter
 *  - hyperliquid/candles               → candles for any market id incl. HIP-3 (xyz:GOLD)
 */
const { dataApi } = require('@surf-ai/sdk/server')
// the session tape (ps_ticks) and the persisted board live in our own database
const { dbQuery } = require('./db')
const { recordSweep } = require('./tape')
const feeds = require('./feeds')
const kvStore = require('./kvStore')

let vercelWaitUntil = null
try {
  ;({ waitUntil: vercelWaitUntil } = require('@vercel/functions'))
} catch {
  /* @vercel/functions is only active on Vercel */
}

/**
 * Keep a background promise alive after an HTTP response on Vercel Functions
 * so in-flight venue fetches and KV writes never freeze mid-flight.
 */
function runInBackground(promise) {
  if (!promise || typeof promise.then !== 'function') return promise
  const safe = promise.catch(() => {})
  if (process.env.VERCEL && typeof vercelWaitUntil === 'function') {
    try {
      vercelWaitUntil(safe)
    } catch {
      /* outside an active Vercel request context (e.g. module boot) */
    }
  }
  return safe
}

const DAY = 86400
const HOUR = 3600
const NATIVE_TAKER = 0.00045
const NATIVE_MAKER = 0.00015
const MIN_VOL = 20000 // venue must clear this 24h volume to be tradable in a pair

// ---------------------------------------------------------------- utilities

const store = new Map()
const inflight = new Map()
const placeholderLogged = new Set()
let sqlDisabled = false

async function cached(key, ttlMs, fn) {
  const hit = store.get(key)
  const now = Date.now()
  if (hit && now - hit.at < ttlMs) return hit.value
  if (inflight.has(key)) return inflight.get(key)
  const promise = (async () => {
    try {
      const value = await fn()
      store.set(key, { at: Date.now(), value })
      return value
    } catch (err) {
      if (hit) {
        console.warn(`[perp] ${key} refresh failed, serving cached: ${err.message}`)
        return hit.value
      }
      throw err
    } finally {
      inflight.delete(key)
    }
  })()
  inflight.set(key, promise)
  return promise
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The Surf SQL gateway rejects equivalent statements that overlap, and transient
// upstream hiccups make naive retries collide. Every statement therefore goes
// through one serial queue with a minimum gap.
let sqlQueue = Promise.resolve()
let lastSqlAt = 0
const sqlInflight = new Map()

function enqueue(fn) {
  const run = sqlQueue.then(async () => {
    const gap = Date.now() - lastSqlAt
    if (gap < 300) await sleep(300 - gap)
    try {
      return await fn()
    } finally {
      lastSqlAt = Date.now()
    }
  })
  sqlQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function sql(query, maxRows = 3000) {
  maxRows = Math.min(maxRows, 10000)
  // hosted Studio SQL is retired (410). On Vercel a retry loop would add
  // seconds to every first visit, so skip it and use live venue feeds only.
  if (process.env.VERCEL || sqlDisabled) return []
  if (sqlInflight.has(query)) return sqlInflight.get(query)
  const promise = enqueue(async () => {
    let lastErr
    // History is an enrichment, never a dependency: a slow or unhappy SQL
    // gateway must cost us the history strip, not the whole board.
    const backoff = [1500, 4000]
    const budgetMs = 12000
    // The gateway answers an overlapping statement with "an equivalent
    // synchronous query is already running" and a retry_after — that is a queue
    // position, not a failure, so this one case is allowed to wait it out.
    const inFlightMs = 25000
    const deadline = Date.now() + budgetMs
    let deadlineSoft = deadline
    for (let attempt = 0; attempt < 3; attempt++) {
      if (Date.now() > deadline) break
      try {
        const res = await Promise.race([
          dataApi.onchain.sql({ sql: query, max_rows: maxRows }),
          sleep(9000).then(() => {
            throw new Error('sql timeout after 9s')
          }),
        ])
        return res && Array.isArray(res.data) ? res.data : []
      } catch (err) {
        lastErr = err
        const msg = err.message || ''
        const busy = /SQL_QUERY_IN_FLIGHT|in flight/i.test(msg)
        if (busy) deadlineSoft = Date.now() + inFlightMs
        if (Date.now() + 2000 > (busy ? deadlineSoft : deadline)) break
        if (busy) {
          const retryAfter = Number(/retry_after"?:?\s*(\d+)/.exec(msg)?.[1] || 5)
          await sleep(Math.min(8000, Math.max(1500, retryAfter * 1000)))
        } else if (/429/i.test(msg)) {
          await sleep(2000 * (attempt + 1))
        } else if (/preflight|503|504|timeout|fetch failed|upstream/i.test(msg)) {
          await sleep(backoff[Math.min(attempt, backoff.length - 1)])
        } else {
          if (/410|endpoint_removed|retired/i.test(msg)) sqlDisabled = true
          // validation / marshaling errors are deterministic — retrying only
          // collides with the in-flight statement on the gateway
          break
        }
      }
    }
    throw lastErr
  })
  sqlInflight.set(query, promise)
  try {
    return await promise
  } finally {
    sqlInflight.delete(query)
  }
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null)
const safe = (v) => (num(v) === null ? 0 : v)

function logScore(v, lo, hi) {
  if (!isFinite(v) || v <= 0) return 0
  const a = Math.log10(lo)
  const b = Math.log10(hi)
  return clamp((Math.log10(v) - a) / (b - a), 0, 1)
}

function quantile(sorted, q) {
  if (!sorted.length) return 0
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

// ------------------------------------------------------------- venue registry

// Only the tracked roster is named anywhere in the product. Any market that is
// not on that roster is dropped from the universe entirely, so there is no
// fallback path that could surface an untracked venue.
const HIP3_FALLBACK = {}


// Venues the command center tracks — exactly the 13 perp DEXes requested, in
// the order they are presented as tabs. `status` is honest about feed coverage:
//  live      → full perp market data (funding, mark, OI, volume)
//  limited   → real liquidation flow only, no funding/price feed in Surf yet
//  no-feed   → no live Surf source at all; never estimated or invented
const REQUESTED_VENUES = [
  {
    id: 'main',
    name: 'Hyperliquid',
    handle: '@HyperliquidX',
    status: 'live',
    group: 'native',
    chain: 'HyperCore L1',
    blurb: 'Native perp order book, hourly funding, full depth.',
  },
  {
    id: 'qfx',
    name: 'QFEX',
    handle: '@QFEX',
    status: 'no-feed',
    group: 'external',
    chain: 'QFEX',
    blurb: 'Full live feed from the QFEX market-data API: hourly funding, mark, index, open interest and 24h notional across 238 markets. Funding reads zero while that market is closed.',
  },
  {
    id: 'arcus',
    name: 'Arcus',
    handle: '@arcus_xyz',
    status: 'no-feed',
    group: 'external',
    chain: '—',
    blurb: 'Live funding, mark, open interest and 24h volume from the Arcus markets API.',
  },
  {
    id: 'bulk',
    name: 'bulk',
    handle: '@bulktrade',
    status: 'no-feed',
    group: 'external',
    chain: 'Solana',
    blurb: 'Live funding, mark, open interest and 24h volume from the bulk exchange API — funding is quoted on one default schedule.',
  },
  {
    id: 'lighter',
    name: 'Lighter',
    handle: '@Lighter_xyz',
    status: 'limited',
    group: 'external',
    chain: 'zk L2',
    blurb: 'Full live feed straight from Lighter: mark, index, funding, open interest and 24h volume.',
  },
  {
    id: 'aster',
    name: 'Aster',
    handle: '@Aster_DEX',
    status: 'limited',
    group: 'external',
    chain: 'BNB Chain',
    blurb: 'Full live feed from the Aster futures API: 8h funding, mark, index, open interest and 24h volume.',
  },
  {
    id: 'io',
    name: 'Entropy',
    handle: '@entropyIO',
    status: 'live',
    group: 'hip3',
    chain: 'HIP-3 on Hyperliquid',
    blurb: 'Builder-deployed perp dex settled on Hyperliquid (HIP-3), read straight from the Hyperliquid info API.',
  },
  {
    id: 'txflow',
    name: 'TxFlow',
    handle: '@TxFlow_L1',
    status: 'no-feed',
    group: 'external',
    chain: 'TxFlow L1',
    blurb: 'Full live feed: hourly funding, mark, oracle, open interest and 24h notional across ~240 markets, read from perpMeta and the allAssetCtxs stream.',
  },
  {
    id: 'variational',
    name: 'variational',
    handle: '@variational_io',
    status: 'no-feed',
    group: 'external',
    chain: 'Arbitrum',
    blurb: 'Full live feed from the Variational metadata API: mark, funding, open interest and RFQ quotes on both sides of a $100k ticket.',
  },
  {
    id: 'pacifica',
    name: 'pacifica',
    handle: '@pacifica_fi',
    status: 'no-feed',
    group: 'external',
    chain: 'Solana',
    blurb: 'Full live feed: funding, mark, oracle, open interest and 24h volume.',
  },
  {
    id: 'risex',
    name: 'RiseX',
    handle: '@risextrade',
    status: 'live',
    group: 'external',
    chain: 'RISE',
    blurb: 'Full live feed from the RiseX markets API: hourly and 8h funding, mark, index, open interest and 24h volume.',
  },
  {
    id: 'hertzflow',
    name: 'hertzFlow',
    handle: '@Hertzflow_xyz',
    status: 'no-feed',
    group: 'external',
    chain: 'BNB Chain',
    blurb: 'Oracle-priced GMX v2 pool on BNB Chain: on-chain funding and borrow per side, plus open interest and 24h volume across its live markets.',
  },
  {
    id: 'popdex',
    name: 'popDex',
    handle: '@popdex_',
    status: 'no-feed',
    group: 'external',
    chain: '—',
    blurb: 'Full live feed: funding, mark, index, open interest and 24h turnover.',
  },
  {
    id: 'grvt',
    name: 'GRVT',
    handle: '@grvt_io',
    status: 'no-feed',
    group: 'external',
    chain: 'GRVT zk',
    blurb: 'Full live feed from GRVT market-data: funding per market (4h or 8h), mark, index, open interest and 24h volume.',
  },
  {
    id: 'jupiter',
    name: 'Jupiter Perps',
    handle: '@JupiterExchange',
    status: 'no-feed',
    group: 'external',
    chain: 'Solana',
    blurb: 'Live prices and 24h volume from the Jupiter Perps API; funding is the hourly borrow rate of the pool side.',
  },
  {
    id: 'tradexyz',
    name: 'trade.xyz',
    handle: '@tradexyz',
    status: 'no-feed',
    group: 'hip3',
    chain: 'HIP-3 on Hyperliquid',
    blurb: 'HIP-3 perp dex settled on Hyperliquid, read straight from the info API (xyz: markets).',
  },
  {
    id: 'ondo',
    name: 'Ondo Perps',
    handle: '@OndoFinance',
    status: 'no-feed',
    group: 'external',
    chain: 'Ondo',
    blurb: 'Full live feed from the Ondo perps contracts API: funding, mark, index, open interest, 24h volume and fees.',
  },
  {
    id: 'n1',
    name: 'n1',
    handle: '@n1_xyz',
    status: 'no-feed',
    group: 'external',
    chain: 'n1',
    blurb: 'Full live feed: projected funding, mark, index, open interest and 24h volume.',
  },
]

// Only venues with a real market feed may enter the market universe.
const ALLOWED_DEXES = [
  'main',
  'io',
  'qfx',
  'arcus',
  'bulk',
  'lighter',
  'aster',
  'txflow',
  'variational',
  'pacifica',
  'popdex',
  'hertzflow',
  'risex',
  'grvt',
  'jupiter',
  'tradexyz',
  'ondo',
  'n1',
]
const VENUE_BY_ID = {}
for (const v of REQUESTED_VENUES) VENUE_BY_ID[v.id] = v

// Surf's liquidation API speaks brand names, not dex ids.
const LIQ_API_VENUES = { main: 'Hyperliquid', aster: 'Aster', lighter: 'Lighter' }
const LIQ_MAJORS = ['BTC', 'ETH', 'SOL']

function dexName(dex, registry) {
  const venue = VENUE_BY_ID[dex]
  if (venue) return venue.name
  const reg = registry[dex]
  if (reg && reg.full_name) return reg.full_name
  return HIP3_FALLBACK[dex] || dex.toUpperCase()
}

// ------------------------------------------------------------------ raw pulls

/**
 * The SQL gateway rejects a second identical synchronous query while one is
 * still running ("SQL_QUERY_IN_FLIGHT"), which is what the optional history
 * series hit when the sweep and a refresh land together. It is explicitly
 * retryable, so those readers wait out the server's own retry_after and try
 * once more — the sweep keeps its budget, and a series that can be read is read
 * instead of being skipped for a whole TTL.
 */
async function sqlRetry(fn, attempts = 2) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      const msg = String((err && err.message) || '')
      const inFlight = /SQL_QUERY_IN_FLIGHT/.test(msg)
      if (!inFlight || attempt >= attempts) throw err
      const wait = Math.min(6000, Math.max(1000, Number(/retry_after"?\s*:?\s*(\d+)/.exec(msg)?.[1] || 5) * 1000))
      await new Promise((r) => setTimeout(r, wait))
    }
  }
}

// Our own recorded funding prints (the session tape). Used as the stability
// baseline for venue pairs that have no historical funding series upstream —
// it is real sampled data, and it sharpens as the command center stays open.
async function getTickSeries() {
  return cached('tickSeries', 2 * 60 * 1000, async () => {
    try {
      const { rows } = await dbQuery(
        `SELECT dex, base, funding_apr, captured_at FROM ps_ticks
         WHERE captured_at >= now() - interval '24 hours'
         ORDER BY captured_at ASC LIMIT 20000`
      )
      const map = {}
      for (const r of rows) {
        const key = r.dex === 'main' ? r.base : `${r.dex}:${r.base}`
        const t = Math.floor(new Date(r.captured_at).getTime() / 1000)
        const aprValue = Number(r.funding_apr)
        if (!isFinite(t) || !isFinite(aprValue)) continue
        ;(map[key] = map[key] || []).push({ t, f: aprValue / 24 / 365 })
      }
      return map
    } catch (err) {
      return {}
    }
  })
}

async function getDexRegistry() {
  return cached('dexRegistry', 10 * 60 * 1000, async () => {
    const rows = await sql(
      `SELECT dex, full_name, deployer, n_assets, updated_at
       FROM agent.hyperliquid_perp_dexs LIMIT 200`,
      200
    )
    const out = {}
    for (const r of rows) out[r.dex] = r
    return out
  })
}

async function getFeeSchedule() {
  return cached('feeSchedule', 6 * 3600 * 1000, async () => {
    try {
      const res = await dataApi.get('exchange/markets', {
        exchange: 'hyperliquid',
        type: 'swap',
        limit: 5000,
      })
      const rows = res && Array.isArray(res.data) ? res.data : []
      const out = {}
      for (const r of rows) {
        if (!r || !r.base) continue
        out[r.base] = {
          taker: num(r.taker_fee) ?? NATIVE_TAKER,
          maker: num(r.maker_fee) ?? NATIVE_MAKER,
          active: r.active !== false,
        }
      }
      return out
    } catch (err) {
      console.warn(`[perp] fee schedule failed: ${err.message}`)
      return {}
    }
  })
}

async function getLeverageMap() {
  return cached('leverage', 10 * 60 * 1000, async () => {
    const rows = await sql(
      `SELECT coin, max_leverage, funding_multiplier, funding_interest_rate
       FROM agent.hyperliquid_perp_meta
       WHERE is_delisted = 0 AND dex = 'main' LIMIT 2000`,
      2000
    )
    const out = {}
    for (const r of rows) out[r.coin] = r
    return out
  })
}

// ---- rolling volume samples -------------------------------------------------
// The venue feeds publish 24h volume, so a "spike" is measured against our own
// earlier reading of the same market (at least ten minutes back) instead of a
// previous-day column we do not have for every venue.
const volSamples = new Map()

/**
 * A percentage against a near-empty baseline is noise, not information: a market
 * that traded $40 an hour ago and $3m now is not "+742299%". Below the floor, or
 * beyond the sanity bound, the honest answer is that we cannot measure it.
 */
const VOL_BASE_FLOOR = 25_000
const VOL_CHANGE_MAX = 1000

/**
 * Bases currently holding a basis dislocation, with the moment we last saw them
 * inside the band. See the hysteresis note in the basis builder.
 */
const BASIS_HOLD_MS = 10 * 60_000
const basisHeld = new Map()

/**
 * Tier stickiness. 0.02% of net over the hold — about 1% APR — is the band
 * inside which a setup keeps the tier it had, so a measurement noise either side
 * of the line cannot make the verified count jump between sweeps.
 */
const TIER_HOLD_MS = 10 * 60_000
const TIER_BAND = 0.0002
const tierHeld = new Map()

/** the last sweep every venue answered for — the only source of headline totals */
let lastCompleteTotals = null
/** a totals change that has not yet repeated: never replaces the headline */
let suspectTotals = null

function volumeDelta(key, vol24h) {
  if (vol24h === null || !(vol24h > 0)) return { pct: null, windowSec: null }
  const now = Math.floor(Date.now() / 1000)
  const ring = volSamples.get(key) || []
  ring.push({ at: now, vol: vol24h })
  while (ring.length > 80) ring.shift()
  volSamples.set(key, ring)
  const ref = ring.find((sample) => now - sample.at >= 600)
  if (!ref || !ref.vol || ref.vol < VOL_BASE_FLOOR) return { pct: null, windowSec: null }
  const pct = ((vol24h - ref.vol) / ref.vol) * 100
  if (!isFinite(pct) || Math.abs(pct) > VOL_CHANGE_MAX) return { pct: null, windowSec: null }
  return { pct, windowSec: now - ref.at }
}

function marketFromFeed(fm, ctx) {
  const venue = fm.venue
  const base = fm.base
  const key = venue === 'main' ? base : `${venue}:${base}`
  const histKey = venue === 'main' ? base : venue === 'io' ? `io:${base}` : null
  const hist = histKey ? ctx.hist[histKey] || null : null
  const mark = fm.mark
  const premiumBps = fm.premium !== null ? fm.premium * 10000 : null
  const basisPct = mark !== null && fm.oracle ? ((mark - fm.oracle) / fm.oracle) * 100 : null
  const mean30 = hist ? safe(hist.mean30) : null
  const sd30 = hist ? safe(hist.sd30) : null
  const zOwn =
    sd30 && sd30 > 0 && fm.fundingRaw !== null ? (fm.fundingRaw - mean30) / sd30 : null
  const liquidityKnown = fm.vol24h !== null || fm.oiUsd !== null
  const tradable =
    mark !== null &&
    mark > 0 &&
    fm.funding8h !== null &&
    (!liquidityKnown || (fm.vol24h ?? 0) >= MIN_VOL || (fm.oiUsd ?? 0) >= MIN_VOL * 2)
  // price-only venues (no funding feed) still qualify for spread work
  const hasPrice =
    mark !== null && mark > 0 && (!liquidityKnown || (fm.vol24h ?? 0) >= MIN_VOL || (fm.oiUsd ?? 0) >= MIN_VOL)
  const vol = volumeDelta(key, fm.vol24h)

  return {
    key,
    dex: venue,
    dexName: dexName(venue, ctx.registry),
    base,
    symbol: fm.symbol,
    // venue-native identifiers, needed to read the real order book
    marketId: fm.marketId ?? null,
    coin: fm.coin ?? null,
    mark,
    oracle: fm.oracle,
    mid: fm.mid,
    premium: fm.premium,
    premiumBps,
    basisPct,
    // venue-specific facts the pairing rules and the UI both need: a closed
    // funding session publishes a real zero, a non-USD quote cannot be paired
    // against USD venues, and a side-specific venue publishes both sides
    fundingSessionClosed: fm.fundingSessionClosed === true,
    fxQuote: fm.fxQuote ?? null,
    fundingLongRate: fm.fundingLongRate ?? null,
    fundingShortRate: fm.fundingShortRate ?? null,
    borrowLongPerHour: fm.borrowLongPerHour ?? null,
    borrowShortPerHour: fm.borrowShortPerHour ?? null,
    sideRate: fm.sideRate ?? null,
    sideBorrow: fm.sideBorrow ?? null,
    bookSource: fm.bookSource ?? null,
    fundingRaw: fm.fundingRaw,
    funding8h: fm.funding8h,
    fundingApr: fm.fundingApr,
    intervalHours: fm.intervalHours,
    ratePerInterval: fm.ratePerInterval,
    nextFundingAt: fm.nextFundingAt,
    oiAmount: fm.oiAmount,
    oiUsd: fm.oiUsd,
    vol24h: fm.vol24h,
    prevVol24h: null,
    volChangePct: vol.pct,
    volWindowSec: vol.windowSec,
    pxChange24h: fm.pxChange24h,
    zScore: zOwn,
    zHistory: zOwn,
    zSource: zOwn !== null ? 'history' : null,
    crossMedian8h: null,
    venueCount: null,
    maxLeverage:
      fm.maxLeverage ?? (venue === 'main' ? safe(ctx.leverage[base]?.max_leverage) || null : null),
    takerFee: fm.takerFee,
    makerFee: fm.makerFee,
    fields: fm.fields,
    status: fm.status,
    history: hist
      ? {
          mean7: safe(hist.mean7),
          med7: safe(hist.med7),
          sd7: safe(hist.sd7),
          premMean7: safe(hist.prem_mean7),
          pos7: hist.n7 > 0 ? hist.pos7 / hist.n7 : null,
          mean30,
          sd30,
          pos30: hist.n30 > 0 ? hist.pos30 / hist.n30 : null,
          premMean30: safe(hist.prem_mean30),
          premSd30: safe(hist.prem_sd30),
          premMean2: safe(hist.prem_mean2),
          samples: hist.n30 || 0,
        }
      : null,
    snapshotAt: ctx.now,
    tradable,
    hasPrice,
  }
}

// --------------------------------------------------------------------- universe

function parseCoin(coin) {
  const idx = String(coin).indexOf(':')
  if (idx > 0) return { dex: coin.slice(0, idx), base: coin.slice(idx + 1) }
  return { dex: 'main', base: coin }
}

async function buildUniverse() {
  return cached('universe', 30 * 1000, async () => {
    const feedData = await feeds.allVenues()

    const hist = await cached('fundingAgg', 10 * 60 * 1000, () =>
      sql(
        `SELECT coin,
                countIf(funding_date >= today() - 8) AS n7,
                ifNotFinite(avgIf(funding_rate, funding_date >= today() - 8), 0) AS mean7,
                ifNotFinite(stddevPopIf(funding_rate, funding_date >= today() - 8), 0) AS sd7,
                countIf(funding_rate > 0 AND funding_date >= today() - 8) AS pos7,
                ifNotFinite(medianIf(funding_rate, funding_date >= today() - 8), 0) AS med7,
                ifNotFinite(avgIf(premium, funding_date >= today() - 8), 0) AS prem_mean7,
                ifNotFinite(avgIf(funding_rate, funding_date >= today() - 31), 0) AS mean30,
                ifNotFinite(stddevPopIf(funding_rate, funding_date >= today() - 31), 0) AS sd30,
                countIf(funding_rate > 0 AND funding_date >= today() - 31) AS pos30,
                countIf(funding_date >= today() - 31) AS n30,
                ifNotFinite(avgIf(premium, funding_date >= today() - 31), 0) AS prem_mean30,
                ifNotFinite(stddevPopIf(premium, funding_date >= today() - 31), 0) AS prem_sd30,
                ifNotFinite(avgIf(premium, funding_date >= today() - 2), 0) AS prem_mean2
         FROM agent.hyperliquid_funding_rates
         WHERE funding_date >= today() - 31
         GROUP BY coin LIMIT 3000`,
        3000
      ).catch(() => [])
    )

    const registry = await getDexRegistry().catch(() => ({}))
    const leverage = await getLeverageMap().catch(() => ({}))
    const liquidationBoard = await getLiquidationBoard().catch(() => null)

    const histMap = {}
    for (const h of hist) histMap[h.coin] = h

    const ctx = { hist: histMap, registry, leverage, now: Math.floor(Date.now() / 1000) }
    const markets = feedData.markets.map((fm) => marketFromFeed(fm, ctx))

    /**
     * Two instruments on one venue can share a base — Aster lists both BTCUSDT
     * and a second BTC market, and both were arriving as `aster:BTC`. Duplicate
     * keys make one row shadow another (the market table showed the same row
     * twice with two different prices, and paging repeated rows), and worse, a
     * pair could be built from two markets of the SAME venue and look like a
     * cross-venue arbitrage. The busiest market keeps the plain key; the others
     * carry their own symbol so every market is addressable on its own.
     */
    const keySeen = new Map()
    for (const m of markets) {
      const first = keySeen.get(m.key)
      if (!first) {
        keySeen.set(m.key, m)
        continue
      }
      // the busiest one owns the plain key
      if ((m.vol24h || 0) > (first.vol24h || 0)) {
        keySeen.set(m.key, m)
        first.key = `${first.key}@${String(first.symbol || first.marketId || 'alt').toUpperCase()}`
      } else {
        m.key = `${m.key}@${String(m.symbol || m.marketId || 'alt').toUpperCase()}`
      }
    }

    // ---- per-base cross-venue reference (median funding + median mark) ------
    const byBase = {}
    for (const m of markets) {
      if (!byBase[m.base]) byBase[m.base] = []
      byBase[m.base].push(m)
    }

    for (const base of Object.keys(byBase)) {
      const group = byBase[base]
      // Only USD-quoted, actively-funding markets form the reference. A market
      // quoted in CNY would otherwise be compared with a USD one, and a market
      // whose funding session is closed publishes a real zero that is not a
      // funding rate at all — both would move the median and invent arbitrage.
      const funded = group.filter((m) => m.funding8h !== null && pairable(m))
      if (funded.length >= 3) {
        const rates = funded.map((m) => m.funding8h).sort((a, b) => a - b)
        const med = rates[Math.floor(rates.length / 2)]
        const devs = rates.map((r) => Math.abs(r - med)).sort((a, b) => a - b)
        const mad = devs[Math.floor(devs.length / 2)]
        const scale = 1.4826 * (mad || 0)
        for (const m of group) {
          m.venueCount = funded.length
          m.crossMedian8h = med
          if (m.zSource === 'history') continue
          if (m.funding8h === null) {
            m.zScore = 0
            continue
          }
          m.zScore = scale > 0 ? (m.funding8h - med) / scale : 0
          m.zSource = 'cross'
        }
      }
      const priced = group.filter((m) => m.mark !== null && pairable(m))
      if (priced.length > 1) {
        const marks = priced.map((m) => m.mark).sort((a, b) => a - b)
        const ref = marks[Math.floor(marks.length / 2)]
        for (const m of group) {
          m.spreadVsMedianPct = m.mark !== null && ref ? ((m.mark - ref) / ref) * 100 : null
        }
      } else {
        for (const m of group) m.spreadVsMedianPct = null
      }
    }

    for (const base of Object.keys(byBase)) {
      byBase[base].sort((a, b) => (b.vol24h || 0) - (a.vol24h || 0))
    }

    const multiDexBases = Object.keys(byBase).filter(
      (b) => byBase[b].filter((m) => m.tradable).length > 1
    )

    // A venue that quotes the same funding rate for essentially every asset it
    // lists is publishing a placeholder, not a market. Mark those so no setup is
    // ever built on a repeated default value.
    //
    // The test is degeneracy, not popularity: 0.00125%/h is the neutral rate
    // that markets with balanced open interest legitimately sit at, so a venue
    // like Hyperliquid (37 distinct rates across 179 markets) is healthy even
    // though most of its board is parked at neutral — while a venue quoting 3
    // distinct values across 17 markets is not.
    const venueRates = new Map()
    for (const m of markets) {
      if (m.fundingRaw === null || m.fundingRaw === undefined) continue
      /**
       * A market whose funding session is closed publishes a real zero. Counting
       * those as "one repeated rate" would mark every equity-style venue as a
       * placeholder every weekend — QFEX showed 235 of its 238 markets at zero on
       * a Sunday, which is the market being shut, not a default schedule.
       */
      if (m.fundingSessionClosed) continue
      const list = venueRates.get(m.dex) || []
      list.push(m)
      venueRates.set(m.dex, list)
    }
    // A venue "publishes a default rate" when most of its board is one repeated
    // value AND it has almost no other values to show. Popularity alone is not
    // degeneracy: Hyperliquid has 143 markets at the neutral rate but 37 distinct
    // values, so its quotes are real. Two thirds on one value with five or fewer
    // distinct values across the venue is a schedule, not a market.
    const PLACEHOLDER_MODE_SHARE = 0.65
    const PLACEHOLDER_MAX_DISTINCT = 6
    const PLACEHOLDER_MIN_MARKETS = 8
    for (const [dex, rows] of venueRates) {
      if (rows.length < PLACEHOLDER_MIN_MARKETS) continue
      const counts = new Map()
      for (const m of rows) {
        const key = Number(m.fundingRaw).toFixed(8)
        counts.set(key, (counts.get(key) || 0) + 1)
      }
      let top = null
      for (const [key, n] of counts) if (!top || n > top.n) top = { key, n }
      if (!top) continue
      if (counts.size > PLACEHOLDER_MAX_DISTINCT) continue
      if (top.n / rows.length < PLACEHOLDER_MODE_SHARE) continue
      for (const m of rows) {
        if (Number(m.fundingRaw).toFixed(8) === top.key) m.defaultRate = true
      }
      // log once per venue per process, not on every sweep
      if (!placeholderLogged.has(dex)) {
        placeholderLogged.add(dex)
        console.warn(
          `[perp] ${dex} quotes one repeated funding rate on ${top.n} of ${rows.length} markets (${counts.size} distinct) — marked as a placeholder`
        )
      }
    }

    // Separately, remember which markets are simply sitting at the neutral
    // rate. That is a fact worth showing, but it is not a data-quality problem.
    const NEUTRAL_HOURLY = 0.0000125
    for (const m of markets) {
      if (m.fundingRaw === null || m.fundingRaw === undefined) continue
      const hourly = m.intervalHours ? m.fundingRaw / (m.intervalHours || 1) : m.fundingRaw
      m.atNeutral = Math.abs(hourly - NEUTRAL_HOURLY) < 1e-9
    }

    /**
     * The headline totals — universe OI, markets, 24h volume — are kept from the
     * last *complete* sweep.
     *
     * They used to be summed from whatever the current sweep happened to hold,
     * so a sweep where a venue answered from its previous fetch (or was still
     * fetching) printed a different universe total, and the number jumped
     * between loads. A total is a claim about the whole market: it is only
     * replaced when every venue has answered for this sweep, and when a sudden
     * change in size repeats once (a venue listing a hundred new markets is real;
     * a number that doubles for one sweep is not).
     */
    const tradable = markets.filter((m) => m.tradable || m.hasPrice)
    const fresh = {
      markets: tradable.length,
      oiUsd: tradable.reduce((a, m) => a + (m.oiUsd || 0), 0),
      vol24h: tradable.reduce((a, m) => a + (m.vol24h || 0), 0),
      pairBases: Object.keys(byBase).filter((b) => byBase[b].filter((m) => m.tradable).length > 1).length,
      avgFundingApr: tradable.length
        ? tradable.reduce((a, m) => a + (Number(m.fundingApr) || 0), 0) / tradable.length
        : 0,
      at: ctx.now,
    }
    /**
     * A venue that has never answered is not "serving its previous fetch" — it
     * has no previous fetch. Only venues that produced data at some point can
     * make the totals partial; a venue that is simply down is named as such.
     */
    const staleVenues = Object.entries(feedData.byVenue || {})
      .filter(([, f]) => f && f.ok !== false && f.stale)
      .map(([id]) => id)
    const downVenues = Object.entries(feedData.byVenue || {})
      .filter(([, f]) => !f || f.ok === false)
      .map(([id]) => id)
    let totals = fresh
    let totalsPartial = false
    let totalsReason = null
    if (lastCompleteTotals) {
      const drift = lastCompleteTotals.markets
        ? Math.abs(fresh.markets - lastCompleteTotals.markets) / lastCompleteTotals.markets
        : 0
      const confirmsSuspect = suspectTotals && Math.abs(fresh.markets - suspectTotals.markets) / (suspectTotals.markets || 1) < 0.1
      if (staleVenues.length) {
        totals = lastCompleteTotals
        totalsPartial = true
        totalsReason = `${staleVenues.length} venue${staleVenues.length === 1 ? '' : 's'} answered from their previous fetch (${staleVenues.join(', ')})`
      } else if (drift > 0.25 && !confirmsSuspect) {
        totals = lastCompleteTotals
        totalsPartial = true
        suspectTotals = fresh
        totalsReason = `the sweep found ${fresh.markets.toLocaleString()} markets against ${lastCompleteTotals.markets.toLocaleString()} in the last complete sweep — waiting for it to repeat before replacing the totals`
      } else if (downVenues.length && !staleVenues.length) {
        // every venue that answered is live; the totals are complete for the
        // venues that are up, and the ones that are down are named separately
        lastCompleteTotals = fresh
        totalsReason = `${downVenues.length} venue${downVenues.length === 1 ? '' : 's'} did not answer this sweep (${downVenues.join(', ')})`
      } else {
        lastCompleteTotals = fresh
        suspectTotals = null
      }
    } else {
      lastCompleteTotals = fresh
    }

    return {
      generatedAt: Math.floor(Date.now() / 1000),
      snapshotAt: ctx.now,
      markets,
      byBase,
      multiDexBases,
      registry,
      venues: buildVenueRoster(markets, feedData.byVenue, liquidationBoard, registry),
      liquidationBoard,
      feedStatus: feedData.byVenue,
      totals,
      totalsPartial,
      totalsReason,
      /** the sweep was answered in full by every venue — nothing was carried over */
      complete: staleVenues.length === 0,
    }
  })
}

function buildVenueRoster(markets, feedStatus, liquidationBoard, registry) {
  const agg = {}
  for (const m of markets) {
    if (!agg[m.dex]) {
      agg[m.dex] = {
        markets: 0,
        live: 0,
        oiUsd: 0,
        vol24h: 0,
        fundingAprSum: 0,
        fundingCount: 0,
        topOi: null,
        fields: { price: 0, funding: 0, oi: 0, volume: 0 },
        withFunding: 0,
        noFunding: 0,
        tradable: 0,
        noPrice: 0,
        defaultRate: 0,
        rateModes: new Map(),
        hasBook: false,
      }
    }
    const a = agg[m.dex]
    a.markets += 1
    if (m.tradable) a.live += 1
    a.oiUsd += m.oiUsd || 0
    a.vol24h += m.vol24h || 0
    if (m.fundingApr !== null) {
      a.fundingAprSum += m.fundingApr
      a.fundingCount += 1
    }
    for (const f of Object.keys(a.fields)) if (m.fields?.[f]) a.fields[f] += 1
    // the same market list the table shows, counted once — the venue card and
    // the table can never disagree about how many markets a venue lists
    if (m.fundingApr !== null && m.fundingApr !== undefined) a.withFunding += 1
    else a.noFunding += 1
    if (m.tradable) a.tradable += 1
    if (!m.hasPrice) a.noPrice += 1
    if (m.defaultRate) a.defaultRate += 1
    if (m.fundingRaw !== null && m.fundingRaw !== undefined) {
      const k = `${m.fundingRaw}|${m.intervalHours ?? ''}`
      a.rateModes.set(k, (a.rateModes.get(k) || 0) + 1)
    }
    if (m.hasBook) a.hasBook = true
    if (!a.topOi || (m.oiUsd || 0) > (a.topOi.oiUsd || 0)) {
      a.topOi = { base: m.base, oiUsd: m.oiUsd || 0, key: m.key }
    }
  }

  const majors = (liquidationBoard && liquidationBoard.majors) || {}

  return REQUESTED_VENUES.map((v) => {
    const a = agg[v.id] || null
    const reg = registry[v.id] || null
    const feed = feedStatus[v.id] || null
    const api = LIQ_API_VENUES[v.id] ? majors[LIQ_API_VENUES[v.id]] : null
    const hasFunding = !!(a && a.fields.funding > 0)
    // a venue serving its previous fetch (because the fresh one has not landed
    // yet) is partial, not live — the coverage strip must not claim freshness
    // the numbers do not have. A fetch that is still in flight is loading, not
    // "no public feed" — that label is only for a venue that has nothing.
    let status
    if (a && a.markets > 0) {
      status = feed && feed.ok && !feed.stale && hasFunding ? 'live' : 'partial'
    } else if (feed && feed.pending) {
      status = 'loading'
    } else {
      status = !feed || !feed.ok ? 'no-feed' : hasFunding ? 'live' : 'partial'
    }
    return {
      id: v.id,
      name: v.name,
      handle: v.handle,
      status,
      group: v.group,
      chain: v.chain,
      blurb: v.blurb,
      deployer: reg?.deployer || null,
      assets: a ? a.live : null,
      listedMarkets: a ? a.markets : null,
      marketsTotal: a ? a.markets : 0,
      marketsWithFunding: a ? a.withFunding : 0,
      marketsNoFunding: a ? a.noFunding : 0,
      marketsTradable: a ? a.tradable : 0,
      marketsNoPrice: a ? a.noPrice : 0,
      oiUsd: a ? a.oiUsd : null,
      vol24h: a ? a.vol24h : null,
      avgFundingApr: a && a.fundingCount ? a.fundingAprSum / a.fundingCount : null,
      topMarket: a ? a.topOi : null,
      fields: a ? a.fields : null,
      // the facts a venue tab needs to explain an empty board honestly
      funding: a
        ? {
            covered: a.fundingCount,
            total: a.markets,
            defaultRateCount: a.defaultRate,
            defaultRatePct: a.markets ? a.defaultRate / a.markets : 0,
            topRate: (() => {
              let best = null
              for (const [k, n] of a.rateModes) {
                if (!best || n > best.n) {
                  const [rate, hours] = k.split('|')
                  best = { n, rate: Number(rate), intervalHours: hours === '' ? null : Number(hours) }
                }
              }
              return best
            })(),
          }
        : null,
      hasBook: !!(a && a.hasBook),
      /**
       * `bookVenue` says the venue publishes a liquidity source we can read —
       * an L2 book, or a pool (HertzFlow). It is deliberately NOT the same test
       * as the board gate's `BOOK_VENUES`, which needs a depth ladder to walk:
       * a pool venue's legs stay out of the ranked list, but the overview must
       * not call the venue bookless while its own legs say `bookSource: "pool"`.
       */
      bookVenue: !!(feeds.BOOK_VENUES?.has?.(v.id) || feeds.POOL_VENUES?.has?.(v.id)),
      bookKind: feeds.BOOK_VENUES?.has?.(v.id) ? 'l2' : feeds.POOL_VENUES?.has?.(v.id) ? 'pool' : 'none',
      feedError: feed && !feed.ok ? feed.error : null,
      feedMs: feed ? feed.ms : null,
      // when this venue's own feed last answered. A venue serving its previous
      // fetch says so ("last good data from 4m ago") instead of showing zero.
      lastGoodAt: feed && feed.fetchedAt ? Number(feed.fetchedAt) * 1000 : null,
      feedStale: !!(feed && feed.stale),
      feedPending: !!(feed && feed.pending),
      liq: api && api.ok
        ? { window: '24h', symbols: LIQ_MAJORS, totalUsd: api.totalUsd, longUsd: api.longUsd, shortUsd: api.shortUsd }
        : null,
      share: a && a.vol24h ? a.vol24h : null,
    }
  })
}

// -------------------------------------------------------------- history pulls

async function getFundingSeries(coins, days = 8) {
  if (!coins.length) return {}
  // warehouse series move slowly and cost a SQL round trip — one query per TTL
  return cached(`fundingSeries:${days}:${coins.length}`, 5 * 60 * 1000, () => getFundingSeriesUncached(coins, days))
}

async function getFundingSeriesUncached(coins, days = 8) {
  if (!coins.length) return {}
  const list = coins.map((c) => `'${c.replace(/'/g, '')}'`).join(',')
  const rows = await sql(
    `SELECT coin, time, funding_rate, premium
     FROM agent.hyperliquid_funding_rates
     WHERE funding_date >= today() - ${days} AND coin IN (${list})
     ORDER BY time ASC LIMIT 9000`,
    9000
  )
  const out = {}
  for (const r of rows) {
    const t = new Date(r.time).getTime() / 1000
    if (!out[r.coin]) out[r.coin] = []
    out[r.coin].push({ t, f: safe(r.funding_rate), p: safe(r.premium) })
  }
  return out
}

async function getMarkSeries(coins, days = 7) {
  if (!coins.length) return {}
  // warehouse series move slowly and cost a SQL round trip — one query per TTL
  return cached(`markSeries:${days}:${coins.length}`, 5 * 60 * 1000, () => getMarkSeriesUncached(coins, days))
}

async function getMarkSeriesUncached(coins, days = 7) {
  if (!coins.length) return {}
  const list = coins.map((c) => `'${c.replace(/'/g, '')}'`).join(',')
  const rows = await sql(
    `SELECT coin, snapshot_time, mark_px, oracle_px
     FROM agent.hyperliquid_market_data
     WHERE snapshot_date >= today() - ${days} AND coin IN (${list})
     ORDER BY snapshot_time ASC LIMIT 9000`,
    9000
  )
  const out = {}
  for (const r of rows) {
    if (!out[r.coin]) out[r.coin] = []
    out[r.coin].push({ t: safe(r.snapshot_time), mark: num(r.mark_px), oracle: num(r.oracle_px) })
  }
  return out
}

async function getDailyFunding(coins, days = 31) {
  if (!coins.length) return {}
  // warehouse series move slowly and cost a SQL round trip — one query per TTL
  return cached(`dailyFunding:${days}:${coins.length}`, 10 * 60 * 1000, () => getDailyFundingUncached(coins, days))
}

async function getDailyFundingUncached(coins, days = 31) {
  if (!coins.length) return {}
  const list = coins.map((c) => `'${c.replace(/'/g, '')}'`).join(',')
  const rows = await sql(
    `SELECT coin, toDate(time) AS d, avg(funding_rate) AS f
     FROM agent.hyperliquid_funding_rates
     WHERE funding_date >= today() - ${days} AND coin IN (${list})
     GROUP BY coin, d ORDER BY d ASC LIMIT 6000`,
    6000
  )
  const out = {}
  for (const r of rows) {
    if (!out[r.coin]) out[r.coin] = []
    out[r.coin].push({ d: String(r.d), f: safe(r.f) })
  }
  return out
}

// ------------------------------------------------------------------ scoring

function feeDragApr(feePct, holdDays) {
  if (!holdDays) return 0
  return (feePct / 100) * (365 / holdDays)
}

function estimateSlipPct(vol24h) {
  // Modelled entry/exit slippage from venue liquidity. Tagged "est." in the UI.
  const v = Math.max(vol24h || 0, 5000)
  return clamp(0.02 + 40 / Math.sqrt(v), 0.02, 1.2)
}

/**
 * Total round-trip slippage for a setup: entering and exiting every leg, each
 * estimated from that leg's own liquidity. The engine and the Position
 * Simulator both call this, so a card headline and the simulator agree.
 */
/**
 * The round-trip slippage for a size, in percent — the single implementation the
 * engine and the simulator both use. Measured books win: when every leg has a
 * measured walk at $10k or $50k we use it for that size, and scale from the
 * $25k reference (square root, the standard approximation) for anything else.
 * Without books it falls back to the volume-based estimate.
 */
function slipForSize(o, sizeUsd = 25000) {
  const legs = o?.legs || []
  const target = Math.max(Number(sizeUsd) || 25000, 1000)
  const measured = (field) =>
    legs.length && legs.every((l) => l[field] !== null && l[field] !== undefined)
      ? (legs.reduce((sum, l) => sum + l[field], 0) / 10000) * 100
      : null
  const at10 = measured('bookSlip10k')
  const at50 = measured('bookSlip50k')
  if (target <= 10000 && at10 !== null) return at10
  if (target >= 50000 && at50 !== null) return at50
  // between the measured points (or beyond them) scale from whichever we have
  const base = at50 ?? at10 ?? null
  if (base !== null) {
    const from = at50 !== null && at10 !== null ? (target >= 25000 ? 50000 : 10000) : at50 !== null ? 50000 : 10000
    const at = from === 50000 ? at50 : at10
    return at * Math.sqrt(target / from)
  }
  return roundTripSlipPct(legs, target)
}

function roundTripSlipPct(legs, sizeUsd = 25000) {
  // depth is finite: a $50k clip walks further into the book than a $10k one.
  // Square-root scaling is the standard approximation, and it is applied
  // identically by the engine and the simulator so the two always agree.
  const factor = Math.sqrt(Math.max(Number(sizeUsd) || 25000, 1000) / 25000)
  return (legs || []).reduce((sum, m) => sum + estimateSlipPct(m?.vol24h || 0) * 2 * factor, 0)
}

function setupDepth(o) {
  const m = o.metrics || {}
  const v = m.weakDepth ?? m.depthUsd ?? m.oiUsd ?? (m.vol24h !== null && m.vol24h !== undefined ? m.vol24h / 10 : null)
  return v === undefined ? null : v
}

/**
 * Trust pass over every setup. Decides, in one place:
 *  - whether both legs really publish funding and price (confidence badge)
 *  - whether the headline number is plausible or needs a "check data" warning
 *  - the net-after-costs edge per day used by the default ranking
 *  - the breakeven hold, so every card and row can show one
 * Unverified and check-data setups are score-capped so they can never rank
 * above a setup whose numbers we actually believe.
 */
/**
 * The board gate — one function, one answer.
 *
 * A hedged setup may sit in the main ranked list only when all four of these
 * hold:
 *
 *   · net APR after fees and slippage at $10k per leg is above 0.5%
 *   · every leg funds at or under 100% APR
 *   · both legs have a measured book of at least $10k at that size, and the
 *     weaker one carries the $25k a real position needs
 *   · the weaker leg is not quote-driven (its venue publishes no order book)
 *
 * Returns null when the setup may be ranked, or the exact reason it may not.
 * The tier assignment below and the self-check that runs after every sweep both
 * call this, so a row can never be ranked on one path and rejected on the other.
 *
 * A one-shot price gap has no annual rate at all — annualising it is how a 5%
 * dislocation once became a fake 1650% APR — so for a spread the gap itself has
 * to clear the same 0.5% floor.
 */
const MIN_BOARD_DEPTH = 10000
const MIN_BOARD_NET_APR = 0.005
/**
 * Above this, a leg's funding is a data problem rather than an opportunity. The
 * board used to tolerate 300%; a real funding market never pays 100% APR for
 * long, and a row carrying one drags a nonsense number into the ranking.
 */
const MAX_BOARD_LEG_APR = 1

/** the weaker of a set of legs — the one a rejection reason should name */
function weakestOf(subset) {
  const depthOf = (l) => (typeof l?.bookDepthUsd === 'number' ? Number(l.bookDepthUsd) : Infinity)
  return subset.reduce((a, b) => (depthOf(a) <= depthOf(b) ? a : b))
}

function boardBreach(o) {
  if (!o || o.bucket !== 'hedged') return 'not a hedged pair'
  const legs = Array.isArray(o.legs) ? o.legs : []
  if (legs.length < 2) return 'a hedged pair needs two legs'
  const econ = o.econ || {}
  const oneShot = !!econ.oneShot
  const hold = Number(econ.holdDays)
  const apr = Number.isFinite(Number(econ.net10kApr))
    ? Number(econ.net10kApr)
    : hold
      ? (Number(econ.net10k) || 0) * (365 / hold)
      : NaN
  const net = oneShot ? Number(econ.net10k) : apr
  if (!Number.isFinite(net)) return 'no measurable carry at $10k'
  if (net <= MIN_BOARD_NET_APR) {
    return oneShot
      ? `net ${(net * 100).toFixed(2)}% on the gap — under the 0.5% floor`
      : `net ${(net * 100).toFixed(2)}% APR at $10k${net > 0 ? ' — under the 0.5% floor' : ''}`
  }
  // every leg's funding has to be believable
  const wide = legs.filter((l) => Math.abs(Number(l?.fundingApr) || 0) > MAX_BOARD_LEG_APR)
  if (wide.length) {
    const w = wide.reduce((a, b) =>
      Math.abs(Number(a.fundingApr)) >= Math.abs(Number(b.fundingApr)) ? a : b
    )
    return `leg ${(Math.abs(Number(w.fundingApr)) * 100).toFixed(0)}% APR (${w.dex})`
  }
  // a leg we cannot measure cannot be traded against
  const quoteDriven = legs.filter((l) => !feeds.BOOK_VENUES?.has?.(l?.dex))
  if (quoteDriven.length) {
    const w = weakestOf(quoteDriven)
    return `weaker leg is quote-driven (${w.dex}) — it publishes no order book`
  }
  // a real measurement, not `null` — Number(null) is 0 and would read as "depth $0"
  const measuredDepth = (l) =>
    l?.bookDepthUsd !== null && l?.bookDepthUsd !== undefined && Number.isFinite(Number(l.bookDepthUsd))
  const unread = legs.filter((l) => !measuredDepth(l))
  if (unread.length) {
    const w = weakestOf(unread)
    return `no order book read on the ${w.dex} leg this sweep`
  }
  const thin = legs.filter((l) => Number(l.bookDepthUsd) < MIN_BOARD_DEPTH)
  if (thin.length) {
    const w = weakestOf(thin)
    return `depth $${Math.round(Number(w.bookDepthUsd)).toLocaleString()} on weaker leg (${w.dex})`
  }
  /**
   * The venue's own "too thin" verdict, applied to every row rather than only to
   * the ones that happen to show the badge. The measurement leads: a book we read
   * that holds less than the $25k a carry needs is thin, whatever any score says.
   * The liquidity score is an OI-and-volume size score, not a depth reading, so it
   * only decides when there is no measurement to trust — otherwise it would call a
   * pair thin on $5M of measured book, which is how a real trade gets hidden.
   */
  const shallow = legs.filter((l) => measuredDepth(l) && Number(l.bookDepthUsd) < MIN_TRADABLE_DEPTH)
  if (shallow.length) {
    const w = weakestOf(shallow)
    return `too thin: the book we read holds $${Math.round(
      Number(w.bookDepthUsd)
    ).toLocaleString()} at $10k on the weaker leg (${w.dex}) — under the $${(
      MIN_TRADABLE_DEPTH / 1000
    ).toFixed(0)}k a carry needs`
  }
  // (A low liquidity score is a badge, not a demotion: by this point every leg has
  // a measurement, and the measurement is what decides whether a carry fits. The
  // score is a size score — ETH scores 6 with $4M on both books.)
  return null
}

/**
 * Round 14 self-check. The gate above is a promise to the trader: nothing on the
 * board has a leg over 300% APR, a measured book under $10k, a quote-driven leg
 * or a carry that fails the 0.5% floor. This re-tests that promise on the rows
 * that are actually ranked and, if one slips through, names it and moves it off
 * the board — an assertion that can only print is not worth much.
 */
function checkBoard(opportunities) {
  const violations = []
  for (const o of opportunities || []) {
    if (o?.tier !== 1 && o?.tier !== 2) continue
    const why = boardBreach(o)
    if (!why) continue
    violations.push({ key: o.key, base: o.base, reason: why })
    console.warn(
      `[perp] board self-check: ${o.base} (${o.key}) was ranked but ${why} — moving it to the not-ranked list`
    )
    o.tier = null
    o.tierReason = why
    o.demotedBySelfCheck = true
  }
  if (violations.length) {
    console.warn(`[perp] board self-check: ${violations.length} row(s) broke the ranking rules this sweep`)
  }
  return violations
}

/**
 * One pass decides how much every number on the board can be trusted, so the
 * cards, tables, feeds, badges and every ranking mode tell the same story.
 *
 * A setup is only "verified" when BOTH legs carry measured order-book depth of
 * at least MIN_TRADABLE_DEPTH at $10k size, both publish real funding inside the
 * sane range, and the venues do not disagree on the price by more than
 * MAX_TRUSTED_SPREAD_PCT. Anything else lands in the "Unverified / thin" list
 * and is excluded from TOP, Hottest and the default rankings.
 */
function auditOpportunities(opportunities) {
  const now = Date.now()
  for (const o of opportunities) {
    const m = o.metrics || (o.metrics = {})
    const flags = o.flags || (o.flags = {})
    const legs = o.legs || []
    const issues = []

    // ---- measured book depth on every leg (the only depth we trust)
    const measured = legs.map((l) => (l.bookDepthUsd === null || l.bookDepthUsd === undefined ? null : l.bookDepthUsd))
    const measuredMin = measured.length && measured.every((d) => d !== null) ? Math.min(...measured) : null
    const unmeasured = legs.length > 0 && measured.some((d) => d === null)
    const zeroBook = measured.some((d) => d !== null && d <= 0)
    const thinBook = measured.some((d) => d !== null && d > 0 && d < MIN_TRADABLE_DEPTH)
    // distinguish "this venue publishes no book at all" from "we could not read
    // the book it publishes" — different reasons, different badges
    const noBookFeed = legs.some((l) => !feeds.BOOK_VENUES?.has?.(l.dex))
    if (noBookFeed) issues.push('no-book-feed')
    else if (unmeasured) issues.push('depth-unknown')
    if (zeroBook) issues.push('depth-zero')
    if (thinBook) issues.push('thin-book')
    // "thin venue" now means exactly one thing: the book on the weaker leg is
    // too small to carry the trade, or no book is published at all. It is
    // derived from measured depth, so the tag and the "verified" badge can never
    // appear together.
    const thinVenue = measuredMin === null || measuredMin < MIN_TRADABLE_DEPTH
    flags.thin = thinVenue
    flags.thinHard = thinVenue
    flags.lowLiquidity = thinVenue
    // Nothing measured on any leg, while the venues do publish books: the depth
    // the app can show is modelled from venue liquidity. That is a verdict of its
    // own — MODELLED — and it can never carry the VERIFIED badge.
    const anyMeasured = measured.some((d) => d !== null)
    const modelled = !anyMeasured && legs.length > 0 && !noBookFeed
    if (modelled) issues.push('depth-modelled')
    // liquidity and risk floors: a setup that scores under 10 on liquidity or is
    // extreme risk cannot carry the badge, whatever its depth says
    const liquidityScore = Number(o.scores?.liquidity)
    const illiquidScore = Number.isFinite(liquidityScore) && liquidityScore < 10
    const extremeRisk = String(o.risk?.grade || '').toLowerCase() === 'extreme'
    if (illiquidScore) issues.push('illiquid-score')
    if (extremeRisk) issues.push('extreme-risk')
    // a measured book between $25k and $50k is tradable but worth flagging —
    // this is the only liquidity chip that may appear next to "verified"
    flags.moderateBook = !thinVenue && measuredMin < 2 * MIN_TRADABLE_DEPTH
    if (thinVenue) issues.push('thin-venue')

    // ---- funding sanity on every leg
    const fundingMissing = legs.length > 0 && legs.some((l) => l.fundingRaw === null || l.fundingRaw === undefined)
    const wideFunding = legs.some((l) => Math.abs(Number(l.fundingApr) || 0) > CHECK_DATA_APR)
    const defaultRate = legs.some((l) => l.defaultRate)
    if (fundingMissing) issues.push('funding-missing')
    if (wideFunding) issues.push('funding-outlier')
    if (defaultRate) issues.push('placeholder-rate')

    // ---- price sanity between the two venues
    const gapPct = Number(m.spreadPct) || (o.kind === 'spread' ? Number(m.edgePerCyclePct) || 0 : 0)
    const wideGap = o.kind === 'spread' && gapPct > MAX_TRUSTED_SPREAD_PCT
    if (wideGap) issues.push('price-gap')
    const priceMissing = legs.length > 0 && legs.some((l) => !(l.feed ? l.feed.price : l.mark !== null))
    if (priceMissing) issues.push('price-missing')

    flags.fundingMissing = fundingMissing
    flags.zeroDepth = zeroBook
    flags.defaultRate = defaultRate
    flags.wideFunding = !!flags.wideFunding || wideFunding
    flags.wideSpread = !!flags.wideSpread || wideGap

    // the single source of truth for every badge in the app.
    // VERIFIED means, literally: every leg publishes funding that is not
    // outlandish (no leg above 300% APR) AND every leg has a measured order
    // book at least $25k deep. Anything else is unverified, and unverified
    // setups are never ranked on the Real edge board or shown as a top setup.
    const verified = issues.length === 0
    const needsCheck = wideFunding || defaultRate || wideGap || !!flags.recentFlip
    // MODELLED is its own verdict: the pair is real, but the evidence behind it
    // is a model, so it is never ranked as verified
    const modelledVerdict = !verified && modelled
    o.quality = {
      verified,
      issues,
      checked: needsCheck,
      modelled: modelledVerdict,
      label: verified
        ? needsCheck
          ? 'check data'
          : 'verified'
        : modelledVerdict
          ? 'modelled'
          : 'unverified',
      reasons: issues.map(
        (c) =>
          ({
            'no-book-feed': 'this venue publishes no order book (quote-driven)',
            'depth-unknown': 'order book could not be read right now',
            'depth-zero': 'no resting liquidity inside ±0.5%',
            'thin-book': `under $${(MIN_TRADABLE_DEPTH / 1000).toFixed(0)}k of book on the weaker leg`,
            'thin-venue': 'thin venue — the weaker leg cannot carry size',
            'funding-missing': 'a leg does not publish funding',
            'funding-outlier': 'a leg funds above 300% APR',
            'placeholder-rate': 'a venue publishes a default rate for this market',
            'price-gap': 'venues disagree on price by more than 20%',
            'price-missing': 'a leg does not publish a price',
            'depth-modelled': 'depth modelled from venue liquidity, not read from an order book',
            // the score is a size score (open interest and volume), not a depth
            // reading: a row can score under 10 and still hold millions on both
            // books. The wording follows the measurement, so a badge never
            // contradicts the row it sits on.
            'illiquid-score': measuredMin === null || measuredMin <= 0
              ? 'liquidity score under 10 and no order book read — too thin to carry the trade'
              : 'a small, quiet market (liquidity score under 10) — check the size you can trade',
            'extreme-risk': 'extreme risk — not a verified setup',
          })[c] || c
      ),
    }
    flags.unverified = !verified
    flags.checkData = needsCheck
    // hard exclusion: a leg funding above 300% APR is a data problem, not an
    // opportunity — it never reaches the ranked board, toggles or not
    flags.neverRanked = wideFunding
    o.neverRanked = wideFunding

    // what the venues behind this setup actually publish
    const funded = legs.filter((l) => l.feed?.funding).length
    o.confidence = !legs.length
      ? 'unknown'
      : !verified
        ? 'unverified'
        : funded === legs.length
          ? 'live'
          : funded > 0
            ? 'partial'
            : 'price-only'
    o.confidenceLabel = {
      live: 'live venue APIs',
      partial: 'partial feed',
      'price-only': 'price-only feed',
      unverified: 'unverified / thin',
      unknown: 'no feed',
    }[o.confidence]

    // ---- measured economics at the sizes a trader actually uses
    const feePct = Number(m.feePct) || 0
    if (o.kind === 'funding_arb' || o.kind === 'funding_outlier') {
      // funding_arb: the spread between the two legs. funding_outlier: the rate
      // the receiving side of that single leg actually collects.
      const perHour =
        (o.kind === 'funding_outlier' ? m.collect8h ?? m.fundingSpread8h ?? 0 : m.fundingSpread8h ?? 0) / 8
      const hold = Number(m.holdDays) || 7
      const measureAt = (slipPctOverride, sizeUsd) => {
        const slip =
          slipPctOverride === null || slipPctOverride === undefined ? slipForSize(o, sizeUsd) : slipPctOverride
        const econ = carryEconomics(perHour * 8, feePct, slip, hold)
        return { sizeUsd, netPct: econ.netHold, netApr: econ.netApr, breakevenHours: econ.breakevenHours, slipPct: slip }
      }
      // bookSlip*k is already the round-trip impact for that leg (buy + sell)
      const slip10 = slipForSize(o, 10000)
      const slip50 = slipForSize(o, 50000)
      m.slipPct = slipForSize(o, 25000)
      m.measured10k = slip10 === null ? null : measureAt(slip10, 10000)
      m.measured50k = slip50 === null ? null : measureAt(slip50, 50000)
      // the size ladder every surface reads: measured when both legs publish a
      // book, modelled from venue liquidity otherwise
      m.net10k = measureAt(slip10, 10000)
      m.net50k = measureAt(slip50, 50000)
      m.net10kMeasured = legs.every((l) => l.bookSlip10k !== null && l.bookSlip10k !== undefined)
      m.net50kMeasured = legs.every((l) => l.bookSlip50k !== null && l.bookSlip50k !== undefined)
      // net at the size we display — measured where we have books, scaled where
      // we do not. The breakeven must come from THIS econ, not from the earlier
      // volume-based estimate, or the card and the simulator quote two different
      // holds for the same trade.
      m.netAtSize = measureAt(null, 25000)
      /**
       * The breakeven is quoted at the size the board displays — $10k per leg,
       * the same size as net10k, net10kApr, netPerDay10k and the simulator's
       * default. Reading it off the $25k rung made the card and the simulator
       * quote two different holds for the same trade (47.8h vs 53.6h on one WLD
       * pair), which is exactly the drift this board cannot afford.
       */
      m.breakevenHours = m.net10k?.breakevenHours ?? m.netAtSize.breakevenHours
      m.costPct = ((Number(m.feePct) || 0) + (m.net10k?.slipPct ?? m.netAtSize.slipPct ?? 0))
    } else if (o.kind === 'spread') {
      const oneShot = (Number(m.oneShotPct) || 0) / 100
      const shot = (size) => ({ sizeUsd: size, netPct: oneShot, netApr: null, breakevenHours: m.breakevenHours ?? null })
      m.netAtSize = shot(25000)
      m.net10k = shot(10000)
      m.net50k = shot(50000)
      m.measured10k = null
      m.measured50k = null
      m.net10kMeasured = false
      m.net50kMeasured = false
    } else if (o.kind === 'basis' || o.kind === 'flow') {
      // A signal is a dislocation, not a carry trade: there is no hold, no
      // annualised yield and no size ladder to publish. Saying "0.000%" or
      // "unprofitable at $50k" here would be inventing a trade that does not
      // exist — the honest answer is that the economics are not applicable.
      const nA = (size) => ({ sizeUsd: size, netPct: null, netApr: null, breakevenHours: null })
      m.netAtSize = nA(25000)
      m.net10k = nA(10000)
      m.net50k = nA(50000)
      m.measured10k = null
      m.measured50k = null
      m.net10kMeasured = false
      m.net50kMeasured = false
      m.signalOnly = true
    } else {
      const flat = (size) => ({ sizeUsd: size, netPct: Number(m.netHold) || 0, netApr: m.netApr ?? null, breakevenHours: m.breakevenHours ?? null })
      m.netAtSize = flat(25000)
      m.net10k = flat(10000)
      m.net50k = flat(50000)
      m.net10kMeasured = false
      m.net50kMeasured = false
    }

    // A signal is a dislocation, not a carry trade: no hold, no annualised
    // yield, no size ladder. Every branch below keys off this one flag.
    const signalOnly = !!m.signalOnly

    // net edge per day after fees and slippage — the default ranking input
    if (m.realEdgePerDay === undefined || m.realEdgePerDay === null) {
      m.realEdgePerDay = m.holdDays ? (m.netHold ?? 0) / m.holdDays : (Number(m.netApr) || 0) / 365
    }
    // a basis signal is priced by the dislocation itself — one shot, never
    // multiplied by 365
    if (signalOnly && !(Number(m.realEdgePerDay) > 0)) {
      m.realEdgePerDay = Math.abs(Number(m.basisPct) || 0) / 100
    }
    if (m.breakevenHours === undefined) m.breakevenHours = null

    /** the hold this trade is priced over — a spread has no hold, only a gap */
    const holdDays = Number(m.holdDays) || (o.kind === 'spread' ? null : 7)

    /**
     * The one economics block every surface reads. The card, the drawer, the
     * spreads table, the copy plan and the simulator all print these exact
     * numbers — nothing recomputes carry, breakeven or the size ladder locally,
     * because two implementations of the same trade always drift apart.
     */
    o.econ = {
      holdDays,
      sizeUsd: 25000,
      netPct: m.netAtSize?.netPct ?? null,
      netApr: m.netAtSize?.netApr ?? null,
      breakevenHours: m.breakevenHours ?? null,
      /** the same hold at each rung of the size ladder — slippage is size-dependent */
      breakeven10k: m.net10k?.breakevenHours ?? null,
      breakevenAtSize: m.netAtSize?.breakevenHours ?? null,
      breakeven50k: m.net50k?.breakevenHours ?? null,
      net10k: m.net10k?.netPct ?? null,
      net10kApr: m.net10k?.netApr ?? null,
      net50k: m.net50k?.netPct ?? null,
      net50kApr: m.net50k?.netApr ?? null,
      measured10k: !!m.net10kMeasured,
      measured50k: !!m.net50kMeasured,
      oneShot: o.kind === 'spread' || signalOnly,
      signalOnly,
      edgePerDay: Number(m.realEdgePerDay) || 0,
      /**
       * Net per day at $10k per leg. This — not the annualised APR — is what the
       * board ranks on: a 40% APR that needs a week to close is worth less than a
       * 20% APR that closes in a day, and APR alone cannot tell them apart.
       */
      netPerDay10k:
        signalOnly || !(Number(m.net10k?.netPct) > 0) || !holdDays
          ? null
          : Number(m.net10k.netPct) / holdDays,
      /** the raw funding gap, annualised — one number, every surface */
      rawGapApr: o.kind === 'spread' ? null : Number(m.grossApr) || null,
      rawGapPct: m.fundingSpread8h ?? null,
    }

    // ---- profitable at the size we show?
    const netAtSize = Number(m.netAtSize?.netPct) || 0
    const net10 = Number(m.net10k?.netPct)
    const net50 = Number(m.net50k?.netPct)
    const beHours = Number(m.breakevenHours)
    const breakeven30d = Number.isFinite(beHours) && beHours > 30 * 24
    // the default board requires a positive net after fees and slippage at BOTH
    // $10k and $50k per leg — a trade that dies at size is not an opportunity
    o.profitable = signalOnly
      ? null
      : netAtSize > 0 && net10 > 0 && net50 > 0 && Number(m.realEdgePerDay) > 0 && !breakeven30d
    // a signal has no size ladder, so "unprofitable at $50k" cannot be said of it
    o.unprofitable50k = signalOnly ? null : !(net50 > 0)
    o.unprofitable10k = signalOnly ? null : !(net10 > 0)
    o.signalOnly = signalOnly
    o.econ.profitable = o.profitable
    o.econ.unprofitable50k = o.unprofitable50k
    o.econ.unprofitable10k = o.unprofitable10k

    // hedged arbs (two legs) vs single-leg signals — the board never mixes them
    o.bucket =
      o.kind === 'funding_arb' || o.kind === 'spread' ? 'hedged' : o.kind === 'funding_outlier' ? 'unhedged' : 'signal'
    o.hedged = o.bucket === 'hedged'

    /**
     * Which tier this setup belongs to on the board. One definition, computed
     * once, read by the tiles, the table, the venue tabs and the copy plan.
     *
     *   tier 1  verified      — measured book on every leg, funding sane, and it
     *                           clears fees and slippage at $10k and $50k
     *   tier 2  caution       — measured book on both legs and a real carry at
     *                           $10k, but it does not clear the $50k test
     *   null    off the board — it breaks one of the four board rules above
     *
     * Round 14 moved the whole sanity gate onto the array that builds the board:
     * quote-driven venues, unmeasured books, books under $10k, legs above 300%
     * APR and carries under 0.5% APR are no longer ranked at all — they are
     * listed with their exact reason under "Not ranked: unprofitable, extreme or
     * too thin". `boardBreach` is that gate, and the self-check at the end of
     * every sweep re-tests it on the rows that made it through.
     */
    const notHedged = signalOnly || o.bucket === 'signal' || o.bucket === 'unhedged'
    const breach = notHedged ? null : boardBreach(o)

    if (notHedged) {
      o.tier = null
      o.tierReason = signalOnly
        ? 'a price dislocation, not a carry trade'
        : o.bucket === 'unhedged'
          ? 'a single-leg trade, not a hedged pair'
          : 'not a carry trade'
    } else if (breach) {
      o.tier = null
      o.tierReason = breach
    } else if (verified && net10 > 0 && net50 > 0 && netAtSize > 0) {
      o.tier = 1
      o.tierReason = 'verified — measured book on both legs, all legs fund under 300% APR'
    } else if (net10 > 0) {
      o.tier = 2
      if (!verified) {
        o.tierReason =
          (o.quality.reasons || [])[0] || 'measured on both legs and a real carry at $10k, but not verified'
      } else if (!(net50 > 0)) {
        o.tierReason = 'the carry clears $10k per leg, but the net turns negative at $50k'
      } else {
        o.tierReason = 'positive at $10k, but the modelled cost at the board’s $25k size eats the carry'
      }
    } else {
      o.tier = null
      o.tierReason = 'it does not clear fees and slippage at $10k per leg'
    }

    /**
     * Tier hysteresis. A setup sitting on the line — net at $50k a hair either
     * side of zero — used to change tier every sweep, which moved the verified
     * headline up and down while nothing had actually changed. A setup keeps its
     * tier until the measurement moves clearly past the line. The numbers shown
     * are always the measured ones; only the tier label is held.
     */
    if (o.tier === 1 || o.tier === 2) {
      const prev = tierHeld.get(o.key)
      const band = TIER_BAND
      if (prev && now - prev.at < TIER_HOLD_MS && prev.tier !== o.tier) {
        if (prev.tier === 1 && o.tier === 2 && net50 > -band) o.tier = 1
        else if (prev.tier === 2 && o.tier === 1 && net50 < band) o.tier = 2
      }
      tierHeld.set(o.key, { tier: o.tier, at: now })
    }

    // trust caps — an unverified setup can never outrank a verified one
    const depth = measuredMin ?? setupDepth(o)
    if (!verified) o.scores.total = Math.min(o.scores.total, 28)
    else if (needsCheck) o.scores.total = Math.min(o.scores.total, 42)
    if (depth !== null && depth < MIN_TRADABLE_DEPTH) o.scores.total = Math.min(o.scores.total, 55)
    if (!o.profitable) o.scores.total = Math.min(o.scores.total, 34)
  }
}

/**
 * Funding timestamps arrive in seconds, milliseconds or microseconds depending
 * on the venue, and a few venues publish a placeholder far in the future.
 * Normalise to ms and refuse anything that cannot be a real next settlement —
 * the UI would otherwise print countdowns like "20739906D".
 */
function normTs(v) {
  const n = Number(v)
  if (!isFinite(n) || n <= 0) return null
  let ms = n
  if (ms > 1e15) ms = Math.round(ms / 1000) // microseconds
  else if (ms < 1e11) ms = Math.round(ms * 1000) // seconds
  const now = Date.now()
  if (ms < now - 3600e3) return null
  if (ms > now + 48 * 3600e3) return null
  return ms
}

/** APRs above this are far more likely to be bad data than a real edge */
const CHECK_DATA_APR = 3
/** a two-venue price gap wider than this is not a tradable spread */
const MAX_TRUSTED_SPREAD_PCT = 20
/** depth below this cannot carry a real position */
const MIN_TRADABLE_DEPTH = 25000

/** names traders actually type — lets search find MON by "monad", SPCX by "spacex" */
const ASSET_ALIASES = {
  MON: ['monad'],
  MONAD: ['mon'],
  SPCX: ['spacex'],
  SPACEX: ['spcx'],
  XPL: ['plasma'],
  PLASMA: ['xpl'],
  LIGHTER: ['lighter', 'lit'],
  BTC: ['bitcoin'],
  ETH: ['ethereum', 'ether'],
  SOL: ['solana'],
  HYPE: ['hyperliquid'],
  XRP: ['ripple'],
  DOGE: ['dogecoin'],
  ADA: ['cardano'],
  AVAX: ['avalanche'],
  LINK: ['chainlink'],
  LTC: ['litecoin'],
  BNB: ['binance coin'],
  TON: ['toncoin'],
  ZEC: ['zcash'],
  XMR: ['monero'],
  ASTER: ['asterdex'],
  PURR: ['purr'],
  ANTH: ['anthropic', 'claude'],
  ANTHROPIC: ['anth', 'claude'],
  OPENAI: ['gpt', 'chatgpt'],
  TSLA: ['tesla'],
  AAPL: ['apple'],
  NVDA: ['nvidia'],
  GOOGL: ['google', 'alphabet'],
  MSFT: ['microsoft'],
  AMZN: ['amazon'],
  META: ['facebook'],
  CRCL: ['circle', 'usdc'],
  MU: ['micron'],
  SNDK: ['sandisk'],
  SMSN: ['samsung'],
  SKHX: ['skhynix'],
  SKHY: ['skhynix'],
  SKHYNIX: ['skhynix'],
  XAU: ['gold'],
  XAG: ['silver'],
  WTI: ['oil', 'crude'],
  BRENTOIL: ['brent', 'oil'],
  US100: ['nasdaq'],
  US500: ['sp500', 'sandp'],
  SP500: ['us500'],
  US30: ['dow'],
  US2K: ['russell'],
  SPY: ['sp500 etf'],
  QQQ: ['nasdaq etf'],
  UNITREE: ['robotics'],
}

/** every searchable string for a market: symbol, venue, aliases */
/**
 * Which tickers a free-text query names, by ticker or alias ("spacex" → SPCX,
 * "claude" → ANTH/ANTHROPIC). Used by the markets search so an alias never
 * returns an empty result for an asset we actually list.
 */
function aliasTickers(query) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return []
  const out = new Set()
  for (const [ticker, aliases] of Object.entries(ASSET_ALIASES)) {
    if (ticker.toLowerCase() === q || aliases.some((a) => a.toLowerCase() === q)) out.add(ticker)
  }
  if (!out.size && q.length >= 3) {
    for (const [ticker, aliases] of Object.entries(ASSET_ALIASES)) {
      if (ticker.toLowerCase().startsWith(q) || aliases.some((a) => a.toLowerCase().startsWith(q))) out.add(ticker)
    }
  }
  return [...out]
}

function searchHaystack(o) {
  const legNames = (o.legs || []).map((l) => l?.dexName).filter(Boolean)
  const parts = [
    o.base,
    o.headline,
    o.subline,
    o.kindLabel,
    (o.dexes || []).join(' '),
    (o.dexNames || []).join(' '),
    legNames.join(' '),
  ]
  const alias = ASSET_ALIASES[String(o.base || '').toUpperCase()]
  if (alias) parts.push(...alias)
  return parts.filter(Boolean).join(' ').toLowerCase()
}

/**
 * Net-after-costs maths, identical to the Position Simulator: entry and exit
 * fees on both legs plus modelled slippage, against the funding actually
 * collected over the hold. Annualised without any cap, because a cap would
 * invent a number that does not match what the simulator reports.
 */
function carryEconomics(diff8h, feePct, slipPct, holdDays = 7) {
  const cost = (feePct + slipPct) / 100 // fraction of notional, round trip
  const income = diff8h * 3 * holdDays
  const netHold = income - cost
  const perHour = diff8h / 8
  return {
    costPct: cost * 100,
    netHold,
    netApr: netHold * (365 / holdDays),
    breakevenHours: perHour > 0 ? cost / perHour : null,
    holdDays,
  }
}

function riskFrom(flipRate, dispersion, liqScore) {
  const points = clamp(
    0.5 * clamp(flipRate, 0, 1) + 0.28 * clamp(dispersion, 0, 1) + 0.22 * (1 - liqScore / 100),
    0,
    1
  )
  const grade = points < 0.25 ? 'Low' : points < 0.42 ? 'Medium' : points < 0.62 ? 'High' : 'Extreme'
  return { points, grade }
}

function scoreFor(kind, parts) {
  const w = {
    funding_arb: [0.36, 0.24, 0.18, 0.22],
    spread: [0.34, 0.28, 0.16, 0.22],
    funding_outlier: [0.32, 0.28, 0.22, 0.18],
    basis: [0.22, 0.26, 0.28, 0.24],
    flow: [0.18, 0.24, 0.24, 0.34],
  }[kind] || [0.3, 0.25, 0.2, 0.25]
  const [wa, ws, wr, wl] = w
  return Math.round(
    clamp(wa * parts.apy + ws * parts.stability + wr * parts.reliability + wl * parts.liquidity, 0, 100)
  )
}

function liquidityScore(oiUsd, vol24h, minVol) {
  return Math.round(
    100 *
      (0.42 * logScore(oiUsd || 0, 5e4, 8e8) +
        0.38 * logScore(vol24h || 0, 5e4, 8e8) +
        0.2 * logScore(minVol || 0, 2e4, 2e8))
  )
}

// ----------------------------------------------------------- the opportunity engine

async function computeOpportunities() {
  const phase = (label, t0) => {
    if (process.env.PS_SWEEP_TRACE) console.log(`[sweep] ${label}: ${Date.now() - t0}ms`)
  }
  let T = Date.now()
  const universe = await buildUniverse()
  phase('universe', T); T = Date.now()
  const { byBase, multiDexBases } = universe
  const now = Math.floor(Date.now() / 1000)

  const multiDexCoins = []
  for (const base of multiDexBases) {
    for (const m of byBase[base]) if (m.tradable) multiDexCoins.push(m.key)
  }

  const fundingSeries = await getFundingSeries(multiDexCoins, 8).catch(() => ({}))
  phase('fundingSeries', T); T = Date.now()
  const venueSeries = await feeds.venueHistory().catch(() => ({}))
  phase('venueHistory', T); T = Date.now()
  const tickSeries = await getTickSeries().catch(() => ({}))
  phase('tickSeries', T); T = Date.now()
  // prefer the longer warehouse series, fall back to the venue's own history
  const seriesOf = (key) => {
    const surf = fundingSeries[key]
    if (surf && surf.length > 4) return { pts: surf, src: 'upstream' }
    const venue = venueSeries[key]
    if (venue && venue.length > 4) return { pts: venue, src: 'venue' }
    return { pts: [], src: null }
  }
  const markSeries = await getMarkSeries(multiDexCoins, 7).catch(() => ({}))
  phase('markSeries', T); T = Date.now()
  const dailyFunding = await getDailyFunding(multiDexCoins, 31).catch(() => ({}))
  phase('dailyFunding', T); T = Date.now()

  const opportunities = []

  // ---- 1. cross-DEX funding arbitrage — best pair per asset, one row per asset
  for (const base of multiDexBases) {
    const venues = byBase[base].filter((m) => pairable(m))
    if (venues.length < 2) continue

    const byFunding = [...venues].sort((a, b) => a.funding8h - b.funding8h)
    const longLeg = byFunding[0]
    const shortLeg = byFunding[byFunding.length - 1]
    if (longLeg === shortLeg) continue
    // a funding arbitrage is between two venues by definition: two markets of
    // the same venue are one venue against itself, which is not a trade
    if (longLeg.dex === shortLeg.dex) continue
    // a venue publishing one identical rate for hundreds of unrelated assets is
    // publishing a placeholder, not a market — never build a setup on that
    if (longLeg.defaultRate || shortLeg.defaultRate) continue
    // what each side of each venue actually collects per hour, after that side's
    // own borrow where the venue charges one (HertzFlow, Jupiter)
    const longHourly = legHourly(longLeg, 'long')
    const shortHourly = legHourly(shortLeg, 'short')
    if (longHourly === null || shortHourly === null) continue
    /**
     * `legHourly` is already receive-positive per side, so the carry of the pair
     * is what the short side collects PLUS what the long side collects — both
     * numbers are positive when both sides are being paid. (The old form,
     * short funding − long funding, is the same arithmetic because a long leg's
     * receive is the negative of its funding rate.)
     */
    const diff8h = (shortHourly + longHourly) * 8
    const grossAprNow = (diff8h / 8) * 24 * 365

    // hourly differential series (short funding − long funding) where we have it
    const L = seriesOf(longLeg.key)
    const S = seriesOf(shortLeg.key)
    const mapLong = new Map(L.pts.map((p) => [Math.round(p.t / 3600), p.f]))
    const diff = []
    for (const p of S.pts) {
      const f = mapLong.get(Math.round(p.t / 3600))
      if (f === undefined) continue
      diff.push({ t: p.t, d: p.f - f })
    }
    let diffs = diff.map((p) => p.d)
    let historySource = diffs.length > 4 ? (L.src === 'venue' || S.src === 'venue' ? 'venue' : 'upstream') : null
    if (!historySource) {
      // fall back to our own session tape for this pair
      const tLong = tickSeries[longLeg.key] || []
      const tShort = tickSeries[shortLeg.key] || []
      if (tLong.length > 4 && tShort.length > 4) {
        const bucket = (t) => Math.round(t / 300) // 5-minute buckets
        const mapT = new Map(tLong.map((p) => [bucket(p.t), p.f]))
        const fromTicks = []
        for (const p of tShort) {
          const f = mapT.get(bucket(p.t))
          if (f === undefined) continue
          fromTicks.push(p.f - f)
        }
        if (fromTicks.length > 4) {
          diffs = fromTicks
          historySource = 'session'
        }
      }
    }
    const mean = historySource ? diffs.reduce((s, v) => s + v, 0) / diffs.length : diff8h / 8
    const grossApr = mean * 24 * 365
    const sd = diffs.length > 4 ? Math.sqrt(diffs.reduce((s, v) => s + (v - mean) ** 2, 0) / (diffs.length - 1)) : 0
    const flipRate = diffs.length ? diffs.filter((d) => d < 0).length / diffs.length : 0
    const persist7 = 1 - flipRate
    const dSeries =
      dailyFunding[longLeg.key] && dailyFunding[shortLeg.key]
        ? buildDailyDiff(dailyFunding[shortLeg.key], dailyFunding[longLeg.key])
        : []
    const persist30 = dSeries.length ? dSeries.filter((d) => d > 0).length / dSeries.length : persist7
    const recentFlip = detectFlip(diff.slice(-8))

    const feePct = (feeOf(longLeg) + feeOf(shortLeg)) * 2 * 100 // entry + exit, both legs
    const slipPct = roundTripSlipPct([longLeg, shortLeg])
    // Same maths the Position Simulator runs at its default 7-day hold, so the
    // card headline and the simulator never disagree. No cap.
    const econ = carryEconomics(diff8h, feePct, slipPct, 7)
    const netApr = econ.netApr
    const netApr30d = carryEconomics(diff8h, feePct, slipPct, 30).netApr
    const netHold = econ.netHold
    const realEdgePerDay = econ.netHold / econ.holdDays
    const liqScore = liquidityScore(
      Math.min(longLeg.oiUsd || 0, shortLeg.oiUsd || 0),
      Math.min(longLeg.vol24h || 0, shortLeg.vol24h || 0),
      Math.min(longLeg.vol24h || 0, shortLeg.vol24h || 0)
    )
    // Without an hourly history for this venue pair we cannot claim the carry is
    // stable — neutral scores plus a score cap instead of an implied perfect run.
    const hasHistory = !!historySource
    const dispersion = hasHistory && mean !== 0 ? clamp(Math.abs(sd / mean), 0, 1) : 1
    const risk = riskFrom(hasHistory ? flipRate : 0.35, dispersion, liqScore)
    const parts = {
      apy: clamp(netApr / 0.6, 0, 1) * 100,
      // no funding history means these two cannot be measured at all: the
      // composite still uses a neutral prior, but the published scores say
      // "unknown" rather than inventing a 50/100 reading
      stability: hasHistory ? (1 - flipRate) * 100 : null,
      reliability: hasHistory ? (0.6 * persist7 + 0.4 * persist30) * 100 : null,
      liquidity: liqScore,
    }
    const partsForScore = {
      ...parts,
      stability: parts.stability ?? 50,
      reliability: parts.reliability ?? 50,
    }
    const rawTotal = scoreFor('funding_arb', partsForScore)
    const liquidityUnknown = longLeg.vol24h === null || shortLeg.vol24h === null
    // tradable depth on the thinner leg: open interest, or a tenth of daily volume
    const legDepth = (m) => (m.oiUsd !== null ? m.oiUsd : m.vol24h !== null ? m.vol24h / 10 : null)
    const depthLong = legDepth(longLeg)
    const depthShort = legDepth(shortLeg)
    const depthUsd =
      depthLong === null || depthShort === null ? null : Math.min(depthLong, depthShort)
    const thinHard = depthUsd !== null && depthUsd < 25000
    let total = liqScore < 45 ? Math.min(rawTotal, 58) : rawTotal
    if (liquidityUnknown) total = Math.min(total, 62)
    if (thinHard) total = Math.min(total, 45)
    if (!hasHistory) total = Math.min(total, 72)
    if (netApr <= 0.01) continue

    const breakevenHours = econ.breakevenHours

    opportunities.push({
      key: `funding_arb:${base}:${longLeg.dex}:${shortLeg.dex}`,
      kind: 'funding_arb',
      kindLabel: 'Cross-DEX funding arb',
      base,
      headline: `Long ${longLeg.dexName} · Short ${shortLeg.dexName}`,
      // never claim a carried rate we cannot stand behind: without a funding
      // history for this exact pair there is nothing to average, so say so
      subline: historySource
        ? `${base} carried ${fmtApr(grossApr)} over 7d · ${fmtApr(grossAprNow)} right now`
        : `${base} no history yet · ${fmtApr(grossAprNow)} right now`,
      legs: [legPayload(longLeg, 'long'), legPayload(shortLeg, 'short')],
      dexes: [longLeg.dex, shortLeg.dex],
      dexNames: [longLeg.dexName, shortLeg.dexName],
      metrics: {
        grossApr,
        grossAprNow,
        netApr,
        netApr30d,
        netHold,
        holdDays: econ.holdDays,
        costPct: econ.costPct,
        realEdgePerDay,
        fundingSpread8h: diff8h,
        meanDifferential8h: mean * 8,
        longRate8h: longLeg.funding8h,
        shortRate8h: shortLeg.funding8h,
        longApr: longLeg.fundingApr,
        shortApr: shortLeg.fundingApr,
        breakevenHours,
        feePct,
        slipPct,
        flipRate,
        persist7,
        persist30,
        sdHourly: sd,
        meanHourly: mean,
        dispersion,
        oiUsd: Math.min(longLeg.oiUsd || 0, shortLeg.oiUsd || 0),
        vol24h: Math.min(longLeg.vol24h || 0, shortLeg.vol24h || 0),
        depthUsd,
        depthLong,
        depthShort,
        // the leg a trader can actually size against
        weakDepth: depthUsd,
        hours: diffs.length,
        venues: venues.length,
        historySource,
        // last 24 realised hourly differentials (long leg minus short leg) — the
        // strip the UI draws instead of inventing a shape
        series: historySource ? downsample(diffs, 24) : [],
        seriesSource: historySource,
      },
      scores: { total, ...parts },
      risk,
      flags: {
        recentFlip,
        thin: liqScore < 45,
        thinHard,
        decaying: grossAprNow < grossApr * 0.4,
        wideFunding: Math.abs(diff8h) > 0.0005,
        liquidityUnknown,
        noHistory: !hasHistory,
      },
      detectedAt: now,
    })
  }

  // ---- 2. cross-DEX price spread — widest pair per asset
  for (const base of Object.keys(byBase)) {
    const priced = byBase[base].filter((m) => m.hasPrice)
    if (priced.length < 2) continue
    const byMark = [...priced].sort((a, b) => a.mark - b.mark)
    const cheap = byMark[0]
    const rich = byMark[byMark.length - 1]
    if (!(rich.mark > 0) || cheap === rich) continue
    const spreadPct = ((rich.mark - cheap.mark) / ((rich.mark + cheap.mark) / 2)) * 100
    const series = spreadSeries(markSeries[cheap.key], markSeries[rich.key])
    const spreads = series.map((p) => p.s)
    const sorted = [...spreads].sort((a, b) => a - b)
    const cur = Math.abs(spreadPct)
    const percentile = sorted.length ? spreads.filter((s) => s <= cur).length / spreads.length : 0.5
    const revertHours = meanRevertHours(series, cur)
    const feePctSpread = (feeOf(cheap) + feeOf(rich)) * 2 * 100
    const slipPctSpread = roundTripSlipPct([cheap, rich])
    const edgePct = cur - feePctSpread - slipPctSpread
    const volumeKnown = cheap.vol24h !== null && rich.vol24h !== null
    const deepEnough = !volumeKnown || Math.min(cheap.vol24h, rich.vol24h) >= 250000
    // real tradability: both legs must publish funding AND carry real size
    const legDepthOf = (m) => (m.oiUsd !== null ? m.oiUsd : m.vol24h !== null ? m.vol24h / 10 : null)
    const depthCheap = legDepthOf(cheap)
    const depthRich = legDepthOf(rich)
    const depthPct = depthCheap === null || depthRich === null ? null : Math.min(depthCheap, depthRich)
    const fundingMissing = cheap.fundingRaw === null || rich.fundingRaw === null
    const zeroDepth = depthPct !== null && depthPct <= 0
    const absurdSpread = cur > MAX_TRUSTED_SPREAD_PCT
    const placeholderRate = !!(cheap.defaultRate || rich.defaultRate)
    const unverified = fundingMissing || zeroDepth || absurdSpread || !volumeKnown || placeholderRate
    const executable = deepEnough && cur >= 0.05 && edgePct > 0.01 && !unverified
    // A price gap is a one-shot trade: you buy the cheap venue, sell the rich
    // one and hope the gap closes. Annualising it (gap × 365/revertHours) is how
    // a 5% dislocation becomes a fake 1650% "yield" — so we never do it. What
    // the trader gets is the net % of one round trip and the expected close time.
    const holdDays = revertHours > 0 ? revertHours / 24 : null
    const spreadSd = spreads.length > 4 ? stdev(spreads) : 0
    const liqSpread = liquidityScore(
      Math.min(cheap.oiUsd || 0, rich.oiUsd || 0),
      Math.min(cheap.vol24h || 0, rich.vol24h || 0),
      Math.min(cheap.vol24h || 0, rich.vol24h || 0)
    )
    const riskSpread = riskFrom(clamp(percentile, 0, 1), clamp(spreadSd / Math.max(cur, 0.01), 0, 1), liqSpread)
    const partsSpread = {
      apy: clamp(edgePct / 12, 0, 1) * 100,
      stability: (1 - clamp(spreadSd / Math.max(cur, 0.01), 0, 1)) * 100,
      reliability: clamp(percentile, 0, 1) * 100,
      liquidity: liqSpread,
    }
    // Unverified gaps (no funding, no size, or an implausible 20%+ price gap) are
    // kept out of the board entirely rather than dressed up as an opportunity.
    if (!executable) continue
    let totalSpread = scoreFor('spread', partsSpread)
    if (!volumeKnown) totalSpread = Math.min(totalSpread, 58)
    opportunities.push({
      key: `spread:${base}:${cheap.dex}:${rich.dex}`,
      kind: 'spread',
      kindLabel: 'Cross-DEX price spread',
      base,
      headline: `Buy ${cheap.dexName} · Sell ${rich.dexName}`,
      subline: `${base} trades ${cur.toFixed(3)}% apart across venues`,
      legs: [legPayload(cheap, 'long'), legPayload(rich, 'short')],
      dexes: [cheap.dex, rich.dex],
      dexNames: [cheap.dexName, rich.dexName],
      metrics: {
        // no APR: a price gap is not a recurring cash flow
        grossApr: null,
        netApr: null,
        oneShotPct: edgePct,
        oneShotNet: edgePct / 100,
        spreadPct: cur,
        spreadPercentile: percentile,
        spreadSd,
        reversionHours: revertHours,
        edgePerCyclePct: edgePct,
        executable,
        // expected time for the gap to close far enough to pay the round trip
        breakevenHours: revertHours,
        reversionSource: series.length > 4 ? 'venue' : null,
        holdDays,
        // ranking input only — "net per day while the gap stays open", never
        // presented to the user as a yield
        realEdgePerDay: holdDays ? edgePct / 100 / Math.max(holdDays, 1) : 0,
        costPct: feePctSpread + slipPctSpread,
        weakDepth: depthPct,
        feePct: feePctSpread,
        slipPct: slipPctSpread,
        edgePct,
        oiUsd: Math.min(cheap.oiUsd || 0, rich.oiUsd || 0),
        vol24h: Math.min(cheap.vol24h || 0, rich.vol24h || 0),
        hours: series.length,
        venues: priced.length,
      },
      scores: { total: totalSpread, ...partsSpread },
      risk: riskSpread,
      flags: {
        recentFlip: false,
        thin: liqSpread < 35,
        wideSpread: percentile > 0.85,
        liquidityUnknown: !volumeKnown,
        unverified: false,
        fundingMissing,
        depthSource: 'oi-volume',
      },
      detectedAt: now,
    })
  }

  // ---- 3. funding outliers vs each market's own 30d history
  for (const m of universe.markets) {
    if (!m.tradable || !m.history || m.history.samples < 120) continue
    if (m.defaultRate) continue // placeholder rate, not a funding signal
    const z = m.zScore
    if (z === null || z === undefined || !isFinite(z)) continue
    if (Math.abs(z) < 1.6) continue
    const side = m.fundingRaw > 0 ? 'short' : 'long'
    const persistence = m.fundingRaw > 0 ? m.history.pos30 : 1 - m.history.pos30
    const spotApr = Math.abs(m.fundingApr)
    // a single spike is not carry: score on the realised 7d average instead
    const grossApr = Math.abs(m.history.mean7) * 24 * 365
    const feePct = (feeOf(m) * 2) * 100
    const slipPct = roundTripSlipPct([m])
    // hourly rate this side of the book actually collects, net of the round trip
    const hourlyRate = legHourly(m, side)
    const econ = carryEconomics(hourlyRate * 8, feePct, slipPct, 7)
    const netApr = econ.netApr
    const realEdgePerDay = econ.netHold / econ.holdDays
    const liq = liquidityScore(m.oiUsd || 0, m.vol24h, m.vol24h)
    const flipRate = m.history.pos7 === null ? 0.5 : m.fundingRaw > 0 ? 1 - m.history.pos7 : m.history.pos7
    const risk = riskFrom(flipRate, clamp(Math.abs(z) / 6, 0, 1), liq)
    const persistenceKnown = persistence !== null && persistence !== undefined
    const parts = {
      apy: clamp(netApr / 0.6, 0, 1) * 100,
      stability: persistenceKnown ? clamp(persistence, 0, 1) * 100 : null,
      reliability: persistenceKnown ? clamp(persistence, 0, 1) * 100 : null,
      liquidity: liq,
    }
    const rawOutlier = scoreFor('funding_outlier', {
      ...parts,
      stability: parts.stability ?? 50,
      reliability: parts.reliability ?? 50,
    })
    parts.total = liq < 45 ? Math.min(rawOutlier, 62) : rawOutlier
    opportunities.push({
      key: `funding_outlier:${m.key}`,
      kind: 'funding_outlier',
      kindLabel: 'Funding outlier',
      base: m.base,
      headline: `${side === 'short' ? 'Short' : 'Long'} ${m.base} on ${m.dexName}`,
      subline: `now ${fmtApr(m.fundingApr)} · 7d avg ${fmtApr(
        m.history.mean7 * 24 * 365
      )} · ${z.toFixed(1)}σ vs 30d`,
      legs: [legPayload(m, side)],
      dexes: [m.dex],
      dexNames: [m.dexName],
      metrics: {
        grossApr,
        spotApr,
        netApr,
        zScore: z,
        fundingApr: m.fundingApr,
        mean7Apr: m.history.mean7 * 24 * 365,
        funding8h: m.funding8h,
        feePct,
        slipPct,
        persistence,
        oiUsd: m.oiUsd,
        vol24h: m.vol24h,
        mean30: m.history.mean30,
        sd30: m.history.sd30,
        sdHourly: m.history?.sd7 ?? m.history?.sd30 ?? null,
        flipRate,
        fundingSpread8h: m.funding8h,
        // what THIS side of the book collects per 8h — for a single-leg outlier
        // you take the receiving side, so a negative published rate pays you
        collect8h: hourlyRate * 8,
        breakevenHours: econ.breakevenHours,
        netHold: econ.netHold,
        holdDays: econ.holdDays,
        costPct: econ.costPct,
        realEdgePerDay,
        weakDepth: m.oiUsd !== null ? m.oiUsd : m.vol24h !== null ? m.vol24h / 10 : null,
      },
      scores: { ...parts },
      risk,
      flags: { thin: liq < 45, extreme: Math.abs(z) > 3, spikeOnly: spotApr > grossApr * 2.5 },
      detectedAt: now,
    })
  }

  // ---- 4. perp vs oracle basis dislocation (signal, no yield claim)
  //
  // Hysteresis: a market enters at |z| ≥ 1.8 and only leaves once it falls back
  // under 1.1. A dislocation sitting on the line used to appear and disappear
  // every other sweep, which made the headline verified count flicker even
  // though nothing had changed. The band is a display stability rule, not a
  // change to the measurement.
  for (const m of universe.markets) {
    if (!m.tradable || m.basisPct === null || !m.history || !(m.history.premSd30 > 0)) continue
    const premZ = (safe(m.premium) - m.history.premMean30) / m.history.premSd30
    const zAbs = Math.abs(premZ)
    const heldUntil = basisHeld.get(m.key) || 0
    const keep = heldUntil > 0 && now - heldUntil < BASIS_HOLD_MS
    if (zAbs < (keep ? 1.1 : 1.8)) {
      if (!keep) basisHeld.delete(m.key)
      continue
    }
    basisHeld.set(m.key, now)
    const liq = liquidityScore(m.oiUsd || 0, m.vol24h, m.vol24h)
    const signal = clamp(Math.abs(premZ) / 4, 0, 1) * 100
    // how long the premium has leaned the same way as it does now
    const leaned = Math.sign(m.history.premMean2) === Math.sign(safe(m.premium)) ? 1 : 0.4
    const risk = riskFrom(clamp(Math.abs(premZ) / 6, 0, 1), 0.4, liq)
    const parts = {
      apy: 0,
      stability: signal,
      reliability: leaned * 100,
      liquidity: liq,
      signal,
    }
    parts.total = Math.round(clamp(0.45 * signal + 0.3 * liq + 0.25 * leaned * 100, 0, 100))
    opportunities.push({
      key: `basis:${m.key}`,
      kind: 'basis',
      kindLabel: 'Basis dislocation',
      base: m.base,
      headline: `${m.base} perp ${m.basisPct > 0 ? 'rich' : 'cheap'} on ${m.dexName}`,
      subline: `mark ${m.basisPct.toFixed(3)}% vs oracle · premium ${premZ.toFixed(1)}σ over its 30d`,
      legs: [legPayload(m, m.basisPct > 0 ? 'short' : 'long')],
      dexes: [m.dex],
      dexNames: [m.dexName],
      metrics: {
        grossApr: 0,
        netApr: 0,
        basisPct: m.basisPct,
        premiumZ: premZ,
        premiumNowBps: m.premiumBps,
        premiumMean7Bps: m.history.premMean7 * 10000,
        premiumMean30Bps: m.history.premMean30 * 10000,
        oiUsd: m.oiUsd,
        vol24h: m.vol24h,
        persistenceDays: leaned === 1 ? 2 : 0,
        sdHourly: m.history?.sd7 ?? m.history?.sd30 ?? null,
        flipRate: leaned === 1 ? 0.25 : 0.6,
        fundingSpread8h: m.funding8h,
      },
      scores: { ...parts },
      risk,
      flags: { thin: liq < 45, extreme: Math.abs(premZ) > 3, signal: true },
      detectedAt: now,
    })
  }

  // ---- 5. flow: volume spikes
  for (const m of universe.markets) {
    if (!m.tradable || m.volChangePct === null) continue
    if (m.volChangePct < 120 || m.vol24h < 250000) continue
    const liq = liquidityScore(m.oiUsd || 0, m.vol24h, m.vol24h)
    const momentum = clamp(m.volChangePct / 900, 0, 1) * 100
    const parts = {
      apy: clamp(Math.abs(m.fundingApr) / 0.6, 0, 1) * 100,
      stability: clamp(Math.abs(Number(m.zScore) || 0) < 2 ? 70 : 45, 0, 100),
      reliability: momentum,
      liquidity: liq,
    }
    opportunities.push({
      key: `flow:${m.key}`,
      kind: 'flow',
      kindLabel: 'Volume spike',
      base: m.base,
      headline: `${m.base} volume +${Math.round(m.volChangePct)}% on ${m.dexName}`,
      subline: `$${compact(m.vol24h)} 24h · OI $${compact(m.oiUsd || 0)}`,
      legs: [legPayload(m, m.fundingRaw > 0 ? 'short' : 'long')],
      dexes: [m.dex],
      dexNames: [m.dexName],
      metrics: {
        grossApr: 0,
        netApr: 0,
        volChangePct: m.volChangePct,
        vol24h: m.vol24h,
        oiUsd: m.oiUsd,
        pxChange24h: m.pxChange24h,
        fundingApr: m.fundingApr,
        sdHourly: m.history?.sd7 ?? m.history?.sd30 ?? null,
        flipRate: 0.5,
        fundingSpread8h: m.funding8h,
      },
      scores: { total: scoreFor('flow', parts), ...parts },
      risk: riskFrom(0.4, 0.3, liq),
      flags: { thin: liq < 35, spike: true },
      detectedAt: now,
    })
  }

  // Measured order-book depth for every leg, then one audit pass decides how
  // much we trust every number before ranking — so cards, tables, feeds and
  // sorts all tell the same story.
  const allLegs = opportunities.flatMap((o) => o.legs || [])
  phase('signals+legs', T); T = Date.now()
  const deferred = await attachLegBooks(allLegs)
  phase(`attachLegBooks(${allLegs.length} legs, ${deferred.length} deferred)`, T); T = Date.now()
  // keep filling the cache after the response is on its way
  if (deferred.length) {
    const pending = deferred.map((t) => t)
    setTimeout(() => {
      warmBooks(pending).catch(() => {})
    }, 400)
  }
  auditOpportunities(opportunities)

  /**
   * The promise the board makes, re-tested on the rows it actually ranks. The
   * result travels with the snapshot so a test — or the UI — can assert it
   * without trusting the gate that produced it.
   */
  const boardViolations = checkBoard(opportunities)

  /**
   * Which markets actually appear in a setup this sweep. A venue tab with no
   * setups must be able to say, truthfully, that none of its markets is part of
   * the trade we picked — rather than guessing at a reason.
   */
  const inSetup = new Set()
  for (const o of opportunities) {
    if (o.bucket === 'unhedged' || o.bucket === 'signal') continue
    for (const l of o.legs || []) if (l?.key) inSetup.add(String(l.key))
  }
  for (const m of universe.markets) m.inSetup = inSetup.has(String(m.key))

  const kindWeight = {
    funding_arb: 1,
    spread: 0.98,
    funding_outlier: 0.97,
    basis: 0.82,
    flow: 0.76,
  }
  for (const o of opportunities) {
    o.rank = Math.round(o.scores.total * (kindWeight[o.kind] ?? 0.9))
  }
  opportunities.sort((a, b) => b.rank - a.rank)
  return { universe, opportunities, generatedAt: now, boardViolations }
}

// ------------------------------------------------------------------- helpers

/**
 * Can this market be paired against other venues?
 *
 *  · `tradable`   — the venue is quoting and funding it
 *  · not FX-quoted — QFEX lists ten markets in CNY/KRW/JPY/INR/SEK; comparing a
 *    CNY price with a USD one is not a spread, it is a currency
 *  · funding session open — QFEX publishes a real zero while an instrument's
 *    session is closed, and a zero is not a funding rate to trade against
 */
function pairable(m) {
  return !!m && m.tradable === true && !m.fxQuote && m.fundingSessionClosed !== true
}

/**
 * What this side of this market actually collects per hour, in the engine's
 * receive-positive convention.
 *
 * Most venues publish one rate that the long side pays, so a leg's rate is just
 * ±fundingRaw. A venue with side-specific funding — HertzFlow, a GMX v2 pool
 * where the larger side pays and the smaller receives pro rata — publishes both
 * sides plus the borrow each side owes, and both are used exactly as published.
 */
function legHourly(m, side) {
  const borrow = m.sideBorrow ? Number(m.sideBorrow[side]) || 0 : 0
  if (m.sideRate) {
    const rate = Number(m.sideRate[side])
    if (Number.isFinite(rate)) return rate - borrow
  }
  const raw = Number(m.fundingRaw)
  if (!Number.isFinite(raw)) return null
  return (side === 'short' ? raw : -raw) - borrow
}

function legPayload(m, side) {
  return {
    key: m.key,
    dex: m.dex,
    dexName: m.dexName,
    base: m.base,
    symbol: m.symbol ?? null,
    marketId: m.marketId ?? null,
    coin: m.coin ?? null,
    side,
    mark: m.mark,
    fundingApr: m.fundingApr,
    funding8h: m.funding8h,
    fundingRaw: m.fundingRaw,
    oiUsd: m.oiUsd,
    vol24h: m.vol24h,
    maxLeverage: m.maxLeverage,
    takerFee: m.takerFee,
    makerFee: m.makerFee,
    zScore: m.zScore,
    spreadVsMedianPct: m.spreadVsMedianPct ?? null,
    premiumBps: m.premiumBps,
    intervalHours: m.intervalHours ?? null,
    // the rate the venue itself charges over its own settlement interval — the
    // only funding number the UI may label "/Nh". Never an annualised value.
    ratePerInterval:
      m.ratePerInterval !== undefined && m.ratePerInterval !== null
        ? m.ratePerInterval
        : m.fundingRaw !== null && m.fundingRaw !== undefined && m.intervalHours
          ? m.fundingRaw * m.intervalHours
          : null,
    nextFundingAt: normTs(m.nextFundingAt),
    // what this venue actually publishes, so the UI can show a confidence badge
    feed: {
      status: m.status || null,
      price: !!m.fields?.price,
      funding: !!m.fields?.funding,
      oi: !!m.fields?.oi,
      volume: !!m.fields?.volume,
    },
    defaultRate: !!m.defaultRate,
    // measured L2 depth (within ±0.5% of mid) once the book reader has run
    bookDepthUsd: m.bookDepthUsd ?? null,
    bookSlip10k: m.bookSlip10k ?? null,
    bookSlip50k: m.bookSlip50k ?? null,
    bookMid: m.bookMid ?? null,
    bookSpreadBps: m.bookSpreadBps ?? null,
    bookSource: m.bookSource ?? null,
    bookMeasuredAt: m.bookMeasuredAt ?? null,
  }
}

/**
 * Enrich legs with measured order-book depth. This is the only depth figure the
 * quality gate trusts: exchange-reported OI/volume is not a book.
 */
/**
 * Attach measured order-book depth to every leg.
 *
 * The board has to paint quickly, so this is budgeted: books already in the
 * cache are used instantly, and only the gaps are fetched — with a hard time
 * budget. Whatever the budget does not cover is left as "depth unknown" for
 * this sweep (an honest unverified) and picked up by the background warmer, so
 * the next sweep finds it cached. One slow venue can never hold the board.
 */
const BOOK_BUDGET_MS = 6500
const BOOK_CONCURRENCY = 8
let warmRunning = false

function bookTargets(legs) {
  const targets = []
  const seen = new Set()
  for (const l of legs || []) {
    if (!l || !feeds.BOOK_VENUES?.has?.(l.dex)) continue
    const id = `${l.dex}:${l.base}`
    if (seen.has(id)) continue
    seen.add(id)
    targets.push({
      id,
      m: { dex: l.dex, base: l.base, marketId: l.marketId, coin: l.coin, symbol: l.symbol },
    })
  }
  return targets
}

/**
 * Measured depth remembered across sweeps. A book we read ten minutes ago is
 * still a measurement; losing it because this sweep's budget ran out is how a
 * verified setup flipped to unverified and back between two sweeps.
 */
const MEASURED_TTL = 30 * 60_000
const measuredBooks = new Map()

function rememberBook(id, book) {
  if (!book) return
  // `book.at` is when the book was read — not when we remembered it. A restored
  // measurement must keep its real age instead of looking freshly read.
  measuredBooks.set(id, { book, at: Number(book?.at) || Date.now() })
  if (measuredBooks.size > 4000) {
    const cutoff = Date.now() - MEASURED_TTL
    for (const [k, v] of measuredBooks) if (v.at < cutoff) measuredBooks.delete(k)
  }
}

function applyBooks(legs, byId) {
  for (const l of legs || []) {
    if (!l) continue
    const id = `${l.dex}:${l.base}`
    const held = measuredBooks.get(id)
    let book = byId.get(id)
    /**
     * A fresh reading of exactly $0 is treated as "not read" when a recent
     * measurement found real depth on the same book: a venue that serves a bad
     * payload for one sweep would otherwise demote a verified row, which is how a
     * $600k book becomes "depth $0" for thirty seconds. A genuine empty book
     * repeats, and after MEASURED_TTL the row leaves the board on its own.
     */
    if (book && Number(book.depthUsd) === 0 && held && Number(held.book?.depthUsd) > 0 && Date.now() - held.at <= MEASURED_TTL) {
      console.log(`[perp] kept the previous book for ${id} — the fresh read came back empty`)
      book = null
    }
    if (book) rememberBook(id, book)
    else if (held && Date.now() - held.at <= MEASURED_TTL) {
      // no reading this sweep — reuse the last measured book if it is recent
      book = held.book
    }
    if (!book) continue
    l.bookDepthUsd = book.depthUsd ?? null
    l.bookSlip10k = book.slip10k ?? null
    l.bookSlip50k = book.slip50k ?? null
    l.bookMid = book.mid ?? null
    l.bookSpreadBps = book.spreadBps ?? null
    // the reader labels its own source: an L2 snapshot, or an RFQ quote
    l.bookSource = book.source || 'l2'
    l.bookMeasuredAt = book.at ?? Date.now()
  }
}

async function attachLegBooks(legs, budgetMs = BOOK_BUDGET_MS) {
  const targets = bookTargets(legs)
  if (!targets.length) return []
  const byId = new Map()
  const missing = []
  // Hyperliquid serves three venues and every l2Book read from one host with a
  // request-weight budget; read a bounded slice of its books per sweep
  const hlFamily = new Set(['main', 'io', 'tradexyz'])
  const hlCap = 18
  let hlQueued = 0
  for (const t of targets) {
    const hit = feeds.peekBook?.(t.m.dex, t.m)
    if (hit) {
      byId.set(t.id, hit)
      continue
    }
    if (hlFamily.has(t.m.dex)) {
      if (hlQueued >= hlCap) continue
      hlQueued += 1
    }
    missing.push(t)
  }
  const deadline = Date.now() + budgetMs
  const deferred = []
  if (missing.length) {
    await feeds.mapLimit(missing, BOOK_CONCURRENCY, async (t) => {
      if (Date.now() > deadline) {
        deferred.push(t)
        return
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const book = await feeds.bookDepth(t.m.dex, t.m, [10000, 50000])
          if (book) byId.set(t.id, book)
          return
        } catch {
          if (attempt === 0) await new Promise((r) => setTimeout(r, 300))
        }
      }
    })
  }
  applyBooks(legs, byId)
  return deferred
}

/**
 * Fetch the books a sweep did not have time for, in the background, so the next
 * sweep finds them cached. Fire-and-forget and single-flight.
 */
async function warmBooks(targets) {
  if (warmRunning || !targets?.length) return
  warmRunning = true
  try {
    // Hyperliquid serves three venues and every l2Book read from one
    // request-weighted host. The sweep already reads the HL books it needs, so
    // the warmer leaves that host alone entirely rather than queueing behind it.
    const hl = new Set(['main', 'io', 'tradexyz'])
    const ordered = targets.filter((t) => !hl.has(t.m.dex))
    const batch = ordered.slice(0, 70)
    await feeds.mapLimit(batch, 2, async (t) => {
      try {
        await feeds.bookDepth(t.m.dex, t.m, [10000, 50000])
      } catch {
        /* a venue that will not answer stays unverified — that is the honest state */
      }
    })
  } catch {
    /* warmer must never surface an error */
  } finally {
    warmRunning = false
  }
}

/** evenly thin a series down to `count` points, keeping the newest sample */
function downsample(values, count) {
  if (!Array.isArray(values) || !values.length) return []
  if (values.length <= count) return values.map((v) => Number(v.toFixed(8)))
  const out = []
  const step = values.length / count
  for (let i = 0; i < count; i++) out.push(Number(values[Math.floor(i * step)].toFixed(8)))
  return out
}

/**
 * The taker fee a venue actually charges for this market. A published 0 is a
 * real 0 (some Lighter markets are free) — only a missing fee falls back to the
 * native default. The simulator reads the same field, so the card and the
 * simulator can never price the same trade differently.
 */
function feeOf(m) {
  if (typeof m?.takerFee === 'number' && isFinite(m.takerFee) && m.takerFee >= 0) return m.takerFee
  return NATIVE_TAKER
}

function fmtApr(v) {
  const pct = v * 100
  return `${pct >= 0 ? '' : '-'}${Math.abs(pct).toFixed(1)}% APR`
}

function compact(v) {
  if (!isFinite(v)) return '—'
  const abs = Math.abs(v)
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return v.toFixed(0)
}

function buildDailyDiff(shortSeries, longSeries) {
  const map = new Map(longSeries.map((p) => [p.d, p.f]))
  const out = []
  for (const p of shortSeries) {
    const f = map.get(p.d)
    if (f === undefined) continue
    out.push(p.f - f)
  }
  return out
}

function detectFlip(tail) {
  if (tail.length < 3) return false
  const sign = Math.sign(tail[0].d)
  for (let i = 1; i < tail.length; i++) {
    if (Math.sign(tail[i].d) !== sign && Math.sign(tail[i].d) !== 0) return true
  }
  return false
}

function spreadSeries(a, b) {
  if (!a || !b) return []
  const map = new Map(b.map((p) => [p.t, p.mark]))
  const out = []
  for (const p of a) {
    const m = map.get(p.t)
    if (m === null || m === undefined || p.mark === null) continue
    const mid = (m + p.mark) / 2
    if (!mid) continue
    out.push({ t: p.t, s: ((m - p.mark) / mid) * 100 })
  }
  return out
}

function meanRevertHours(series, threshold) {
  if (!series.length || threshold <= 0) return 24
  const goal = threshold * 0.35
  const times = []
  let armedAt = null
  for (const p of series) {
    const s = Math.abs(p.s)
    if (armedAt === null && s >= threshold * 0.8) {
      armedAt = p.t
    } else if (armedAt !== null) {
      if (s <= goal) {
        times.push((p.t - armedAt) / 3600)
        armedAt = null
      } else if (p.t - armedAt > 72 * 3600) {
        times.push(72)
        armedAt = null
      }
    }
  }
  if (!times.length) return 48
  const avg = times.reduce((a, b) => a + b, 0) / times.length
  return clamp(avg, 2, 72)
}

function stdev(values) {
  if (values.length < 2) return 0
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1))
}

// --------------------------------------------------------------------- exports

/**
 * The board must never go blank because one refresh failed, and no route may
 * ever hang waiting for a sweep to finish.
 *
 * A background sweeper keeps the snapshot warm from the moment the process
 * boots, so a request almost always finds data waiting. If a sweep fails or
 * comes back empty, the last good board is served with a stale flag and its
 * age. If a request arrives before the very first sweep has finished, it gets a
 * "warming" payload immediately instead of holding the connection open — which
 * is what produced the 502/504s under a proxy with a request timeout.
 */
let lastGoodSnapshot = null
let sweeperStarted = false
let sweeping = false
let activeSweepPromise = null
let lastSweepError = null
let restoredVenueCount = 0
let lastKvWrite = null

function snapshotMeta(snap, extra = {}) {
  if (!snap) {
    return { stale: true, warming: true, generatedAt: 0, builtAt: null, servedAt: Date.now(), ageMs: 0, ...extra }
  }
  const warming = !!snap.warming || !snap.builtAt
  const builtAt = snap.builtAt || null
  return {
    stale: warming ? true : !!snap.stale,
    warming,
    generatedAt: snap.generatedAt || 0,
    builtAt,
    servedAt: Date.now(),
    ageMs: builtAt ? Math.max(0, Date.now() - builtAt) : 0,
    lastError: snap.lastError || null,
    ...extra,
  }
}

/** build a fresh snapshot in the background; never throws into a caller */
/**
 * Persist the last good board so a restart never shows an empty screen. One row
 * per scope; the payload is the opportunity array only (the universe is
 * re-derived from live feeds every sweep).
 */
function countPopulatedVenues(snap) {
  const venues = snap?.universe?.venues
  if (!Array.isArray(venues)) return 0
  return venues.filter((v) => (v?.listedMarkets || v?.marketsTotal || 0) > 0).length
}

async function persistBoard(snap, opts = {}) {
  try {
    const rows = Array.isArray(snap?.opportunities) ? snap.opportunities : []
    if (!rows.length) return { ok: false, skipped: true }
    const minGap = process.env.VERCEL ? 20_000 : 60_000
    if (!opts.force && lastPersistAt > 0 && Date.now() - lastPersistAt < minGap) {
      return { ok: false, skipped: true }
    }
    const populated = countPopulatedVenues(snap)
    if (!opts.force && restoredVenueCount >= 14 && populated < Math.floor(restoredVenueCount * 0.65)) {
      console.warn(
        `[perp] skipped persisting degraded sweep (${populated} populated venues vs ${restoredVenueCount} previously)`
      )
      return { ok: false, skipped: true, reason: 'degraded_sweep' }
    }
    lastPersistAt = Date.now()
    // Two rows: the setups, and the market universe behind them. Restoring only
    // the setups left /markets and /overview empty for the first half minute
    // after a restart — an empty board on a page that had one a moment ago.
    const payloads = [['all', rows]]
    const markets = snap?.universe?.markets
    if (Array.isArray(markets) && markets.length) {
      // A projection, not the raw market objects: those carry the 30 day history
      // series, which triples the payload and is rebuilt on the next sweep
      // anyway. These are the fields the matrix, the venue tables and the roster
      // read — nothing else.
      const KEEP = [
        'key', 'base', 'dex', 'dexName', 'tradable', 'mark', 'hasPrice', 'premium', 'basisPct', 'premiumBps',
        'fundingRaw', 'funding8h', 'fundingApr', 'intervalHours', 'ratePerInterval', 'nextFundingAt',
        'oiUsd', 'vol24h', 'volChangePct', 'maxLeverage', 'defaultRate', 'atNeutral', 'zScore', 'zHistory',
        'venueCount', 'crossMedian8h', 'takerFee', 'hasBook', 'inSetup',
        // what each market actually publishes. Without this a restored universe
        // reports "0 markets with open interest" for every venue until the next
        // sweep lands, which reads as a broken feed rather than a restored one.
        'fields',
        // the venue facts the pairing rules and the UI read: without these a
        // restart would show a closed QFEX session as a live 0% funding rate
        'fundingSessionClosed', 'fxQuote', 'fundingLongRate', 'fundingShortRate',
        'borrowLongPerHour', 'borrowShortPerHour', 'sideRate', 'sideBorrow', 'bookSource',
      ]
      const slim = markets.map((m) => {
        const out = {}
        for (const k of KEEP) if (m[k] !== undefined) out[k] = m[k]
        return out
      })
      const bounded = slim.slice(0, 4000)
      const CHUNK = 500
      for (let i = 0; i * CHUNK < bounded.length || i === 0; i++) {
        const slice = bounded.slice(i * CHUNK, (i + 1) * CHUNK)
        payloads.push([
          `__universe:${i}`,
          {
            markets: slice,
            chunk: i,
            venues: i === 0 ? snap.universe.venues || [] : [],
            feedStatus: i === 0 ? snap.universe.feedStatus || {} : {},
            snapshotAt: snap.universe.snapshotAt || null,
          },
        ])
        if ((i + 1) * CHUNK >= bounded.length) break
      }
    }
    for (const [symbol, tape] of liqLastGood) {
      payloads.push([`__liq:${symbol}`, tape])
    }
    const builtAt = snap.builtAt || Date.now()
    const generatedAt = snap.generatedAt || 0
    const kvRows = []
    for (const [scope, payload] of payloads) {
      const text = JSON.stringify(payload)
      if (text.length > 900_000) {
        if (scope === '__universe' && !persistWarned) {
          persistWarned = true
          console.warn(`[perp] market universe too large to persist (${Math.round(text.length / 1024)}KB) — skipped`)
        }
        continue
      }
      kvRows.push({ scope, payload: text, built_at: builtAt, generated_at: generatedAt })
      await dbQuery(
        `INSERT INTO ps_board (scope, payload, built_at, generated_at, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (scope) DO UPDATE SET payload = $2, built_at = $3, generated_at = $4, updated_at = now()`,
        [scope, text, builtAt, generatedAt]
      )
    }
    if (populated > restoredVenueCount) restoredVenueCount = populated
    let kv = { ok: false, skipped: true }
    if (kvStore.isConfigured() && kvRows.length) {
      kv = await kvStore.writeBoardRows(kvRows)
      if (kv.ok) lastKvWrite = Date.now()
    }
    return { ok: true, kv }
  } catch (err) {
    if (!persistWarned) {
      persistWarned = true
      console.warn(`[perp] could not persist the board: ${err.message}`)
    }
    return { ok: false, error: err.message }
  }
}

/**
 * Keep every setup we have seen for 24 hours. A shared link is a promise: the
 * person who opens it should see the setup that was shared, with the numbers it
 * was shared with — not "not in this sweep" ten minutes later. The snapshot is
 * the frozen opportunity object itself, so the drawer and the share card print
 * the same net figure.
 */
let lastSnapshotPersistAt = 0
let snapshotPersistWarned = false
async function persistSnapshots(snap) {
  try {
    const rows = Array.isArray(snap?.opportunities) ? snap.opportunities : []
    if (!rows.length) return
    if (Date.now() - lastSnapshotPersistAt < 60_000) return
    lastSnapshotPersistAt = Date.now()
    // ONE statement per sweep — the SQL gateway counts requests, not rows
    const values = []
    const params = []
    rows.forEach((o, i) => {
      if (!o?.key) return
      const b = params.length
      values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, now(), now())`)
      params.push(String(o.key), o.base || null, o.kind || null, JSON.stringify(o))
    })
    if (!values.length) return
    const text = params.reduce((n, p) => n + String(p).length, 0)
    if (text > 900_000) return
    await dbQuery(
      `INSERT INTO ps_setup_snapshots (key, base, kind, payload, captured_at, seen_at)
       VALUES ${values.join(', ')}
       ON CONFLICT (key) DO UPDATE
         SET payload = EXCLUDED.payload, base = EXCLUDED.base, kind = EXCLUDED.kind,
             captured_at = now(), seen_at = now()`,
      params
    )
    // housekeeping: anything older than the window is no longer a promise
    await dbQuery(`DELETE FROM ps_setup_snapshots WHERE captured_at < now() - interval '24 hours'`)
  } catch (err) {
    if (!snapshotPersistWarned) {
      snapshotPersistWarned = true
      console.warn(`[perp] could not persist setup snapshots: ${err.message}`)
    }
  }
}

/** the snapshot behind a shared link, if it is still inside the 24 hour window */
async function getSetupSnapshot(key) {
  const k = String(key || '').trim()
  if (!k) return null
  try {
    const direct = await dbQuery(
      `SELECT payload, captured_at, EXTRACT(EPOCH FROM (now() - captured_at)) AS age_s
       FROM ps_setup_snapshots
       WHERE key = $1 AND captured_at > now() - interval '24 hours'
       LIMIT 1`,
      [k]
    )
    if (direct.rows.length) return decorateSnapshot(direct.rows[0])
    // forgiving match, same rule as the live lookup: only when exactly one
    // snapshot can match the short key
    const tail = k.includes(':') ? k.slice(k.indexOf(':') + 1) : k
    const loose = await dbQuery(
      `SELECT payload, captured_at, EXTRACT(EPOCH FROM (now() - captured_at)) AS age_s
       FROM ps_setup_snapshots
       WHERE key LIKE $1 AND captured_at > now() - interval '24 hours'
       LIMIT 3`,
      [`%:${tail}`]
    )
    if (loose.rows.length === 1) return decorateSnapshot(loose.rows[0])
    return null
  } catch {
    return null
  }
}

function decorateSnapshot(row) {
  const item = JSON.parse(row.payload)
  const ageMs = Math.round(Number(row.age_s || 0) * 1000)
  return { item, capturedAt: row.captured_at, ageMs }
}

/** restore the persisted board at boot — the UI has something real to show */
let restorePromise = null
async function restoreBoard() {
  if (lastGoodSnapshot) return lastGoodSnapshot
  if (restorePromise) return restorePromise
  restorePromise = restoreBoardUncached()
  try {
    return await restorePromise
  } finally {
    restorePromise = null
  }
}

async function restoreBoardUncached() {
  try {
    let { rows } = await dbQuery('SELECT scope, payload, built_at, generated_at FROM ps_board')
    let restoredSource = 'sqlite'
    if (!rows.find((r) => r.scope === 'all') && kvStore.isConfigured()) {
      const kv = await kvStore.readBoardRows()
      if (kv && Array.isArray(kv.rows) && kv.rows.length) {
        rows = kv.rows
        restoredSource = 'kv'
        // mirror into local /tmp sqlite after this turn so cold responses stay sub-100ms
        setImmediate(() => {
          for (const r of rows) {
            dbQuery(
              `INSERT INTO ps_board (scope, payload, built_at, generated_at, updated_at)
               VALUES ($1, $2, $3, $4, now())
               ON CONFLICT (scope) DO UPDATE SET payload = $2, built_at = $3, generated_at = $4, updated_at = now()`,
              [r.scope, r.payload, Number(r.built_at) || Date.now(), Number(r.generated_at) || 0]
            ).catch(() => {})
          }
        })
      }
    }
    const all = rows.find((r) => r.scope === 'all')
    if (!all) return
    const items = JSON.parse(all.payload)
    if (!Array.isArray(items) || !items.length) return
    /**
     * Carry the measured books forward. A book read ten minutes ago is still a
     * measurement (that is the rule the sweep already follows), and after a
     * restart the process has no memory of any of them — without this the first
     * sweep re-reads what the budget allows and the board's verified rows thin
     * out for a minute, which reads as "the app broke on restart".
     */
    for (const item of items) {
      for (const leg of item?.legs || []) {
        if (!leg?.dex || !leg?.base) continue
        const depth = Number(leg.bookDepthUsd)
        if (!Number.isFinite(depth) || depth <= 0) continue
        rememberBook(`${leg.dex}:${leg.base}`, {
          depthUsd: depth,
          slip10k: Number.isFinite(Number(leg.bookSlip10k)) ? Number(leg.bookSlip10k) : null,
          slip50k: Number.isFinite(Number(leg.bookSlip50k)) ? Number(leg.bookSlip50k) : null,
          mid: Number.isFinite(Number(leg.bookMid)) ? Number(leg.bookMid) : null,
          spreadBps: Number.isFinite(Number(leg.bookSpreadBps)) ? Number(leg.bookSpreadBps) : null,
          source: leg.bookSource || 'l2',
          // keep the original measurement time so the age stays honest
          at: Number(leg.bookMeasuredAt) || Date.now(),
        })
      }
    }
    // the liquidation tapes come back with the board, with their original age
    for (const row of rows) {
      const scope = String(row.scope || '')
      if (!scope.startsWith('__liq:')) continue
      try {
        const tape = JSON.parse(row.payload)
        if (tape && Array.isArray(tape.orders) && tape.orders.length) {
          liqLastGood.set(scope.slice('__liq:'.length), { ...tape, at: Number(row.built_at) || Date.now() })
        }
      } catch {
        /* a tape we cannot read is simply not restored */
      }
    }
    // the universe comes back too, so the funding matrix, the venue tabs and the
    // overview are populated the moment the process is up
    let universe = { markets: [], byBase: {}, multiDexBases: [], venues: [], feedStatus: {} }
    const uniRows = rows.filter((r) => String(r.scope).startsWith('__universe'))
    if (uniRows.length) {
      try {
        const parsed = {
          markets: [],
          venues: [],
          feedStatus: {},
          snapshotAt: null,
        }
        for (const r of uniRows.sort((a, b) => String(a.scope).localeCompare(String(b.scope)))) {
          const part = JSON.parse(r.payload)
          if (Array.isArray(part?.markets)) parsed.markets.push(...part.markets)
          if (part?.venues?.length) parsed.venues = part.venues
          if (part?.feedStatus) parsed.feedStatus = part.feedStatus
          if (part?.snapshotAt) parsed.snapshotAt = part.snapshotAt
        }
        if (Array.isArray(parsed?.markets) && parsed.markets.length) {
          const byBase = {}
          for (const m of parsed.markets) {
            if (!byBase[m.base]) byBase[m.base] = []
            byBase[m.base].push(m)
          }
          const tradable = parsed.markets.filter((m) => m.tradable || m.hasPrice)
          const totals = {
            markets: tradable.length,
            oiUsd: tradable.reduce((a, m) => a + (m.oiUsd || 0), 0),
            vol24h: tradable.reduce((a, m) => a + (m.vol24h || 0), 0),
            pairBases: Object.keys(byBase).filter((b) => byBase[b].filter((m) => m.tradable).length > 1).length,
            avgFundingApr: tradable.length
              ? tradable.reduce((a, m) => a + (Number(m.fundingApr) || 0), 0) / tradable.length
              : 0,
            at: parsed.snapshotAt || Math.floor((Number(all.built_at) || Date.now()) / 1000),
          }
          universe = {
            markets: parsed.markets,
            byBase,
            multiDexBases: Object.keys(byBase).filter((b) => byBase[b].length > 1),
            venues: parsed.venues || [],
            feedStatus: parsed.feedStatus || {},
            snapshotAt: parsed.snapshotAt || Math.floor((Number(all.built_at) || Date.now()) / 1000),
            totals,
          }
        }
      } catch {
        /* a universe we cannot read is no worse than not having persisted one */
      }
    }
    const restoredViolations = checkBoard(items)
    lastGoodSnapshot = {
      items,
      opportunities: items,
      universe,
      generatedAt: Number(all.generated_at) || Math.floor(Date.now() / 1000),
      builtAt: Number(all.built_at) || Date.now(),
      restored: true,
      stale: true,
      lastError: 'restored from the last sweep — refreshing now',
      warming: false,
      boardViolations: restoredViolations,
    }
    restoredVenueCount = countPopulatedVenues(lastGoodSnapshot)
    if (universe.markets.length) feeds.seedLastGood?.(universe.markets)
    console.log(
      `[perp] restored ${items.length} setups and ${universe.markets.length} markets (${restoredVenueCount} venues) from ${restoredSource}`
    )
  } catch (err) {
    if (!/relation|does not exist/i.test(err.message || '')) {
      console.warn(`[perp] could not restore the board: ${err.message}`)
    }
  }
}

let lastPersistAt = 0
let persistWarned = false

async function sweepOnce(opts = {}) {
  if (sweeping && activeSweepPromise) return activeSweepPromise
  sweeping = true
  const started = Date.now()
  const run = (async () => {
    try {
      const snap = await computeOpportunities()
      const rows = Array.isArray(snap?.opportunities)
        ? snap.opportunities
        : Array.isArray(snap?.items)
          ? snap.items
          : null
      if (rows) {
        const prevVenues = countPopulatedVenues(lastGoodSnapshot)
        const nextVenues = countPopulatedVenues(snap)
        const degraded = prevVenues >= 12 && nextVenues < Math.floor(prevVenues * 0.65)
        if (rows.length && !degraded) {
          lastGoodSnapshot = { ...snap, builtAt: Date.now(), stale: false, restored: false, lastError: null }
          lastSweepError = null
          // Await persistence on Vercel so waitUntil() completes the KV write
          // before the function container freezes.
          const persistChain = persistBoard(lastGoodSnapshot, { force: !!opts.forcePersist })
            .then(() => persistSnapshots(lastGoodSnapshot))
            .then(() => recordSweep(lastGoodSnapshot))
            .catch(() => {})
          if (process.env.VERCEL || opts.forcePersist) {
            await persistChain
          }
        } else if (lastGoodSnapshot) {
          lastGoodSnapshot = {
            ...lastGoodSnapshot,
            stale: true,
            lastError: degraded
              ? `partial sweep (${nextVenues}/${prevVenues} venues) — kept last full board`
              : 'sweep returned no setups',
            lastAttemptAt: Date.now(),
          }
        } else {
          lastGoodSnapshot = { ...snap, builtAt: Date.now(), stale: true, lastError: 'sweep returned no setups' }
        }
      }
    } catch (err) {
      lastSweepError = err?.message || String(err)
      console.warn(`[perp] sweep failed (${Date.now() - started}ms): ${lastSweepError}`)
      if (lastGoodSnapshot) {
        lastGoodSnapshot = { ...lastGoodSnapshot, stale: true, lastError: lastSweepError, lastAttemptAt: Date.now() }
      }
    } finally {
      sweeping = false
      activeSweepPromise = null
    }
  })()
  activeSweepPromise = run
  return run
}

/** keep the snapshot warm without any request having to ask for it */
function startSweeper() {
  if (sweeperStarted) return
  sweeperStarted = true
  const tick = () => {
    sweepOnce().catch(() => {})
  }
  restoreBoard()
    .catch(() => {})
    .then(() => {
      if (process.env.VERCEL) return
      try {
        const legs = (lastGoodSnapshot?.opportunities || []).flatMap((o) => o.legs || [])
        const seen = new Set()
        const targets = []
        for (const leg of legs) {
          const id = `${leg.dex}:${leg.base}`
          if (seen.has(id)) continue
          seen.add(id)
          targets.push({ m: { dex: leg.dex, base: leg.base, symbol: leg.symbol, marketId: leg.marketId, coin: leg.coin } })
        }
        if (targets.length) warmBooks(targets).catch(() => {})
      } catch {
        /* warming is best effort */
      }
    })
  // On long-lived local Node, start venue prefetches, per-instrument warmers, and
  // the 22s interval immediately. On Vercel, let getSnapshot() check the durable
  // KV cache first so cold restores return in <100ms before triggering waitUntil().
  if (!process.env.VERCEL) {
    feeds.prefetchAll?.()
    feeds.warmPerInstrument?.()
    tick()
    setInterval(tick, 22 * 1000)
  }
  console.log('[perp] background sweeper started')
}

/**
 * Read the current snapshot. Never waits for a cold build for more than
 * `waitMs` — a warming payload is better than a timeout.
 */
async function getSnapshot(waitMs) {
  startSweeper()
  if (!lastGoodSnapshot) await restoreBoard()
  if (lastGoodSnapshot) {
    // refresh in the background when the board is getting old or just restored from KV
    const age = Date.now() - (lastGoodSnapshot.builtAt || 0)
    if ((age > 22 * 1000 || lastGoodSnapshot.restored) && !sweeping) {
      runInBackground(sweepOnce())
    } else if (activeSweepPromise) {
      runInBackground(activeSweepPromise)
    }
    return lastGoodSnapshot
  }
  if (!sweeping) {
    feeds.prefetchAll?.()
    runInBackground(sweepOnce())
  } else if (activeSweepPromise) {
    runInBackground(activeSweepPromise)
  }
  const leanNow = leanSnapshotFromFeeds()
  const liveNow = countPopulatedVenues(leanNow)
  if (liveNow >= 10) return leanNow
  // A restored board already returned. Cold isolates wait briefly for the fast
  // venues to answer, then paint live + loading tabs while waitUntil finishes the sweep.
  const wait = waitMs ?? (process.env.VERCEL ? 2400 : 400)
  const deadline = Date.now() + wait
  const softDeadline = Date.now() + Math.min(wait, 1200)
  while (Date.now() < deadline) {
    await sleep(80)
    if (lastGoodSnapshot) return lastGoodSnapshot
    const lean = leanSnapshotFromFeeds()
    const populated = countPopulatedVenues(lean)
    if (populated >= 12 || (populated >= 8 && Date.now() >= softDeadline)) return lean
  }
  return leanSnapshotFromFeeds()
}

/**
 * Explicit full-sweep warmer for cron / manual warm-up (/api/perp/warm).
 * Awaits a complete sweep + durable KV persistence before returning.
 */
async function warmSnapshot() {
  const started = Date.now()
  startSweeper()
  await restoreBoard()
  await sweepOnce({ forcePersist: true })
  const snap = lastGoodSnapshot || leanSnapshotFromFeeds()
  const venues = snap?.universe?.venues || []
  return {
    ok: true,
    ms: Date.now() - started,
    kvConfigured: kvStore.isConfigured(),
    lastKvWrite,
    warming: !!snap?.warming,
    stale: !!snap?.stale,
    lastError: snap?.lastError || null,
    markets: (snap?.universe?.markets || []).length,
    setups: (snap?.opportunities || []).length,
    venuesLive: venues.filter((v) => v.status === 'live').length,
    venuesPartial: venues.filter((v) => v.status === 'partial').length,
    venuesLoading: venues.filter((v) => v.status === 'loading').length,
    venuesNoFeed: venues.filter((v) => v.status === 'no-feed').length,
    venues: venues.map((v) => ({
      id: v.id,
      status: v.status,
      listedMarkets: v.listedMarkets || 0,
      marketsWithFunding: v.marketsWithFunding || 0,
      feedPending: !!v.feedPending,
      feedError: v.feedError || null,
    })),
  }
}

function leanSnapshotFromFeeds() {
  const peeked =
    typeof feeds.peekAllFeeds === 'function'
      ? feeds.peekAllFeeds()
      : { byVenue: {}, markets: [], fetchedAt: Math.floor(Date.now() / 1000) }
  const rawMarkets = peeked.markets || []
  const byVenue = peeked.byVenue || {}
  const now = peeked.fetchedAt || Math.floor(Date.now() / 1000)
  const ctx = { hist: {}, registry: {}, leverage: {}, now }
  // Normalize raw feed objects (which have `.venue` but not `.dex`, `.tradable`,
  // `.hasPrice`, `.dexName`) so buildVenueRoster, /overview, and /markets all
  // see real live market counts and rows even while the first sweep is pairing.
  const markets = rawMarkets.map((fm) => (fm && fm.dex ? fm : marketFromFeed(fm, ctx)))
  const keySeen = new Map()
  for (const m of markets) {
    const first = keySeen.get(m.key)
    if (!first) {
      keySeen.set(m.key, m)
      continue
    }
    if ((m.vol24h || 0) > (first.vol24h || 0)) {
      keySeen.set(m.key, m)
      first.key = `${first.key}@${String(first.symbol || first.marketId || 'alt').toUpperCase()}`
    } else {
      m.key = `${m.key}@${String(m.symbol || m.marketId || 'alt').toUpperCase()}`
    }
  }
  const byBase = {}
  for (const m of markets) {
    if (!byBase[m.base]) byBase[m.base] = []
    byBase[m.base].push(m)
  }
  const multiDexBases = Object.keys(byBase).filter((b) => byBase[b].filter((m) => m.tradable).length > 1)
  const tradable = markets.filter((m) => m.tradable || m.hasPrice)
  const totals = {
    markets: tradable.length,
    oiUsd: tradable.reduce((a, m) => a + (m.oiUsd || 0), 0),
    vol24h: tradable.reduce((a, m) => a + (m.vol24h || 0), 0),
    pairBases: multiDexBases.length,
    avgFundingApr: tradable.length
      ? tradable.reduce((a, m) => a + (Number(m.fundingApr) || 0), 0) / tradable.length
      : 0,
    at: now,
  }
  return {
    items: [],
    opportunities: [],
    universe: {
      markets,
      byBase,
      multiDexBases,
      venues: buildVenueRoster(markets, byVenue, null, {}),
      feedStatus: byVenue,
      snapshotAt: now,
      totals,
    },
    generatedAt: now,
    builtAt: Date.now(),
    stale: true,
    warming: true,
    lastError: lastSweepError || 'first sweep still pairing',
  }
}

/** the snapshot plus the freshness metadata every route reports */
async function getSnapshotWithMeta(waitMs) {
  const snap = await getSnapshot(waitMs)
  return { snap, meta: snapshotMeta(snap) }
}

async function getAssetDetail(key) {
  return cached(`asset:${key}`, 20_000, () => getAssetDetailUncached(key))
}

async function getAssetDetailUncached(key) {
  // Prefer the universe the sweeper already built: on a cold process a direct
  // build waits for every venue feed, and a drawer that waits 25 seconds is a
  // 504 at the proxy. If the sweep has nothing yet we give the build a short
  // deadline and answer honestly if it is not ready.
  const snap = await getSnapshot(1200)
  let universe = snap?.universe?.markets?.length ? snap.universe : null
  if (!universe) {
    // The board we restored from the database has no market list, but its legs
    // carry every field the drawer needs — so the drawer opens instantly from
    // the last sweep instead of waiting for a cold venue sweep.
    const [wantDex, wantBase] = key.includes(':')
      ? [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
      : [null, key]
    const legList = (snap?.opportunities || []).flatMap((o) => o.legs || [])
    const legMarket =
      legList.find((l) => l.key === key) ||
      (wantDex ? legList.find((l) => l.dex === wantDex && l.base === wantBase) : null) ||
      legList.find((l) => l.base === wantBase)
    if (legMarket) {
      universe = {
        markets: [legMarket],
        byBase: { [legMarket.base]: [legMarket] },
        multiDexBases: [],
        venues: [],
        feedStatus: {},
        snapshotAt: snap?.generatedAt || Math.floor(Date.now() / 1000),
      }
    }
  }
  if (!universe) {
    universe = await Promise.race([buildUniverse(), sleep(6000).then(() => null)]).catch(() => null)
  }
  if (!universe) {
    const err = new Error('the market list is still loading')
    err.retryable = true
    throw err
  }
  // leg keys are "dex:BASE" while market keys are usually just "BASE" (and
  // "io:ANTH" style for builder dexes) — accept either form so the drawer can
  // open from a leg without a 404
  let market = universe.markets.find((m) => m.key === key)
  if (!market && key.includes(':')) {
    const [dex, base] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
    market =
      universe.markets.find((m) => m.dex === dex && m.base === base) ||
      universe.markets.find((m) => m.base === base && m.tradable) ||
      universe.markets.find((m) => m.base === base)
  }
  if (!market) return null
  const siblings = universe.byBase[market.base] || []

  // history is keyed by the market's own key, not by whatever the caller used.
  // It is an enrichment, not a dependency: the drawer opens on the live market
  // data immediately and the series arrives on the next open if the warehouse is
  // slow (a 17-second drawer is what produced the 504s on this route).
  const histKey = market.key
  const histDeadline = Date.now() + 2500
  const history = await Promise.race([
    (async () => {
      const [fundingSeries, markSeries] = await Promise.all([
        getFundingSeries([histKey], 8).catch(() => ({})),
        getMarkSeries([histKey], 8).catch(() => ({})),
      ])
      const series = fundingSeries[histKey] || []
      const marks = markSeries[histKey] || []
      const byHour = new Map(series.map((p) => [Math.floor(p.t / 3600), p]))
      return marks.map((p) => {
        const h = byHour.get(Math.floor(p.t / 3600))
        return {
          t: p.t,
          mark: p.mark,
          oracle: p.oracle,
          fundingApr: h ? h.f * 24 * 365 : null,
          premiumBps: h ? h.p * 10000 : null,
        }
      })
    })().catch(() => []),
    sleep(Math.max(0, histDeadline - Date.now())).then(() => []),
  ])

  let live = null
  if (market.dex === 'main') {
    try {
      const res = await Promise.race([
        dataApi.get('exchange/perp', {
          pair: `${market.base}/USDC`,
          exchange: 'hyperliquid',
          fields: 'funding,oi',
        }),
        sleep(2000).then(() => {
          throw new Error('live perp timeout')
        }),
      ])
      const d = res && res.data ? res.data : null
      if (d) {
        live = {
          fundingRate: num(d.funding?.funding_rate),
          funding8h: num(d.funding?.funding_rate_8h),
          fundingApr: num(d.funding?.funding_rate_annualized),
          markPrice: num(d.funding?.mark_price),
          indexPrice: num(d.funding?.index_price),
          nextFunding: d.funding?.next_funding || null,
          fundingIntervalHours: num(d.funding?.funding_interval_hours),
          oiUsd: num(d.open_interest?.open_interest_usd),
          oiAmount: num(d.open_interest?.open_interest_amount),
        }
      }
    } catch (err) {
      console.warn(`[perp] live perp ${key}: ${err.message}`)
    }
  }

  let depth = null
  if (market.dex === 'main') {
    try {
      const res = await Promise.race([
        dataApi.get('exchange/depth', {
          pair: `${market.base}/USDC`,
          type: 'swap',
          exchange: 'hyperliquid',
          limit: 20,
        }),
        sleep(2000).then(() => {
          throw new Error('live depth timeout')
        }),
      ])
      const row = res && Array.isArray(res.data) ? res.data[0] : null
      if (row) {
        depth = {
          spreadPct: num(row.spread_pct),
          bidDepth: num(row.bid_depth),
          askDepth: num(row.ask_depth),
          midPrice: num(row.mid_price),
        }
      }
    } catch (err) {
      console.warn(`[perp] depth ${key}: ${err.message}`)
    }
  }

  let candles = []
  try {
    const to = Math.floor(Date.now() / 1000)
    const res = await dataApi.get('hyperliquid/candles', {
      symbol: key,
      interval: '1h',
      from: to - 72 * 3600,
      to,
    })
    const rows = res && Array.isArray(res.data) ? res.data : []
    candles = rows.map((c) => ({
      t: safe(c.open_time),
      o: num(c.open),
      h: num(c.high),
      l: num(c.low),
      c: num(c.close),
      v: num(c.volume),
    }))
  } catch (err) {
    console.warn(`[perp] candles ${key}: ${err.message}`)
  }

  return {
    market,
    siblings: siblings.map((s) => legPayload(s, 'neutral')),
    history,
    candles,
    live,
    depth,
    multiDex: siblings.filter((s) => s.tradable).length > 1,
  }
}

/**
 * The last tape that actually had prints, per symbol. A venue feed hiccup used
 * to wipe the screen to "0 prints", which reads as "nothing was liquidated" when
 * the truth is "nobody answered" — two very different statements.
 */
const liqLastGood = new Map()

async function getLiquidations(symbol) {
  const key = `liq:${symbol}`
  const fresh = await cached(key, 60 * 1000, async () => {
    const venues = ['Hyperliquid', 'Aster', 'Lighter']
    const byVenue = []
    const orders = []
    /**
     * The liquidation source rate-limits in bursts ("data source temporarily
     * unavailable, retry shortly"), and it throttles the whole gateway, not one
     * venue: firing three calls at once made all three come back 429 together
     * and left the tape stuck on yesterday's prints. The three reads are now
     * staggered, each retried four times with a growing, jittered backoff, so a
     * throttled burst becomes a real answer instead of an overnight snapshot.
     */
    await Promise.all(
      venues.map(async (venue, venueIndex) => {
        try {
          await new Promise((r) => setTimeout(r, venueIndex * 350))
          let res = null
          for (let attempt = 0; attempt < 4; attempt++) {
            try {
              res = await dataApi.get('market/liquidation/order', {
                exchange: venue,
                symbol,
                limit: 25,
                min_amount: '5000',
                sort_by: 'timestamp',
                order: 'desc',
              })
              break
            } catch (err) {
              if (attempt === 3) throw err
              const base = 900 * Math.pow(2, attempt)
              await new Promise((r) => setTimeout(r, base + Math.floor(Math.random() * 400)))
            }
          }
          const rows = res && Array.isArray(res.data) ? res.data : []
          let longUsd = 0
          let shortUsd = 0
          for (const r of rows) {
            const usd = num(r.usd_value) || 0
            if (r.side === 'long') longUsd += usd
            else shortUsd += usd
            orders.push({
              exchange: r.exchange,
              side: r.side,
              price: num(r.price),
              usd: usd,
              ts: num(r.timestamp),
              symbol: r.symbol,
            })
          }
          byVenue.push({ exchange: venue, longUsd, shortUsd, total: longUsd + shortUsd, orders: rows.length })
        } catch (err) {
          byVenue.push({ exchange: venue, error: true, longUsd: 0, shortUsd: 0, total: 0, orders: 0 })
        }
      })
    )
    orders.sort((a, b) => (b.ts || 0) - (a.ts || 0))
    return {
      symbol,
      byVenue,
      orders: orders.slice(0, 40),
      // what the per-venue totals actually cover, so the UI can label it honestly
      sample: { perVenue: 25, minUsd: 5000 },
      fetchedAt: Math.floor(Date.now() / 1000),
    }
  })

  const errored = fresh.byVenue.filter((v) => v.error).map((v) => String(v.exchange).toLowerCase())
  const previous = liqLastGood.get(symbol)
  // a read with prints is the new last good; a read with none keeps what we had
  if (fresh.orders.length) {
    liqLastGood.set(symbol, { ...fresh, at: Date.now() })
    return { ...fresh, stale: false, errored }
  }
  if (previous) {
    return {
      ...previous,
      // the venue flags come from THIS read, so the tape can name which feeds are
      // quiet while still showing the prints we measured a moment ago
      byVenue: fresh.byVenue.map((v) => {
        const before = previous.byVenue.find((p) => p.exchange === v.exchange)
        return v.error && before ? { ...before, error: true } : v.error ? v : before || v
      }),
      stale: true,
      staleAt: previous.at,
      staleReason: errored.length
        ? `${errored.join(', ')} did not answer this refresh`
        : 'no new prints in this refresh',
      errored,
    }
  }
  return { ...fresh, stale: false, errored }
}

// 24h liquidation flow for the venues Surf publishes liquidations for, plus the
// Hyperliquid tape for the venues that settle there. Everything here is real:
// no venue is credited with flow we did not read from a feed.
async function getLiquidationBoard() {
  return cached('liqBoard', 5 * 60 * 1000, async () => {
    const majors = {}
    for (const venue of Object.values(LIQ_API_VENUES)) {
      majors[venue] = { longUsd: 0, shortUsd: 0, totalUsd: 0, symbols: {}, ok: false }
    }
    for (const [i, symbol] of LIQ_MAJORS.entries()) {
      try {
        // same throttle as the tape: stagger the symbols and retry the burst
        if (i) await new Promise((r) => setTimeout(r, 400))
        let res = null
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            res = await dataApi.get('market/liquidation/exchange-list', {
              symbol,
              time_range: '24h',
            })
            break
          } catch (err) {
            if (attempt === 2) throw err
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1) + Math.floor(Math.random() * 300)))
          }
        }
        const rows = res && Array.isArray(res.data) ? res.data : []
        for (const r of rows) {
          const bucket = majors[r.exchange]
          if (!bucket) continue
          bucket.ok = true
          bucket.longUsd += safe(r.long_liquidation_usd)
          bucket.shortUsd += safe(r.short_liquidation_usd)
          bucket.totalUsd += safe(r.liquidation_usd)
          bucket.symbols[symbol] = safe(r.liquidation_usd)
        }
      } catch (err) {
        console.warn(`[perp] liquidation board ${symbol} failed: ${err.message}`)
      }
    }
    return {
      majors,
      window: '24h',
      symbols: LIQ_MAJORS,
      fetchedAt: Math.floor(Date.now() / 1000),
    }
  })
}

module.exports = {
  searchHaystack,
  aliasTickers,
  carryEconomics,
  roundTripSlipPct,
  attachLegBooks,
  buildUniverse,
  getSnapshot,
  getSnapshotWithMeta,
  warmSnapshot,
  restoreBoard,
  slipForSize,
  startSweeper,
  snapshotMeta,
  getAssetDetail,
  getSetupSnapshot,
  getLiquidations,
  getLiquidationBoard,
  REQUESTED_VENUES,
  ALLOWED_DEXES,
  getFundingSeries,
  getMarkSeries,
  MIN_VOL,
  __sql: sql,
  __slip: estimateSlipPct,
}
