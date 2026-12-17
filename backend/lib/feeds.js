/**
 * Live public perp-DEX feeds.
 *
 * Every number here comes straight from the venue's own public endpoint — no API
 * keys, no estimates. Each venue is fetched independently, cached briefly and
 * allowed to fail on its own: a venue that stops answering is reported as such
 * instead of being filled in with a guess.
 *
 * Field coverage differs per venue, so each market carries a `fields` map
 * (price / funding / oi / volume) and the UI is explicit about what is missing.
 */
const HOUR = 3600
const DEFAULT_TAKER = 0.00045 // fallback only when a venue publishes no fee

const store = new Map()
const inflight = new Map()

function peekCache(key) {
  const hit = store.get(key)
  return hit && Date.now() - hit.at < hit.ttl ? hit.value : null
}

function storeCache(key, value, ttlMs) {
  store.set(key, { at: Date.now(), value, ttl: ttlMs })
}

let venueHistoryWarming = false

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
        console.warn(`[feeds] ${key} failed, serving cached: ${err.message}`)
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

const num = (v) => {
  if (typeof v === 'number') return isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return isFinite(n) ? n : null
  }
  return null
}

/**
 * Per-host pacing. Hyperliquid (which also serves the HIP-3 dexes and every
 * l2Book read) answers with HTTP 429 when we burst it, and a 429 on the feed
 * call takes the whole venue out of the sweep. One request in flight per host
 * with a minimum gap keeps every venue answering.
 */
/** how long a sweep waits for any single venue before moving on */
const VENUE_WAIT_MS = 8500
/** venues we know are slow get a longer leash (their data arrives next sweep) */
const SLOW_VENUE_WAIT_MS = { grvt: 14_000, hertzflow: 16_000, txflow: 12_000 }
const HOST_GAP_MS = 110
/** hosts that rate-limit by request weight need a wider gap */
const HOST_GAP_OVERRIDE = { 'api.hyperliquid.xyz': 150 }
/** hosts that need one call per instrument get a tighter gap and a bigger queue */
const HOST_GAP_FAST = { 'market-data.grvt.io': 30 }
/**
 * Never let one slow host build a queue that outlives the sweep. Past this many
 * pending calls the extra ones are refused immediately — a book we could not
 * read in time is honestly "unverified", whereas a stalled queue takes the
 * whole board down with it.
 */
const HOST_MAX_PENDING = 18
/** venues that legitimately need hundreds of sequential calls per sweep */
const HOST_MAX_PENDING_OVERRIDE = { 'market-data.grvt.io': 220 }
const hostQueue = new Map()
const hostState = new Map()
const hostPending = new Map()

function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return 'unknown'
  }
}

function paced(host, fn) {
  const pending = hostPending.get(host) || 0
  const maxPending = HOST_MAX_PENDING_OVERRIDE[host] || HOST_MAX_PENDING
  if (pending >= maxPending) {
    return Promise.reject(new Error(`${host} busy — request skipped`))
  }
  hostPending.set(host, pending + 1)
  const prev = hostQueue.get(host) || Promise.resolve()
  const next = prev.then(async () => {
    const state = hostState.get(host) || { at: 0 }
    const gap = HOST_GAP_OVERRIDE[host] || HOST_GAP_FAST[host] || HOST_GAP_MS
    const wait = Math.max(0, gap - (Date.now() - state.at))
    if (wait) await new Promise((r) => setTimeout(r, wait))
    state.at = Date.now()
    hostState.set(host, state)
    try {
      return await fn()
    } finally {
      hostPending.set(host, Math.max(0, (hostPending.get(host) || 1) - 1))
    }
  })
  // keep the chain alive even if this call rejects
  hostQueue.set(
    host,
    next.then(
      () => undefined,
      () => undefined
    )
  )
  return next
}

async function json(url, opts = {}, timeoutMs = 12000) {
  const res = await paced(hostOf(url), () =>
    fetch(url, {
      ...opts,
      headers: { accept: 'application/json', 'user-agent': 'PerpSurf/1.0', ...(opts.headers || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    })
  )
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`)
  return res.json()
}

async function jsonRetry(url, attempts = 3, timeoutMs = 15000) {
  let lastErr
  for (let i = 0; i < attempts; i++) {
    try {
      return await json(url, {}, timeoutMs)
    } catch (err) {
      lastErr = err
      const msg = String(err?.message || '')
      if (!/429|500|502|503|504|ECONNRESET|socket hang up|fetch failed|aborted|timeout/i.test(msg)) break
      const delay = /429/i.test(msg) ? 1200 * (i + 1) : 450 * (i + 1)
      await new Promise((r) => setTimeout(r, delay))
    }
  }
  throw lastErr
}

// Small concurrency limiter — some venues (GRVT) only expose a per-instrument endpoint.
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

async function postJson(url, body, timeoutMs = 12000, headers = null) {
  return json(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(headers || {}) },
      body: JSON.stringify(body),
    },
    timeoutMs
  )
}

/**
 * A POST that retries. Hosts that answer one request per instrument (GRVT) close
 * connections under load, and a closed socket is a transient failure — retrying
 * is the difference between a venue with 184 markets and a venue with none.
 */
async function postRetry(url, body, timeoutMs = 12000, attempts = 3) {
  let lastErr
  for (let i = 0; i < attempts; i++) {
    try {
      return await postJson(url, body, timeoutMs)
    } catch (err) {
      lastErr = err
      const msg = String(err?.message || '')
      const transient =
        /ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|closed|aborted|timeout|fetch failed|429|500|502|503|504/i.test(msg)
      if (!transient) break
      await new Promise((r) => setTimeout(r, 300 * Math.pow(2, i)))
    }
  }
  throw lastErr
}

/* ------------------------------------------------------- real order-book depth

   Only some venues publish a public L2 snapshot. Where they do we read the real
   book and compute how much notional sits within a band of the mid plus the
   modelled price impact of a $10k / $50k market order. Where they do not, the
   UI labels the number as a 24h-volume estimate instead of pretending it is a
   book. Snapshots are cached and each venue may fail on its own.
   ------------------------------------------------------------------------- */

// A measured book stays "measured" for ten minutes: the verification gate must
// not flip a setup between verified and unverified just because this sweep's
// book budget ran out before reaching that venue. The age is published so the
// UI can say how fresh the measurement is.
const BOOK_TTL = 600_000

/**
 * How to address one market's book per venue: every venue names its markets
 * differently (Hyperliquid by coin, Lighter by numeric id, QFEX by ticker), and
 * the reader has to use the venue's own id.
 */
const BOOK_KEYS = {
  main: (m) => m.coin || m.base,
  io: (m) => m.coin || m.base,
  tradexyz: (m) => m.coin || m.base,
  aster: (m) => m.symbol || `${m.base}USDT`,
  lighter: (m) => m.marketId,
  pacifica: (m) => m.base,
  risex: (m) => m.marketId,
  grvt: (m) => m.symbol,
  arcus: (m) => m.symbol,
  bulk: (m) => m.symbol,
  n1: (m) => m.marketId,
  ondo: (m) => m.symbol,
  popdex: (m) => m.symbol,
  qfx: (m) => m.symbol,
  txflow: (m) => m.coin,
  variational: (m) => m.base,
}

/**
 * Variational publishes no L2 book — it is an RFQ venue. What it does publish is
 * both sides of a $100k ticket, which is a measurement of the size a carry needs,
 * so it is read as an RFQ quote and labelled as one.
 */
const RFQ_VENUES = new Set(['variational'])
const RFQ_NOTIONAL = 100000

/** venue-specific L2 snapshot → { bids: [[px, sz]], asks: [[px, sz]] } */
const BOOK_FETCHERS = {
  async main(coin) {
    const d = await postJson('https://api.hyperliquid.xyz/info', { type: 'l2Book', coin })
    return { bids: (d?.levels?.[0] || []).map((l) => [num(l.px), num(l.sz)]), asks: (d?.levels?.[1] || []).map((l) => [num(l.px), num(l.sz)]) }
  },
  async aster(symbol) {
    const d = await json(`https://fapi.asterdex.com/fapi/v1/depth?symbol=${encodeURIComponent(symbol)}&limit=500`)
    return { bids: (d?.bids || []).map((l) => [num(l[0]), num(l[1])]), asks: (d?.asks || []).map((l) => [num(l[0]), num(l[1])]) }
  },
  async lighter(marketId) {
    const d = await json(`https://mainnet.zklighter.elliot.ai/api/v1/orderBookOrders?market_id=${encodeURIComponent(marketId)}&limit=250`)
    const pick = (row) => [num(row.price), num(row.remaining_base_amount ?? row.initial_base_amount)]
    return { bids: (d?.bids || []).map(pick), asks: (d?.asks || []).map(pick) }
  },
  async pacifica(symbol) {
    const d = await json(`https://api.pacifica.fi/api/v1/book?symbol=${encodeURIComponent(symbol)}`)
    const lv = d?.data?.l || []
    const pick = (row) => [num(row.p), num(row.a)]
    return { bids: (lv[0] || []).map(pick), asks: (lv[1] || []).map(pick) }
  },
  async risex(marketId) {
    const d = await json(`https://api.rise.trade/v1/orderbook?market_id=${encodeURIComponent(marketId)}`)
    const pick = (row) => [num(row.price), num(row.quantity)]
    return { bids: (d?.data?.bids || []).map(pick), asks: (d?.data?.asks || []).map(pick) }
  },
  async grvt(instrument) {
    // this endpoint rejects most depth values (10, 5, 20 all fail); 50 is accepted
    const d = await postRetry('https://market-data.grvt.io/full/v1/book', { instrument, depth: 50 }, 12000, 2)
    const pick = (l) => [num(l?.price), num(l?.size)]
    return { bids: (d?.result?.bids || []).map(pick), asks: (d?.result?.asks || []).map(pick) }
  },
  async arcus(symbol) {
    const d = await json(`https://api.arcus.xyz/v1/l2OrderBook/${encodeURIComponent(symbol)}?nLevels=20`, {}, 12000)
    const pick = (l) => [num(l?.[0]), num(l?.[1])]
    return { bids: (d?.bids || []).map(pick), asks: (d?.asks || []).map(pick) }
  },
  async bulk(symbol) {
    const d = await json(
      `https://mainnet-api1.bulk.trade/api/v1/l2book?type=l2book&coin=${encodeURIComponent(symbol)}&nlevels=20`,
      {},
      12000
    )
    const pick = (l) => [num(l?.px), num(l?.sz)]
    return { bids: (d?.levels?.[0] || []).map(pick), asks: (d?.levels?.[1] || []).map(pick) }
  },
  async n1(marketId) {
    const d = await json(`https://api-mainnet.n1.xyz/market/${encodeURIComponent(marketId)}/orderbook`, {}, 12000)
    const pick = (l) => [num(l?.[0]), num(l?.[1])]
    return { bids: (d?.bids || []).map(pick), asks: (d?.asks || []).map(pick) }
  },
  async ondo(symbol) {
    const d = await json(
      `https://api.ondoperps.xyz/v1/perps/depth?market=${encodeURIComponent(symbol)}&depth=50`,
      {},
      12000
    )
    const pick = (l) => [num(l?.[0]), num(l?.[1])]
    return { bids: (d?.result?.bids || []).map(pick), asks: (d?.result?.asks || []).map(pick) }
  },
  async popdex(symbol) {
    const d = await json(
      `https://api.popdex.xyz/api/v1/public/market/merge-depth?category=Futures&symbol=${encodeURIComponent(symbol)}`,
      {},
      12000
    )
    const pick = (l) => [num(l?.[0]), num(l?.[1])]
    return { bids: (d?.data?.bids || []).map(pick), asks: (d?.data?.asks || []).map(pick) }
  },
  async qfx(tickerId) {
    const d = await json(`https://api.qfex.com/md/orderbook/${encodeURIComponent(tickerId)}`, {}, 12000)
    const pick = (l) => [num(l?.[0]), num(l?.[1])]
    // the book carries long runs of zero-size levels — they are not liquidity
    return { bids: (d?.bids || []).map(pick), asks: (d?.asks || []).map(pick) }
  },
  async txflow(coin) {
    const d = await txflowPost({ type: 'l2Book', coin: String(coin) }, 12000)
    const pick = (l) => [num(l?.px), num(l?.sz)]
    const levels = d?.data?.levels || d?.levels || []
    return { bids: (levels[0] || []).map(pick), asks: (levels[1] || []).map(pick) }
  },
  /** RFQ: both sides of a $100k ticket, read from the venue's own quotes */
  async variational(base) {
    const res = await variationalStats()
    const row = (res?.listings || []).find((l) => String(l?.ticker || '').toUpperCase() === String(base).toUpperCase())
    const q = row?.quotes?.size_100k
    const bid = num(q?.bid)
    const ask = num(q?.ask)
    if (!(bid > 0) || !(ask > 0) || ask <= bid) return null
    return { rfq: true, bid, ask }
  },
}

/**
 * Entropy (Hyperliquid's "io" dex) lists its markets with the dex prefix —
 * `io:ANTH`, `io:SNDK`, `io:OAI` — and `l2Book` only answers for the prefixed
 * name. Aliasing it to the main reader asked for the bare symbol, got an empty
 * book for every market, and left every Entropy leg unmeasurable; its legs then
 * read as quote-driven instead of measured.
 */
BOOK_FETCHERS.io = async (coin) => {
  const name = String(coin || '')
  const d = await postJson(
    'https://api.hyperliquid.xyz/info',
    { type: 'l2Book', coin: name.includes(':') ? name : `io:${name}` },
    15000
  )
  const pick = (l) => [num(l?.px), num(l?.sz)]
  return { bids: (d?.levels?.[0] || []).map(pick), asks: (d?.levels?.[1] || []).map(pick) }
}
BOOK_FETCHERS.tradexyz = BOOK_FETCHERS.main

/** every venue whose book this app can read (L2 or RFQ) */
const BOOK_VENUES = new Set(Object.keys(BOOK_FETCHERS))

/**
 * Venues whose tradable liquidity is an on-chain pool rather than an L2 book.
 * They are NOT book venues for the board gate — a pool has no depth ladder to
 * walk, so their legs stay out of the ranked list — but the overview must not
 * claim a venue publishes nothing while its own legs are labelled
 * `bookSource: "pool"`. `bookKind` is what the UI reads: 'l2' | 'pool' | 'none'.
 */
const POOL_VENUES = new Set(['hertzflow'])

/** notional needed to fill `notionalUsd`, walking the book — returns { fillPx, impactBps } */
function walkBook(levels, notionalUsd, side) {
  let remaining = notionalUsd
  let qty = 0
  let cost = 0
  for (const [px, sz] of levels) {
    if (!(px > 0) || !(sz > 0)) continue
    const levelNotional = px * sz
    const take = Math.min(remaining, levelNotional)
    const takeQty = take / px
    qty += takeQty
    cost += take
    remaining -= take
    if (remaining <= 0.0001) break
  }
  if (remaining > 0.0001 || qty <= 0) return null // book too thin to fill
  return { avgPx: cost / qty, qty }
}

/** the book cache key for one market, or null when the venue has no public book */
function bookKey(dex, market) {
  const pick = BOOK_KEYS[dex]
  if (!pick || !market) return null
  const key = pick(market)
  if (key === undefined || key === null || key === '') return null
  return `book:${dex}:${key}`
}

/**
 * Already-cached book for a market, without touching the network. Lets a sweep
 * use every book it has instantly and spend its time budget only on the gaps.
 */
function peekBook(dex, market) {
  const key = bookKey(dex, market)
  if (!key) return null
  const hit = store.get(key)
  return hit ? hit.value : null
}

/**
 * Real book metrics for one market. Returns null when the venue has no public
 * L2 endpoint or the market is not addressable — callers must then fall back to
 * a labelled estimate rather than inventing depth.
 */
async function bookDepth(dex, market, sizes = [10000, 50000]) {
  const fetcher = BOOK_FETCHERS[dex]
  const key = bookKey(dex, market)
  if (!fetcher || !market || !key) return null
  return cached(key, BOOK_TTL, async () => {
    const book = await fetcher(key.split(':').slice(2).join(':') || market)
    if (!book) return null
    if (book.rfq) {
      /**
       * An RFQ quote is a measurement of the size the venue will actually show
       * for a $100k ticket: the depth is that notional, and the cost of crossing
       * is half the quoted spread.
       */
      const mid = (book.bid + book.ask) / 2
      if (!(mid > 0)) return null
      const halfSpreadBps = ((book.ask - book.bid) / 2 / mid) * 10000
      return {
        mid,
        spreadBps: ((book.ask - book.bid) / mid) * 10000,
        depthUsd: RFQ_NOTIONAL,
        slip10k: halfSpreadBps,
        slip50k: halfSpreadBps,
        source: 'rfq',
        at: Date.now(),
      }
    }
    const measuredAt = Date.now()
    const bids = (book.bids || []).filter((l) => l[0] > 0 && l[1] > 0)
    const asks = (book.asks || []).filter((l) => l[0] > 0 && l[1] > 0)
    if (!bids.length || !asks.length) return null
    const bestBid = bids[0][0]
    const bestAsk = asks[0][0]
    const mid = (bestBid + bestAsk) / 2
    if (!(mid > 0)) return null
    const band = mid * 0.005 // ±0.5% of mid
    const sum = (levels, from) =>
      levels.filter((l) => Math.abs(l[0] - mid) <= band).reduce((acc, l) => acc + l[0] * l[1], from)
    const depthUsd = sum(bids, 0) + sum(asks, 0)
    const impact = {}
    for (const size of sizes) {
      const buy = walkBook(asks, size, 'buy')
      const sell = walkBook(bids, size, 'sell')
      impact[`slip${Math.round(size / 1000)}k`] =
        buy && sell ? ((buy.avgPx - mid) / mid + (mid - sell.avgPx) / mid) * 10000 : null
    }
    return { mid, spreadBps: ((bestAsk - bestBid) / mid) * 10000, depthUsd, ...impact, source: 'l2', at: Date.now() }
  })
}

/* ----------------------------------------------------------- symbol hygiene */

const QUOTE_SUFFIXES = ['USDT', 'USDC', 'USDE', 'PERP', 'USD']

function baseFromSymbol(raw) {
  let s = String(raw || '').trim().toUpperCase()
  if (!s) return ''
  s = s.replace(/\s+/g, '')
  // 1000PEPE style contracts keep their multiplier — they are different markets
  s = s.replace(/^K(?=[A-Z]{2,}\d*$)/, '1000')
  s = s.split('/')[0]
  s = s.replace(/-PERP$/, '').replace(/PERP$/, '')
  s = s.replace(/-USD$/, '').replace(/-USDT$/, '').replace(/-USDC$/, '')
  if (s.includes('-')) s = s.split('-')[0]
  for (const q of QUOTE_SUFFIXES) {
    if (s.length > q.length && s.endsWith(q)) {
      s = s.slice(0, -q.length)
      break
    }
  }
  return s.replace(/[^A-Z0-9]/g, '')
}

/* ------------------------------------------------------- funding normalising */

// Settlement interval per venue, in hours. Where a venue publishes the next
// settlement timestamp we learn the real interval from rollovers and override
// the default below; otherwise the documented default is used and flagged.
// Every entry here is either published by the venue's own API or cross-checked
// against the hourly benchmark: Arcus and bulk both quote BTC at 0.0000125,
// exactly Hyperliquid's hourly rate (and 1/8 of the Binance-style 8h rate), so
// both settle hourly. A wrong interval would silently invent arbitrage.
const DEFAULT_INTERVAL = {
  main: 1,
  io: 1,
  arcus: 1,
  bulk: 1,
  lighter: 8, // publishes an 8h rate (verified against the hourly baseline)
  aster: 8,
  txflow: null,
  variational: 4,
  pacifica: 1,
  popdex: 1,
  qfex: null,
  hertzflow: null,
  risex: 1,
  grvt: 8,
  jupiter: 1,
  tradexyz: 1,
  ondo: 1,
  n1: 1,
}
const learnedInterval = {}

// Kept deliberately simple: settlement intervals are verified per venue rather
// than inferred, because a wrong interval silently invents arbitrage. Variational
// and popDEX publish theirs per market and those values are used as-is.
function learnInterval() {
  return null
}

/**
 * Turn a per-interval funding rate into the normalised forms the engine uses.
 * `rate` is the rate charged over `intervalHours`.
 */
function fundingForms(rate, intervalHours) {
  const raw = num(rate)
  if (raw === null || !intervalHours) return { fundingRaw: null, funding8h: null, fundingApr: null, intervalHours: intervalHours || null }
  const perHour = raw / intervalHours
  return {
    fundingRaw: perHour, // per hour, the engine's internal unit
    funding8h: perHour * 8,
    fundingApr: perHour * 24 * 365,
    intervalHours,
    ratePerInterval: raw,
  }
}

/**
 * Some venues publish the annualised rate itself (Variational's `funding_rate`
 * is an APR decimal: BTC 0.0387 means 3.87% a year). Annualising that again — or
 * reading it as a per-interval rate — invents a funding gap out of nothing, so
 * it gets its own form: the APR is taken exactly as published and the
 * per-interval and 8h figures are derived from it with the venue's own interval.
 */
function fundingFromApr(apr, intervalHours) {
  const a = num(apr)
  if (a === null || !intervalHours) return { fundingRaw: null, funding8h: null, fundingApr: null, intervalHours: intervalHours || null }
  const perHour = a / (24 * 365)
  return {
    fundingRaw: perHour,
    funding8h: perHour * 8,
    fundingApr: a,
    intervalHours,
    ratePerInterval: perHour * intervalHours,
  }
}

function market(venue, base, price, extra = {}) {
  const mark = num(price)
  const interval = extra.intervalHours ?? DEFAULT_INTERVAL[venue]
  const f =
    extra.fundingApr !== undefined
      ? fundingFromApr(extra.fundingApr, interval)
      : extra.fundingRate !== undefined
        ? fundingForms(extra.fundingRate, interval)
        : {}
  const oiAmount = num(extra.oiAmount)
  const oiUsd = num(extra.oiUsd) ?? (oiAmount !== null && mark !== null ? oiAmount * mark : null)
  const vol24h = num(extra.vol24h)
  return {
    key: `${venue}:${base}`,
    venue,
    base,
    symbol: extra.symbol || base,
    // venue-native ids so the book reader can address the market
    marketId: extra.marketId ?? null,
    coin: extra.coin ?? null,
    mark,
    oracle: num(extra.oracle),
    mid: num(extra.mid),
    premium: num(extra.premium),
    fundingRaw: f.fundingRaw ?? null,
    funding8h: f.funding8h ?? null,
    fundingApr: f.fundingApr ?? null,
    intervalHours: f.intervalHours ?? null,
    ratePerInterval: f.ratePerInterval ?? null,
    nextFundingAt: extra.nextFundingAt ?? null,
    oiAmount,
    oiUsd,
    vol24h,
    pxChange24h: num(extra.pxChange24h),
    maxLeverage: num(extra.maxLeverage),
    takerFee: num(extra.takerFee) ?? DEFAULT_TAKER,
    makerFee: num(extra.makerFee) ?? null,
    status: extra.status || 'active',
    // ---- venue-specific extras, passed through untouched
    // a market whose funding session is closed publishes a real zero; it must
    // never be read as a 0% funding arb
    fundingSessionClosed: extra.fundingSessionClosed === true,
    // a market quoted in something other than USD cannot be paired against USD
    // venues without an FX conversion — the engine keeps it out of spreads
    fxQuote: extra.fxQuote ?? null,
    // side-specific funding (HertzFlow): what each side pays per hour, plus the
    // borrow that side owes. Pay-positive, the venue's own convention.
    fundingLongRate: num(extra.fundingLongRate),
    fundingShortRate: num(extra.fundingShortRate),
    borrowLongPerHour: num(extra.borrowLongPerHour),
    borrowShortPerHour: num(extra.borrowShortPerHour),
    // receive-positive per side, ready for the engine's leg maths
    sideRate: extra.sideRate ?? null,
    sideBorrow: extra.sideBorrow ?? null,
    // what kind of book this venue has, when it is not an L2 order book
    bookSource: extra.bookSource ?? null,
    fields: {
      price: mark !== null,
      funding: f.funding8h !== null && f.funding8h !== undefined,
      oi: oiUsd !== null,
      volume: vol24h !== null,
    },
  }
}

/* ------------------------------------------------------------- venue fetches */

async function fetchHyperliquid(dex, venueId) {
  const payload = dex ? { type: 'metaAndAssetCtxs', dex } : { type: 'metaAndAssetCtxs' }
  // a 429 here costs us the entire venue for a whole sweep — back off and retry
  let data = null
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      data = await postJson('https://api.hyperliquid.xyz/info', payload, 15000)
      break
    } catch (err) {
      lastErr = err
      if (!/429|503|502/i.test(err.message)) throw err
      await new Promise((r) => setTimeout(r, 1400 * (attempt + 1)))
    }
  }
  if (!data) throw lastErr || new Error('hyperliquid unavailable')
  if (!Array.isArray(data) || data.length < 2) throw new Error('unexpected hyperliquid payload')
  const universe = data[0]?.universe || []
  const ctxs = data[1] || []
  const out = []
  universe.forEach((u, i) => {
    const ctx = ctxs[i]
    if (!ctx) return
    if (u?.isDelisted) return
    const raw = String(u?.name || '')
    const base = dex ? baseFromSymbol(raw.includes(':') ? raw.split(':').slice(1).join(':') : raw) : baseFromSymbol(raw)
    if (!base) return
    const mark = num(ctx.markPx)
    const oiAmount = num(ctx.openInterest)
    out.push(
      market(venueId || dex || 'main', base, mark, {
        symbol: raw,
        coin: raw,
        oracle: ctx.oraclePx,
        mid: ctx.midPx,
        premium: ctx.premium,
        fundingRate: ctx.funding,
        intervalHours: 1,
        oiAmount,
        oiUsd: oiAmount !== null && mark !== null ? oiAmount * mark : null,
        vol24h: ctx.dayNtlVlm,
        pxChange24h: num(ctx.prevDayPx) && mark ? ((mark - num(ctx.prevDayPx)) / num(ctx.prevDayPx)) * 100 : null,
        maxLeverage: u.maxLeverage,
        takerFee: 0.00045,
        makerFee: 0.00015,
      })
    )
  })
  return out
}

/**
 * QFEX — `/refdata` is the instrument catalogue (leverage, ticks, opening hours)
 * and carries no live numbers at all, which is why this venue showed 238 markets
 * with price only. The live numbers are in `/md/contracts`: one row per market
 * with mark, index, funding, open interest and 24h notional.
 *
 * Two quirks are handled explicitly:
 *  · funding is a decimal fraction per hour, and it is **zero whenever the
 *    instrument's session is closed** (weekends, overnight, lunch breaks). A
 *    closed session publishes a real zero, so those legs are flagged
 *    `fundingSessionClosed` and kept out of funding setups — never shown as a
 *    0% arb against a venue that is actually trading.
 *  · ten tickers are quoted in CNY/KRW/JPY/INR/SEK, not USD. They are marked
 *    with their quote currency so the engine keeps them out of cross-venue
 *    spreads instead of comparing CNY to USD.
 */
const QFEX_REFDATA = 'https://api.qfex.com/refdata'
const QFEX_CONTRACTS = 'https://api.qfex.com/md/contracts'

function qfexRefIndex(refdata) {
  const map = new Map()
  for (const r of refdata?.data || []) {
    const hours = r?.market_hours || null
    const sessions = hours ? Object.values(hours).some((v) => (Array.isArray(v) ? v.length : v)) : false
    map.set(String(r?.symbol), {
      status: r?.status,
      maxLeverage: num(r?.default_max_leverage),
      pxChange24h: num(r?.price_change_24h),
      // an instrument with opening hours can be closed; a 24/7 one cannot
      hasSessions: sessions,
    })
  }
  return map
}

async function fetchQfex() {
  const [contracts, refdata] = await Promise.all([
    jsonRetry(QFEX_CONTRACTS, 3, 30000),
    json(QFEX_REFDATA, {}, 20000).catch(() => null),
  ])
  const rows = contracts?.data || []
  if (!rows.length) throw new Error('qfex contracts returned no rows')
  const ref = qfexRefIndex(refdata)
  const out = []
  for (const r of rows) {
    const symbol = String(r?.ticker_id || '')
    const base = baseFromSymbol(r?.base_currency || symbol)
    if (!base) continue
    const meta = ref.get(symbol) || {}
    const target = String(r?.target_currency || 'USD').toUpperCase()
    const rate = num(r?.funding_rate)
    const intervalMinutes = num(r?.funding_interval_minutes)
    const mark = num(r?.last_price)
    out.push(
      market('qfx', base, mark, {
        symbol,
        oracle: r?.index_price,
        fundingRate: rate,
        intervalHours: intervalMinutes ? intervalMinutes / 60 : 1,
        nextFundingAt: num(r?.next_funding_rate_timestamp),
        oiUsd: num(r?.open_interest_usd),
        oiAmount: num(r?.open_interest),
        vol24h: num(r?.target_volume),
        pxChange24h: meta.pxChange24h,
        maxLeverage: meta.maxLeverage,
        fundingSessionClosed: rate === 0 && meta.hasSessions === true,
        fxQuote: target === 'USD' ? null : target,
        status: meta.status || 'active',
      })
    )
  }
  return out
}

async function fetchArcus() {
  const res = await jsonRetry('https://api.arcus.xyz/v1/markets', 3, 15000)
  const rows = res?.markets || []
  const out = []
  for (const r of rows) {
    if (String(r?.status || '').toUpperCase() !== 'ONLINE') continue
    const base = baseFromSymbol(r?.baseAsset || r?.marketDisplayName)
    if (!base) continue
    const nextAt = num(r?.nextFundingAt)
    const imf = num(r?.initialMarginFraction)
    out.push(
      market('arcus', base, r?.markPrice ?? r?.oraclePrice ?? r?.lastTradePrice, {
        symbol: r?.marketDisplayName,
        oracle: r?.oraclePrice,
        mid: r?.lastTradePrice,
        fundingRate: r?.nextFundingRate ?? r?.fundingRate,
        intervalHours: DEFAULT_INTERVAL.arcus,
        nextFundingAt: nextAt,
        oiAmount: r?.openInterest,
        vol24h: r?.volume24hNotional ?? r?.volume24h,
        pxChange24h: r?.priceChange24h,
        maxLeverage: imf && imf > 0 ? Math.round(1 / imf) : null,
        status: r?.status,
      })
    )
  }
  return out
}

async function fetchBulk() {
  const info = await jsonRetry('https://mainnet-api1.bulk.trade/api/v1/exchangeInfo', 3, 8000)
  const symbols = (Array.isArray(info) ? info : []).filter((s) => String(s?.status).toUpperCase() === 'TRADING')
  // ticker is per-symbol and the shared host queue is serial — 85 paced calls
  // miss the sweep every time. Parallel unpaced reads land a live board in ~1s.
  const rows = await mapLimit(symbols, 12, async (s) => {
    try {
      const res = await fetch(`https://mainnet-api1.bulk.trade/api/v1/ticker/${encodeURIComponent(s.symbol)}`, {
        headers: { accept: 'application/json', 'user-agent': 'PerpSurf/1.0' },
        signal: AbortSignal.timeout(6000),
      })
      if (!res.ok) return null
      const t = await res.json()
      return { s, t }
    } catch {
      return null
    }
  })
  const out = []
  for (const row of rows) {
    if (!row) continue
    const { s, t } = row
    const base = baseFromSymbol(s?.baseAsset || s?.symbol)
    if (!base) continue
    const mark = num(t?.markPrice) ?? num(t?.lastPrice)
    const oiAmount = num(t?.openInterest)
    out.push(
      market('bulk', base, mark, {
        symbol: s?.symbol,
        oracle: t?.oraclePrice,
        mid: t?.lastPrice,
        fundingRate: t?.fundingRate,
        intervalHours: DEFAULT_INTERVAL.bulk,
        oiAmount,
        oiUsd: oiAmount !== null && mark !== null ? oiAmount * mark : null,
        vol24h: t?.quoteVolume,
        pxChange24h: t?.priceChangePercent,
        maxLeverage: s?.maxLeverage,
        status: s?.status,
      })
    )
  }
  return out
}

async function fetchLighter() {
  const [books, frs] = await Promise.all([
    jsonRetry('https://mainnet.zklighter.elliot.ai/api/v1/orderBookDetails', 3, 20000),
    jsonRetry('https://mainnet.zklighter.elliot.ai/api/v1/funding-rates', 3, 15000),
  ])
  const rateByMarket = new Map()
  for (const f of frs?.funding_rates || []) {
    if (String(f?.exchange).toLowerCase() !== 'lighter') continue
    rateByMarket.set(String(f.market_id), num(f.rate))
  }
  const out = []
  for (const b of books?.order_book_details || []) {
    if (String(b?.market_type) !== 'perp') continue
    if (String(b?.status) !== 'active' || b?.is_frozen) continue
    const base = baseFromSymbol(b?.symbol)
    if (!base) continue
    const imf = num(b?.min_initial_margin_fraction) || num(b?.default_initial_margin_fraction)
    const rate = rateByMarket.get(String(b.market_id))
    out.push(
      market('lighter', base, b?.mark_price ?? b?.last_trade_price, {
        symbol: b?.symbol,
        marketId: b?.market_id,
        oracle: b?.index_price,
        mid: b?.last_trade_price,
        fundingRate: rate,
        intervalHours: DEFAULT_INTERVAL.lighter,
        oiAmount: b?.open_interest,
        oiUsd: b?.open_interest_usd,
        vol24h: b?.daily_quote_token_volume,
        pxChange24h: num(b?.daily_price_change) !== null ? num(b.daily_price_change) * 100 : null,
        maxLeverage: imf ? Math.round(10000 / imf) : null,
        takerFee: b?.is_taker_fee_enabled ? b?.taker_fee : 0,
        makerFee: b?.is_maker_fee_enabled ? b?.maker_fee : 0,
        status: 'active',
      })
    )
  }
  return out
}

async function fetchAster() {
  const [premium, tickers] = await Promise.all([
    jsonRetry('https://fapi.asterdex.com/fapi/v1/premiumIndex', 3, 20000),
    jsonRetry('https://fapi.asterdex.com/fapi/v1/ticker/24hr', 2, 20000).catch(() => []),
  ])
  const tickBySymbol = new Map()
  for (const t of Array.isArray(tickers) ? tickers : []) tickBySymbol.set(String(t?.symbol), t)
  const out = []
  for (const r of Array.isArray(premium) ? premium : []) {
    const base = baseFromSymbol(r?.symbol)
    if (!base) continue
    const nextAt = num(r?.nextFundingTime)
    const t = tickBySymbol.get(String(r?.symbol)) || {}
    const vol = num(t?.quoteVolume)
    out.push(
      market('aster', base, r?.markPrice ?? t?.lastPrice, {
        symbol: r?.symbol,
        oracle: r?.indexPrice,
        mid: t?.lastPrice,
        fundingRate: r?.lastFundingRate,
        intervalHours: DEFAULT_INTERVAL.aster,
        nextFundingAt: nextAt,
        vol24h: vol,
        pxChange24h: num(t?.priceChangePercent),
        status: 'active',
      })
    )
  }
  // Open interest is published per symbol, not in the bulk lists, so it is read
  // for the markets that matter (the busiest ones): the venue card used to say
  // "open interest is not published", which was simply untrue. The first read
  // after a restart waits a moment for it; later sweeps find it cached.
  await attachAsterOpenInterest(out, process.env.VERCEL ? 1200 : 3500)
  return out
}

/**
 * Aster publishes open interest one symbol at a time, so the whole tradable
 * book is read — 792 markets, cached for ten minutes and warmed in the
 * background. The old 60-market cap left ARB, BCH, GOOGL and every other
 * long-tail row at zero forever, which read as "this venue has no interest"
 * rather than "we never asked".
 */
const ASTER_OI_TTL = 600_000
const ASTER_OI_PER_SWEEP = 120
const ASTER_OI_MISS_TTL = 120_000
const ASTER_OI_CONCURRENCY = 10
let asterOiWarming = false
let asterOiPausedUntil = 0

/**
 * Open interest is one request per symbol on this venue, so it is applied from
 * cache and warmed in the background — the same rule the book reader follows.
 * Awaiting 60 calls inside the venue fetch pushed Aster past the sweep's wait and
 * cost the venue its whole board, which is exactly the kind of "fix" that makes
 * a venue disappear.
 */
function applyAsterOi(row, oi) {
  if (oi === null || oi === undefined) return
  row.oiAmount = oi
  row.oiUsd = oi * row.mark
  row.fields.oi = true
}

async function attachAsterOpenInterest(rows, waitMs = 0) {
  const targets = rows.filter((r) => r.symbol && r.mark).sort((a, b) => (b.vol24h || 0) - (a.vol24h || 0))
  const missing = []
  for (const row of targets) {
    const hit = peekCache(`aster:oi:${row.symbol}`)
    // peekCache answers null for a miss — that is "never asked"; -1 is the
    // sentinel for "asked, and the venue answered nothing for this symbol"
    if (hit === null || hit === undefined) missing.push(row)
    else if (hit >= 0) applyAsterOi(row, hit)
  }
  if (!missing.length || asterOiWarming || Date.now() < asterOiPausedUntil) {
    if (waitMs > 0) await new Promise((r) => setTimeout(r, Math.min(waitMs, 120)))
    return
  }
  /**
   * The whole tradable book is ~790 symbols and the HTTP layer paces this host
   * to one request every 110ms, so a single burst both takes 90 seconds and
   * overflows the pacing queue — which rejects requests as "busy" and used to
   * leave the long tail at zero forever. A bounded slice is warmed per sweep
   * instead, busiest first: the whole book is covered within a couple of
   * minutes, refreshed on a ten-minute clock, and no request is ever dropped
   * for arriving too early.
   */
  const slice = missing.slice(0, ASTER_OI_PER_SWEEP)
  asterOiWarming = true
  const warm = mapLimit(slice, 4, async (row) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const res = await json(
          `https://fapi.asterdex.com/fapi/v1/openInterest?symbol=${encodeURIComponent(row.symbol)}`,
          {},
          12000
        )
        const oi = num(res?.openInterest)
        if (oi !== null) {
          storeCache(`aster:oi:${row.symbol}`, oi, ASTER_OI_TTL)
          // applied as it arrives, so the next sweep shows it even if this one
          // has already answered
          applyAsterOi(row, oi)
        }
        return
      } catch (err) {
        const msg = String(err?.message || '')
        // our own pacer refusing the request is not the venue's answer
        const busy = /busy — request skipped|busy - request skipped/i.test(msg)
        const throttled = /429|418|too many|rate ?limit/i.test(msg)
        if (busy) {
          await new Promise((r) => setTimeout(r, 300 + attempt * 400))
          continue
        }
        if (throttled) {
          asterOiPausedUntil = Date.now() + 4000
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)))
          continue
        }
        if (attempt >= 2) {
          // a symbol the venue answers nothing for is not retried every sweep
          storeCache(`aster:oi:${row.symbol}`, -1, ASTER_OI_MISS_TTL)
          return
        }
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
      }
    }
  })
    .catch(() => {})
    .finally(() => {
      asterOiWarming = false
    })
  // a bounded wait: the first slice covers the busiest markets, and a sweep can
  // afford to wait for the head of it
  if (waitMs > 0) await Promise.race([warm, new Promise((r) => setTimeout(r, waitMs))])
}

/**
 * variational — an RFQ venue. Its metadata API publishes every listing with the
 * venue's own funding rate **in percent over the listing's interval** (BTC at
 * 0.058613 over 28800s), the mark, 24h volume and open interest, plus the two
 * sides of its own quotes. Those quotes are the only tradable size it publishes,
 * so they are read as an RFQ measurement rather than an order book.
 */
const VARIATIONAL_STATS = 'https://omni-client-api.prod.ap-northeast-1.variational.io/metadata/stats'

/** the whole listing board, cached — one call answers markets, quotes and funding */
function variationalStats() {
  return cached('variational:stats', 45_000, async () => {
    // this host rate-limits aggressively (429 + Retry-After), so it retries
    const res = await jsonRetry(VARIATIONAL_STATS, 4, 30000)
    const listings = res?.listings || []
    if (!listings.length) throw new Error('variational returned no listings')
    return res
  })
}

async function fetchVariational() {
  const res = await variationalStats()
  const out = []
  for (const r of res?.listings || []) {
    const base = baseFromSymbol(r?.ticker)
    if (!base) continue
    const intervalS = num(r?.funding_interval_s)
    const intervalHours = intervalS && intervalS > 0 ? intervalS / 3600 : null
    // `funding_rate` is an APR decimal already (BTC 0.0387 = 3.87% a year) — it
    // is neither a per-interval rate nor a percent, so it goes to the APR form
    // untouched and the interval figures come off the venue's `funding_interval_s`
    const fundingApr = num(r?.funding_rate)
    const longOi = num(r?.open_interest?.long_open_interest)
    const shortOi = num(r?.open_interest?.short_open_interest)
    const mark = num(r?.mark_price)
    out.push(
      market('variational', base, mark, {
        symbol: r?.ticker,
        fundingApr: intervalHours ? fundingApr : null,
        intervalHours,
        // long + short open interest is published in USD — it is NOT a base
        // amount, so it must never be multiplied by the mark (that turned
        // $136M of BTC open interest into $8.8 trillion on the board)
        oiUsd: longOi !== null && shortOi !== null ? longOi + shortOi : null,
        vol24h: num(r?.volume_24h),
        status: 'rfq',
      })
    )
  }
  return out
}

/**
 * pacifica — hourly funding published as a decimal fraction per hour, with the
 * mark, oracle, mid, open interest in base units and 24h volume in one call.
 */
async function fetchPacifica() {
  const res = await jsonRetry('https://api.pacifica.fi/api/v1/info/prices', 3, 15000)
  const rows = res?.data || []
  if (!rows.length) throw new Error('pacifica returned no prices')
  const out = []
  for (const r of rows) {
    const base = baseFromSymbol(r?.symbol)
    if (!base) continue
    const mark = num(r?.mark)
    const prev = num(r?.yesterday_price)
    out.push(
      market('pacifica', base, mark, {
        symbol: r?.symbol,
        oracle: r?.oracle,
        mid: r?.mid,
        fundingRate: r?.funding,
        intervalHours: 1,
        nextFundingAt: num(r?.timestamp),
        oiAmount: num(r?.open_interest),
        vol24h: num(r?.volume_24h),
        pxChange24h: prev && mark ? ((mark - prev) / prev) * 100 : null,
        status: 'active',
      })
    )
  }
  return out
}

/**
 * popDex — every number comes from one ticker call: funding as a decimal
 * fraction per hour, mark, index, open interest in base units and 24h turnover.
 */
async function fetchPopdex() {
  const res = await jsonRetry('https://api.popdex.xyz/api/v1/public/market/tickers?category=Futures', 3, 15000)
  const rows = res?.data || []
  if (!rows.length) throw new Error('popdex returned no tickers')
  const out = []
  for (const t of rows) {
    const base = baseFromSymbol(t?.symbol)
    if (!base) continue
    const mark = num(t?.markPrice) ?? num(t?.lastPrice)
    if (!mark) continue
    out.push(
      market('popdex', base, mark, {
        symbol: t?.symbol,
        marketId: t?.symbolId,
        oracle: t?.indexPrice,
        fundingRate: t?.fundingRate,
        intervalHours: DEFAULT_INTERVAL.popdex,
        oiAmount: num(t?.openInterest),
        vol24h: num(t?.turnover24h),
        pxChange24h: num(t?.price24hPcnt) !== null ? num(t.price24hPcnt) * 100 : null,
        status: t?.status || 'active',
      })
    )
  }
  return out
}

/**
 * TxFlow — the bulk `webData2` read this venue used to serve is disabled on
 * mainnet (HTTP 403 "This interface is currently disabled"), which is why the
 * venue had no data at all. It is read the way its own UI reads it:
 *
 *   · `perpMeta`               → the instrument list (index, base, leverage)
 *   · `allAssetCtxs` WebSocket → mark, oracle, funding and open interest for
 *                                every instrument in one frame
 *   · `marketTicker` REST      → 24h notional (the one field the frame lacks)
 *   · `l2Book`                 → the book, for markets that are legs
 *
 * FUNDING IS PUBLISHED IN PERCENT: BTC's `0.00113453` is 0.00113453% per hour
 * (~9.9% APR), so it is divided by 100 before it becomes a rate.
 */
const TXFLOW_INFO = 'https://rpc.txflow.com/info'
const TXFLOW_WS = 'wss://rpc.txflow.com/ws'
// without the version header the mainnet gateway answers 403 to everything
const TXFLOW_HEADERS = { 'x-api-version': '2026-08-16' }

function txflowPost(body, timeoutMs = 15000) {
  return postJson(TXFLOW_INFO, body, timeoutMs, TXFLOW_HEADERS)
}

/** the instrument list — cached for an hour, it only changes when TxFlow lists something */
function txflowMeta() {
  return cached('txflow:meta', 3_600_000, async () => {
    const res = await txflowPost({ type: 'perpMeta', includeDelisted: false }, 20000)
    const universe = res?.data?.universe || []
    const map = new Map()
    for (const u of universe) {
      if (u?.haltTrading || u?.delisted) continue
      const index = Number(u?.index)
      if (!Number.isFinite(index)) continue
      map.set(index, { index, base: u?.baseCurrency, name: u?.name, maxLeverage: num(u?.maxLeverage) })
    }
    if (!map.size) throw new Error('txflow perpMeta returned no tradable instruments')
    return map
  })
}

/** one WebSocket frame carries the mark, funding and open interest of all 242 markets */
function txflowCtxSnapshot(timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    let ws = null
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        ws?.close()
      } catch {
        /* already closed */
      }
      fn(value)
    }
    const timer = setTimeout(() => finish(reject, new Error('txflow websocket timed out')), timeoutMs)
    try {
      ws = new WebSocket(TXFLOW_WS)
    } catch (err) {
      return finish(reject, err)
    }
    ws.onopen = () =>
      ws.send(JSON.stringify({ method: 'subscribe', type: 'allAssetCtxs', subscription: { type: 'allAssetCtxs' } }))
    ws.onerror = () => finish(reject, new Error('txflow websocket error'))
    ws.onclose = () => finish(reject, new Error('txflow websocket closed before the snapshot arrived'))
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data))
        const ctxs = msg?.data?.ctxs
        if (!Array.isArray(ctxs) || !ctxs.length) return
        const map = new Map()
        for (const row of ctxs) if (row?.coin !== undefined) map.set(String(row.coin), row.ctx || {})
        finish(resolve, map)
      } catch {
        /* a frame we cannot read is not the frame we want */
      }
    }
  })
}

/**
 * 24h notional per instrument. The WebSocket frame does not carry volume and the
 * REST call is per instrument, so reading all 241 of them costs ~30 seconds on a
 * cold cache — far more than a sweep can wait. It is therefore filled in the
 * background, exactly like the venue funding history: the first sweep after a
 * restart reports price, funding and open interest (all of which arrive in one
 * frame) and the next sweep has the volume as well.
 */
let txflowTickersWarming = false

async function fetchTxflowTickers(ids) {
  /**
   * Paced, not bursty: this host answers 429 to a burst of 20 (measured — 10 of
   * 20 succeed) and 200 to a paced sequence. Three at a time with a retry on the
   * throttle keeps the whole board coming, and it runs in the background anyway.
   */
  const rows = await mapLimit(ids, 3, async (id) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await txflowPost({ type: 'marketTicker', instrumentId: id }, 12000)
        return res?.data || null
      } catch (err) {
        const msg = String(err?.message || '')
        const retryable = /429|403|50\d|timeout|fetch failed|ECONNRESET/i.test(msg)
        if (!retryable || attempt === 2) return null
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)))
      }
    }
    return null
  })
  const map = new Map()
  for (const r of rows) if (r && Number.isFinite(Number(r.instrumentId))) map.set(Number(r.instrumentId), r)
  if (!map.size) throw new Error('txflow marketTicker returned nothing')
  return map
}

let txflowLastTickers = null

/**
 * 24h volume lives on the venue's `marketTicker` call, which is one request per
 * instrument. The read is paced and retried, then cached for a quarter of an
 * hour; while it is in flight the caller waits a bounded moment for it, because
 * returning null straight away is what left every TxFlow row with vol24h=null.
 * A failed refresh keeps the previous map — a stale 24h volume is still a real
 * measurement, and null is not.
 */
async function txflowTickers(ids, waitMs = 12_000) {
  const hit = peekCache('txflow:tickers')
  if (hit) return hit
  let warm = null
  if (!txflowTickersWarming) {
    txflowTickersWarming = true
    warm = fetchTxflowTickers(ids)
      .then((value) => {
        txflowLastTickers = value
        storeCache('txflow:tickers', value, 900_000)
        return value
      })
      .catch((err) => {
        console.warn(`[feeds] txflow 24h volume unavailable: ${err.message}`)
        return null
      })
      .finally(() => {
        txflowTickersWarming = false
      })
  }
  if (warm && waitMs > 0) {
    const raced = await Promise.race([warm, new Promise((r) => setTimeout(() => r('__timeout__'), waitMs))])
    if (raced && raced !== '__timeout__') return raced
  }
  const cached = peekCache('txflow:tickers')
  return cached || txflowLastTickers || null
}

async function txflowCtxSnapshotRetry() {
  try {
    return await txflowCtxSnapshot(8000)
  } catch {
    await new Promise((r) => setTimeout(r, 250))
    return txflowCtxSnapshot(8000)
  }
}

async function fetchTxflow() {
  // Run perpMeta and the WebSocket allAssetCtxs snapshot in parallel (~1.5s total)
  // so TxFlow never misses the sweep window. On Vercel, skip firing 238 serial
  // marketTicker REST calls during the feed fetch so rpc.txflow.com stays clear.
  const [meta, ctxs] = await Promise.all([
    txflowMeta(),
    txflowCtxSnapshotRetry().catch(() => null),
  ])
  const tickers = process.env.VERCEL
    ? peekCache('txflow:tickers') || txflowLastTickers || null
    : await txflowTickers([...meta.keys()], 0)
  if (!ctxs && !tickers) throw new Error('txflow: neither the WebSocket snapshot nor the ticker API answered')
  const out = []
  for (const [index, info] of meta) {
    const ctx = ctxs?.get(String(index)) || null
    const tick = tickers?.get(index) || null
    const base = baseFromSymbol(info.base || info.name)
    if (!base) continue
    const mark = num(ctx?.markPx) ?? num(tick?.markPx) ?? num(tick?.lastPrice)
    // percent → rate
    const ratePct = num(ctx?.funding) ?? num(tick?.fundingRate)
    const intervalMs = num(tick?.settlementIntervalMs)
    const intervalHours = intervalMs && intervalMs > 0 ? intervalMs / 3_600_000 : 1
    const oiAmount = num(ctx?.openInterest) ?? num(tick?.openInterest)
    const prevDay = num(tick?.prevDayPx)
    out.push(
      market('txflow', base, mark, {
        symbol: info.name || base,
        marketId: index,
        coin: String(index),
        oracle: num(ctx?.oraclePx) ?? num(tick?.oraclePx),
        mid: num(ctx?.midPx),
        fundingRate: ratePct === null ? null : ratePct / 100,
        intervalHours,
        nextFundingAt: num(ctx?.nextFundingTime) ?? num(tick?.nextFundingTime),
        oiAmount,
        vol24h: num(tick?.dayNtlVlm),
        pxChange24h:
          num(tick?.change24hPct) ?? (prevDay && mark ? ((mark - prevDay) / prevDay) * 100 : null),
        maxLeverage: info.maxLeverage,
        status: 'active',
      })
    )
  }
  if (!out.length) throw new Error('txflow produced no markets')
  return out
}

/**
 * HertzFlow — a GMX-v2 style oracle pool on **BNB Chain** (chainId 56), not
 * Solana. The oracle aggregator lists every collateral and FX token the protocol
 * knows about, which is why this venue used to report 66 "markets" of prices
 * only; the real perp markets come from the venue's statistics API, and funding,
 * borrow and open interest are read on-chain through the venue's own SDK.
 *
 * GMX v2 funding is side-specific: the larger side pays, the smaller side
 * receives pro rata, and each side also owes its own borrow. Both sides are
 * published, so a leg is priced on the side it is actually on.
 */
const HTZ_STATS = 'https://data-statistics-query.mainnet.htzfl.link/api/v1'
const HTZ_ORACLE = 'https://oracle-aggregator.mainnet.htzfl.link/api/v1'
const HTZ_SCALE = 1e30
/**
 * Open interest comes back from the SDK at a different scale than the stats
 * API's USD figures: `longInterestUsd + shortInterestUsd` is 1e27-scaled (BTC's
 * raw sum 3.9208e34 is $39.2M, and the venue's own maxOpenInterestLong of 1e37
 * reads as a $10B cap). Dividing it by the volume's 1e30 left every market
 * 1000x too small — BTC showed $39,209.79 instead of $39.2M.
 */
const HTZ_OI_SCALE = 1e27
const HTZ_RPC = process.env.HTZ_RPC || 'https://bsc-rpc.publicnode.com'

/** 1e30-scaled bigint → number, keeping 15 significant digits of precision */
function htzScaled(raw, scale = HTZ_SCALE) {
  if (raw === null || raw === undefined) return null
  try {
    const big = BigInt(String(raw).split('.')[0])
    // keep 15 significant digits, then scale: a 1e30-scaled value is 35 digits
    // and would lose precision if it went through Number() in one step
    return (Number(big / 1_000_000_000_000_000n) * 1e15) / scale
  } catch {
    const n = num(raw)
    return n === null ? null : n / scale
  }
}

/** the four live perp markets (crypto + commodities; credit and paused ones excluded) */
function htzMarkets() {
  return cached('htz:markets', 10 * 60 * 1000, async () => {
    const res = await jsonRetry(`${HTZ_STATS}/bsc/markets`, 3, 20000)
    const rows = res?.data?.markets || []
    const live = rows.filter(
      (m) =>
        m?.is_view === true &&
        m?.is_market_pausing === false &&
        String(m?.category || '').toLowerCase() !== 'credit'
    )
    if (!live.length) throw new Error('hertzflow reported no live markets')
    return live
  })
}

/** on-chain values per market token: open interest, funding factor, borrow factors */
function htzValues() {
  return cached('htz:values', 90_000, async () => {
    // Yield briefly before synchronously requiring @hertzflow/sdk-v2 (ethers)
    // so cold-start HTTP responses (e.g. KV restore) flush before CPU-heavy require().
    await new Promise((r) => setTimeout(r, process.env.VERCEL ? 250 : 20))
    const { HertzFlowSDK } = require('@hertzflow/sdk-v2')
    const sdk = new HertzFlowSDK({
      chainId: 56,
      rpcUrl: HTZ_RPC,
      oracleUrl: 'https://oracle-aggregator.mainnet.htzfl.link/api',
    })
    const markets = await sdk.markets.getMarkets()
    const { tokensData } = await sdk.tokens.getTokensData()
    const { pricesData } = await sdk.tokens.getTokenRecentPrices()
    const values = await sdk.markets.getMarketsValues({ markets, prices: pricesData, tokensData })
    const configs = await sdk.markets.getMarketsConfigs(markets)
    const { marketsInfoData } = sdk.markets.mergeMarketsInfo({
      markets,
      tokensData,
      marketsConfigs: configs,
      marketsValues: values,
    })
    const out = new Map()
    for (const info of Object.values(marketsInfoData || {})) {
      const addr = String(info?.marketTokenAddress || '').toLowerCase()
      if (addr) out.set(addr, info)
    }
    if (!out.size) throw new Error('hertzflow on-chain values empty')
    return out
  })
}

async function fetchHertzflow() {
  const [live, prices, oracle, values] = await Promise.all([
    htzMarkets(),
    json(`${HTZ_STATS}/bsc/prices/24h`, {}, 20000).catch(() => null),
    json(`${HTZ_ORACLE}/latestPrice?get_all=true`, {}, 15000).catch(() => null),
    htzValues().catch((err) => {
      console.warn(`[feeds] hertzflow on-chain values unavailable: ${err.message}`)
      return null
    }),
  ])
  // 24h rows are per market address — one symbol can have several markets
  const volByAddr = new Map()
  for (const p of prices?.data?.prices || []) {
    const addr = String(p?.market_address || '').toLowerCase()
    if (!addr) continue
    // volume_24h is USD scaled by 1e30
    const usd = htzScaled(p?.volume_24h)
    if (usd !== null) volByAddr.set(addr, usd)
  }
  const markBySymbol = new Map()
  for (const p of oracle?.data?.prices || []) {
    const sym = String(p?.symbol || '').toUpperCase()
    const px = num(p?.price)
    if (sym && px !== null) markBySymbol.set(sym, px)
  }
  const out = []
  for (const m of live) {
    const symbol = String(m?.symbol || '')
    const base = baseFromSymbol(symbol)
    if (!base) continue
    const addr = String(m?.market_address || '').toLowerCase()
    const info = values?.get(addr) || null
    const mark = markBySymbol.get(symbol.toUpperCase()) ?? num(info?.indexPrice)
    const longOi = htzScaled(info?.longInterestUsd, HTZ_OI_SCALE)
    const shortOi = htzScaled(info?.shortInterestUsd, HTZ_OI_SCALE)
    const ffs = htzScaled(info?.fundingFactorPerSecond)
    const borrowLong = htzScaled(info?.borrowingFactorPerSecondForLongs)
    const borrowShort = htzScaled(info?.borrowingFactorPerSecondForShorts)
    const longsPay = !!info?.longsPayShorts
    // continuous accrual, quoted hourly like the venue's own "1h Net Rate"
    const perHour = ffs === null ? null : ffs * 3600
    const ratio = longOi && shortOi ? longOi / shortOi : null
    let longRate = null
    let shortRate = null
    if (perHour !== null) {
      if (longsPay) {
        longRate = perHour
        shortRate = ratio ? -perHour * ratio : -perHour
      } else {
        shortRate = perHour
        longRate = ratio ? -perHour / ratio : -perHour
      }
    }
    const borrowLongPerHour = borrowLong === null ? null : borrowLong * 3600
    const borrowShortPerHour = borrowShort === null ? null : borrowShort * 3600
    out.push(
      market('hertzflow', base, mark, {
        symbol,
        marketId: addr,
        oracle: num(info?.indexPrice),
        // the board's single funding number is the long side's, pay-positive
        fundingRate: longRate,
        intervalHours: 1,
        oiUsd: longOi !== null && shortOi !== null ? longOi + shortOi : null,
        vol24h: volByAddr.get(addr) ?? null,
        maxLeverage: num(m?.max_leverage_normal),
        status: info ? 'pool' : 'price only',
        // oracle-priced pool: no L2 book exists to read
        bookSource: 'pool',
        fundingLongRate: longRate,
        fundingShortRate: shortRate,
        borrowLongPerHour,
        borrowShortPerHour,
        // receive-positive per side, ready for the engine's leg maths
        sideRate:
          longRate === null || shortRate === null ? null : { long: -longRate, short: -shortRate },
        sideBorrow:
          borrowLongPerHour === null && borrowShortPerHour === null
            ? null
            : { long: borrowLongPerHour || 0, short: borrowShortPerHour || 0 },
      })
    )
  }
  if (!out.length) throw new Error('hertzflow produced no markets')
  return out
}

/* ------------------------------------------------------- new venue fetches */

// RiseX — public REST market list with hourly + 8h funding and full book stats.
async function fetchRisex() {
  const res = await jsonRetry('https://api.rise.trade/v1/markets', 3, 25000)
  const rows = res?.data?.markets || []
  const out = []
  for (const r of rows) {
    if (r?.active === false) continue
    const base = baseFromSymbol(r?.display_name || r?.base_asset_symbol || r?.underlying)
    if (!base) continue
    const mark = num(r?.mark_price) ?? num(r?.last_price)
    const oiAmount = num(r?.open_interest)
    out.push(
      market('risex', base, mark, {
        symbol: r?.display_name || r?.base_asset_symbol,
        marketId: r?.market_id,
        oracle: r?.index_price,
        mid: r?.last_price,
        fundingRate: r?.current_funding_rate,
        // funding_interval is published in nanoseconds (3.6e12 = 1h). Derived,
        // not assumed — cross-checked against funding_rate_8h = 8x the hourly rate.
        intervalHours: num(r?.funding_interval) ? Math.round((num(r.funding_interval) / 3.6e12) * 100) / 100 : 1,
        nextFundingAt: r?.next_funding_time ? Number(r.next_funding_time) / 1e9 : null,
        oiAmount,
        vol24h: r?.quote_volume_24h,
        pxChange24h: r?.change_24h && r?.last_price ? (num(r.change_24h) / (num(r.last_price) - num(r.change_24h))) * 100 : null,
        maxLeverage: r?.config?.max_leverage,
        status: r?.category,
      })
    )
  }
  return out
}

// GRVT — instruments (list + per-market funding interval) then one ticker each.
async function grvtPostRaw(url, body, timeoutMs = 8000, attempts = 3) {
  let lastErr
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': 'PerpSurf/1.0',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`)
      return await res.json()
    } catch (err) {
      lastErr = err
      const msg = String(err?.message || '')
      const transient =
        /ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|closed|aborted|timeout|fetch failed|429|500|502|503|504/i.test(msg)
      if (!transient) break
      await new Promise((r) => setTimeout(r, 250 * Math.pow(2, i)))
    }
  }
  throw lastErr
}

async function fetchGrvt() {
  const listRes = await cached('grvt:instruments', 10 * 60 * 1000, () =>
    grvtPostRaw('https://market-data.grvt.io/full/v1/all_instruments', { instrument_type: 'PERPETUAL' }, 15000, 3)
  )
  const instruments = (listRes?.result || []).filter((i) => String(i?.status).toUpperCase() === 'ACTIVE')
  if (!instruments.length) throw new Error('grvt instruments empty')
  // 184 instruments, one ticker each. Bypass the serial host pacer so bounded
  // concurrency (14) lands the whole GRVT board in ~5–6s instead of ~45s.
  const tick = async (i) => {
    const res = await grvtPostRaw('https://market-data.grvt.io/full/v1/ticker', { instrument: i.instrument }, 7000, 3)
    return { i, t: res?.result }
  }
  let tickers = await mapLimit(instruments, 14, async (i) => {
    try {
      return await tick(i)
    } catch {
      return { i, t: null }
    }
  })
  const missed = tickers.filter((r) => !r?.t)
  if (missed.length) {
    await new Promise((r) => setTimeout(r, 350))
    const retried = await mapLimit(missed, 6, async (row) => {
      try {
        return await tick(row.i)
      } catch {
        return row
      }
    })
    const byInstrument = new Map(retried.map((r) => [r?.i?.instrument, r]))
    tickers = tickers.map((r) => byInstrument.get(r?.i?.instrument) || r)
    console.log(
      `[feeds] grvt: ${missed.length} ticker${missed.length === 1 ? '' : 's'} failed the first pass, ` +
        `${tickers.filter((r) => !r?.t).length} still missing after the retry`
    )
  }
  const out = []
  for (const row of tickers) {
    if (!row?.t) continue
    const { i, t } = row
    const base = baseFromSymbol(i?.base || i?.instrument)
    if (!base) continue
    const mark = num(t?.mark_price) ?? num(t?.last_price)
    const oiAmount = num(t?.open_interest)
    const interval = num(i?.funding_interval_hours) || 8
    // GRVT publishes funding as a percentage over the interval (0.01 = 0.01%)
    const ratePct = num(t?.funding_rate_8h_curr)
    const vol = [num(t?.buy_volume_24h_q), num(t?.sell_volume_24h_q)].filter((v) => v !== null)
    out.push(
      market('grvt', base, mark, {
        symbol: i?.instrument,
        oracle: t?.index_price,
        mid: t?.mid_price,
        fundingRate: ratePct === null ? null : ratePct / 100,
        intervalHours: interval,
        nextFundingAt: t?.next_funding_time ? Number(t.next_funding_time) / 1e9 : null,
        oiAmount,
        vol24h: vol.length ? vol.reduce((a, b) => a + b, 0) : null,
        pxChange24h: t?.open_price && mark ? ((mark - num(t.open_price)) / num(t.open_price)) * 100 : null,
        status: t?.status || i?.status,
      })
    )
  }
  return out
}

// Jupiter Perps — mint-scoped stats plus the pool borrow rates that drive funding.
const JUPITER_MINTS = [
  { mint: 'So11111111111111111111111111111111111111112', base: 'SOL', symbol: 'SOL-PERP' },
  { mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', base: 'BTC', symbol: 'BTC-PERP' },
  { mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', base: 'ETH', symbol: 'ETH-PERP' },
]

async function fetchJupiter() {
  const rows = await mapLimit(JUPITER_MINTS, 3, async (m) => {
    const [stats, pool] = await Promise.all([
      jsonRetry(`https://perps-api.jup.ag/v1/market-stats?mint=${m.mint}`, 3, 12000),
      jsonRetry(`https://perps-api.jup.ag/v1/pool-info?mint=${m.mint}`, 2, 12000).catch(() => null),
    ])
    return { m, stats, pool }
  })
  const out = []
  for (const row of rows) {
    if (!row?.stats) continue
    const { m, stats, pool } = row
    // Jupiter charges the hourly borrow rate on each side; longs pay the long rate,
    // shorts pay the short rate, so the long rate is the venue's funding rate.
    const borrowPct = num(pool?.longBorrowRatePercent)
    out.push(
      market('jupiter', m.base, stats?.price, {
        symbol: m.symbol,
        fundingRate: borrowPct === null ? null : borrowPct / 100,
        intervalHours: 1,
        vol24h: stats?.volume,
        pxChange24h: stats?.priceChange24H,
        status: 'borrow-rate funding',
      })
    )
  }
  return out
}

// trade.xyz — a Hyperliquid HIP-3 dex: same info API, xyz:-prefixed coins.
async function fetchTradeXyz() {
  return fetchHyperliquid('xyz', 'tradexyz')
}

// Ondo Perps — contracts endpoint carries funding, OI, volume and fees.
async function fetchOndo() {
  const res = await jsonRetry('https://api.ondoperps.xyz/v1/perps/contracts', 3, 25000)
  const rows = res?.result || []
  const out = []
  for (const r of rows) {
    if (r?.disabled === true || r?.isClosed === true) continue
    const base = baseFromSymbol(r?.baseCurrency || r?.market)
    if (!base) continue
    const mark = num(r?.lastPrice) ?? num(r?.indexPrice)
    const oiAmount = num(r?.openInterest)
    out.push(
      market('ondo', base, mark, {
        symbol: r?.market || r?.displayName,
        oracle: r?.indexPrice,
        fundingRate: r?.fundingRate,
        intervalHours: 1, // nextFundingRateTimestamp is always the next top of hour
        nextFundingAt: r?.nextFundingRateTimestamp ? Math.floor(new Date(r.nextFundingRateTimestamp).getTime() / 1000) : null,
        oiAmount,
        oiUsd: r?.openInterestUsd,
        vol24h: r?.usdVolume ?? r?.quoteVolume,
        pxChange24h: r?.priceChangePercent,
        takerFee: r?.takerFee,
        makerFee: r?.makerFee,
        status: r?.productType,
      })
    )
  }
  return out
}

// n1 — live market snapshots joined to the market-id → symbol map.
async function fetchN1() {
  const [info, live] = await Promise.all([
    cached('n1:info', 10 * 60 * 1000, () => jsonRetry('https://zo-mainnet.n1.xyz/info', 3, 15000)),
    jsonRetry('https://zo-mainnet.n1.xyz/markets/live', 3, 15000),
  ])
  const symbols = {}
  for (const m of info?.markets || []) symbols[m.marketId] = m.symbol
  const out = []
  for (const m of live?.markets || []) {
    const symbol = symbols[m.marketId]
    if (!symbol) continue
    const base = baseFromSymbol(symbol)
    if (!base) continue
    const perp = m?.perpetuals || {}
    const mark = num(perp.markPrice)
    const oiAmount = num(perp.openInterest)
    out.push(
      market('n1', base, mark, {
        symbol,
        // the order book is addressed by market id, so the row has to carry it
        marketId: m?.marketId != null ? String(m.marketId) : null,
        oracle: m?.indexPrice,
        mid: m?.clob?.bestBidPrice != null && m?.clob?.bestAskPrice != null ? (num(m.clob.bestBidPrice) + num(m.clob.bestAskPrice)) / 2 : null,
        fundingRate: perp.projectedFundingRate,
        intervalHours: 1, // nextFundingTime is always the next top of hour
        nextFundingAt: perp.nextFundingTime ? Math.floor(new Date(perp.nextFundingTime).getTime() / 1000) : null,
        oiAmount,
        vol24h: m?.historical?.volumeQuote24h,
        pxChange24h:
          m?.historical?.close24h && m?.historical?.open24h
            ? ((num(m.historical.close24h) - num(m.historical.open24h)) / num(m.historical.open24h)) * 100
            : null,
      })
    )
  }
  return out
}

/**
 * Direct venue funding history for the venues that publish it. Used to give the
 * engine a real differential series (and the UI a real sparkline) for pairs whose
 * venues are not covered by the warehouse history.
 */
const HISTORY_LIMITS = { main: 44, io: 24, tradexyz: 24, aster: 44, grvt: 30 }

async function fetchVenueHistory() {
  const out = {}
  for (const [id, limit] of Object.entries(HISTORY_LIMITS)) {
    const feed = await venueFeed(id)
    if (!feed?.ok) continue
    const markets = [...(feed.markets || [])]
      .sort((a, b) => (b.vol24h || 0) - (a.vol24h || 0))
      .slice(0, limit)
    const rows = await mapLimit(markets, 6, async (m) => {
      try {
        if (id === 'aster') {
          // 8-hourly settlements — normalised to an hourly rate for the engine
          const data = await json(
            `https://fapi.asterdex.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(m.symbol || `${m.base}USDT`)}&limit=48`,
            {},
            10000
          )
          // settlements are 8-hourly; each one sets the rate for the 8 hours it
          // covers, so the series is expanded to hourly points for alignment
          const pts = []
          for (const d of data || []) {
            const t0 = Math.floor(Number(d.fundingTime) / 1000)
            const rate = Number(d.fundingRate) / 8
            if (!isFinite(t0) || !isFinite(rate)) continue
            for (let h = 0; h < 8; h++) pts.push({ t: t0 + h * 3600, f: rate })
          }
          return pts.length > 4 ? [m.key, pts] : null
        }
        if (id === 'grvt') {
          // GRVT settles every 4h or 8h and reports the rate as a percentage
          const res = await postJson('https://market-data.grvt.io/full/v1/funding', { instrument: m.symbol, limit: 12 }, 10000)
          const interval = Math.max(1, Math.round(Number(m.intervalHours) || 8))
          const pts = []
          for (const d of res?.result || []) {
            const t0 = Math.floor(Number(d.funding_time) / 1e9)
            const rate = Number(d.funding_rate) / 100 / interval
            if (!isFinite(t0) || !isFinite(rate)) continue
            for (let h = 0; h < interval; h++) pts.push({ t: t0 + h * 3600, f: rate })
          }
          return pts.length > 4 ? [m.key, pts] : null
        }
        const data = await postJson(
          'https://api.hyperliquid.xyz/info',
          { type: 'fundingHistory', coin: m.symbol, startTime: Date.now() - 3 * 24 * 3600 * 1000 },
          12000
        )
        const pts = (data || [])
          .map((d) => ({ t: Math.floor(Number(d.time) / 1000), f: Number(d.fundingRate) }))
          .filter((p) => isFinite(p.t) && isFinite(p.f))
        return pts.length > 4 ? [m.key, pts] : null
      } catch {
        return null
      }
    })
    for (const r of rows) if (r) out[r[0]] = r[1]
  }
  return out
}

const FETCHERS = {
  main: () => fetchHyperliquid(null),
  io: () => fetchHyperliquid('io'),
  qfx: fetchQfex,
  arcus: fetchArcus,
  bulk: fetchBulk,
  lighter: fetchLighter,
  aster: fetchAster,
  txflow: fetchTxflow,
  variational: fetchVariational,
  pacifica: fetchPacifica,
  popdex: fetchPopdex,
  hertzflow: fetchHertzflow,
  risex: fetchRisex,
  grvt: fetchGrvt,
  jupiter: fetchJupiter,
  tradexyz: fetchTradeXyz,
  ondo: fetchOndo,
  n1: fetchN1,
}

const TTL_MS = {
  main: 15_000,
  io: 20_000,
  arcus: 20_000,
  bulk: 25_000,
  lighter: 20_000,
  aster: 25_000,
  txflow: 20_000,
  variational: 30_000,
  pacifica: 20_000,
  popdex: 25_000,
  qfx: 60_000,
  hertzflow: 60_000,
  risex: 25_000,
  grvt: 90_000, // one ticker request per instrument — cached longer on purpose
  jupiter: 60_000,
  tradexyz: 25_000,
  ondo: 45_000,
  n1: 25_000,
}

const lastGood = new Map()

async function venueFeed(id) {
  const fetcher = FETCHERS[id]
  if (!fetcher) {
    return { id, ok: false, markets: [], error: 'no public feed wired', fetchedAt: Math.floor(Date.now() / 1000) }
  }
  const hit = store.get(`feed:${id}`)
  const ttl = TTL_MS[id] || 25_000
  if (hit && Date.now() - hit.at < ttl) return hit.value

  if (inflight.has(`feed:${id}`)) return inflight.get(`feed:${id}`)
  // One venue (GRVT) answers a full instrument sweep in ~30s. A sweep must never
  // be held hostage by its slowest venue: after this long we answer with what we
  // have and let the fetch finish in the background for the next sweep.
  // GRVT answers in ~20s when its lane is clear: wait for it once, then let the
  // cache carry the venue for the next sweep
  const deadline = Date.now() + (SLOW_VENUE_WAIT_MS[id] || VENUE_WAIT_MS)
  const promise = (async () => {
    const started = Date.now()
    try {
      const markets = await fetcher()
      if (!markets.length) throw new Error('feed returned no markets')
      const value = {
        id,
        ok: true,
        markets,
        count: markets.length,
        ms: Date.now() - started,
        fetchedAt: Math.floor(Date.now() / 1000),
      }
      store.set(`feed:${id}`, { at: Date.now(), value })
      lastGood.set(id, value)
      return value
    } catch (err) {
      console.warn(`[feeds] ${id} unavailable: ${err.message}`)
      const previous = lastGood.get(id)
      // serve the last good snapshot (flagged stale) instead of dropping the venue
      const value = previous
        ? { ...previous, stale: true, error: err.message, ms: Date.now() - started }
        : { id, ok: false, markets: [], error: err.message, ms: Date.now() - started, fetchedAt: Math.floor(Date.now() / 1000) }
      // a failure is only trusted briefly, so the next sweep retries quickly
      store.set(`feed:${id}`, { at: Date.now() - (ttl - (previous ? 5000 : 2000)), value })
      return value
    } finally {
      inflight.delete(`feed:${id}`)
    }
  })()
  inflight.set(`feed:${id}`, promise)
  const ready = await Promise.race([
    promise.then(() => true),
    new Promise((r) => setTimeout(() => r(false), Math.max(0, deadline - Date.now()))),
  ])
  if (ready) return promise
  // not ready yet — keep the venue on the board with its last good data (or an
  // empty, explicitly pending feed) and let the fetch land for the next sweep
  const previous = lastGood.get(id) || (hit && hit.value) || null
  if (previous) return { ...previous, stale: true, pending: true }
  return {
    id,
    ok: false,
    markets: [],
    pending: true,
    error: 'still loading',
    fetchedAt: Math.floor(Date.now() / 1000),
  }
}

function feedMeta(r) {
  return {
    ok: !!(r && r.ok),
    stale: !!(r && r.stale),
    pending: !!(r && r.pending),
    count: Array.isArray(r?.markets) ? r.markets.length : 0,
    error: r?.error || null,
    fetchedAt: r?.fetchedAt || null,
    ms: r?.ms || null,
  }
}

/** start every venue fetch without waiting — the first sweep then hits a warm cache */
function prefetchAll() {
  for (const id of Object.keys(FETCHERS)) venueFeed(id).catch(() => {})
}

/** restore last-good market lists so a restart paints every venue immediately */
function seedLastGood(markets) {
  if (!Array.isArray(markets) || !markets.length) return
  const byDex = {}
  for (const m of markets) {
    const id = (m && (m.dex || m.venue)) || null
    if (!id || !FETCHERS[id]) continue
    const normalized = m.venue ? m : { ...m, venue: id }
    ;(byDex[id] ||= []).push(normalized)
  }
  for (const [id, list] of Object.entries(byDex)) {
    if (!list.length || lastGood.has(id)) continue
    const value = {
      id,
      ok: true,
      markets: list,
      count: list.length,
      stale: true,
      pending: true,
      fetchedAt: Math.floor(Date.now() / 1000),
      ms: 0,
    }
    lastGood.set(id, value)
    // mark immediately due for live refresh while keeping lastGood as fallback
    store.set(`feed:${id}`, { at: 0, value })
  }
}

function lastGoodCount() {
  return lastGood.size
}

/** whatever this isolate already has, for a first-paint universe */
function peekAllFeeds() {
  const byVenue = {}
  const markets = []
  for (const id of Object.keys(FETCHERS)) {
    const hit = store.get(`feed:${id}`)
    const r = (hit && hit.value) || lastGood.get(id) || null
    byVenue[id] = r
      ? feedMeta(r)
      : { ok: false, stale: false, pending: true, count: 0, error: 'still loading', fetchedAt: null, ms: null }
    if (r && Array.isArray(r.markets) && r.markets.length) markets.push(...r.markets)
  }
  return { byVenue, markets, fetchedAt: Math.floor(Date.now() / 1000) }
}

async function allVenues(ids) {
  const list = ids || Object.keys(FETCHERS)
  const results = await Promise.all(list.map((id) => venueFeed(id)))
  const byVenue = {}
  const markets = []
  for (const r of results) {
    byVenue[r.id] = feedMeta(r)
    if (Array.isArray(r.markets) && r.markets.length) markets.push(...r.markets)
  }
  return { byVenue, markets, fetchedAt: Math.floor(Date.now() / 1000) }
}

/**
 * Kick off the per-instrument reads that are too slow to sit inside a sweep:
 * TxFlow's 24h volume (one call per instrument) and Aster's open interest (one
 * call per market). Both fill their caches in the background, so a sweep that
 * starts a moment later finds them ready.
 */
function warmPerInstrument() {
  txflowMeta()
    .then((meta) => txflowTickers([...meta.keys()]))
    .catch((err) => console.warn(`[feeds] txflow warm-up skipped: ${err.message}`))
  // Aster's list has to be fetched before its open interest can be read, and the
  // venue fetch does exactly that — it applies whatever is already cached and
  // schedules the rest, so calling it here warms the cache for the next sweep.
  venueFeed('aster').catch(() => {})
}

module.exports = {
  warmPerInstrument,
  prefetchAll,
  peekAllFeeds,
  seedLastGood,
  lastGoodCount,
  bookKey,
  peekBook,
  allVenues,
  bookDepth,
  BOOK_VENUES,
  POOL_VENUES,
  mapLimit,
  /**
   * Funding history changes slowly and costs ~30s of upstream reads, so a cold
   * call answers immediately with what we have and fills the cache in the
   * background. The UI says "no history yet" for one sweep instead of making
   * the whole board wait — the next sweep has it.
   */
  venueHistory: () => {
    const hit = peekCache('venueHistory')
    if (hit) return Promise.resolve(hit)
    if (!venueHistoryWarming) {
      venueHistoryWarming = true
      fetchVenueHistory()
        .then((value) => {
          storeCache('venueHistory', value, 10 * 60 * 1000)
        })
        .catch(() => {})
        .finally(() => {
          venueHistoryWarming = false
        })
    }
    return Promise.resolve({})
  },
  venueFeed,
  baseFromSymbol,
  fundingForms,
  DEFAULT_INTERVAL,
  DEFAULT_TAKER,
  FETCHERS,
}
