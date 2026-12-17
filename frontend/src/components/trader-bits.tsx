/**
 * High-signal trader primitives: next-funding countdowns, realised funding
 * strips and tradable-depth bars. Everything renders real data or an explicit
 * "building" state — never a decorative shape pretending to be history.
 */
import { C } from '../lib/format'

/* ------------------------------------------------------------- countdowns */

/**
 * Venues publish next-settlement stamps in seconds, milliseconds or
 * microseconds, and a few publish placeholders decades out. Normalise, then
 * refuse anything that cannot be a real next settlement — a countdown reading
 * "20739906d" is worse than no countdown at all.
 */
function toMs(at: number): number | null {
  if (!isFinite(at) || at <= 0) return null
  let ms = at
  if (ms > 1e15) ms = ms / 1000 // microseconds
  else if (ms < 1e11) ms = ms * 1000 // seconds
  const delta = ms - Date.now()
  if (delta < -90_000) return null // already settled
  if (delta > 48 * 3600_000) return null // not a plausible next settlement
  return ms
}

export function countdownLabel(at: number | null | undefined): string | null {
  if (!at || !isFinite(at)) return null
  const ms = toMs(at)
  if (ms === null) return null
  const total = Math.max(0, Math.round((ms - Date.now()) / 60_000))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h >= 24) return `in ${Math.floor(h / 24)}d ${h % 24}h`
  if (h > 0) return `in ${h}h ${String(m).padStart(2, '0')}m`
  return `in ${m}m`
}

export function FundingCountdown({
  at,
  compact,
  color = 'rgba(255,255,255,0.5)',
}: {
  at: number | null | undefined
  compact?: boolean
  color?: string
}) {
  const ms = at !== null && at !== undefined && isFinite(at) ? toMs(at) : null
  const label = ms === null ? null : countdownLabel(ms)
  if (!label || ms === null) {
    return (
      <span
        className={`inline-flex items-center whitespace-nowrap ${compact ? 'text-[12px]' : 'text-[12px]'} font-bold uppercase tracking-[0.06em] text-white/35`}
        title="the venue publishes no usable next-funding timestamp"
      >
        next —
      </span>
    )
  }
  const soon = ms - Date.now() < 15 * 60_000
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap ${compact ? 'text-[12px]' : 'text-[12px]'} font-bold uppercase tracking-[0.06em]`}
      style={{ color: soon ? C.warn : color }}
      title="next funding settlement"
    >
      <span
        className="h-[5px] w-[5px] shrink-0 rounded-full"
        style={{ background: soon ? C.warn : 'rgba(255,255,255,0.28)' }}
      />
      {label}
    </span>
  )
}

/* ------------------------------------------------------------ spark strips */

/**
 * Realised hourly funding differential, drawn as a zero-based strip. Green bars
 * above the line = the carry was in your favour during that hour.
 */
export function SparkStrip({
  series,
  width = 78,
  height = 22,
  source,
  label,
}: {
  series?: number[] | null
  width?: number
  height?: number
  source?: string | null
  label?: string
}) {
  const pts = Array.isArray(series) ? series.filter((v) => isFinite(v)) : []
  if (pts.length < 4) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-[3px] text-[12px] font-bold uppercase tracking-[0.1em]"
        style={{ background: 'rgba(255,255,255,0.03)', color: 'rgba(255,255,255,0.32)', boxShadow: `inset 0 0 0 1px ${C.border}` }}
        title="This venue pair has no published funding history yet — the strip fills as the engine samples both books."
      >
        <span className="block h-[2px] w-6 rounded-full" style={{ background: 'repeating-linear-gradient(90deg, rgba(255,255,255,0.3) 0 3px, transparent 3px 6px)' }} />
        building
      </span>
    )
  }
  const max = Math.max(...pts.map((v) => Math.abs(v)), 1e-9)
  const step = width / (pts.length - 1)
  const zero = height / 2
  const scale = (v: number) => zero - (v / max) * (height / 2 - 1.5)
  const line = pts.map((v, i) => `${(i * step).toFixed(2)},${scale(v).toFixed(2)}`).join(' ')
  const last = pts[pts.length - 1]
  const tone = last >= 0 ? C.pos : C.neg
  return (
    <span
      className="inline-flex items-center"
      title={`${label ? `${label} · ` : ''}realised hourly funding differential (${source === 'venue' ? 'venue history' : source === 'session' ? 'engine samples' : 'warehouse history'})`}
    >
      <svg width={width} height={height} className="overflow-visible">
        <line x1={0} y1={zero} x2={width} y2={zero} stroke="rgba(255,255,255,0.14)" strokeWidth={1} />
        <polyline points={line} fill="none" stroke={tone} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" opacity={0.95} />
        <circle cx={width} cy={scale(last)} r={1.9} fill={tone} />
      </svg>
    </span>
  )
}

/* --------------------------------------------------------------- depth bar */

export function DepthBar({
  value,
  max,
  width = 64,
  source,
}: {
  value: number | null | undefined
  max: number
  width?: number
  /** how the depth was measured: an L2 snapshot, an RFQ quote, or a pool */
  source?: string | null
}) {
  if (value === null || value === undefined || !isFinite(value)) {
    return <span className="text-[12px] text-white/25">—</span>
  }
  const ratio = Math.max(0, Math.min(1, max > 0 ? value / max : 0))
  const tone = value >= 250000 ? C.pos : value >= 50000 ? C.cyan : C.warn
  const sourceLabel =
    source === 'rfq'
      ? 'a measured RFQ quote for a $100k ticket'
      : source === 'pool'
        ? 'pool reserves, not an order book'
        : 'a measured L2 snapshot'
  return (
    <span
      className="inline-flex flex-col items-end gap-[3px]"
      title={`tradable depth on the thinner leg: ${Math.round(value).toLocaleString('en-US')} USD — ${sourceLabel}`}
    >
      <span className="ps-tabular text-[12px] font-black" style={{ color: value >= 50000 ? 'rgba(255,255,255,0.82)' : C.warn }}>
        {value >= 1e6 ? `$${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `$${Math.round(value / 1e3)}K` : `$${Math.round(value)}`}
      </span>
      <span className="block h-[3px] overflow-hidden rounded-full" style={{ width, background: 'rgba(255,255,255,0.08)' }}>
        <span className="block h-full rounded-full" style={{ width: `${Math.max(4, ratio * 100)}%`, background: tone, opacity: 0.85 }} />
      </span>
    </span>
  )
}
