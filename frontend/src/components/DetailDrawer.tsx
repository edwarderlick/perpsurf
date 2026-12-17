import { useMemo, useState } from 'react'
import ReactECharts from 'echarts-for-react'
import { ArrowLeft, Clock, Droplets, Layers, Share2, Waves, X } from 'lucide-react'
import {
  C,
  agoLabel,
  apr,
  countdownToNextHour,
  dexColor,
  fundingView,
  nativeRateLabel,
  pct,
  qualityOf,
  price,
  usd,
  usdExact,
  fundingTone,
  carryTone,
  econOf,
} from '../lib/format'
import { AssetLogo, VenueLogo } from '../lib/logos'
import { Chip, GlowButton, Kinetic, LiveDot, Meter, Panel, SectionTitle, Skeleton, Sparkline } from './ui-bits'
import { useTicks } from '../lib/hooks'
import { OpportunityCard, type Opportunity } from './OpportunityCard'

/**
 * The same economics the card and the simulator show — net over the hold, the
 * annualised figure and breakeven — read from the one size ladder the engine
 * publishes, so the three surfaces can never disagree.
 */
function DrawerEconomics({ opp }: { opp: Opportunity }) {
  // the engine's own ladder, untouched — the drawer is a view of the frozen
  // economics, never a second calculator
  const sizes = useMemo(() => {
    const e = econOf(opp)
    const m = (opp.metrics || {}) as any
    const out: { label: string; net: number | null; apr: number | null; be: number | null; measured: boolean }[] = []
    // each rung carries its own breakeven: a bigger position pays more slippage,
    // so it needs a longer hold before it pays for itself
    if (e.net10k !== null)
      out.push({ label: '$10k', net: e.net10k, apr: e.net10kApr, be: e.breakeven10k, measured: e.measured10k })
    if (e.netPct !== null)
      out.push({
        label: `$${Math.round((e.sizeUsd || 25000) / 1000)}k`,
        net: e.netPct,
        apr: e.netApr,
        be: e.breakevenAtSize,
        measured: true,
      })
    if (e.net50k !== null)
      out.push({ label: '$50k', net: e.net50k, apr: e.net50kApr, be: e.breakeven50k, measured: e.measured50k })
    void m
    const seen = new Set<string>()
    return out.filter((r) => (seen.has(r.label) ? false : (seen.add(r.label), true)))
  }, [opp])
  const [pick, setPick] = useState(0)
  const row = sizes[Math.min(pick, Math.max(0, sizes.length - 1))]
  const m = (opp.metrics || {}) as any
  const holdDays = econOf(opp).holdDays || 7
  const oneShot = opp.kind === 'spread'
  const beLabel = (h: number | null | undefined) => (h && h > 0 ? (h < 48 ? `${h.toFixed(1)}h` : `${(h / 24).toFixed(1)}d`) : '—')

  return (
    <Panel padding="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionTitle
          label="economics"
          hint={oneShot ? 'one-shot price gap' : `same maths as the card and the simulator · ${holdDays}d hold`}
          accent={C.green}
        />
        {sizes.length > 1 ? (
          <div className="flex items-center gap-1.5">
            {sizes.map((s, i) => (
              <Chip key={s.label} size="sm" active={i === pick} onClick={() => setPick(i)}>
                {s.label}
              </Chip>
            ))}
          </div>
        ) : null}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div className="flex flex-col gap-1">
          <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">
            {oneShot ? 'net if the gap closes' : `net over ${holdDays}d`}
          </span>
          <span className="ps-tabular text-[18px] font-black leading-none" style={{ color: carryTone(row?.net ?? null) }}>
            {oneShot
              ? `${((m.oneShotNet ?? m.oneShotPct ?? 0) as number).toFixed(3)}%`
              : row?.net === null || row?.net === undefined
                ? '—'
                : `${row.net >= 0 ? '+' : ''}${(row.net * 100).toFixed(3)}%`}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">net APR (annualised)</span>
          <span className="ps-tabular text-[18px] font-black leading-none" style={{ color: carryTone(row?.apr ?? null) }}>
            {row?.apr === null || row?.apr === undefined ? '—' : `${(row.apr * 100).toFixed(1)}%`}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">net edge / day</span>
          <span className="ps-tabular text-[18px] font-black leading-none" style={{ color: carryTone(m.realEdgePerDay) }}>
            {m.realEdgePerDay === null || m.realEdgePerDay === undefined
              ? '—'
              : `${m.realEdgePerDay >= 0 ? '+' : ''}${(m.realEdgePerDay * 100).toFixed(3)}%`}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">breakeven hold</span>
          <span className="ps-tabular text-[18px] font-black leading-none text-white/80">
            {beLabel(row?.be ?? m.breakevenHours)}
          </span>
        </div>
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-white/40">
        {sizes.length
          ? 'Net is after entry and exit fees on both legs and measured slippage, at the size shown. Open the simulator to change size and hold — the numbers move together.'
          : 'This setup has no size ladder yet — open the simulator to model it.'}
      </p>
    </Panel>
  )
}

export function DetailDrawer({
  detail,
  isLoading,
  onClose,
  onShare,
  onPickOpportunity,
  focusedOpp,
}: {
  detail: any
  isLoading: boolean
  onClose: () => void
  onShare: () => void
  onPickOpportunity: (key: string) => void
  focusedOpp: Opportunity | null
}) {
  const market = detail?.market
  const ticks = useTicks(market?.dex, market?.base)
  const history = (detail?.history || []) as { t: number; mark: number | null; oracle: number | null; fundingApr: number | null; premiumBps: number | null }[]
  const candles = (detail?.candles || []) as { t: number; c: number | null; v: number | null }[]

  const fundingOption = useMemo(() => {
    const pts = history.filter((h) => h.fundingApr !== null)
    if (pts.length < 4) return null
    const labels = pts.map((p) => new Date(p.t * 1000).toISOString().slice(5, 16).replace('T', ' '))
    return {
      grid: { left: 6, right: 6, top: 22, bottom: 20, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(6,8,12,0.94)',
        borderColor: 'rgba(198,192,255,0.3)',
        borderWidth: 1,
        textStyle: { color: '#fff', fontSize: 12 },
        formatter: (params: any[]) => {
          const i = params[0]?.dataIndex ?? 0
          const p = pts[i]
          return `<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.55">${labels[i]}</div>
            <div style="margin-top:5px">funding <b style="color:${(p.fundingApr || 0) <= 0 ? C.pos : C.neg}">${apr(p.fundingApr || 0, 2)} APR</b></div>
            <div>premium <b>${(p.premiumBps || 0).toFixed(2)} bps</b></div>
            <div>mark <b>${price(p.mark)}</b> · oracle <b>${price(p.oracle)}</b></div>`
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: 'rgba(255,255,255,0.16)' } },
        axisTick: { show: false },
        axisLabel: { color: 'rgba(255,255,255,0.35)', fontSize: 12, interval: Math.ceil(labels.length / 6) },
      },
      yAxis: [
        {
          type: 'value',
          splitLine: { lineStyle: { color: 'rgba(255,255,255,0.05)', type: 'dashed' } },
          axisLabel: { color: 'rgba(255,255,255,0.35)', fontSize: 12, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
        },
        {
          type: 'value',
          splitLine: { show: false },
          axisLabel: { color: 'rgba(255,255,255,0.25)', fontSize: 12 },
        },
      ],
      series: [
        {
          name: 'premium',
          type: 'bar',
          yAxisIndex: 1,
          data: pts.map((p) => p.premiumBps),
          itemStyle: { color: 'rgba(194,244,255,0.35)', borderRadius: [3, 3, 0, 0] },
          barMaxWidth: 4,
        },
        {
          name: 'funding apr',
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: pts.map((p) => p.fundingApr),
          lineStyle: { width: 3, color: C.purple, shadowBlur: 14, shadowColor: `${C.purple}88` },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `${C.purple}66` },
                { offset: 1, color: `${C.purple}00` },
              ],
            },
          },
        },
      ],
    }
  }, [history])

  const priceOption = useMemo(() => {
    const pts = candles.filter((c) => c.c !== null)
    if (pts.length < 4) return null
    const labels = pts.map((p) => new Date(p.t * 1000).toISOString().slice(11, 16))
    const values = pts.map((p) => p.c)
    return {
      grid: { left: 6, right: 6, top: 18, bottom: 18, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(6,8,12,0.94)',
        borderColor: 'rgba(177,255,194,0.3)',
        borderWidth: 1,
        textStyle: { color: '#fff', fontSize: 12 },
        formatter: (params: any[]) => `${labels[params[0]?.dataIndex ?? 0]} · <b>${price(values[params[0]?.dataIndex ?? 0])}</b>`,
      },
      xAxis: {
        type: 'category',
        data: labels,
        boundaryGap: false,
        axisLine: { lineStyle: { color: 'rgba(255,255,255,0.16)' } },
        axisTick: { show: false },
        axisLabel: { color: 'rgba(255,255,255,0.35)', fontSize: 12, interval: Math.ceil(labels.length / 6) },
      },
      yAxis: {
        type: 'value',
        scale: true,
        splitLine: { lineStyle: { color: 'rgba(255,255,255,0.05)', type: 'dashed' } },
        axisLabel: { color: 'rgba(255,255,255,0.35)', fontSize: 12, formatter: (v: number) => price(v) },
      },
      series: [
        {
          type: 'line',
          smooth: true,
          symbol: 'none',
          data: values,
          lineStyle: { width: 3, color: C.green, shadowBlur: 14, shadowColor: `${C.green}88` },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `${C.green}55` },
                { offset: 1, color: `${C.green}00` },
              ],
            },
          },
        },
      ],
    }
  }, [candles])

  if (isLoading || !market) {
    return (
      <Panel padding="p-6" className="h-full">
        <Skeleton className="h-[38px] w-[220px]" />
        <Skeleton className="mt-4 h-[120px] w-full" />
        <Skeleton className="mt-4 h-[220px] w-full" />
      </Panel>
    )
  }

  const color = dexColor(market.dex)
  const siblings = (detail?.siblings || []) as any[]
  const live = detail?.live
  const depth = detail?.depth
  const liquidations = detail?.liquidations
  const related = (detail?.related || []) as Opportunity[]

  return (
    <div className="space-y-4">
      {focusedOpp ? <DrawerEconomics opp={focusedOpp} /> : null}
      <Panel padding="p-5 sm:p-6" glow={color}>
        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-2 rounded-xl border-2 px-3 py-2 text-[12px] font-black uppercase tracking-[0.16em] transition-all duration-300 hover:-translate-y-[2px]"
            style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.6)' }}
          >
            <ArrowLeft size={12} /> board
          </button>
          <div className="flex items-center gap-2">
            {focusedOpp ? (
              <>
                {qualityOf(focusedOpp).verified && !qualityOf(focusedOpp).checked ? (
                  <Chip size="sm" color={C.pos} active title="both legs carry measured book depth and real funding">
                    verified
                  </Chip>
                ) : null}
                {qualityOf(focusedOpp).checked ? (
                  <Chip size="sm" color={C.warn} active title={qualityOf(focusedOpp).reasons.join(' · ') || 'check this data on the venue'}>
                    check data
                  </Chip>
                ) : null}
                {!qualityOf(focusedOpp).verified && qualityOf(focusedOpp).modelled ? (
                  <Chip
                    size="sm"
                    color={C.purple}
                    active
                    title={qualityOf(focusedOpp).reasons.join(' · ') || 'depth modelled from venue liquidity, not a measured book'}
                  >
                    modelled
                  </Chip>
                ) : null}
                {!qualityOf(focusedOpp).verified && !qualityOf(focusedOpp).modelled ? (
                  <Chip size="sm" color={C.neg} active title={qualityOf(focusedOpp).reasons.join(' · ') || 'unverified data'}>
                    unverified
                  </Chip>
                ) : null}
                {focusedOpp.unprofitable50k ? (
                  <Chip size="sm" color={C.neg} active title="measured on the live books: net turns negative at $50k per leg">
                    unprofitable at $50k
                  </Chip>
                ) : null}
              </>
            ) : null}
            <Chip size="sm" color={color} active>
              {market.dexName}
            </Chip>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border-2 p-2 transition-all duration-300 hover:-translate-y-[2px]"
              style={{ borderColor: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.5)' }}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <AssetLogo base={market.base} size={44} />
              <div>
                <h2 className="text-[34px] font-black uppercase leading-[1.08] tracking-[-0.02em]">{market.base}</h2>
                <div className="mt-1.5 flex items-center gap-2 text-[12px] uppercase tracking-[0.12em] text-white/45">
                  <VenueLogo id={market.dex} name={market.dexName} size={16} />
                  {market.dexName}
                </div>
              </div>
            </div>
            <p className="mt-2.5 text-[12px] text-white/50">
              {market.key} · mark {price(market.mark)} · oracle {price(market.oracle)}
              {market.basisPct !== null ? ` · basis ${pct(market.basisPct, 3)}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/40">
            <LiveDot color={color} size={7} />
            snapshot {agoLabel(market.snapshotAt)}
            {live ? ` · live tape ${live.nextFunding ? `next funding ${countdownToNextHour()}` : ''}` : ''}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="funding apr" value={apr(market.fundingApr, 1)} color={fundingTone(-market.fundingApr)} />
          <Stat
            label={fundingView(market).hours === null ? 'funding · interval' : `funding / ${fundingView(market).hours}h`}
            value={fundingView(market).rateLabel}
            sub={
              fundingView(market).hours === null
                ? 'this venue does not publish a funding interval'
                : `${(market.funding8h * 100).toFixed(4)}% normalised to 8h`
            }
          />
          <Stat label="open interest" value={usd(market.oiUsd)} />
          <Stat label="24h volume" value={usd(market.vol24h)} sub={market.volChangePct !== null ? `${market.volChangePct >= 0 ? '+' : ''}${Math.round(market.volChangePct)}% vs prior day` : ''} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="σ vs 30d" value={market.zScore.toFixed(2)} color={Math.abs(market.zScore) > 2 ? '#ffd9a0' : C.white} />
          <Stat label="max leverage" value={market.maxLeverage ? `${market.maxLeverage}x` : 'deployer-set'} />
          <Stat label="taker fee" value={market.takerFee ? `${(market.takerFee * 100).toFixed(3)}%` : '—'} />
          <Stat label="maker fee" value={market.makerFee ? `${(market.makerFee * 100).toFixed(3)}%` : '—'} />
        </div>

        <div className="mt-5 grid gap-3 rounded-2xl border-2 border-white/[0.08] p-4 sm:grid-cols-4">
          <Stat
            label="next funding in"
            value={countdownToNextHour()}
            color={C.green}
            sub={live?.nextFunding ? `settles ${String(live.nextFunding).slice(11, 16)} UTC` : 'hourly settlement'}
          />
          <Stat
            label="next print (carried)"
            value={apr(live?.fundingApr ?? market.fundingApr, 2)}
            sub="current rate held flat"
          />
          <Stat
            label="premium driver"
            value={market.premiumBps !== null ? `${market.premiumBps.toFixed(2)} bps` : '—'}
            sub={market.premiumBps !== null ? (market.premiumBps > 0 ? 'perp above index' : 'perp below index') : ''}
          />
          <Stat
            label={fundingView(market).hours === null ? 'funding · interval' : `funding / ${fundingView(market).hours}h`}
            value={fundingView(market).rateLabel}
            sub={`${market.history?.samples ?? 0} hourly prints in 30d · ${(market.funding8h * 100).toFixed(4)}% / 8h`}
          />
        </div>

        {live ? (
          <div className="mt-3 grid gap-3 rounded-2xl border-2 border-white/[0.08] p-4 sm:grid-cols-4">
            <Stat label="live funding" value={apr(live.fundingApr ?? 0, 2)} color={fundingTone(-(live.fundingApr ?? 0))} />
            <Stat label="live mark" value={price(live.markPrice)} />
            <Stat label="index price" value={price(live.indexPrice)} />
            <Stat label="live OI" value={usd(live.oiUsd)} />
          </div>
        ) : null}

        {depth ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-white/[0.08] p-4">
            <span className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.18em] text-white/40">
              <Droplets size={12} style={{ color: C.cyan }} /> book depth
            </span>
            <Stat label="spread" value={pct((depth.spreadPct || 0) * 100, 3)} color={C.cyan} />
            <Stat label="bid depth" value={usdExact(depth.bidDepth || 0, 0)} />
            <Stat label="ask depth" value={usdExact(depth.askDepth || 0, 0)} />
          </div>
        ) : null}
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel padding="p-5">
          <SectionTitle label="Funding history" hint="7 days hourly · purple line, cyan premium bars" accent={C.purple} />
          <div className="mt-3 h-[230px]">
            {fundingOption ? (
              <ReactECharts option={fundingOption} style={{ height: '100%', width: '100%' }} notMerge />
            ) : (
              <div className="flex h-full items-center justify-center text-[12px] text-white/35">
                no funding history for this market yet
              </div>
            )}
          </div>
        </Panel>
        <Panel padding="p-5">
          <SectionTitle label="Price tape" hint="last 72 hours · hyperliquid candles" accent={C.green} />
          <div className="mt-3 h-[230px]">
            {priceOption ? (
              <ReactECharts option={priceOption} style={{ height: '100%', width: '100%' }} notMerge />
            ) : (
              <div className="flex h-full items-center justify-center text-[12px] text-white/35">
                no candles available
              </div>
            )}
          </div>
        </Panel>
      </div>

      <Panel padding="p-5">
        <SectionTitle
          label="Session tape"
          hint="sampled by this command center while it stays open"
          accent={C.purple}
          right={
            <span className="ps-tabular text-[12px] uppercase tracking-[0.16em] text-white/35">
              {(ticks.data?.items || []).length} samples
            </span>
          }
        />
        <SessionTape items={ticks.data?.items || []} />
      </Panel>

      {siblings.length > 1 ? (
        <Panel padding="p-5">
          <SectionTitle
            label="Venue comparison"
            hint={`${siblings.length} venues list ${market.base}`}
            accent={C.cyan}
            right={
              <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/35">
                <Layers size={12} /> cross-venue
              </span>
            }
          />
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {siblings.map((s) => {
              const sc = dexColor(s.dex)
              return (
                <div
                  key={s.key}
                  className="rounded-2xl border-2 p-3.5"
                  style={{ borderColor: `${sc}33`, background: `${sc}0c` }}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <VenueLogo id={s.dex} name={s.dexName} size={20} />
                      <span className="text-[12.5px] font-black uppercase tracking-[0.06em]" style={{ color: sc }}>
                        {s.dexName}
                      </span>
                    </span>
                    <span className="ps-tabular text-[12px] font-black">{price(s.mark)}</span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-2">
                    <Mini label="funding apr" value={apr(s.fundingApr, 1)} color={fundingTone(-s.fundingApr)} />
                    <Mini label="24h vol" value={usd(s.vol24h)} />
                    <Mini label="OI" value={usd(s.oiUsd)} />
                  </div>
                  {s.spreadVsMedianPct !== null && Math.abs(s.spreadVsMedianPct) > 0.0005 ? (
                    <div className="mt-2 text-[12px] uppercase tracking-[0.12em]" style={{ color: carryTone(s.spreadVsMedianPct) }}>
                      {s.spreadVsMedianPct > 0 ? '+' : ''}
                      {s.spreadVsMedianPct.toFixed(3)}% vs venue mid
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </Panel>
      ) : null}

      {liquidations ? (
        <Panel padding="p-5">
          <SectionTitle
            label="Liquidation flow"
            hint={`${market.base} · hyperliquid, aster, lighter`}
            accent="#ffd9a0"
            right={
              <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.16em] text-white/45">
                <Waves size={12} /> latest prints ≥ $5K
              </span>
            }
          />
          <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
            {(liquidations.byVenue || []).map((v: any) => {
              const total = (v.longUsd || 0) + (v.shortUsd || 0)
              const longShare = total ? (v.longUsd || 0) / total : 0
              return (
                <div key={v.exchange} className="rounded-2xl border-2 border-white/[0.08] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-black uppercase tracking-[0.14em] text-white/70">
                      {v.exchange}
                    </span>
                    <span className="ps-tabular text-[12.5px] font-black">
                      <Kinetic value={total} format={(x) => usd(x)} />
                    </span>
                  </div>
                  <div className="mt-2.5">
                    <Meter value={longShare * 100} color="#ff9d9d" height={5} />
                  </div>
                  <div className="mt-1.5 flex justify-between text-[12px] uppercase tracking-[0.12em] text-white/35">
                    <span>long liq {Math.round(longShare * 100)}%</span>
                    <span>short {Math.round((1 - longShare) * 100)}%</span>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="ps-feed mt-4 space-y-1.5" style={{ maxHeight: 220, overflowY: 'auto' }}>
            {(liquidations.orders || []).slice(0, 12).map((o: any, i: number) => (
              <div
                key={`${o.exchange}-${o.ts}-${i}`}
                className="flex items-center justify-between gap-3 rounded-xl border-2 border-white/[0.06] px-3 py-2"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="rounded-lg px-2 py-[2px] text-[12px] font-black uppercase tracking-[0.14em]"
                    style={{
                      background: o.side === 'long' ? `${C.neg}22` : `${C.pos}22`,
                      color: o.side === 'long' ? C.neg : C.pos,
                    }}
                  >
                    {o.side}
                  </span>
                  <span className="text-[12px] font-bold">{o.exchange}</span>
                  <span className="ps-tabular text-[12px] text-white/40">@ {price(o.price)}</span>
                </span>
                <span className="ps-tabular text-[12px] font-black">{usd(o.usd)}</span>
                <span className="ps-tabular flex items-center gap-1 text-[12px] uppercase tracking-[0.12em] text-white/30">
                  <Clock size={10} /> {agoLabel(o.ts)}
                </span>
              </div>
            ))}
            {!(liquidations.orders || []).length ? (
              <div className="rounded-xl border-2 border-white/10 px-3 py-4 text-center text-[12px] text-white/35">
                No large liquidations recorded for this asset in the window.
              </div>
            ) : null}
          </div>
        </Panel>
      ) : null}

      {related.length ? (
        <div>
          <SectionTitle
            label="Setups on this asset"
            hint="scored across every venue"
            accent={C.green}
            right={
              <GlowButton color={C.cyan} onClick={onShare}>
                <Share2 size={11} className="mr-1.5 inline" /> share this setup
              </GlowButton>
            }
          />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {related.slice(0, 4).map((o) => (
              <OpportunityCard
                key={o.key}
                opp={o}
                variant="compact"
                onExpand={() => onPickOpportunity(o.key)}
                pinned={focusedOpp?.key === o.key}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Stat({ label, value, sub, color = C.white }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div>
      <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/35">{label}</div>
      <div className="ps-tabular mt-1 text-[16px] font-black leading-none" style={{ color }}>
        {value}
      </div>
      {sub ? <div className="mt-1 text-[12px] text-white/35">{sub}</div> : null}
    </div>
  )
}

function Mini({ label, value, color = C.white }: { label: string; value: string; color?: string }) {
  return (
    <div>
      <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-white/30">{label}</div>
      <div className="ps-tabular text-[12px] font-black" style={{ color }}>
        {value}
      </div>
    </div>
  )
}


function SessionTape({ items }: { items: any[] }) {
  if (!items || items.length < 2) {
    return (
      <p className="mt-3 text-[12px] leading-relaxed text-white/35">
        The engine samples hot markets every few minutes — keep PerpSurf open and this strip fills
        with a live funding and open-interest drift for {items?.[0]?.base || 'this market'}.
      </p>
    )
  }
  const funding = items.map((t) => Number(t.funding_apr) * 100)
  const oi = items.map((t) => Number(t.oi_usd || 0))
  const first = funding[0]
  const last = funding[funding.length - 1]
  const drift = last - first
  return (
    <div className="mt-3 grid gap-4 sm:grid-cols-[1fr_1fr_auto]">
      <div>
        <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/35">
          funding drift
        </div>
        <div className="mt-1 flex items-end gap-3">
          <span className="ps-tabular text-[20px] font-black" style={{ color: carryTone(drift) }}>
            {drift >= 0 ? '+' : ''}
            {drift.toFixed(2)} pts
          </span>
          <span className="text-[12px] text-white/40">
            {first.toFixed(2)}% → {last.toFixed(2)}% APR
          </span>
        </div>
      </div>
      <div>
        <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/35">
          open interest drift
        </div>
        <div className="mt-1 flex items-center gap-3">
          <Sparkline points={oi} color={C.cyan} width={140} height={34} />
          <span className="ps-tabular text-[12px] font-bold text-white/60">
            {usd(oi[0])} → {usd(oi[oi.length - 1])}
          </span>
        </div>
      </div>
      <div>
        <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/35">funding tape</div>
        <div className="mt-1">
          <Sparkline points={funding} color={C.purple} width={140} height={34} />
        </div>
      </div>
    </div>
  )
}
