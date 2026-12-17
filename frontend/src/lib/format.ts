// PerpSurf formatting + palette tokens.

export const C = {
  // surface system: near-black base, elevated cards one step lighter
  bg: '#0B0E13',
  base: '#0B0E13',
  panel: '#121A24',
  panelHi: '#16202C',
  charcoal: '#0d0f12',
  cyan: '#c2f4ff',
  purple: '#c6c0ff',
  green: '#b1ffc2',
  white: '#ffffff',
  // trader semantics — soft cyan-green when funding is paid to you, soft coral
  // when you pay it. Kept deliberately desaturated so dense tables stay calm.
  pos: '#3FDFB4',
  neg: '#FF7C8F',
  posBright: '#00E5B0',
  negBright: '#FF5A7A',
  neutral: 'rgba(255,255,255,0.45)',
  warn: '#E8C48A',
  border: '#1E2D3D',
  borderSoft: 'rgba(30,45,61,0.75)',
  zebraA: '#0F1620',
  zebraB: '#131C26',
  rowHover: 'rgba(194,244,255,0.07)',
}

/**
 * Colour for any number that means money in / money out, expressed from the
 * trader's side: pass the amount you RECEIVE. Positive → bright cyan-green,
 * negative → soft red, flat → muted gray.
 */
export function fundingTone(receive: number | null | undefined): string {
  if (receive === null || receive === undefined || !isFinite(receive) || Math.abs(receive) < 1e-9) return C.neutral
  return receive > 0 ? C.pos : C.neg
}

/** same rule for carry / net-APR figures, which are already money-in numbers */
export function carryTone(v: number | null | undefined): string {
  return fundingTone(v)
}

/**
 * Heatmap fill for the net-APR column — the stronger the carry, the louder the
 * cell, so the best opportunities jump out of a dense table.
 */
export function heat(v: number | null | undefined, max: number, opts: { positive?: boolean } = {}) {
  const positive = opts.positive !== false
  const value = v ?? 0
  const ceiling = Math.max(Math.abs(max) || 1, 1e-6)
  const ratio = Math.min(1, Math.abs(value) / ceiling)
  const strong = value >= 0 ? positive : !positive
  const rgb = strong ? '63,223,180' : '255,124,143'
  const alpha = 0.045 + 0.26 * ratio
  return {
    background: `linear-gradient(90deg, rgba(${rgb},0) 0%, rgba(${rgb},${alpha.toFixed(3)}) 100%)`,
    borderRight: `2px solid rgba(${rgb},${(0.18 + 0.5 * ratio).toFixed(3)})`,
  }
}

export const DEX_COLORS: Record<string, string> = {
  main: '#c2f4ff',
  qfx: '#c6c0ff',
  arcus: '#b1ffc2',
  bulk: '#ffd9a0',
  lighter: '#a0d8ff',
  aster: '#f5b8ff',
  io: '#b1ffc2',
  txflow: '#ffe08a',
  variational: '#9ff0e0',
  pacifica: '#ffb3c1',
  risex: '#c9ff8a',
  hertzflow: '#ffc7a0',
  popdex: '#d0ffe0',
  grvt: '#8fe3ff',
  jupiter: '#b8ffd0',
  tradexyz: '#d8c8ff',
  ondo: '#ffe9a8',
  n1: '#a8ffef',
}

export function dexColor(dex?: string) {
  if (!dex) return C.cyan
  return DEX_COLORS[dex] || C.purple
}

const nf = (min: number, max: number) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max })

export function usd(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  const abs = Math.abs(v)
  if (abs >= 1e9) return `$${nf(2, 2).format(v / 1e9)}B`
  if (abs >= 1e6) return `$${nf(2, 2).format(v / 1e6)}M`
  if (abs >= 1e3) return `$${nf(1, 1).format(v / 1e3)}K`
  return `$${nf(digits, digits).format(v)}`
}

export function usdExact(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  return `$${nf(digits, digits).format(v)}`
}

export function pct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  return `${v.toFixed(digits)}%`
}

/** rates arrive as decimals (0.1095 = 10.95%) */
export function apr(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  return `${(v * 100).toFixed(digits)}%`
}

export function signedApr(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  const p = v * 100
  return `${p >= 0 ? '+' : ''}${p.toFixed(digits)}%`
}

export function bps(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  return `${v.toFixed(digits)} bps`
}

export function num(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  return nf(digits, digits).format(v)
}

export function compact(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  const abs = Math.abs(v)
  if (abs >= 1e9) return `${(v / 1e9).toFixed(digits)}B`
  if (abs >= 1e6) return `${(v / 1e6).toFixed(digits)}M`
  if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return v.toFixed(0)
}

export function price(v: number | null | undefined): string {
  if (v === null || v === undefined || !isFinite(v)) return '—'
  if (Math.abs(v) >= 1000) return nf(2, 2).format(v)
  if (Math.abs(v) >= 1) return nf(3, 3).format(v)
  if (Math.abs(v) >= 0.01) return nf(5, 5).format(v)
  return v.toPrecision(4)
}

/** just the elapsed time: "47s", "3m", "2h" — no "ago" (see agoLabel) */
/**
 * Timestamps arrive in seconds, milliseconds or microseconds depending on the
 * venue. Everything downstream assumes milliseconds, so normalise here — a
 * seconds value read as milliseconds is how a print from a minute ago showed
 * "20740d ago".
 */
export function toMs(ts: number | string | null | undefined): number | null {
  if (ts === null || ts === undefined || ts === '') return null
  if (typeof ts === 'string' && !/^-?\d+(\.\d+)?$/.test(ts.trim())) {
    const iso = /T|Z/.test(ts) ? ts : ts.replace(' ', 'T') + 'Z'
    const parsed = Date.parse(iso)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }
  let n = typeof ts === 'string' ? Number(ts) : ts
  if (!Number.isFinite(n) || n <= 0) return null
  if (n > 1e15) n = Math.round(n / 1000) // microseconds
  else if (n < 1e11) n = Math.round(n * 1000) // seconds
  return n
}

export function clockAgo(ts: number | string | null | undefined): string {
  const ms = toMs(ts)
  if (ms === null) return 'n/a'
  const t = ms / 1000
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - t))
  if (diff < 60) return `${diff}s`
  if (diff < 3600) return `${Math.floor(diff / 60)}m`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`
  return `${Math.floor(diff / 86400)}d`
}

/**
 * The only way the app writes an age: "47s ago". One helper, so a label can
 * never read "47s ago ago" again.
 */
export function agoLabel(ts: number | string | null | undefined, now = Date.now()): string {
  const t = toMs(ts)
  if (t === null) return 'time n/a'
  const diff = Math.max(0, Math.floor(now / 1000 - t / 1000))
  if (diff < 60) return `${diff}s ago`
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}

/**
 * One sweep clock for the whole app. Every view compares its board against the
 * newest sweep the client knows about (including one still waiting behind the
 * refresh button), so the All board can never quietly be older than a venue tab
 * and the "newer sweep available" line can never print two different ages.
 */
export function latestSweepAt(boards: Record<string, any> | null | undefined): number {
  let latest = 0
  for (const b of Object.values(boards || {})) {
    const pending = Number((b as any)?.pending?.builtAt) || 0
    const held = Number((b as any)?.builtAt) || 0
    latest = Math.max(latest, pending, held)
  }
  return latest
}

/** how far behind the newest sweep this board is, in ms (0 = it is the newest) */
export function sweepBehind(board: any, latestAt: number): number {
  if (!latestAt) return 0
  const mine = Number(board?.pending?.builtAt) || Number(board?.builtAt) || 0
  if (!mine) return 0
  return Math.max(0, latestAt - mine)
}

export type DeepLinkState = 'waiting' | 'on-board' | 'off-board' | 'snapshot' | 'gone'

/**
 * What a ?setup= link should do, decided in one place so the behaviour can be
 * tested without a browser:
 *  - the setup is on the frozen board  → open it there
 *  - it exists in the sweep but is not ranked → open it anyway, with its reasons
 *  - the setup has rotated off the board, but we kept a snapshot of it for 24
 *    hours                                  → open the snapshot, labelled, with a
 *    refresh button (a shared link must never dead-end)
 *  - the engine answered "not in this sweep"  → say so instead of showing a
 *    silent default board
 *  - nothing has landed yet            → wait for the first sweep
 */
export function resolveDeepLink(
  key: string,
  pool: any[] | null | undefined,
  lookup: { found?: boolean; item?: any; live?: boolean } | null | undefined,
  swept: boolean
): { state: DeepLinkState; item: any | null } {
  if (!key) return { state: 'gone', item: null }
  const hit = (pool || []).find((o) => o?.key === key)
  if (hit) return { state: 'on-board', item: hit }
  // a snapshot is still the setup that was shared — opened, but labelled
  if (lookup?.found && lookup.item && lookup.live === false) return { state: 'snapshot', item: lookup.item }
  if (lookup?.found && lookup.item) return { state: 'off-board', item: lookup.item }
  if (lookup && lookup.found === false) return { state: swept ? 'gone' : 'waiting', item: null }
  return { state: 'waiting', item: null }
}

export function utcClock(d = new Date()): string {
  return d.toISOString().slice(11, 19) + ' UTC'
}

export function countdownToNextHour(now = new Date()): string {
  const next = new Date(now)
  next.setUTCHours(now.getUTCHours() + 1, 0, 0, 0)
  const ms = next.getTime() - now.getTime()
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export const KIND_LABEL: Record<string, string> = {
  funding_arb: 'Funding arb',
  spread: 'Price spread',
  funding_outlier: 'Funding outlier',
  basis: 'Basis signal',
  flow: 'Flow signal',
}

export const KIND_SHORT: Record<string, string> = {
  funding_arb: 'ARB',
  spread: 'SPREAD',
  funding_outlier: 'CARRY',
  basis: 'SIGNAL',
  flow: 'FLOW',
}

export function kindTone(kind: string): string {
  switch (kind) {
    case 'funding_arb':
      return C.green
    case 'spread':
      return C.cyan
    case 'funding_outlier':
      return C.purple
    case 'basis':
      return '#ffd9a0'
    default:
      return '#9fb0c0'
  }
}

export function riskTone(grade: string): string {
  switch (grade) {
    case 'Low':
      return C.green
    case 'Medium':
      return C.cyan
    case 'High':
      return '#ffd9a0'
    default:
      return '#ff9d9d'
  }
}

// ------------------------------------------------------------------- ranking

/** risk grades ordered from safest to riskiest, matching the engine */
/**
 * The funding rate a venue actually charges, expressed in that venue's own
 * settlement interval. Never hand the UI an annualised number with an "/8h"
 * label — that is how 5.48% APR became a fake "5.48% /8h".
 */
/**
 * The single funding view every surface renders: the venue's own rate over its
 * own settlement interval, with the APR *computed from that interval* — never
 * taken on trust, never assumed. If a venue does not publish an interval we say
 * so instead of inventing one.
 */
export function fundingView(m: any): {
  ratePct: number | null
  hours: number | null
  aprPct: number | null
  rateLabel: string
  intervalLabel: string
  aprLabel: string
} {
  const rawHours = Number(m?.intervalHours)
  const hours = Number.isFinite(rawHours) && rawHours > 0 ? rawHours : null
  let per = m?.ratePerInterval
  if ((per === null || per === undefined) && hours !== null && m?.fundingRaw !== null && m?.fundingRaw !== undefined) {
    per = Number(m.fundingRaw) * hours
  }
  const hasRate = per !== null && per !== undefined && isFinite(Number(per))
  const ratePct = hasRate ? Number(per) : null
  const aprPct = ratePct !== null && hours !== null ? ratePct * (24 / hours) * 365 : null
  return {
    ratePct,
    hours,
    aprPct,
    rateLabel: ratePct === null ? 'no rate' : `${(ratePct * 100).toFixed(4)}%`,
    intervalLabel: hours === null ? 'interval n/a' : `/ ${hours}h`,
    aprLabel: aprPct === null ? 'apr n/a' : `${(aprPct * 100).toFixed(1)}% apr`,
  }
}

export function nativeRate(m: any): { pct: number | null; hours: number; approx: boolean } {
  const hours = Number(m?.intervalHours) || 8
  let per = m?.ratePerInterval
  if (per === null || per === undefined) {
    if (m?.fundingRaw !== null && m?.fundingRaw !== undefined && Number(m?.intervalHours)) per = m.fundingRaw * Number(m.intervalHours)
    else per = null
  }
  const approx = m?.ratePerInterval === null || m?.ratePerInterval === undefined
  if (per === null || per === undefined || !isFinite(per)) {
    return { pct: m?.funding8h !== null && m?.funding8h !== undefined ? m.funding8h : null, hours, approx: true }
  }
  return { pct: per, hours, approx }
}

/** "0.0050% / 8h" — the native interval rate, labelled with its own interval */
export function nativeRateLabel(m: any, digits = 4): string {
  const { pct: value, hours } = nativeRate(m)
  if (value === null || value === undefined || !isFinite(value)) return 'no rate'
  return `${(value * 100).toFixed(digits)}% / ${hours}h`
}

/**
 * The number a trader actually keeps from a setup. Funding setups annualise;
 * a price gap is a one-shot trade and must never be dressed up as a yield.
 */
/**
 * Card / drawer / simulator reconciliation. Every surface shows the same net %,
 * net APR and breakeven for the same pair, size and hold because they all read
 * these three fields — and this helper is what the dev-time assertion compares.
 */
export function reconciliation(opp: any, sizeUsd = 25000, holdDays = 7) {
  const e = econOf(opp)
  const at = econAt(opp, sizeUsd)
  return {
    sizeUsd,
    holdDays,
    netPct: at.netPct,
    netApr: at.netApr,
    // the hold this size actually needs — the card shows the $10k one and the
    // simulator priced the size it was asked for, so they must be the same rung
    breakevenHours: at.breakevenHours ?? e.breakevenHours,
  }
}

/** compares what the board says with what the simulator returned for the same trade */
export function reconcileMismatch(
  opp: any,
  sim: { netPct: number | null; netApr: number | null; breakevenHours: number | null } | null,
  sizeUsd = 25000,
  holdDays = 7
): string | null {
  // a price spread is a one-shot trade, not a funding carry — the simulator's
  // funding maths does not describe it, so no reconciliation claim is made
  if (!opp || opp.kind === 'spread' || !sim || sim.netPct === null) return null
  const mine = reconciliation(opp, sizeUsd, holdDays)
  if (mine.netPct === null) return null
  const close = (a: number | null, b: number | null, tol: number) =>
    a === null || b === null ? true : Math.abs(a - b) <= tol
  if (!close(mine.netPct, sim.netPct, 0.0005)) {
    return `net mismatch on ${opp.base} @ $${sizeUsd}: board ${(mine.netPct * 100).toFixed(4)}% vs simulator ${(sim.netPct * 100).toFixed(4)}%`
  }
  if (!close(mine.netApr, sim.netApr, 0.01)) {
    return `net APR mismatch on ${opp.base} @ $${sizeUsd}: board ${mine.netApr === null ? 'n/a' : (mine.netApr * 100).toFixed(3) + '%'} vs simulator ${sim.netApr === null ? 'n/a' : (sim.netApr * 100).toFixed(3) + '%'}`
  }
  if (!close(mine.breakevenHours, sim.breakevenHours, 0.25)) {
    return `breakeven mismatch on ${opp.base} @ $${sizeUsd}: board ${mine.breakevenHours?.toFixed(2)}h vs simulator ${sim.breakevenHours?.toFixed(2)}h`
  }
  return null
}

/**
 * The frozen economics of a setup, exactly as the sweep computed them.
 *
 * Every surface — card, drawer, Real edge table, Spreads table, copy plan and
 * the simulator's comparison banner — reads this one object, so the same setup
 * cannot show one breakeven on the board and another in the drawer. When an
 * older payload arrives without it, the values are read straight off the size
 * ladder instead of being recomputed.
 */
export function econOf(o: any): {
  holdDays: number | null
  sizeUsd: number
  netPct: number | null
  netApr: number | null
  breakevenHours: number | null
  /** the same hold at each rung of the ladder — slippage is size-dependent */
  breakeven10k: number | null
  breakevenAtSize: number | null
  breakeven50k: number | null
  net10k: number | null
  net50k: number | null
  net10kApr: number | null
  net50kApr: number | null
  measured10k: boolean
  measured50k: boolean
  oneShot: boolean
  profitable: boolean | null
  unprofitable50k: boolean | null
  edgePerDay: number
  /** net per day at $10k per leg — the board's ranking key */
  netPerDay10k: number | null
  /** the raw funding gap, annualised (null for a one-shot price gap) */
  rawGapApr: number | null
} {
  const m = o?.metrics || {}
  const e = o?.econ
  const oneShot = o?.kind === 'spread'
  if (e) {
    return {
      holdDays: e.holdDays ?? null,
      sizeUsd: Number(e.sizeUsd) || 25000,
      netPct: e.netPct ?? null,
      netApr: e.netApr ?? null,
      breakevenHours: e.breakevenHours ?? null,
      breakeven10k: e.breakeven10k ?? e.breakevenHours ?? null,
      breakevenAtSize: e.breakevenAtSize ?? e.breakevenHours ?? null,
      breakeven50k: e.breakeven50k ?? e.breakevenHours ?? null,
      net10k: e.net10k ?? null,
      net50k: e.net50k ?? null,
      net10kApr: e.net10kApr ?? null,
      net50kApr: e.net50kApr ?? null,
      measured10k: !!e.measured10k,
      measured50k: !!e.measured50k,
      oneShot,
      profitable: e.profitable ?? o?.profitable ?? null,
      unprofitable50k: e.unprofitable50k ?? o?.unprofitable50k ?? null,
      edgePerDay: Number(e.edgePerDay) || 0,
      netPerDay10k: e.netPerDay10k ?? null,
      rawGapApr: e.rawGapApr ?? null,
    }
  }
  // legacy payload — read the same ladder the audit wrote, never recompute
  return {
    holdDays: m.holdDays ?? (oneShot ? null : 7),
    sizeUsd: Number(m.netAtSize?.sizeUsd) || 25000,
    netPct: m.netAtSize?.netPct ?? null,
    netApr: m.netAtSize?.netApr ?? null,
    breakevenHours: m.breakevenHours ?? null,
    breakeven10k: m.net10k?.breakevenHours ?? m.breakevenHours ?? null,
    breakevenAtSize: m.netAtSize?.breakevenHours ?? m.breakevenHours ?? null,
    breakeven50k: m.net50k?.breakevenHours ?? m.breakevenHours ?? null,
    net10k: m.net10k?.netPct ?? null,
    net50k: m.net50k?.netPct ?? null,
    net10kApr: m.net10k?.netApr ?? null,
    net50kApr: m.net50k?.netApr ?? null,
    measured10k: !!m.net10kMeasured,
    measured50k: !!m.net50kMeasured,
    oneShot,
    profitable: o?.profitable ?? null,
    unprofitable50k: o?.unprofitable50k ?? null,
    edgePerDay: Number(m.realEdgePerDay) || 0,
    netPerDay10k:
      oneShot || !(Number(m.net10k?.netPct) > 0) || !(Number(m.holdDays) || 0)
        ? null
        : Number(m.net10k.netPct) / (Number(m.holdDays) || 7),
    rawGapApr: oneShot ? null : Number(m.grossApr) || null,
  }
}

/** the frozen economics at one of the ladder sizes ($10k / $25k / $50k) */
export function econAt(
  o: any,
  sizeUsd: number
): { netPct: number | null; netApr: number | null; breakevenHours: number | null; measured: boolean } {
  const e = econOf(o)
  if (sizeUsd <= 10000)
    return { netPct: e.net10k, netApr: e.net10kApr, breakevenHours: e.breakeven10k, measured: e.measured10k }
  if (sizeUsd >= 50000)
    return { netPct: e.net50k, netApr: e.net50kApr, breakevenHours: e.breakeven50k, measured: e.measured50k }
  return { netPct: e.netPct, netApr: e.netApr, breakevenHours: e.breakevenAtSize, measured: true }
}

export function netOf(o: any): { value: number | null; kind: 'apr' | 'one-shot' } {
  const m = o?.metrics || {}
  if (o?.kind === 'spread' && m.oneShotPct !== null && m.oneShotPct !== undefined) {
    return { value: m.oneShotPct / 100, kind: 'one-shot' }
  }
  return { value: m.netApr ?? null, kind: 'apr' }
}

export const RISK_ORDER: Record<string, number> = { Low: 0, Medium: 1, High: 2, Extreme: 3 }

/** below this the weaker leg cannot carry a real position */
export const MIN_TRADABLE_DEPTH = 25000

export type RankMode = 'rank' | 'apy' | 'risk' | 'reliability' | 'liquidity'

/** tradable depth on the weaker leg of a setup (USD), or null when unknown */
/**
 * Which tier of the board a setup belongs to — the same rule the engine applies,
 * mirrored here so the browser never has to wait for a sweep to agree with it.
 *
 *   1  verified — measured book on both legs, funding sane, clears fees at $10k
 *                 and $50k
 *   2  caution  — unverified, thin or quote-driven, but still net positive after
 *                 fees at $10k
 *   0  off the board — loses money after fees, rests on a measured empty book,
 *                 funds above 300% APR on a leg, or is not a carry trade at all
 */
/**
 * The board's own rules, applied on the client when a row arrives without a tier
 * (an older payload, a setup opened from a link). They are the engine's rules:
 * a leg over 300% APR, a book under $10k on either leg, a leg with no measured
 * book at all, or a carry under 0.5% APR keeps a setup off the ranked list.
 */
export const MIN_BOARD_DEPTH = 10000
/** the depth a real position needs on the weaker leg — below this the row is "too thin" */
export const MIN_CARRY_DEPTH = 25000
export const MIN_BOARD_NET_APR = 0.005

/** the thinner of the two legs, in dollars — the number the gate is about */
export function thinOf(r: any): number {
  const d = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  return Math.min(
    d(r?.depthLong ?? r?.depthUsd),
    d(r?.depthShort ?? r?.depthUsd)
  )
}

/** the depth floor a risk filter implies */
export const RISK_DEPTH_FLOOR: Record<string, number> = {
  Low: 250000,
  Medium: 50000,
  High: 10000,
  Extreme: 0,
}

/** null when a hedged setup may be ranked, or the reason it may not */
export function boardBreach(o: any): string | null {
  if (!o || o?.bucket !== 'hedged') return 'not a hedged pair'
  const legs = Array.isArray(o?.legs) ? o.legs : []
  if (legs.length < 2) return 'a hedged pair needs two legs'
  const e = econOf(o)
  const hold = Number(e.holdDays)
  const apr = Number.isFinite(Number(e.net10kApr))
    ? Number(e.net10kApr)
    : hold
      ? (Number(e.net10k) || 0) * (365 / hold)
      : NaN
  const net = e.oneShot ? Number(e.net10k) : apr
  if (!Number.isFinite(net)) return 'no measurable carry at $10k'
  if (net <= MIN_BOARD_NET_APR) {
    // the same words the engine uses, so a row reads the same wherever its
    // reason is printed
    return e.oneShot
      ? `net ${(net * 100).toFixed(2)}% on the gap — under the 0.5% floor`
      : `net ${(net * 100).toFixed(2)}% APR at $10k${net > 0 ? ' — under the 0.5% floor' : ''}`
  }
  // a leg funding above 100% APR is a data problem, not an opportunity
  const wide = legs.filter((l: any) => Math.abs(Number(l?.fundingApr) || 0) > 1)
  if (wide.length) {
    const w = wide.reduce((a: any, b: any) =>
      Math.abs(Number(a.fundingApr)) >= Math.abs(Number(b.fundingApr)) ? a : b
    )
    return `leg ${(Math.abs(Number(w.fundingApr)) * 100).toFixed(0)}% APR (${w.dex})`
  }
  // a real measurement, not `null` — Number(null) is 0 and would read as "depth $0"
  const measuredDepth = (l: any) =>
    l?.bookDepthUsd !== null && l?.bookDepthUsd !== undefined && Number.isFinite(Number(l.bookDepthUsd))
  const unmeasured = legs.filter((l: any) => !measuredDepth(l))
  if (unmeasured.length) return `no order book read on the ${unmeasured[0].dex} leg this sweep`
  const thin = legs.filter((l: any) => Number(l.bookDepthUsd) < MIN_BOARD_DEPTH)
  if (thin.length) {
    const w = thin.reduce((a: any, b: any) =>
      Number(a.bookDepthUsd) <= Number(b.bookDepthUsd) ? a : b
    )
    return `depth $${Math.round(Number(w.bookDepthUsd)).toLocaleString()} on weaker leg (${w.dex})`
  }
  // The venue's own "too thin" verdict, measurement first: a book we read under the
  // $25k a carry needs is thin; the liquidity score (a size score, not a depth
  // reading) only decides when there is no measurement to trust.
  const shallow = legs.filter((l: any) => measuredDepth(l) && Number(l.bookDepthUsd) < MIN_CARRY_DEPTH)
  if (shallow.length) {
    const w = shallow.reduce((a: any, b: any) =>
      Number(a.bookDepthUsd) <= Number(b.bookDepthUsd) ? a : b
    )
    return `too thin: the book we read holds $${Math.round(
      Number(w.bookDepthUsd)
    ).toLocaleString()} at $10k on the weaker leg (${w.dex})`
  }
  // (A low liquidity score is a badge, not a demotion — the measurement decides.)
  return null
}

export function tierOf(o: any): 0 | 1 | 2 {
  if (typeof o?.tier === 'number') return o.tier === 1 ? 1 : o.tier === 2 ? 2 : 0
  if (o?.neverRanked || o?.bucket !== 'hedged' || o?.profitable === false) return 0
  if (boardBreach(o)) return 0
  const e = econOf(o)
  const net10 = Number(e.net10k ?? e.netPct)
  if (!(net10 > 0)) return 0
  if (qualityOf(o).verified) {
    const net50 = Number(e.net50k ?? e.netPct)
    return net10 > 0 && net50 > 0 ? 1 : 2
  }
  return 2
}

/** the board: tier 1 then tier 2, nothing else — one list, verified first */
export function boardOf<T = any>(list: T[]): T[] {
  const t1: T[] = []
  const t2: T[] = []
  for (const o of list) {
    const t = tierOf(o)
    if (t === 1) t1.push(o)
    else if (t === 2) t2.push(o)
  }
  return [...t1, ...t2]
}

/** how many of these setups are on each tier — the numbers the tiles print */
export function tierCounts<T = any>(list: T[]): { board: number; verified: number; caution: number } {
  let verified = 0
  let caution = 0
  for (const o of list) {
    const t = tierOf(o)
    if (t === 1) verified++
    else if (t === 2) caution++
  }
  return { board: verified + caution, verified, caution }
}

/** every badge in the app reads this — one rule, one place */
export function qualityOf(o: any): {
  verified: boolean
  checked: boolean
  label: string
  reasons: string[]
  /** depth came from a venue-liquidity model, not a book we read — never VERIFIED */
  modelled: boolean
} {
  const q = o?.quality
  if (q) {
    const modelled = !!q.modelled || (q.issues || []).includes('depth-modelled')
    return {
      verified: !!q.verified,
      checked: !!q.checked,
      label: q.label || (q.verified ? 'verified' : modelled ? 'modelled' : 'unverified'),
      reasons: q.reasons || [],
      modelled,
    }
  }
  const flags = o?.flags || {}
  const verified = !flags.unverified
  const modelled = !verified && (o?.quality?.issues || []).includes('depth-modelled')
  return {
    verified,
    checked: !!flags.checkData,
    label: verified ? (flags.checkData ? 'check data' : 'verified') : modelled ? 'modelled' : 'unverified',
    reasons: [],
    modelled,
  }
}

export function depthOf(o: any): number | null {
  const m = o?.metrics || {}
  if (m.weakDepth != null) return m.weakDepth
  if (m.depthUsd != null) return m.depthUsd
  if (m.oiUsd != null) return m.oiUsd
  if (m.vol24h != null) return m.vol24h / 10
  return null
}

/** does this setup have real funding history behind it (not just a snapshot)? */
export function hasFundingHistory(o: any): boolean {
  const m = o?.metrics || {}
  return Boolean(m.seriesSource) || (m.hours ?? 0) >= 24
}

export const RANK_LABEL: Record<string, string> = {
  edge: 'real edge per day',
  rank: 'composite score',
  apy: 'net APR',
  risk: 'safest first',
  reliability: 'most reliable',
  liquidity: 'deepest books',
}

/**
 * The five ranking modes, applied in the browser so a pill tap re-orders the
 * board on the spot. Mirrors the engine's comparators exactly, so the instant
 * view and the next sweep agree.
 */
/**
 * Which tickers a free-text query refers to. "spacex" → SPCX, "monad" → MON,
 * "claude" → ANTH/ANTHROPIC. Used both for matching and for the fallback panel
 * so a known asset never returns an empty screen.
 */
export function aliasTickers(query: string): string[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const out = new Set<string>()
  for (const [ticker, aliases] of Object.entries(ASSET_ALIASES)) {
    if (ticker.toLowerCase() === q || aliases.some((a) => a.toLowerCase() === q)) out.add(ticker)
  }
  // partial matches too ("space" → spacex → SPCX)
  if (!out.size && q.length >= 3) {
    for (const [ticker, aliases] of Object.entries(ASSET_ALIASES)) {
      if (ticker.toLowerCase().startsWith(q) || aliases.some((a) => a.toLowerCase().startsWith(q))) out.add(ticker)
    }
  }
  return [...out]
}

/** does a setup match a free-text query (ticker, name, alias, venue)? */
/**
 * Mirrors searchHaystack() on the server, field for field, so a search returns
 * exactly the same rows in the browser as it does from the API — otherwise the
 * venue tab count and the search count would disagree. Venue names count as
 * searchable text, which is how "entropy" finds "perp rich on Entropy" signal
 * rows as well as the arb pairs that trade there.
 */
export function matchesQuery(o: any, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const legNames = (o?.legs || []).map((l: any) => l?.dexName).filter(Boolean)
  const hay = [
    o?.base,
    o?.headline,
    o?.subline,
    o?.kindLabel,
    (o?.dexes || []).join(' '),
    (o?.dexNames || []).join(' '),
    legNames.join(' '),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  if (hay.includes(q)) return true
  const tickers = aliasTickers(q)
  return tickers.some((t) => String(o?.base || '').toUpperCase() === t)
}

export function rankOpportunities<T = any>(list: T[], mode: string): T[] {
  const copy = [...list]
  const depth = (o: any) => depthOf(o) ?? -1
  // setups whose numbers we do not trust always sink below the verified ones
  const trust = (o: any) =>
    o?.flags?.unverified ? 2 : o?.flags?.checkData || o?.flags?.defaultRate ? 1 : 0
  const byTrust = (a: any, b: any) => trust(a) - trust(b)
  /**
   * Trust first, always. A setup is "sizeable" when it is verified AND every leg
   * has measured book depth — those rank above everything else in every mode, so
   * a quote-driven or thin setup can never take the #1 slot on any board.
   */
  const sizeable = (o: any) => {
    const q = qualityOf(o)
    if (!q.verified) return 2
    const legs = o?.legs || []
    if (!legs.length) return 2
    // a book that carries the trade twice over sits above one that only just
    // clears the tradable floor — the first cards should be the meaty trades
    return legs.every((l: any) => (l?.bookDepthUsd ?? 0) >= 100000) ? 0 : 1
  }
  const bySizeable = (a: any, b: any) => sizeable(a) - sizeable(b)
  /**
   * Tier first, in every mode: a verified setup never sits below a quote-driven
   * one, whatever the user sorted by. The tiers are the board's spine.
   */
  const byTier = (a: any, b: any) => {
    const ta = tierOf(a)
    const tb = tierOf(b)
    const rank = (t: number) => (t === 1 ? 0 : t === 2 ? 1 : 2)
    return rank(ta) - rank(tb)
  }
  // a setup that loses money after fees never outranks one that makes money
  const byProfit = (a: any, b: any) => Number(!!b.profitable) - Number(!!a.profitable)
  /**
   * Net per day at $10k per leg — the board's ranking key.
   *
   * Not the annualised APR: a 40% APR that needs a week to close is worth less
   * than a 20% APR that closes tomorrow, and only the per-day figure says so.
   * A one-shot price gap is priced by the gap itself (never annualised).
   */
  const perDay10k = (o: any) => {
    const e = econOf(o)
    if (typeof e.netPerDay10k === 'number') return e.netPerDay10k
    if (e.oneShot) return Number(e.net10k) > 0 ? Number(e.net10k) : Number(e.edgePerDay) || 0
    const hold = Number(e.holdDays) || 7
    return Number(e.net10k) > 0 ? Number(e.net10k) / hold : Number(e.edgePerDay) || 0
  }
  /**
   * Risk class, for the caution tier: the same edge on a book we can measure is
   * worth more than the same edge on an extreme-risk venue, so "extreme" always
   * sits below "high" and "medium" inside a tier.
   */
  const riskClass = (o: any) => {
    const g = String(o?.risk?.grade || 'Extreme')
    return g === 'Low' ? 0 : g === 'Medium' ? 1 : g === 'High' ? 2 : 3
  }
  switch (mode) {
    case 'edge':
      // the mode names its key, so the key is the sort: net per day at $10k after
      // fees and slippage, strictly descending, best first — identical to the
      // server's comparator. Depth only breaks ties.
      /**
       * Verified first, then caution — and inside each of those, strictly by what
       * the trade earns per day at $10k. Not by risk bucket: a 0.0%/day row must
       * never sit above a row with real edge because its venue scored better.
       */
      copy.sort(
        (a: any, b: any) =>
          byTier(a, b) ||
          perDay10k(b) - perDay10k(a) ||
          depth(b) - depth(a) ||
          riskClass(a) - riskClass(b) ||
          String(a.base).localeCompare(String(b.base))
      )
      break
    case 'apy':
      copy.sort(
        (a: any, b: any) =>
          byTier(a, b) ||
          bySizeable(a, b) ||
          (b.metrics?.netApr ?? b.metrics?.realEdgePerDay ?? 0) - (a.metrics?.netApr ?? a.metrics?.realEdgePerDay ?? 0) ||
          depth(b) - depth(a) ||
          String(a.base).localeCompare(String(b.base))
      )
      break
    case 'risk':
      // safest = fewest risk points, then deepest books, then best score
      copy.sort(
        (a: any, b: any) =>
          byTier(a, b) ||
          bySizeable(a, b) ||
          (a.risk?.points ?? 99) - (b.risk?.points ?? 99) ||
          depth(b) - depth(a) ||
          (b.scores?.total ?? 0) - (a.scores?.total ?? 0)
      )
      break
    case 'reliability':
      // strongest funding history first, then deepest books
      copy.sort(
        (a: any, b: any) =>
          byTier(a, b) ||
          bySizeable(a, b) ||
          Number(hasFundingHistory(b)) - Number(hasFundingHistory(a)) ||
          (b.scores?.reliability ?? 0) - (a.scores?.reliability ?? 0) ||
          depth(b) - depth(a)
      )
      break
    case 'liquidity':
      // deepest book on the weaker leg
      copy.sort(
        (a: any, b: any) =>
          byTier(a, b) ||
          bySizeable(a, b) || depth(b) - depth(a) || (b.scores?.total ?? 0) - (a.scores?.total ?? 0)
      )
      break
    default:
      copy.sort(
        (a: any, b: any) =>
          byTier(a, b) ||
          bySizeable(a, b) ||
          byTrust(a, b) ||
          (b.rank ?? b.scores?.total ?? 0) - (a.rank ?? a.scores?.total ?? 0)
      )
  }
  return copy
}


/** names traders actually type, so search finds MON by "monad" and SPCX by "spacex" */
export const ASSET_ALIASES: Record<string, string[]> = {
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
  ZEC: ['zcash'],
  XMR: ['monero'],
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
  XIAOMI: ['mi', 'xiaomi corp'],
  SHEIN: ['shein group'],
  IDOL: ['meet48'],
  INIT: ['initia'],
  USUAL: ['usual money'],
  BANANA: ['banana gun'],
  XAU: ['gold'],
  XAG: ['silver'],
  WTI: ['oil', 'crude'],
  BRENTOIL: ['brent', 'oil'],
  US100: ['nasdaq'],
  US500: ['sp500', 'sandp'],
  US30: ['dow'],
  US2K: ['russell'],
  SPY: ['sp500 etf'],
  QQQ: ['nasdaq etf'],
  UNITREE: ['robotics'],
}

/** everything searchable for a setup: symbol, headline, venues and aliases */
export function searchHaystack(o: any): string {
  const base = String(o?.base || '').toUpperCase()
  const parts = [
    o?.base,
    o?.headline,
    o?.kindLabel,
    (o?.dexes || []).join(' '),
    (o?.legs || []).map((l: any) => l?.dexName).join(' '),
  ]
  const alias = ASSET_ALIASES[base]
  if (alias) parts.push(...alias)
  return parts.filter(Boolean).join(' ').toLowerCase()
}
