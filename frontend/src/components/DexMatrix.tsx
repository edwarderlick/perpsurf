import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Search, Star, TriangleAlert } from 'lucide-react'
import { C, apr, agoLabel, dexColor, fundingView, pct, price, usd, fundingTone, carryTone } from '../lib/format'
import { AssetLogo, VenueLogo } from '../lib/logos'
import { FundingCountdown } from './trader-bits'
import { Chip, Kinetic, LiveDot, Meter, Panel, SectionTitle, Segmented, Skeleton } from './ui-bits'

type Market = {
  key: string
  dex: string
  dexName: string
  base: string
  mark: number | null
  fundingApr: number
  funding8h: number
  fundingRaw: number
  premiumBps: number | null
  basisPct: number | null
  zScore: number | null
  oiUsd: number | null
  vol24h: number
  volChangePct: number | null
  pxChange24h: number | null
  maxLeverage: number | null
  intervalHours?: number | null
  ratePerInterval?: number | null
  defaultRate?: boolean
  nextFundingAt?: number | null
  spreadVsMedianPct: number | null
}

const COLUMNS: { id: string; label: string; sort?: string; align?: 'left' | 'right'; hint?: string }[] = [
  { id: 'venue', label: 'Venue' },
  { id: 'mark', label: 'Mark', align: 'right' },
  { id: 'spread', label: 'Δ vs venue mid', align: 'right', hint: 'mark price vs the average across every venue listing this asset' },
  { id: 'funding', label: 'Funding · native', align: 'right', sort: 'absFunding', hint: 'the rate the venue charges over its own settlement interval, shown in each cell' },
  { id: 'apr', label: 'Funding APR', align: 'right', sort: 'fundingApr', hint: 'annualised from the venue’s own funding interval' },
  { id: 'z', label: 'σ vs 30d', align: 'right', sort: 'zScore' },
  { id: 'vol', label: '24h volume', align: 'right', sort: 'vol24h' },
  { id: 'vchg', label: 'Δ vol', align: 'right', sort: 'volChange' },
  { id: 'oi', label: 'Open interest', align: 'right', sort: 'oiUsd' },
  { id: 'lev', label: 'Max lev', align: 'right' },
  { id: 'liquidity', label: 'Liquidity', align: 'right' },
]

function liquidityScore(m: Market): number {
  const log = (v: number, lo: number, hi: number) =>
    v <= 0 ? 0 : Math.max(0, Math.min(1, (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))))
  return Math.round(
    100 * (0.42 * log(m.oiUsd || 0, 5e4, 8e8) + 0.38 * log(m.vol24h || 0, 5e4, 8e8) + 0.2 * log(m.vol24h || 0, 2e4, 2e8))
  )
}

export function DexMatrix({
  markets,
  isLoading,
  sort,
  onSortChange,
  onFocus,
  pinned,
  onPin,
  focusAsset,
  onClearFocus,
}: {
  markets: Market[]
  isLoading: boolean
  sort: string
  onSortChange: (s: string) => void
  onFocus: (key: string) => void
  pinned: Set<string>
  onPin: (m: Market) => void
  focusAsset: string | null
  onClearFocus: () => void
}) {
  const [mode, setMode] = useState<'multi' | 'all'>('multi')
  const [query, setQuery] = useState('')

  // with a single live venue in the roster there is nothing to compare across
  // venues — fall back to the full universe instead of showing an empty table
  const multiBases = useMemo(() => {
    const byBase = new Map<string, number>()
    for (const m of markets) byBase.set(m.base, (byBase.get(m.base) || 0) + 1)
    return [...byBase.values()].filter((n) => n > 1).length
  }, [markets])
  const effectiveMode = multiBases > 0 ? mode : 'all'

  const noFundingCount = useMemo(
    () => markets.filter((m) => m.fundingApr === null || m.fundingApr === undefined).length,
    [markets]
  )

  const rows = useMemo(() => {
    const byBase = new Map<string, Market[]>()
    for (const m of markets) {
      if (!byBase.has(m.base)) byBase.set(m.base, [])
      byBase.get(m.base)!.push(m)
    }
    let list = markets
    if (effectiveMode === 'multi') list = markets.filter((m) => (byBase.get(m.base)?.length || 0) > 1)
    if (focusAsset) list = list.filter((m) => m.base === focusAsset)
    // rows with no funding feed are counted, not shown: a rate matrix cannot
    // print a rate that does not exist
    list = list.filter((m) => m.fundingApr !== null && m.fundingApr !== undefined)
    if (query.trim()) {
      const q = query.trim().toLowerCase()
      list = list.filter((m) => m.base.toLowerCase().includes(q) || m.dexName.toLowerCase().includes(q))
    }
    return list.slice(0, 140)
  }, [markets, effectiveMode, query, focusAsset])

  const grouped = useMemo(() => {
    const map = new Map<string, Market[]>()
    for (const r of rows) {
      if (!map.has(r.base)) map.set(r.base, [])
      map.get(r.base)!.push(r)
    }
    return [...map.entries()]
  }, [rows])

  return (
    <Panel padding="p-5 sm:p-6">
      <SectionTitle
        label="DEX matrix"
        hint={`${
          focusAsset
            ? `${focusAsset} across every venue that lists it`
            : effectiveMode === 'multi'
              ? 'assets trading on more than one venue'
              : multiBases === 0
                ? 'every live market on the venues with a feed'
                : 'full live universe'
        }${noFundingCount ? ` · ${noFundingCount} markets have no funding feed and are not listed here` : ''}`}
        accent={C.cyan}
        right={
          <div className="flex flex-wrap items-center gap-2">
            {focusAsset ? (
              <Chip size="sm" active color={C.purple} onClick={onClearFocus}>
                {focusAsset} ✕
              </Chip>
            ) : null}
            {multiBases > 0 ? (
              <Segmented
                options={[
                  { value: 'multi', label: 'cross-venue' },
                  { value: 'all', label: 'all markets' },
                ]}
                value={mode}
                onChange={(v) => setMode(v as 'multi' | 'all')}
              />
            ) : null}
            <div
              className="flex items-center gap-2 rounded-full border-2 px-3 py-1.5"
              style={{ borderColor: 'rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.02)' }}
            >
              <Search size={12} className="text-white/35" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="filter market"
                className="w-[120px] bg-transparent text-[12px] font-bold uppercase tracking-[0.12em] outline-none placeholder:text-white/25"
              />
            </div>
          </div>
        }
      />

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[1080px] border-separate border-spacing-y-1.5">
          <thead className="ps-sticky">
            <tr>
              {COLUMNS.map((col) => (
                <th
                  key={col.id}
                  title={col.hint}
                  onClick={() => col.sort && onSortChange(col.sort)}
                  className={`px-3 py-2 text-[12px] font-black uppercase tracking-[0.16em] text-white/45 ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  } ${col.sort ? 'cursor-pointer select-none hover:text-white/70' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    {col.label}
                    {col.sort === sort ? <ArrowDown size={10} style={{ color: C.cyan }} /> : null}
                    {col.sort && col.sort !== sort ? <ArrowUp size={10} className="opacity-20" /> : null}
                  </span>
                </th>
              ))}
              <th className="px-3 pb-1" />
            </tr>
          </thead>
          <tbody>
            {isLoading && !rows.length
              ? Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={COLUMNS.length + 1} className="px-3">
                      <Skeleton className="h-[42px] w-full" />
                    </td>
                  </tr>
                ))
              : grouped.map(([base, group]) => (
                  <GroupRows
                    key={base}
                    base={base}
                    group={group}
                    onFocus={onFocus}
                    onPin={onPin}
                    pinned={pinned}
                  />
                ))}
          </tbody>
        </table>
        {!rows.length && !isLoading ? (
          <div className="rounded-2xl border-2 border-white/10 px-4 py-8 text-center text-[12px] text-white/40">
            No markets match this view. Try clearing the filters or switching to “all markets”.
          </div>
        ) : null}
      </div>
    </Panel>
  )
}

function GroupRows({
  base,
  group,
  onFocus,
  onPin,
  pinned,
}: {
  base: string
  group: Market[]
  onFocus: (key: string) => void
  onPin: (m: Market) => void
  pinned: Set<string>
}) {
  const sorted = [...group].sort((a, b) => b.vol24h - a.vol24h)
  const multi = sorted.length > 1
  return (
    <>
      {multi ? (
        <tr>
          <td colSpan={COLUMNS.length + 1} className="px-3 pt-3">
            <div className="flex items-center gap-3">
              <span className="text-[13px] font-black uppercase tracking-[0.16em]" style={{ color: C.purple }}>
                {base}
              </span>
              <span className="h-[2px] flex-1" style={{ background: `linear-gradient(90deg, ${C.purple}55, transparent)` }} />
              <span className="text-[12px] font-bold uppercase tracking-[0.16em] text-white/35">
                {sorted.length} {sorted.length === 1 ? 'venue' : 'venues'} · live feed
              </span>
            </div>
          </td>
        </tr>
      ) : null}
      {sorted.map((m) => {
        const fv = fundingView(m)
        const color = dexColor(m.dex)
        const liq = liquidityScore(m)
        const isPinned = pinned.has(m.key)
        return (
          <tr
            key={m.key}
            className="ps-row group cursor-pointer"
            onClick={() => onFocus(m.key)}
          >
            <td className="rounded-l-xl border-y border-l border-white/[0.05] px-3 py-3">
              <div className="flex items-center gap-3">
                <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: `${color}12` }}>
                  <VenueLogo id={m.dex} name={m.dexName} size={25} />
                </span>
                <div className="flex items-center gap-2.5">
                  <AssetLogo base={m.base} size={26} />
                  <div>
                    <div className="text-[13px] font-black uppercase tracking-[0.06em]" style={{ color }}>
                      {m.dexName}
                    </div>
                    <div className="text-[12px] uppercase tracking-[0.1em] text-white/40">
                      {m.base}
                    </div>
                  </div>
                </div>
              </div>
            </td>
            <td className="ps-tabular border-y border-white/[0.05] px-3 py-3 text-right text-[12.5px] font-bold">
              {price(m.mark)}
            </td>
            <td className="border-y border-white/[0.05] px-3 py-3 text-right">
              {m.spreadVsMedianPct !== null && Math.abs(m.spreadVsMedianPct) > 0.0005 ? (
                <span
                  className="ps-tabular text-[12px] font-bold"
                  style={{ color: carryTone(m.spreadVsMedianPct) }}
                >
                  {m.spreadVsMedianPct > 0 ? '+' : ''}
                  {m.spreadVsMedianPct.toFixed(3)}%
                </span>
              ) : (
                <span className="text-[12px] text-white/25">—</span>
              )}
            </td>
            <td className="border-y border-white/[0.05] px-3 py-3 text-right">
              <div
                className="flex flex-col items-end gap-[3px]"
                title={
                  fv.hours === null
                    ? `${m.dexName} does not publish a funding interval — no APR claim is made`
                    : `${m.dexName} settles every ${fv.hours}h · ${fv.aprLabel} computed from that interval`
                }
              >
                <span className="flex items-center gap-1.5">
                  <span className="ps-tabular text-[13px] font-bold" style={{ color: fundingTone(-(fv.ratePct ?? 0)) }}>
                    {fv.ratePct === null ? '—' : (fv.ratePct * 100).toFixed(4)}%
                  </span>
                  {m.defaultRate ? (
                    <span title="this venue publishes one identical rate for hundreds of unrelated markets — treat it as a placeholder, not a market price">
                      <TriangleAlert size={12} style={{ color: C.neg }} />
                    </span>
                  ) : Math.abs(m.fundingApr) > 3 ? (
                    <span title="this rate is far outside the normal range — verify on the venue">
                      <TriangleAlert size={12} style={{ color: C.warn }} />
                    </span>
                  ) : null}
                </span>
                <span className="text-[12px] uppercase tracking-[0.08em] text-white/45">
                  native {fv.intervalLabel}
                </span>
                <FundingCountdown at={m.nextFundingAt ?? null} compact />
              </div>
            </td>
            <td className="border-y border-white/[0.05] px-3 py-3 text-right">
              <span className="ps-tabular text-[12.5px] font-black" style={{ color: fundingTone(-(fv.aprPct ?? 0)) }}>
                {fv.aprLabel === 'apr n/a' ? '—' : `${(fv.aprPct! * 100).toFixed(1)}%`}
              </span>
            </td>
            <td className="border-y border-white/[0.05] px-3 py-3 text-right">
              {m.zScore === null || m.zScore === undefined || !isFinite(m.zScore) ? (
                <span className="text-[12px] text-white/25" title="no 30 day funding history for this market — nothing to measure it against">
                  n/a
                </span>
              ) : (
                <span
                  className="ps-tabular text-[12px] font-bold"
                  style={{ color: Math.abs(m.zScore) > 2 ? '#ffd9a0' : 'rgba(255,255,255,0.6)' }}
                >
                  {m.zScore.toFixed(1)}
                </span>
              )}
            </td>
            <td className="ps-tabular border-y border-white/[0.05] px-3 py-3 text-right text-[12.5px]">
              {usd(m.vol24h)}
            </td>
            <td className="border-y border-white/[0.05] px-3 py-3 text-right">
              {m.volChangePct !== null ? (
                <span
                  className="ps-tabular text-[12px] font-bold"
                  style={{ color: carryTone(m.volChangePct) }}
                >
                  {m.volChangePct >= 0 ? '+' : ''}
                  {Math.round(m.volChangePct)}%
                </span>
              ) : (
                <span className="text-[12px] text-white/25">—</span>
              )}
            </td>
            <td className="ps-tabular border-y border-white/[0.05] px-3 py-3 text-right text-[12.5px]">
              {usd(m.oiUsd)}
            </td>
            <td className="border-y border-white/[0.05] px-3 py-3 text-right">
              {m.maxLeverage ? (
                <span className="ps-tabular text-[12px] font-bold text-white/70">{m.maxLeverage}x</span>
              ) : (
                <span className="text-[12px] uppercase tracking-[0.12em] text-white/25">deployer</span>
              )}
            </td>
            <td className="border-y border-white/[0.05] px-3 py-3">
              <div className="flex items-center justify-end gap-2">
                <div className="w-[70px]">
                  <Meter value={liq} color={liq < 40 ? '#ffd9a0' : C.cyan} height={5} />
                </div>
                <span className="ps-tabular w-[26px] text-right text-[12px] font-bold text-white/50">
                  <Kinetic value={liq} format={(v) => `${Math.round(v)}`} />
                </span>
              </div>
            </td>
            <td className="rounded-r-xl border-y border-r border-white/[0.05] px-3 py-3">
              <div className="flex items-center justify-end gap-1.5">
                {liq < 40 ? (
                  <span title="Thin venue — size carefully">
                    <TriangleAlert size={12} style={{ color: '#ffd9a0' }} />
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onPin(m)
                  }}
                  className="rounded-lg border-2 p-1.5 transition-all duration-300 hover:-translate-y-[2px]"
                  style={{
                    borderColor: isPinned ? `${C.green}88` : 'rgba(255,255,255,0.1)',
                    color: isPinned ? C.green : 'rgba(255,255,255,0.4)',
                  }}
                >
                  <Star size={11} />
                </button>
                <ChevronRight
                  size={14}
                  className="text-white/25 transition-transform duration-300 group-hover:translate-x-1 group-hover:text-white/70"
                />
              </div>
            </td>
          </tr>
        )
      })}
    </>
  )
}

export function UniverseHeat({
  markets,
  onFocus,
}: {
  markets: Market[]
  onFocus: (key: string) => void
}) {
  const top = useMemo(
    () =>
      [...markets]
        .sort((a, b) => Math.abs(b.zScore ?? 0) - Math.abs(a.zScore ?? 0))
        .slice(0, 18),
    [markets]
  )
  return (
    <Panel padding="p-5">
      <SectionTitle
        label="Funding extremes"
        hint="largest deviation from each market's own 30d"
        accent={C.purple}
        right={
          <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/35">
            <LiveDot color={C.purple} size={7} /> sigma ranked
          </span>
        }
      />
      <div className="mt-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {top.map((m) => {
          const color = dexColor(m.dex)
          const intensity = Math.min(1, Math.abs(m.zScore ?? 0) / 6)
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => onFocus(m.key)}
              className="group relative overflow-hidden rounded-2xl border-2 p-3 text-left transition-all duration-300 hover:-translate-y-[3px]"
              style={{
                borderColor: `${color}33`,
                background: `linear-gradient(140deg, ${color}${Math.round(intensity * 22)
                  .toString(16)
                  .padStart(2, '0')}, rgba(255,255,255,0.012))`,
              }}
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[13px] font-black uppercase tracking-[0.06em]">{m.base}</div>
                  <div className="text-[12px] uppercase tracking-[0.14em]" style={{ color }}>
                    {m.dexName}
                  </div>
                </div>
                <span
                  className="ps-tabular rounded-full px-2 py-[3px] text-[12px] font-black"
                  style={{
                    background: `${color}1f`,
                    color,
                  }}
                >
                  {m.zScore === null || m.zScore === undefined || !isFinite(m.zScore)
                    ? 'no 30d history'
                    : `${m.zScore > 0 ? '+' : ''}${m.zScore.toFixed(1)}σ`}
                </span>
              </div>
              <div className="mt-3 flex items-end justify-between">
                <div>
                  <div className="text-[12px] uppercase tracking-[0.16em] text-white/35">funding apr</div>
                  <div
                    className="ps-tabular text-[15px] font-black"
                    style={{ color: fundingTone(-m.fundingApr) }}
                  >
                    {apr(m.fundingApr, 1)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[12px] uppercase tracking-[0.16em] text-white/35">basis</div>
                  <div className="ps-tabular text-[12.5px] font-bold text-white/70">
                    {m.basisPct !== null ? pct(m.basisPct, 3) : '—'}
                  </div>
                </div>
              </div>
              <div className="mt-2 text-[12px] uppercase tracking-[0.12em] text-white/25">
                vol {usd(m.vol24h)} · updated {agoLabel(Date.now())}
              </div>
            </button>
          )
        })}
      </div>
    </Panel>
  )
}
