/**
 * The filtered board: every setup that survives the current ranking + filters,
 * in one scannable table. This is what re-orders the instant a ranking pill or
 * a filter changes — the rows below are the live result set, not a fixed top-3.
 */
import { useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Calculator, ChevronRight, ChevronDown, TriangleAlert } from 'lucide-react'
import {
  C,
  RANK_LABEL,
  agoLabel,
  apr,
  carryTone,
  dexColor,
  riskTone,
  usd,
  depthOf,
  econOf,
  hasFundingHistory,
  tierOf,
} from '../lib/format'
import { AssetLogo, VenueLogo } from '../lib/logos'
import { FundingCountdown } from './trader-bits'

/** breakeven hold in hours or days — never a bare number */
function beLabel(hours?: number | null) {
  if (hours === null || hours === undefined || !isFinite(hours) || hours <= 0) return '—'
  return hours < 48 ? `${hours.toFixed(1)}h` : `${(hours / 24).toFixed(1)}d`
}

/** how much we trust the numbers behind a setup */
function confTone(confidence?: string) {
  switch (confidence) {
    case 'live':
      return { label: 'live api', fg: C.pos, bg: 'rgba(0,229,176,0.12)', ring: 'rgba(0,229,176,0.34)' }
    case 'partial':
      return { label: 'partial', fg: C.warn, bg: 'rgba(232,196,138,0.12)', ring: 'rgba(232,196,138,0.32)' }
    case 'price-only':
      return { label: 'price only', fg: '#c6c0ff', bg: 'rgba(198,192,255,0.12)', ring: 'rgba(198,192,255,0.3)' }
    case 'unverified':
      return { label: 'unverified', fg: C.neg, bg: 'rgba(255,124,143,0.14)', ring: 'rgba(255,124,143,0.36)' }
    default:
      return { label: 'no feed', fg: 'rgba(255,255,255,0.55)', bg: 'rgba(255,255,255,0.06)', ring: 'rgba(255,255,255,0.16)' }
  }
}

export type MatchRow = {
  key: string
  base: string
  kind: string
  kindLabel: string
  headline: string
  legs: any[]
  metrics: Record<string, any>
  scores: { total: number; reliability?: number | null; liquidity?: number | null }
  risk: { points: number; grade: string }
  rank?: number
  confidence?: string
  confidenceLabel?: string
  flags?: Record<string, boolean | undefined>
  quality?: { verified: boolean; checked: boolean; label: string; issues?: string[]; reasons?: string[]; modelled?: boolean } | null
}

function LegChip({ leg }: { leg: any }) {
  const color = dexColor(leg?.dex)
  const long = leg?.side === 'long'
  return (
    <span
      className="flex items-center gap-1.5 rounded-lg px-1.5 py-[3px]"
      style={{ background: `${color}12`, boxShadow: `inset 0 0 0 1px ${color}2e` }}
      title={`${long ? 'Long' : 'Short'} ${leg?.dexName} · ${leg?.key}`}
    >
      {long ? (
        <ArrowUpRight size={11} style={{ color: C.pos }} />
      ) : (
        <ArrowDownRight size={11} style={{ color: C.neg }} />
      )}
      <VenueLogo id={leg?.dex} name={leg?.dexName} size={14} />
      <span className="text-[12px] font-bold tracking-[0.02em]" style={{ color }}>
        {leg?.dexName}
      </span>
    </span>
  )
}

export function MatchesTable({
  rows,
  total,
  rankMode,
  filterSummary,
  onSelect,
  onSimulate,
  onClearFilters,
  loading,
  visible = 20,
  ranked,
  verified,
  caution = 0,
  sweepAt,
  nowTick,
}: {
  rows: MatchRow[]
  total: number
  /** the page's frozen counts — the heading prints exactly what the chip prints */
  ranked: number
  verified: number
  /** tier 2 — on the board, but on data we cannot verify */
  caution?: number
  /** when the sweep behind these numbers finished */
  sweepAt?: number
  nowTick?: number
  rankMode: string
  filterSummary: string[]
  onSelect: (key: string) => void
  onSimulate: (key: string) => void
  onClearFilters: () => void
  loading?: boolean
  /** how many rows to render — the header always reports the true match count */
  visible?: number
}) {
  // the heat scale follows the same figure the ranking does — the $10k net APR
  const maxNet = Math.max(
    ...rows.slice(0, 40).map((r) => {
      const e = econOf(r)
      return Math.abs(e.oneShot ? e.net10k ?? 0 : e.net10kApr ?? 0)
    }),
    0.05
  )
  // The board opens on its best 15 rows — a verified-first list long enough to
  // trade from, short enough to read. Everything else is one tap away.
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? rows : rows.slice(0, Math.max(15, visible))

  return (
    <section className="overflow-hidden rounded-2xl border" style={{ borderColor: C.border, background: C.panel }}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3" style={{ borderColor: C.border }}>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[13px] font-black uppercase tracking-[0.14em] text-white">Matching setups</span>
          {/* the same numbers, in the same words, as the result chip above —
              both read the one counts object, so the heading cannot disagree */}
          <span
            className="ps-tabular rounded-full px-2.5 py-[3px] text-[12px] font-black"
            style={{ background: `${C.cyan}1c`, color: C.cyan, boxShadow: `inset 0 0 0 1px ${C.cyan}44` }}
          >
            {ranked}
            <span className="text-white/60">
              {' '}setups · {verified} verified{caution ? ` · ${caution} caution` : ''}
            </span>
            {rows.length !== ranked ? <span className="text-white/50"> · showing {rows.length}</span> : null}
            {total > ranked ? <span className="text-white/50"> · {total} in sweep</span> : null}
          </span>
          <span className="text-[12px] uppercase tracking-[0.14em] text-white/40">
            ranked by {RANK_LABEL[rankMode] || rankMode}
          </span>
          {/* these numbers only move when a sweep finishes, so the heading says
              which sweep they belong to */}
          {sweepAt ? (
            <span
              className="text-[12px] uppercase tracking-[0.14em] text-white/35"
              title="the ranked and verified counts only change when a sweep completes"
            >
              updated {agoLabel(sweepAt, nowTick ?? Date.now())}
            </span>
          ) : null}
        </div>
        {filterSummary.length ? (
          <div className="flex flex-wrap items-center gap-2">
            {filterSummary.map((f) => (
              <span
                key={f}
                className="rounded-full px-2.5 py-[3px] text-[12px] font-bold uppercase tracking-[0.12em]"
                style={{ background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.62)', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.1)' }}
              >
                {f}
              </span>
            ))}
            <button
              type="button"
              onClick={onClearFilters}
              className="rounded-full px-2.5 py-[3px] text-[12px] font-black uppercase tracking-[0.12em] transition-colors duration-200"
              style={{ color: C.neg, background: `${C.neg}14` }}
            >
              clear
            </button>
          </div>
        ) : null}
      </div>

      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="ps-sticky text-[12px] uppercase tracking-[0.14em] text-white/45">
                <th className="w-[46px] px-3 py-2.5 text-left font-bold">#</th>
                <th className="ps-sticky-col left-0 px-3 py-2.5 text-left font-bold">asset</th>
                <th className="px-3 py-2.5 text-left font-bold">setup</th>
                <th className="px-3 py-2.5 text-left font-bold">legs</th>
                <th
                  className="px-2 py-2.5 text-right font-bold"
                  title="net APR after fees and slippage at $10k per leg — the figure the board gates and ranks on"
                >
                  net apr · $10k
                </th>
                <th className="px-2 py-2.5 text-right font-bold">depth</th>
                <th className="px-2 py-2.5 text-right font-bold">next</th>
                <th className="px-2 py-2.5 text-right font-bold">
                  {rankMode === 'edge' ? 'net edge / day · $10k' : 'score'}
                </th>
                <th className="px-3 py-2.5 text-right font-bold" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => {
                /**
                 * The same frozen economics the card, the drawer and the
                 * simulator print, at the size the board ranks on: $10k per leg.
                 * This used to be the $25k figure while the gate and the sort
                 * used the $10k one — so the column and the ranking disagreed
                 * and a negative row could look positive.
                 */
                const e = econOf(r)
                const net = e.oneShot ? e.net10k ?? 0 : e.net10kApr ?? 0
                const perDay = e.netPerDay10k ?? 0
                const depth = depthOf(r)
                const hot = Math.abs(net) > maxNet * 0.6
                return (
                  <tr
                    key={r.key}
                    className="ps-row cursor-pointer border-t transition-colors duration-150"
                    style={{ borderColor: 'rgba(255,255,255,0.05)' }}
                    onClick={() => onSelect(r.key)}
                  >
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className="ps-tabular flex h-[22px] w-[26px] items-center justify-center rounded-md text-[12px] font-black"
                        style={{
                          color: i < 3 ? '#0B0E13' : 'rgba(255,255,255,0.55)',
                          background: i < 3 ? C.cyan : 'rgba(255,255,255,0.05)',
                        }}
                      >
                        {i + 1}
                      </span>
                    </td>
                    <td className="ps-cell-sticky left-0 px-3 py-2.5 align-middle">
                      <div className="flex items-center gap-2.5">
                        <AssetLogo base={r.base} size={22} />
                        <div className="leading-tight">
                          <div className="text-[13px] font-black tracking-[0.02em] text-white">{r.base}</div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[12px] uppercase tracking-[0.08em] text-white/50">
                            <span>{r.risk?.grade} risk</span>
                            <span
                              className="rounded px-1.5 py-[1px] font-bold"
                              style={{
                                background: confTone(r.confidence).bg,
                                color: confTone(r.confidence).fg,
                                boxShadow: `inset 0 0 0 1px ${confTone(r.confidence).ring}`,
                              }}
                              title="what the venues behind this setup publish"
                            >
                              {confTone(r.confidence).label}
                            </span>
                            {hasFundingHistory(r) ? null : (
                              <span className="rounded px-1.5 py-[1px]" style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.5)' }}>
                                no history yet
                              </span>
                            )}
                            {r.flags?.checkData || r.flags?.defaultRate ? (
                              <span
                                className="flex items-center gap-1 rounded px-1.5 py-[1px] font-bold"
                                style={{ background: 'rgba(232,196,138,0.14)', color: C.warn }}
                                title="the rate looks like a venue default or sits far outside the normal range"
                              >
                                <TriangleAlert size={10} /> check data
                              </span>
                            ) : null}
                            {!r.quality?.verified && (r.quality?.modelled || (r.quality?.issues || []).includes('depth-modelled')) ? (
                              <span
                                className="rounded px-1.5 py-[1px] font-bold"
                                style={{ background: 'rgba(198,192,255,0.14)', color: C.purple }}
                                title="depth modelled from venue liquidity, not a measured order book"
                              >
                                modelled
                              </span>
                            ) : null}
                            {/* which tier of the board this row is on — tier 1 is
                                verified, tier 2 is tradable but unverified, and
                                the tooltip is the reason, in the gate's own words */}
                            {tierOf(r) === 2 ? (
                              <span
                                className="rounded px-1.5 py-[1px] font-black uppercase tracking-[0.08em]"
                                style={{
                                  background: 'rgba(232,196,138,0.16)',
                                  color: C.warn,
                                  boxShadow: 'inset 0 0 0 1px rgba(232,196,138,0.4)',
                                }}
                                title={
                                  ((r.quality?.reasons || [])[0] as string) ||
                                  'unverified data, but the carry clears fees at $10k per leg'
                                }
                              >
                                caution
                              </span>
                            ) : tierOf(r) === 1 ? (
                              <span
                                className="rounded px-1.5 py-[1px] font-black uppercase tracking-[0.08em]"
                                style={{
                                  background: 'rgba(63,223,180,0.16)',
                                  color: C.pos,
                                  boxShadow: 'inset 0 0 0 1px rgba(63,223,180,0.4)',
                                }}
                                title="verified — measured order book on both legs, all legs fund under 300% APR"
                              >
                                verified
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-white/60">
                        {r.kindLabel}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(r.legs || []).map((l, li) => (
                          <LegChip key={`${l?.dex}-${li}`} leg={l} />
                        ))}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right align-middle">
                      <div className="flex flex-col items-end leading-tight">
                        <span
                          className="ps-tabular text-[14px] font-black"
                          style={{
                            color: carryTone(net),
                            textShadow: hot ? `0 0 18px ${carryTone(net)}55` : 'none',
                          }}
                        >
                          {apr(net, 1)}
                        </span>
                        <span className="text-[12px] uppercase tracking-[0.08em] text-white/45">
                          {e.oneShot ? 'one shot · if the gap closes' : `be ${beLabel(e.breakevenHours)}`}
                        </span>
                      </div>
                    </td>
                    <td className="ps-tabular px-2 py-2.5 text-right align-middle text-[12px] font-bold text-white/60">
                      {depth === null ? '—' : usd(depth)}
                    </td>
                    <td className="px-2 py-2.5 text-right align-middle">
                      <FundingCountdown at={r.legs?.find((l) => l?.nextFundingAt)?.nextFundingAt ?? null} compact />
                    </td>
                    <td className="px-2 py-2.5 text-right align-middle">
                      <span
                        className="ps-tabular text-[12.5px] font-black"
                        style={{
                          color:
                            rankMode === 'edge'
                              ? carryTone(perDay)
                              : r.scores?.total >= 70
                                ? C.green
                                : r.scores?.total >= 50
                                  ? C.cyan
                                  : '#ffd9a0',
                        }}
                        title={
                          rankMode === 'edge'
                            ? 'the number this list is sorted by: net edge per day at $10k per leg, after fees and slippage'
                            : 'composite score (net edge, stability, reliability, liquidity)'
                        }
                      >
                        {rankMode === 'edge'
                          ? `${perDay >= 0 ? '+' : ''}${(perDay * 100).toFixed(4)}%`
                          : Math.round(r.scores?.total ?? 0)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          title="open this pair in the position simulator"
                          onClick={(e) => {
                            e.stopPropagation()
                            onSimulate(r.key)
                          }}
                          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-black uppercase tracking-[0.08em] transition-all duration-200 hover:-translate-y-[1px]"
                          style={{ background: `${C.pos}16`, color: C.pos, boxShadow: `inset 0 0 0 1px ${C.pos}38` }}
                        >
                          <Calculator size={12} /> simulate
                        </button>
                        <ChevronRight size={14} className="text-white/25" />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {rows.length > Math.max(15, visible) || showAll ? (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-[12px] uppercase tracking-[0.1em] text-white/50"
              style={{ borderColor: C.border }}
            >
              <span>
                {showAll
                  ? `all ${rows.length} setups shown`
                  : `top ${shown.length} of ${rows.length} setups${total > rows.length ? ` · ${total} in this sweep` : ''}`}
              </span>
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-200 hover:-translate-y-[1px]"
                style={{ background: `${C.cyan}16`, color: C.cyan, boxShadow: `inset 0 0 0 1px ${C.cyan}44` }}
              >
                {showAll ? 'show the top 15' : `show all ${rows.length} setups`}
                <ChevronDown size={12} style={{ transform: showAll ? 'rotate(180deg)' : 'none' }} />
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2 p-5">
          <span className="text-[12.5px] font-black uppercase tracking-[0.1em] text-white/70">
            {loading ? 'scanning every venue…' : 'no setup passes the current filters'}
          </span>
          <p className="max-w-[620px] text-[12px] leading-relaxed text-white/45">
            {loading
              ? 'The board fills as soon as this sweep lands.'
              : 'Relax a filter — or clear them all — and the board repopulates from the same live sweep.'}
          </p>
          {!loading ? (
            <button
              type="button"
              onClick={onClearFilters}
              className="rounded-lg px-3 py-1.5 text-[12px] font-black uppercase tracking-[0.14em] transition-transform duration-200 hover:-translate-y-[1px]"
              style={{ background: `${C.cyan}1a`, color: C.cyan, boxShadow: `inset 0 0 0 1px ${C.cyan}44` }}
            >
              clear filters
            </button>
          ) : null}
        </div>
      )}
    </section>
  )
}

export default MatchesTable
