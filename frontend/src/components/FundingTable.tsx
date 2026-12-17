import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Gauge, Search, TriangleAlert, Zap } from 'lucide-react'
import { C, RISK_DEPTH_FLOOR, carryTone, dexColor, fundingTone, heat, thinOf, usd } from '../lib/format'
import { AssetLogo, VenueLogo } from '../lib/logos'
import { DepthBar, FundingCountdown, SparkStrip } from './trader-bits'
import { Chip, LiveDot, Panel, SectionTitle, Segmented, Skeleton } from './ui-bits'

type Row = {
  key: string
  base: string
  longVenue: string
  longDex: string
  shortVenue: string
  shortDex: string
  longRate8h: number
  shortRate8h: number
  longApr: number | null
  shortApr: number | null
  spread8h: number
  grossAprNow: number
  netApr: number
  breakevenHours: number | null
  depthUsd: number | null
  netAtSize?: { sizeUsd?: number; netPct?: number | null; netApr?: number | null; breakevenHours?: number | null } | null
  net10k?: { netPct?: number | null } | null
  net50k?: { netPct?: number | null; netApr?: number | null } | null
  depthLong?: number | null
  depthShort?: number | null
  series?: number[]
  seriesSource?: string | null
  nextFundingAt?: number | null
  oiUsd: number
  vol24h: number
  venues: number
  flipRate: number
  score: number
  risk: string | null
  flags: Record<string, boolean>
  intervalHours: number | null
  longRatePerInterval?: number | null
  shortRatePerInterval?: number | null
  longIntervalHours?: number | null
  shortIntervalHours?: number | null
  realEdgePerDay?: number | null
  costPct?: number | null
  quality?: { verified: boolean; checked: boolean; label: string; issues?: string[]; reasons?: string[] } | null
  profitable?: boolean | null
  unprofitable50k?: boolean | null
  book?: {
    both: boolean
    depthUsd: number | null
    slip10k: number | null
    slip50k: number | null
    measured: {
      netApr: number
      netHold: number
      breakevenHours: number | null
      costPct: number
      slipPct: number
      sizeUsd: number
      uneconomic: boolean
    } | null
    source: 'book' | 'partial-book' | 'oi-volume'
  } | null
}

const pct = (v: number | null | undefined, digits = 4) =>
  v === null || v === undefined || !isFinite(v) ? '—' : `${(v * 100).toFixed(digits)}%`
const apr = (v: number | null | undefined) =>
  v === null || v === undefined || !isFinite(v) ? '—' : `${(v * 100).toFixed(1)}%`
const hours = (v: number | null) =>
  v === null || !isFinite(v) ? '—' : v < 48 ? `${v.toFixed(1)}h` : `${(v / 24).toFixed(1)}d`

/** tiny status chip: green = live book, yellow = thin, gray = no history yet */
function StatusChip({ tone, children }: { tone: 'live' | 'thin' | 'nohistory' | 'cap'; children: React.ReactNode }) {
  const map = {
    live: { c: C.pos, bg: 'rgba(0,229,176,0.12)', b: 'rgba(0,229,176,0.35)' },
    thin: { c: C.warn, bg: 'rgba(255,217,160,0.12)', b: 'rgba(255,217,160,0.35)' },
    nohistory: { c: 'rgba(255,255,255,0.55)', bg: 'rgba(255,255,255,0.07)', b: 'rgba(255,255,255,0.16)' },
    cap: { c: 'rgba(255,255,255,0.5)', bg: 'rgba(255,255,255,0.06)', b: 'rgba(255,255,255,0.14)' },
  }[tone]
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-[2px] text-[12px] font-black uppercase tracking-[0.1em]"
      style={{ color: map.c, background: map.bg, boxShadow: `inset 0 0 0 1px ${map.b}` }}
    >
      {tone === 'live' ? <span className="h-[5px] w-[5px] rounded-full" style={{ background: map.c }} /> : null}
      {children}
    </span>
  )
}

/** how deep a book has to be before a risk cap considers it safe */




/**
 * The one net figure this table quotes: the audit's net at the size the board
 * prices ($25k by default). Falling back to a locally-derived number is what
 * made Spreads disagree with the card for the same setup.
 */
/**
 * One number, everywhere: the spreads table shows the same net the card and the
 * drawer show for the same setup, read from the engine's frozen economics block.
 */
const econ = (r: Row) => (r as any).econ || null
const primaryNet = (r: Row) => {
  const e = econ(r)
  if (e) return e.netPct ?? null
  return r.netAtSize?.netPct ?? r.netApr ?? null
}
const net50 = (r: Row) => {
  const e = econ(r)
  if (e) return e.net50k ?? null
  return r.net50k?.netPct ?? null
}
const beOf = (r: Row) => {
  const e = econ(r)
  return (e ? e.breakevenHours : r.breakevenHours) ?? null
}
const unprof50 = (r: Row) => {
  const e = econ(r)
  if (e) return !!e.unprofitable50k
  return !!r.unprofitable50k
}

export function FundingTable({
  rows,
  total = 0,
  loading = false,
  sort = 'score',
  onSort,
  query = '',
  onQuery,
  minNetEffective = 0,
  onMinNet,
  deepOnly = false,
  onDeepOnly,
  showUnverified = false,
  onShowUnverified,
  maxRisk = null,
  kinds = [],
  onClearFilters,
  onOpen,
}: {
  /**
   * The rows to render. They are computed by the app, not here, because the
   * sidebar badge has to print the same number on every view — including the
   * views where this table is not mounted at all. One array, one count.
   */
  rows: Row[]
  /** how many pairs the sweep holds in total, for "12 of 40" */
  total?: number
  loading?: boolean
  sort?: string
  onSort?: (v: string) => void
  query?: string
  onQuery?: (v: string) => void
  /** the net floor actually applied (this table's own control or the board's) */
  minNetEffective?: number
  onMinNet?: (v: number) => void
  deepOnly?: boolean
  onDeepOnly?: (v: boolean) => void
  showUnverified?: boolean
  onShowUnverified?: (v: boolean) => void
  maxRisk?: string | null
  kinds?: string[]
  onClearFilters?: () => void
  /** open the same setup drawer the board opens — a spreads row is a setup */
  onOpen?: (key: string) => void
}) {
  const effectiveMinNet = minNetEffective
  const depthFloor = maxRisk ? RISK_DEPTH_FLOOR[maxRisk] ?? 0 : 0
  const kindBlocks = kinds.length > 0 && !kinds.includes('funding_arb')

  const maxNet = useMemo(() => Math.max(...rows.map((r) => Math.abs(r.netApr || 0)), 0.05), [rows])
  const maxDepth = useMemo(() => Math.max(...rows.map((r) => r.depthUsd || 0), 250000), [rows])
  const best = rows[0]

  return (
    <Panel padding="p-4 sm:p-5" className="ps-accent">
      <SectionTitle
        label="Cross-DEX funding opportunities"
        hint="best long / short pair per asset, net of fees on both legs"
        accent={C.pos}
        right={
          <span className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.16em] text-white/45">
            <LiveDot color={C.pos} size={7} /> {rows.length}
            {total && total > rows.length ? ` of ${total}` : ''} pairs live
          </span>
        }
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div
          className="flex items-center gap-2 rounded-xl px-3 py-1.5"
          style={{ background: 'rgba(255,255,255,0.02)', boxShadow: `inset 0 0 0 1px ${C.border}` }}
        >
          <Search size={12} className="text-white/40" />
          <input
            value={query}
            onChange={(e) => onQuery?.(e.target.value)}
            placeholder="asset"
            className="w-[110px] bg-transparent text-[12px] font-bold uppercase tracking-[0.12em] outline-none placeholder:text-white/25 sm:w-[150px]"
          />
        </div>
        <Segmented
          options={[
            { value: 'score', label: 'best' },
            { value: 'net', label: 'net apr' },
            { value: 'liquidity', label: 'deepest' },
            { value: 'breakeven', label: 'fastest payback' },
          ]}
          value={sort}
          onChange={(v) => onSort?.(v)}
        />
        <div className="flex items-center gap-1.5">
          {[0, 20, 50, 100].map((v) => (
            <Chip key={v} size="sm" active={effectiveMinNet === v} onClick={() => onMinNet?.(v)}>
              {v === 0 ? 'any net' : `${v}%+`}
            </Chip>
          ))}
        </div>
        <Chip size="sm" active={deepOnly} color={C.pos} onClick={() => onDeepOnly?.(!deepOnly)}>
          deep books ≥ $50k
        </Chip>
        <Chip
          size="sm"
          active={showUnverified}
          color={C.neg}
          onClick={() => onShowUnverified?.(!showUnverified)}
          title="pairs with no measured book, placeholder rates or >300% APR funding — excluded from the table by default"
        >
          unverified pairs
        </Chip>
        {maxRisk ? (
          <Chip size="sm" active color={C.warn} title="set from the board's max-risk filter">
            {maxRisk} risk · {RISK_DEPTH_FLOOR[maxRisk] ? `${usd(RISK_DEPTH_FLOOR[maxRisk])}+ depth` : 'any depth'}
          </Chip>
        ) : null}
        {best ? (
          <span className="ml-auto flex items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-white/40">
            <Gauge size={11} style={{ color: C.cyan }} />
            tightest payback <b className="ps-tabular text-white/70">{hours(best.breakevenHours)}</b>
          </span>
        ) : null}
      </div>

      {loading && !rows.length ? (
        <Skeleton className="mt-4 h-[280px] w-full" />
      ) : (
        <div className="mt-3 max-h-[620px] overflow-auto rounded-xl" style={{ boxShadow: `inset 0 0 0 1px ${C.border}` }}>
          <table className="w-full min-w-[1020px] border-collapse text-left">
            <thead>
              <tr className="ps-sticky text-[12px] uppercase tracking-[0.14em] text-white/45">
                <th className="ps-sticky-col left-0 px-3 py-3 font-bold">asset</th>
                <th className="px-2 py-3 font-bold">long · receives funding</th>
                <th className="px-2 py-3 text-right font-bold">rate · native interval</th>
                <th className="px-2 py-3 font-bold">short · pays funding</th>
                <th className="px-2 py-3 text-right font-bold">rate · native interval</th>
                <th className="px-2 py-3 text-right font-bold">funding gap</th>
                <th className="px-2 py-3 text-right font-bold">net after fees</th>
                <th className="px-2 py-3 text-center font-bold">realised</th>
                <th className="px-2 py-3 text-right font-bold">breakeven</th>
                <th className="px-2 py-3 text-right font-bold">book · thinner leg</th>
                <th className="px-3 py-2.5 text-right font-bold">score</th>
              </tr>
            </thead>
            <tbody className="ps-tabular">
              {rows.map((r) => (
                <tr
                  key={r.key}
                  className="ps-row cursor-pointer"
                  role="button"
                  tabIndex={0}
                  aria-label={`open the ${r.base} setup`}
                  title={`open the ${r.base} setup — ${r.longVenue} long / ${r.shortVenue} short`}
                  onClick={() => onOpen?.(r.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onOpen?.(r.key)
                    }
                  }}
                >
                  <td className="ps-cell-sticky left-0 px-3 py-[10px] align-middle">
                    <div className="flex items-center gap-2.5">
                      <AssetLogo base={r.base} size={24} />
                      <div className="leading-tight">
                        <div className="text-[13.5px] font-black tracking-[0.02em] text-white">{r.base}</div>
                        <div className="mt-[2px] flex items-center gap-2">
                          <span className="text-[12px] uppercase tracking-[0.1em] text-white/35">
                            {r.venues} venues
                          </span>
                          <FundingCountdown at={r.nextFundingAt ?? null} compact />
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-[10px] align-middle">
                    <span className="ps-leg ps-leg-long inline-flex items-center gap-2">
                      <VenueLogo id={r.longDex} name={r.longVenue} size={19} />
                      <span className="text-[12px] font-bold" style={{ color: dexColor(r.longDex) }}>
                        {r.longVenue}
                      </span>
                    </span>
                  </td>
                  <td
                    className="px-2 py-[10px] text-right"
                    title={`${r.longVenue} settles every ${r.longIntervalHours ?? r.intervalHours ?? 8}h · annualised ${apr(r.longApr)}`}
                  >
                    <div className="flex flex-col items-end leading-tight">
                      <span
                        className="ps-tabular text-[12.5px] font-black"
                        style={{ color: fundingTone(-(r.longRatePerInterval ?? r.longRate8h ?? 0)) }}
                      >
                        {pct(r.longRatePerInterval ?? r.longRate8h)}
                      </span>
                      <span className="text-[12px] uppercase tracking-[0.1em] text-white/40">
                        / {r.longIntervalHours ?? r.intervalHours ?? 8}h · {apr(r.longApr)} apr
                      </span>
                    </div>
                  </td>
                  <td className="px-2 py-[10px] align-middle">
                    <span className="ps-leg ps-leg-short inline-flex items-center gap-2">
                      <VenueLogo id={r.shortDex} name={r.shortVenue} size={19} />
                      <span className="text-[12px] font-bold" style={{ color: dexColor(r.shortDex) }}>
                        {r.shortVenue}
                      </span>
                    </span>
                  </td>
                  <td
                    className="px-2 py-[10px] text-right"
                    title={`${r.shortVenue} settles every ${r.shortIntervalHours ?? r.intervalHours ?? 8}h · annualised ${apr(r.shortApr)}`}
                  >
                    <div className="flex flex-col items-end leading-tight">
                      <span
                        className="ps-tabular text-[12.5px] font-black"
                        style={{ color: fundingTone(r.shortRatePerInterval ?? r.shortRate8h ?? 0) }}
                      >
                        {pct(r.shortRatePerInterval ?? r.shortRate8h)}
                      </span>
                      <span className="text-[12px] uppercase tracking-[0.1em] text-white/40">
                        / {r.shortIntervalHours ?? r.intervalHours ?? 8}h · {apr(r.shortApr)} apr
                      </span>
                    </div>
                  </td>
                  <td className="px-2 py-[10px] text-right" title="raw funding gap per 8h, before fees and slippage">
                    <div className="flex flex-col items-end leading-tight">
                      <span className="ps-tabular text-[12.5px] font-black" style={{ color: C.cyan }}>
                        {pct(r.spread8h)}
                      </span>
                      <span className="text-[12px] uppercase tracking-[0.1em] text-white/40">per 8h</span>
                    </div>
                  </td>
                  <td className="px-2 py-[10px] text-center">
                    <SparkStrip
                      series={r.series}
                      source={r.seriesSource ?? null}
                      label={`${r.base} ${r.longVenue}/${r.shortVenue}`}
                      width={76}
                      height={22}
                    />
                  </td>
                  <td className="px-2 py-[10px] text-right" style={heat(r.netApr, maxNet)}>
                    <div className="flex flex-col items-end leading-tight">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="ps-tabular text-[14px] font-black"
                          style={{ color: carryTone(primaryNet(r)) }}
                        >
                          {apr(primaryNet(r))}
                        </span>
                        {r.quality?.verified === false || unprof50(r) ? (
                          <span
                            className="rounded-md px-1.5 py-[2px] text-[12px] font-black uppercase tracking-[0.08em]"
                            style={{
                              background: unprof50(r) ? 'rgba(255,124,143,0.2)' : 'rgba(232,196,138,0.16)',
                              color: unprof50(r) ? C.neg : C.warn,
                              boxShadow: `inset 0 0 0 1px ${unprof50(r) ? 'rgba(255,124,143,0.45)' : 'rgba(232,196,138,0.4)'}`,
                            }}
                            title={
                              r.unprofitable50k
                                ? 'measured on the live book: net turns negative at $50k per leg'
                                : (r.quality?.reasons || []).join(' · ') || 'unverified data'
                            }
                          >
                            {unprof50(r) ? 'unprofitable at $50k' : 'unverified'}
                          </span>
                        ) : null}
                        {r.flags?.checkData || r.flags?.defaultRate ? (
                          <span title="this rate is far outside the normal range — verify on the venue before trading">
                            <TriangleAlert size={12} style={{ color: C.warn }} />
                          </span>
                        ) : null}
                      </span>
                      <span className="text-[12px] uppercase tracking-[0.1em] text-white/40">
                        net @ ${Math.round(((r.netAtSize?.sizeUsd ?? 25000) / 1000))}k · {r.book?.source || '24h vol est'}
                      </span>
                      {net50(r) !== null ? (
                        <span
                          className="text-[12px] uppercase tracking-[0.1em]"
                          style={{ color: (net50(r) ?? 0) <= 0 ? C.neg : 'rgba(255,255,255,0.3)' }}
                        >
                          net @ $50k {((net50(r) ?? 0) * 100).toFixed(3)}%
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-2 py-[10px] text-right">
                    <span className="text-[12.5px] font-black text-white/85">
                      {hours(r.book?.measured ? r.book.measured.breakevenHours : r.breakevenHours)}
                    </span>
                    {r.book?.measured?.uneconomic ? (
                      <div className="mt-[3px] flex justify-end">
                        <StatusChip tone="thin">unprofitable at $50k</StatusChip>
                      </div>
                    ) : null}
                  </td>
                  <td className="px-2 py-[10px] text-right">
                    {r.book?.both ? (
                      <div
                        className="flex flex-col items-end gap-[3px]"
                        title={`live order book · notional within ±0.5% of mid on both legs · round-trip slippage ${r.book.slip10k == null ? '—' : r.book.slip10k.toFixed(1)} bps at $10k, ${r.book.slip50k == null ? '—' : r.book.slip50k.toFixed(1)} bps at $50k`}
                      >
                        <DepthBar value={r.book.depthUsd} max={maxDepth} width={62} />
                        <span className="text-[12px] uppercase tracking-[0.1em] text-white/45">
                          measured book · {r.book.slip50k == null ? '—' : `${r.book.slip50k.toFixed(1)}bps`} @ $50k
                        </span>
                        {r.flags?.thinHard ? <StatusChip tone="thin">thin book</StatusChip> : null}
                      </div>
                    ) : (
                      <div
                        className="flex flex-col items-end gap-[3px]"
                        title="this venue publishes no public order book — the number is the thinner leg's 24h volume, not depth"
                      >
                        <span className="ps-tabular text-[12px] font-bold text-white/55">
                          {r.vol24h ? usd(r.vol24h) : '—'}
                        </span>
                        <span className="text-[12px] uppercase tracking-[0.1em] text-white/35">24h vol est.</span>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-[10px] text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {r.flags?.noHistory ? <StatusChip tone="nohistory">no history</StatusChip> : null}
                      {r.flags?.recentFlip ? <StatusChip tone="thin">flip</StatusChip> : null}
                      <span
                        className="min-w-[26px] text-[13px] font-black"
                        style={{ color: r.score >= 70 ? C.pos : r.score >= 55 ? C.cyan : 'rgba(255,255,255,0.6)' }}
                      >
                        {r.score}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length ? (
            <div className="flex flex-col items-start gap-2 p-5">
              <span className="text-[12.5px] font-black uppercase tracking-[0.1em] text-white/70">
                Nothing clears the bar right now
              </span>
              <p className="max-w-[620px] text-[12px] leading-relaxed text-white/45">
                {kindBlocks
                  ? 'The board is filtered to opportunity types that are not funding spreads, so this table is out of scope. Clear the type filters to bring it back.'
                  : deepOnly || depthFloor
                    ? `No pair currently clears the depth bar${maxRisk ? ` (${maxRisk} risk needs ${usd(RISK_DEPTH_FLOOR[maxRisk] || 0)} on the weaker leg)` : ''}. Loosen the filters to see the wider board.`
                    : 'Every venue with a live funding feed is being scanned each cycle. Rows appear the moment a spread is wide enough to survive fees on both legs.'}
              </p>
              {kindBlocks && onClearFilters ? (
                <button
                  type="button"
                  onClick={onClearFilters}
                  className="rounded-lg border px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.14em] transition-all duration-200 hover:-translate-y-[1px]"
                  style={{ borderColor: `${C.cyan}55`, color: C.cyan, background: `${C.cyan}12` }}
                >
                  clear type filters
                </button>
              ) : deepOnly || depthFloor ? (
                <button
                  type="button"
                  onClick={() => {
                    onDeepOnly?.(false)
                    onClearFilters?.()
                  }}
                  className="rounded-lg border px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.14em] transition-all duration-200 hover:-translate-y-[1px]"
                  style={{ borderColor: `${C.pos}55`, color: C.pos, background: `${C.pos}12` }}
                >
                  show all pairs
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-relaxed text-white/35">
        <ArrowRight size={11} />
        <span>
          <b style={{ color: C.pos }}>Green</b> funding is paid to you, <b style={{ color: C.neg }}>red</b> is paid by
          you. Net APR is the realised 7-day differential minus taker fees and estimated slippage on both legs over a
          30-day hold; breakeven is the carry needed to cover that round trip.
        </span>
        <span className="inline-flex items-center gap-1">
          <Zap size={10} style={{ color: C.warn }} /> Thin book = under $25k depth on the weaker leg.
        </span>
      </p>
    </Panel>
  )
}
