import { useMemo, useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  Check,
  ChevronDown,
  Copy,
  Flame,
  Pin,
  Share2,
  TriangleAlert,
} from 'lucide-react'
import {
  C,
  KIND_SHORT,
  apr,
  dexColor,
  kindTone,
  riskTone,
  usd,
  fundingTone,
  carryTone,
  fundingView,
  nativeRate,
  netOf,
  econOf,
  econAt,
  qualityOf,
  tierOf,
} from '../lib/format'
import { AssetLogo, VenueLogo } from '../lib/logos'
import { FundingCountdown, SparkStrip } from './trader-bits'
import { Chip, Kinetic, LiveDot, Meter, Panel, ScoreRing, Sparkline, TiltCard } from './ui-bits'

export type Leg = {
  key: string
  dex: string
  dexName: string
  base: string
  side: string
  mark: number | null
  fundingApr: number
  funding8h: number
  oiUsd: number | null
  vol24h: number
  maxLeverage: number | null
  takerFee: number | null
  intervalHours?: number | null
  ratePerInterval?: number | null
  nextFundingAt?: number | null
  bookDepthUsd?: number | null
  bookSlip10k?: number | null
  bookSlip50k?: number | null
  feed?: Record<string, boolean> | null
  defaultRate?: boolean
}

export type Opportunity = {
  key: string
  kind: string
  kindLabel: string
  base: string
  headline: string
  subline: string
  legs: Leg[]
  dexes: string[]
  // the engine emits numbers, strings and short series here depending on kind
  metrics: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  scores: {
    total: number
    apy: number
    /** null when the pair has no funding history — shown as "n/a", never as 50 */
    stability: number | null
    reliability: number | null
    liquidity: number
    signal?: number
  }
  risk: { points: number; grade: string }
  flags?: Record<string, boolean | undefined>
  confidence?: string
  confidenceLabel?: string
  rank?: number
  quality?: {
    verified: boolean
    checked: boolean
    label: string
    issues?: string[]
    reasons?: string[]
    /** depth came from a model, not a book we read — never VERIFIED */
    modelled?: boolean
  }
  /** a leg funds above 300% APR: never ranked, whatever the toggles say */
  neverRanked?: boolean
  profitable?: boolean
  unprofitable50k?: boolean
  unprofitable10k?: boolean
  /** hedged = two-leg arb or price spread · unhedged = single-leg funding outlier */
  bucket?: 'hedged' | 'unhedged' | 'signal'
  hedged?: boolean
}

const SIGNAL_KINDS = new Set(['basis', 'flow'])

/** breakeven hold, always in hours or days — never a raw number */
function beLabel(hours?: number | null) {
  if (hours === null || hours === undefined || !isFinite(hours) || hours <= 0) return '—'
  if (hours < 48) return `${hours.toFixed(1)}h`
  return `${(hours / 24).toFixed(1)}d`
}

/** how much we trust the numbers, driven by what the venues publish */
function confTone(confidence?: string) {
  switch (confidence) {
    case 'live':
      return { label: 'live API', fg: C.pos, bg: 'rgba(0,229,176,0.12)', ring: 'rgba(0,229,176,0.34)' }
    case 'partial':
      return { label: 'partial feed', fg: C.warn, bg: 'rgba(232,196,138,0.12)', ring: 'rgba(232,196,138,0.32)' }
    case 'price-only':
      return { label: 'price only', fg: '#c6c0ff', bg: 'rgba(198,192,255,0.12)', ring: 'rgba(198,192,255,0.3)' }
    case 'unverified':
      return { label: 'illiquid / unverified', fg: C.neg, bg: 'rgba(255,124,143,0.14)', ring: 'rgba(255,124,143,0.36)' }
    default:
      return { label: 'no feed', fg: 'rgba(255,255,255,0.5)', bg: 'rgba(255,255,255,0.06)', ring: 'rgba(255,255,255,0.16)' }
  }
}

function LegRow({ leg, compact }: { leg: Leg; compact?: boolean }) {
  const rate = nativeRate(leg)
  const fv = fundingView(leg)
  const long = leg.side === 'long'
  const color = dexColor(leg.dex)
  return (
    <div
      className="flex min-w-0 items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors duration-200"
      style={{ borderColor: `${color}33`, background: `${color}0d` }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl" style={{ background: `${color}14` }}>
          <VenueLogo id={leg.dex} name={leg.dexName} size={22} />
          <span
            className="absolute -bottom-1 -right-1 flex h-[15px] w-[15px] items-center justify-center rounded-full"
            style={{ background: '#05070a', color, boxShadow: `inset 0 0 0 1px ${color}55` }}
          >
            {long ? <ArrowUpRight size={10} /> : <ArrowDownRight size={10} />}
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div
            className="truncate text-[12.5px] font-black uppercase tracking-[0.1em]"
            style={{ color }}
            title={`${leg.dexName} · ${leg.key}`}
          >
            {leg.dexName}
          </div>
          <div className="truncate text-[12px] uppercase tracking-[0.1em] text-white/45" title={leg.key}>
            {long ? 'LONG' : 'SHORT'} · {leg.key}
            {!compact && leg.maxLeverage ? ` · ${leg.maxLeverage}x` : ''}
          </div>
        </div>
      </div>
      {/* the rate, the annualised figure and the countdown each get their own
          line — on a narrow spread card they used to collide */}
      <div className="flex shrink-0 flex-col items-end gap-1 text-right">
        {/* the venue's own rate over its own interval — never an annualised
            figure wearing an interval label */}
        <div
          className="ps-tabular whitespace-nowrap text-[14px] font-black"
          style={{ color: fundingTone(long ? -(fv.ratePct ?? 0) : fv.ratePct ?? 0) }}
          title={
            fv.hours === null
              ? `${leg.dexName} does not publish a funding interval — no APR claim is made`
              : `${leg.dexName} settles every ${fv.hours}h · ${fv.aprLabel} computed from that interval`
          }
        >
          {fv.rateLabel}
          <span className="ml-1 text-[12px] font-bold text-white/50">{fv.intervalLabel}</span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <span className="whitespace-nowrap text-[12px] uppercase tracking-[0.1em] text-white/45" title="annualised from the venue's own interval">
            {fv.aprLabel}
          </span>
          <FundingCountdown at={leg.nextFundingAt ?? null} compact />
        </div>
      </div>
    </div>
  )
}

/** a complete, copyable trade plan — venues, size, expected funding, breakeven, risks */
function setupText(opp: Opportunity) {
  const m = opp.metrics || {}
  const legs = opp.legs || []
  const long = legs.find((l) => l.side === 'long')
  const short = legs.find((l) => l.side === 'short')
  const size = 25000
  const hold = (m.holdDays as number) || 7
  // native interval rates, exactly what the card and the drawer show
  const rateOf = (l?: Leg) => {
    if (!l) return 'n/a'
    const r = nativeRate(l)
    return r.pct === null || !isFinite(r.pct) ? 'no rate' : `${(r.pct * 100).toFixed(4)}% / ${r.hours}h`
  }
  const econ = econOf(opp)
  const quality = qualityOf(opp)
  const perDay = econ.edgePerDay * size
  const lines = [`PerpSurf trade plan — ${opp.base} (${opp.kindLabel || opp.kind})`]
  lines.push(`Size: $${size.toLocaleString()} per leg${opp.kind === 'spread' ? '' : ` · hold ${econ.holdDays || hold} days`}`)
  if (long) lines.push(`LONG  ${long.dexName}  ${rateOf(long)}  (${long.key})`)
  if (short) lines.push(`SHORT ${short.dexName}  ${rateOf(short)}  (${short.key})`)
  if (opp.kind === 'spread') {
    lines.push(`Price gap now: ${((m.spreadPct as number) || 0).toFixed(3)}% · one-shot trade, not an annualised yield`)
    lines.push(`Net if the gap closes: ${((m.oneShotPct as number) || 0).toFixed(3)}% after fees and slippage`)
  } else {
    // the same number the card and the share card print, then the per-8h detail
    // under its own label — one value, one wording, every surface
    lines.push(
      `Raw funding gap: ${econ.rawGapApr === null ? 'n/a' : `${(econ.rawGapApr * 100).toFixed(1)}% APR (annualised)`}`
    )
    if (m.fundingSpread8h !== undefined)
      lines.push(`Funding Δ per 8h: ${(((m.fundingSpread8h as number) || 0) * 100).toFixed(4)}%`)
    // the board's own figure first — the one the gate and the ranking use
    lines.push(
      `Net after fees + slippage at $10k per leg: ${
        econ.net10k === null
          ? 'n/a'
          : `${(econ.net10k * 100).toFixed(3)}% over the hold · ${
              econ.net10kApr === null ? 'n/a' : (econ.net10kApr * 100).toFixed(1) + '% APR (annualised)'
            } · ${((econ.netPerDay10k ?? 0) * 100).toFixed(4)}% of notional per day`
      }`
    )
    lines.push(
      `Expected funding per day at $10k: $${(((econ.netPerDay10k ?? 0) * 10000)).toFixed(2)} on $10k per leg`
    )
  }
  if (econ.net10k !== null)
    lines.push(`Net @ $10k on live books: ${(econ.net10k * 100).toFixed(2)}%${econ.measured10k ? ' (measured)' : ' (modelled from venue liquidity)'}`)
  if (econ.net50k !== null)
    lines.push(`Net @ $50k on live books: ${(econ.net50k * 100).toFixed(2)}%${econ.measured50k ? ' (measured)' : ' (modelled from venue liquidity)'}${econ.unprofitable50k ? ' — NEGATIVE, this trade does not carry $50k' : ''}`)
  lines.push(`Breakeven hold: ${beLabel(econ.breakevenHours)}`)
  lines.push(
    `Round-trip cost: ${((m.costPct as number) || 0).toFixed(3)}% (fees ${((m.feePct as number) || 0).toFixed(3)}% + slippage ${((m.slipPct as number) || 0).toFixed(3)}% est.)`
  )

  // ---- risks: only things that are true of THIS pair, on THIS pair's venues
  const venues = legs.map((l) => l.dexName)
  const risks: string[] = []
  const thinLegs = legs.filter((l) => l.bookDepthUsd !== null && l.bookDepthUsd !== undefined && l.bookDepthUsd < 25000)
  const bookless = legs.filter((l) => l.bookDepthUsd === null || l.bookDepthUsd === undefined)
  if (thinLegs.length) risks.push(`thin book on ${thinLegs.map((l) => l.dexName).join(' + ')} — size down`)
  if (bookless.length) risks.push(`${bookless.map((l) => l.dexName).join(' + ')} publishes no order book, so depth is unverified`)
  if (!Array.isArray(m.series) || !(m.series as number[]).length)
    risks.push(`no funding history for ${venues.join(' ↔ ')} yet`)
  if (opp.flags?.defaultRate) risks.push(`${venues.join(' / ')} is publishing a default rate for ${opp.base} — verify on the venue`)
  if (opp.flags?.wideFunding) risks.push('a leg is funding above 300% APR — check the venue before trusting it')
  if (opp.flags?.recentFlip) risks.push(`the differential flipped inside the last 8 hours on ${venues.join(' ↔ ')}`)
  if (econ.unprofitable50k) risks.push('net turns negative at $50k on the live book')
  if (!quality.verified)
    risks.push(`UNVERIFIED — ${quality.reasons.length ? quality.reasons.join('; ') : 'a leg has no measured book or implausible funding'}`)
  if (!risks.length) risks.push(`funding can decay on ${venues.join(' / ')} — the breakeven above is your stop`)
  lines.push(`Main risks: ${risks.join('; ')}`)
  lines.push(
    `Data: ${
      quality.verified
        ? 'VERIFIED (measured book on every leg, funding within 300% APR)'
        : `${quality.modelled ? 'MODELLED' : 'UNVERIFIED'} — ${quality.reasons.join('; ') || 'see board'}`
    } · ${opp.confidenceLabel || opp.confidence || 'unknown'} · score ${opp.scores?.total ?? '—'} · ${opp.risk?.grade ?? '—'} risk`
  )
  return lines.join('\n')
}

async function copySetup(opp: Opportunity) {
  const text = setupText(opp)
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
      return true
    } catch {
      return false
    }
  }
}

export function OpportunityCard({
  opp,
  variant = 'wide',
  rank,
  onExpand,
  onSelect,
  onPin,
  onShare,
  onSimulate,
  pinned,
  highlight,
}: {
  opp: Opportunity
  variant?: 'hero' | 'wide' | 'compact'
  /** position on the current board — rank 1 is the top setup */
  rank?: number
  onExpand?: () => void
  onSelect?: () => void
  onPin?: () => void
  onShare?: () => void
  onSimulate?: () => void
  pinned?: boolean
  /** this is the setup a shared link pointed at — ring it so it cannot be missed */
  highlight?: boolean
}) {
  const tone = kindTone(opp.kind)
  const isSignal = SIGNAL_KINDS.has(opp.kind)
  const m = opp.metrics
  const econ = econOf(opp)
  const netInfo = netOf(opp)
  const netValue = netInfo.value
  const holdDays = econ.holdDays || 7
  const netIsOneShot = netInfo.kind === 'one-shot'
  const netApr = (m.netApr as number) || 0
  const quality = qualityOf(opp)
  const measured10k = m.measured10k as { netPct: number; netApr: number | null } | null | undefined
  const measured50k = m.measured50k as { netPct: number; netApr: number | null } | null | undefined
  // the verdict is the engine's, from the same frozen block every other surface
  // reads — the card cannot decide $50k is fine while the spreads table says it
  // is not
  const unprofitable50k = Boolean(econ.unprofitable50k ?? (econ.net50k !== null && econ.net50k <= 0))
  const hero = variant === 'hero'
  const compact = variant === 'compact'

  const series = (m.series as number[] | undefined) || []
  const checkData = Boolean(opp.flags?.checkData || opp.flags?.defaultRate) || quality.checked
  const [copied, setCopied] = useState(false)

  const flags = opp.flags || {}

  return (
    <TiltCard
      strength={hero ? 7 : 5}
      glow={tone}
      className="h-full"
      onClick={onSelect}
      data-setup-key={opp.key}
      data-setup-highlight={highlight ? '1' : undefined}
    >
      <Panel
        glow={tone}
        padding={hero ? 'p-5 sm:p-6' : 'p-5'}
        className={`h-full transition-transform duration-500 ${hero ? 'ps-accent' : ''} ${
          highlight ? 'ps-setup-focus' : ''
        }`}
      >
        <span className="ps-watermark" aria-hidden="true" style={{ color: tone }}>
          {opp.base.slice(0, 10)}
        </span>
        <div className="relative flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Chip size="sm" active color={tone}>
                {KIND_SHORT[opp.kind] || opp.kind}
              </Chip>
              {flags.recentFlip ? (
                <Chip size="sm" active color="#ff9d9d">
                  flip
                </Chip>
              ) : null}
              {flags.thin ? (
                <Chip size="sm" active color="#ffd9a0">
                  thin venue
                </Chip>
              ) : null}
              {flags.spikeOnly ? (
                <Chip size="sm" active color="#ffd9a0">
                  spike only
                </Chip>
              ) : null}
              {flags.extreme ? (
                <Chip size="sm" active color={C.purple}>
                  <Flame size={11} className="mr-1 inline" /> extreme
                </Chip>
              ) : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              {rank ? (
                <span
                  className="flex h-[26px] min-w-[26px] items-center justify-center rounded-lg px-2 text-[13px] font-black ps-tabular"
                  style={{
                    background: rank === 1 ? 'rgba(177,255,194,0.16)' : 'rgba(255,255,255,0.06)',
                    color: rank === 1 ? C.green : 'rgba(255,255,255,0.6)',
                    boxShadow: `inset 0 0 0 1px ${rank === 1 ? 'rgba(177,255,194,0.4)' : 'rgba(255,255,255,0.12)'}`,
                  }}
                  title={rank === 1 ? 'best setup on this board' : `rank ${rank} of this board`}
                >
                  #{rank}
                </span>
              ) : null}
              <AssetLogo base={opp.base} size={hero ? 38 : compact ? 24 : 30} />
              {tierOf(opp) === 1 ? (
                <span
                  className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(0,229,176,0.12)', color: C.pos, boxShadow: 'inset 0 0 0 1px rgba(0,229,176,0.32)' }}
                  title="tier 1 — measured book on both legs, all legs fund under 300% APR, clears fees at $10k and $50k"
                >
                  verified
                </span>
              ) : tierOf(opp) === 2 ? (
                <span
                  className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(232,196,138,0.16)', color: C.warn, boxShadow: 'inset 0 0 0 1px rgba(232,196,138,0.42)' }}
                  title={(opp as any).tierReason || 'tier 2 — tradable with caution: net positive after fees at $10k, but the evidence behind it is not verified'}
                >
                  caution
                </span>
              ) : null}
              {quality.checked ? (
                <span
                  className="flex items-center gap-1 rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(232,196,138,0.14)', color: C.warn, boxShadow: 'inset 0 0 0 1px rgba(232,196,138,0.36)' }}
                  title={quality.reasons.join(' · ') || 'check this data on the venue'}
                >
                  <TriangleAlert size={12} /> check data
                </span>
              ) : null}
              {!quality.verified && quality.modelled ? (
                <span
                  className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(198,192,255,0.14)', color: C.purple, boxShadow: 'inset 0 0 0 1px rgba(198,192,255,0.36)' }}
                  title={quality.reasons.join(' · ') || 'depth modelled from venue liquidity — not a measured book'}
                >
                  modelled
                </span>
              ) : null}
              {!quality.verified && !quality.modelled ? (
                <span
                  className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(255,124,143,0.14)', color: C.neg, boxShadow: 'inset 0 0 0 1px rgba(255,124,143,0.36)' }}
                  title={quality.reasons.join(' · ') || 'unverified data'}
                >
                  unverified
                </span>
              ) : null}
              {unprofitable50k ? (
                <span
                  className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(255,124,143,0.18)', color: C.neg, boxShadow: 'inset 0 0 0 1px rgba(255,124,143,0.45)' }}
                  title="measured on the live books, this trade loses money at $50k per leg"
                >
                  unprofitable at $50k
                </span>
              ) : null}
              {!quality.verified && quality.reasons.length ? (
                <span className="text-[12px] leading-tight text-white/45">{quality.reasons[0]}</span>
              ) : null}
              <h3
                className={`font-black uppercase leading-[1.05] tracking-[-0.01em] ${
                  hero ? 'text-[28px] sm:text-[36px]' : compact ? 'text-[19px]' : 'text-[23px]'
                }`}
              >
                {opp.base}
              </h3>
            </div>
            <p className={`mt-1.5 ${hero ? 'text-[13px]' : 'text-[12px]'} font-bold text-white/65`}>
              {opp.headline}
            </p>
            {!compact ? (
              <p className="mt-1 text-[12px] leading-relaxed text-white/40">{opp.subline}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <span
                className="rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                style={{
                  background: confTone(opp.confidence).bg,
                  color: confTone(opp.confidence).fg,
                  boxShadow: `inset 0 0 0 1px ${confTone(opp.confidence).ring}`,
                }}
                title="what the venues behind this setup publish"
              >
                {confTone(opp.confidence).label}
              </span>
              {series.length >= 4 ? (
                <span className="rounded-md px-2 py-[3px] text-[12px] font-bold uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.6)' }}
                >
                  history ✓
                </span>
              ) : (
                <span className="rounded-md px-2 py-[3px] text-[12px] font-bold uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.45)' }}
                  title="this venue pair publishes no funding history yet — the strip fills as our own tape builds"
                >
                  no history yet
                </span>
              )}
              {checkData ? (
                <span
                  className="flex items-center gap-1 rounded-md px-2 py-[3px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ background: 'rgba(232,196,138,0.14)', color: C.warn }}
                  title="this rate is far outside the normal range for the venue — check the source before trading"
                >
                  <TriangleAlert size={11} /> check data
                </span>
              ) : null}
            </div>
            <ScoreRing
              score={opp.scores.total}
              size={hero ? 104 : 78}
              color={tone}
              label={isSignal ? 'SIGNAL' : 'SCORE'}
              stroke={hero ? 8 : 6}
            />
            <div className="flex gap-1.5">
              {onPin ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onPin()
                  }}
                  title="Pin"
                  className="rounded-xl border-2 p-2 transition-all duration-300 hover:-translate-y-[2px]"
                  style={{
                    borderColor: pinned ? `${C.green}88` : 'rgba(255,255,255,0.12)',
                    color: pinned ? C.green : 'rgba(255,255,255,0.5)',
                  }}
                >
                  <Pin size={13} />
                </button>
              ) : null}
              {onShare ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onShare()
                  }}
                  title="Share this setup — link, PNG and an X post"
                  aria-label="Share this setup"
                  className="rounded-xl border-2 p-2 transition-all duration-300 hover:-translate-y-[2px]"
                  style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.5)' }}
                >
                  <Share2 size={13} />
                </button>
              ) : null}
              {onExpand ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onExpand()
                  }}
                  title="Open detail"
                  className="rounded-xl border-2 p-2 transition-all duration-300 hover:-translate-y-[2px]"
                  style={{ borderColor: `${tone}66`, color: tone }}
                >
                  <ChevronDown size={13} />
                </button>
              ) : null}
            </div>
          </div>
        </div>

        <div className={`mt-5 grid gap-2.5 ${opp.legs.length > 1 ? 'sm:grid-cols-2' : ''}`}>
          {opp.legs.map((leg) => (
            <LegRow key={leg.key} leg={leg} compact={compact} />
          ))}
        </div>

        {econ.net10k !== null || econ.net50k !== null ? (
          <div className="mt-4 flex flex-wrap items-stretch gap-2.5">
            <div className="flex min-w-[168px] flex-1 items-center justify-between gap-3 rounded-xl border-2 px-3 py-2" style={{ borderColor: 'rgba(255,255,255,0.10)' }}>
              <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-white/45">net @ $10k</span>
              <span className="ps-tabular text-[14px] font-black" style={{ color: carryTone(econ.net10k) }}>
                {econ.net10k !== null ? `${econ.net10k >= 0 ? '+' : ''}${(econ.net10k * 100).toFixed(2)}%` : '—'}
              </span>
            </div>
            <div className="flex min-w-[168px] flex-1 items-center justify-between gap-3 rounded-xl border-2 px-3 py-2" style={{ borderColor: 'rgba(255,255,255,0.10)' }}>
              <span className="text-[12px] font-bold uppercase tracking-[0.12em] text-white/45">net @ $50k</span>
              <span className="ps-tabular text-[14px] font-black" style={{ color: carryTone(econ.net50k) }}>
                {econ.net50k !== null ? `${econ.net50k >= 0 ? '+' : ''}${(econ.net50k * 100).toFixed(2)}%` : '—'}
              </span>
            </div>
            <span className="flex items-center rounded-xl border-2 px-3 py-2 text-[12px] uppercase tracking-[0.1em]" style={{ borderColor: 'rgba(255,255,255,0.10)', color: 'rgba(255,255,255,0.45)' }}>
              {econ.measured10k && econ.measured50k ? 'measured on live books' : 'modelled from venue liquidity'}
            </span>
          </div>
        ) : null}

        <div className={`mt-5 grid gap-4 ${hero ? 'sm:grid-cols-[1.15fr_1fr]' : ''}`}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {isSignal ? (
              <>
                <Stat
                  label="basis vs oracle"
                  value={`${(m.basisPct as number)?.toFixed(3) ?? '—'}%`}
                  color={tone}
                />
                <Stat label="premium σ" value={(m.premiumZ as number)?.toFixed(1) ?? '—'} />
                <Stat label="24h volume" value={usd(m.vol24h)} />
                <Stat label="open interest" value={usd(m.oiUsd)} />
              </>
            ) : (
              <>
                {netIsOneShot ? (
                  <>
                    <Stat
                      label="net if the gap closes · one shot"
                      value={`${((netValue ?? 0) * 100).toFixed(3)}%`}
                      color={carryTone(netValue)}
                      warn={checkData}
                    />
                    <Stat
                      label="price gap now"
                      value={`${((m.spreadPct as number) || 0).toFixed(3)}%`}
                      color={tone}
                    />
                    <Stat
                      label="expected close"
                      value={m.holdDays ? `${(m.holdDays as number).toFixed(1)}d` : '—'}
                    />
                  </>
                ) : (
                  <>
                    {/* the two numbers a trader actually trades on, kept apart:
                        what the position returns over the hold, and what that
                        annualises to. Never blended into one figure. */}
                    {/* One figure, the board's own: net after fees and slippage
                        at $10k per leg. The table column, the ranking and this
                        card all read it, so a row can never look profitable here
                        and fail the gate there. The drawer's size selector still
                        shows the other sizes, labelled with the size. */}
                    <Stat
                      label={`net over ${econ.holdDays || holdDays}d · $10k`}
                      value={`${(econ.net10k ?? 0) >= 0 ? '+' : ''}${((econ.net10k ?? 0) * 100).toFixed(3)}%`}
                      color={carryTone(econ.net10k ?? 0)}
                      warn={checkData}
                    />
                    <Stat
                      label="net APR · $10k (annualised)"
                      value={apr(econ.net10kApr, 1)}
                      color={carryTone(econ.net10kApr ?? 0)}
                      warn={checkData}
                    />
                    <Stat
                      label="net edge / day · $10k"
                      value={`${(econ.netPerDay10k ?? 0) >= 0 ? '+' : ''}${((econ.netPerDay10k ?? 0) * 100).toFixed(4)}%`}
                      color={carryTone(econ.netPerDay10k ?? 0)}
                    />
                    <Stat
                      label="breakeven hold"
                      value={beLabel(econ.breakevenHours)}
                      warn={beLabel(econ.breakevenHours) === '—'}
                    />
                    <Stat
                      label="raw funding gap · annualised"
                      value={econ.rawGapApr !== null ? apr(econ.rawGapApr, 1) : '—'}
                      color={tone}
                      warn={econ.rawGapApr === null}
                    />
                    <Stat
                      label={opp.kind === 'funding_arb' ? 'funding Δ / 8h' : 'funding now'}
                      value={
                        opp.kind === 'funding_arb'
                          ? `${(((m.fundingSpread8h as number) || 0) * 100).toFixed(4)}%`
                          : apr((m.fundingApr as number) || (m.spotApr as number) || 0, 1)
                      }
                    />
                  </>
                )}
              </>
            )}
          </div>
          <div className="flex items-end justify-between gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-bold uppercase tracking-[0.16em] text-white/35">
                realised funding differential
              </span>
              <SparkStrip
                series={series}
                source={typeof m.seriesSource === 'string' ? m.seriesSource : null}
                label={opp.base}
                width={hero ? 200 : 140}
                height={hero ? 56 : 42}
              />
            </div>
            <div className="min-w-[112px] space-y-2">
              <ScoreBar label="APY" value={opp.scores.apy} color={C.green} />
              <ScoreBar label="STAB" value={opp.scores.stability ?? null} color={C.cyan} />
              <ScoreBar label="RELI" value={opp.scores.reliability ?? null} color={C.purple} />
              <ScoreBar label="LIQ" value={opp.scores.liquidity} color="#ffd9a0" />
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
          <div className="flex items-center gap-3">
            <span
              className="ps-tabular rounded-full border-2 px-3 py-1 text-[12px] font-black uppercase tracking-[0.16em]"
              style={{ borderColor: `${riskTone(opp.risk.grade)}77`, color: riskTone(opp.risk.grade) }}
            >
              {opp.risk.grade} risk
            </span>
            {m.flipRate !== undefined ? (
              <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">
                flip rate {Math.round(((m.flipRate as number) || 0) * 100)}%
              </span>
            ) : null}
            {m.reversionHours !== undefined ? (
              <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">
                reversion {Math.round((m.reversionHours as number) || 0)}h
              </span>
            ) : null}
            {m.volChangePct !== undefined && opp.kind === 'flow' ? (
              <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">
                volume {Math.round((m.volChangePct as number) || 0)}% vs yesterday
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {onSimulate ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onSimulate()
                }}
                className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-200 hover:-translate-y-[1px]"
                style={{ borderColor: `${C.pos}55`, color: C.pos, background: `${C.pos}12` }}
                title="open this pair in the position simulator"
              >
                <Calculator size={12} /> open in simulator
              </button>
            ) : null}
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation()
                const ok = await copySetup(opp)
                if (ok) {
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1600)
                }
              }}
              className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-black uppercase tracking-[0.12em] transition-all duration-200 hover:-translate-y-[1px]"
              style={{
                borderColor: copied ? `${C.pos}66` : C.border,
                color: copied ? C.pos : 'rgba(255,255,255,0.6)',
              }}
              title="copy asset, venues and rates"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'copied' : 'copy trade plan'}
            </button>
            <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/35">
              <span className="ps-live-pulse flex items-center">
                <LiveDot color={tone} size={7} />
              </span>
              live
            </span>
          </div>
        </div>

        {!compact ? (
          <div className="mt-3 flex items-center gap-2 text-[12px] text-white/35">
            {flags.thin ? (
              <>
                <TriangleAlert size={12} className="shrink-0" style={{ color: '#ffd9a0' }} />
                <span>
                  One leg trades {usd(Math.min(...opp.legs.map((l) => l.vol24h || 0)))} a day — size
                  carefully.
                </span>
              </>
            ) : (
              <span>
                Liquidity floor {usd(Math.min(...opp.legs.map((l) => l.vol24h || 0)))}/day · both legs
                clear the execution filter.
              </span>
            )}
          </div>
        ) : null}
      </Panel>
    </TiltCard>
  )
}

function Stat({
  label,
  value,
  color = C.white,
  warn,
}: {
  label: string
  value: string
  color?: string
  warn?: boolean
}) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.12em] text-white/50">
        {label}
        {warn ? (
          <span title="verify this figure against the venue before trading">
            <TriangleAlert size={11} style={{ color: C.warn }} />
          </span>
        ) : null}
      </div>
      <div className="ps-tabular mt-1 text-[16px] font-black leading-none" style={{ color }}>
        {value}
      </div>
    </div>
  )
}

/**
 * A score we could not measure is printed as "n/a" with an empty meter. A
 * neutral 50/100 would read as a real, middling measurement.
 */
function ScoreBar({ label, value, color }: { label: string; value: number | null; color: string }) {
  const known = value !== null && value !== undefined && isFinite(value)
  return (
    <div title={known ? undefined : 'no funding history for this pair yet — this score cannot be measured'}>
      <div className="flex items-center justify-between text-[12px] font-bold uppercase tracking-[0.16em] text-white/35">
        <span>{label}</span>
        {known ? (
          <Kinetic value={value as number} format={(v) => `${Math.round(v)}`} className="text-white/60" />
        ) : (
          <span className="text-[12px] font-black uppercase tracking-[0.1em] text-white/40">n/a</span>
        )}
      </div>
      <div className="mt-1">
        <Meter value={known ? (value as number) : 0} color={known ? color : 'rgba(255,255,255,0.12)'} height={4} />
      </div>
    </div>
  )
}
