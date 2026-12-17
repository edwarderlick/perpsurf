import { useEffect, useMemo, useState } from 'react'
import ReactECharts from 'echarts-for-react'
import { AlertTriangle, Clock, Gauge, Percent, Scale, Sigma, Zap } from 'lucide-react'
import { C, agoLabel, apr, econAt, econOf, reconciliation, usd, usdExact, carryTone } from '../lib/format'

const fmtPct = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(3)}%`
const fmtApr = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`)
const fmtHours = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}h`)
import { useSimulation } from '../lib/hooks'
import { AssetLogo, VenueLogo } from '../lib/logos'
import { Chip, Field, GlowButton, Panel, SectionTitle, Segmented } from './ui-bits'
import type { Opportunity } from './OpportunityCard'

export function Simulator({
  opp,
  onOpenShare,
  onRefresh,
  boardAt,
}: {
  opp: Opportunity | null
  onOpenShare?: () => void
  /** promotes the sweep waiting behind the board's refresh button */
  onRefresh?: () => void
  /** when the board sweep behind this setup finished — used to explain a mismatch */
  boardAt?: number
}) {
  // the board prices every row at $10k per leg, so the simulator opens there too
  // — the same maths banner can then say "same maths" instead of "custom size"
  const [sizeUsd, setSizeUsd] = useState(10000)
  const [holdDays, setHoldDays] = useState(7)
  const [feeMode, setFeeMode] = useState<'venue' | 'taker' | 'maker'>('venue')
  const [feeBps, setFeeBps] = useState<number | null>(null)
  const [debounced, setDebounced] = useState({ sizeUsd, holdDays, feeMode, feeBps })

  useEffect(() => {
    const id = setTimeout(() => setDebounced({ sizeUsd, holdDays, feeMode, feeBps }), 280)
    return () => clearTimeout(id)
  }, [sizeUsd, holdDays, feeMode, feeBps])

  useEffect(() => {
    setFeeBps(null)
  }, [opp?.key])

  const payload = useMemo(() => {
    if (!opp) return null
    return {
      // the setup exactly as the board shows it: the simulator prices the frozen
      // sweep, so card, drawer, copy plan and simulator cannot disagree
      opp,
      oppKey: opp.key,
      sizeUsd: debounced.sizeUsd,
      holdDays: debounced.holdDays,
      // 'venue' sends no override: the server prices each leg at the fee that
      // venue actually charges, which is what the board headline assumes
      takerBps:
        debounced.feeBps ??
        (debounced.feeMode === 'venue' ? undefined : debounced.feeMode === 'maker' ? 1.5 : 4.5),
    }
  }, [opp, debounced])

  const { data, isFetching, error } = useSimulation(payload)
  // the engine answers "available: false" when a setup is no longer in the
  // sweep — that is a normal event after a refresh, not a broken panel
  const unavailable = Boolean(data && (data as any).available === false)
  /**
   * The last answer that actually priced a trade. While the engine sweeps (or
   * while a refresh is in flight) the panel keeps showing it, labelled with its
   * age, instead of blanking every number — a priced setup must never turn into
   * "—" or into a claim that funding does not cover the fees.
   */
  const [lastGood, setLastGood] = useState<{ data: any; at: number } | null>(null)
  useEffect(() => {
    if (data && (data as any).totals) setLastGood({ data, at: Date.now() })
  }, [data])
  const shown: any = (data && (data as any).totals) || unavailable ? data : lastGood?.data || data
  const showingLastGood = Boolean(
    (!data || (data as any).available === false || error) && lastGood?.data && lastGood.data !== data
  )

  // ---------------------------------------------------------- reconciliation
  // The board headline and the simulator must agree for the same pair, size and
  // hold. If they ever drift, this logs it loudly instead of letting two
  // different numbers describe the same trade.
  const notional = Number(shown?.notional) || debounced.sizeUsd
  const simView = shown
    ? {
        netPct: shown.totals ? shown.totals.netHold / notional : null,
        netApr: shown.totals?.netApr ?? null,
        breakevenHours: shown.breakeven?.hours ?? null,
      }
    : null
  const [recon, setRecon] = useState<{
    /** same = the two agree; custom = this size/hold is not what the board quotes;
     *  moved = the sweep changed under us; mismatch = a real disagreement */
    kind: 'same' | 'custom' | 'moved' | 'mismatch'
    ok: boolean
    message: string
    board: { net: number | null; apr: number | null; be: number | null } | null
    sim: { net: number | null; apr: number | null; be: number | null } | null
    size: number
    hold: number
  } | null>(null)
  const reconKey = `${opp?.key}|${debounced.sizeUsd}|${debounced.holdDays}|${data?.generatedAt ?? ''}`
  useEffect(() => {
    if (!opp || !simView) {
      setRecon(null)
      return
    }
    // both sides of the comparison, from the frozen board snapshot on one side
    // and this simulation on the other, at the same size and hold
    const board = reconciliation(opp, debounced.sizeUsd, debounced.holdDays)
    const boardSide = { net: board.netPct, apr: board.netApr, be: board.breakevenHours }
    const simSide = {
      net: simView.netPct,
      apr: simView.netApr,
      be: simView.breakevenHours,
    }
    const fmt = (v: number | null, digits: number, suffix = '') =>
      v === null || v === undefined ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(digits)}%${suffix}`
    // "same maths" is claimed only when the two numbers are identical to the two
    // decimals they are displayed with
    const equal =
      boardSide.net !== null &&
      simSide.net !== null &&
      Math.abs(boardSide.net - simSide.net) <= 0.00005 &&
      (boardSide.apr === null || simSide.apr === null || Math.abs(boardSide.apr - simSide.apr) <= 0.00005)
    // the board quotes $10k / $25k / $50k over its own hold; a custom size or
    // hold is a different trade, not a disagreement
    const e = econOf(opp)
    const onLadder =
      [10000, 25000, 50000].includes(debounced.sizeUsd) &&
      (e.holdDays === null || e.holdDays === debounced.holdDays)
    // the simulator rebuilt the trade from the live feeds while the board still
    // shows the sweep it was rendered from
    const sweepMoved =
      !equal &&
      onLadder &&
      Number(data?.generatedAt || 0) > 0 &&
      Number(data?.builtAt || 0) > 0 &&
      (boardAt ? Math.abs(Number(data?.builtAt || 0) - boardAt) > 45_000 : false)
    const detail =
      `card ${fmt(boardSide.net, 2)} over ${debounced.holdDays}d at $${(debounced.sizeUsd / 1000).toFixed(0)}k · ` +
      `simulator ${fmt(simSide.net, 2)} over ${debounced.holdDays}d at $${(debounced.sizeUsd / 1000).toFixed(0)}k ` +
      `(APR ${fmtApr(boardSide.apr)} vs ${fmtApr(simSide.apr)} · breakeven ${fmtHours(boardSide.be)} vs ${fmtHours(simSide.be)})`
    const kind: 'same' | 'custom' | 'moved' | 'mismatch' = equal
      ? 'same'
      : !onLadder
        ? 'custom'
        : sweepMoved
          ? 'moved'
          : 'mismatch'
    const message = equal
      ? detail
      : kind === 'custom'
        ? `this size/hold is not one the board quotes (board: $${(e.sizeUsd / 1000).toFixed(0)}k over ${e.holdDays ?? 7}d) — ${detail}`
        : kind === 'moved'
          ? `a newer sweep is live (this board was built ${agoLabel(boardAt || Date.now())}) — refresh the board to move the card, the drawer, the copy plan and this simulator together`
          : `board and simulator disagree — ${detail}`
    const next = { kind, ok: equal, message, board: boardSide, sim: simSide, size: debounced.sizeUsd, hold: debounced.holdDays }
    setRecon(next)
    if (kind === 'mismatch') console.warn('[PerpSurf reconciliation]', message)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reconKey])

  const totals = shown?.totals
  const waterfall = (shown?.waterfall || []) as { label: string; value: number; kind: string }[]
  const maxAbs = Math.max(1, ...waterfall.map((w) => Math.abs(w.value)))
  const timeline = (shown?.timeline || []) as {
    hours: number
    gross: number
    net: number
    low: number
    high: number
  }[]

  const chartOption = useMemo(() => {
    if (!timeline.length) return null
    const labels = timeline.map((p) =>
      p.hours < 24 ? `${p.hours}h` : `${Math.round(p.hours / 24)}d`
    )
    const lows = timeline.map((p) => p.low)
    const band = timeline.map((p) => Math.max(0, p.high - p.low))
    const net = timeline.map((p) => p.net)
    return {
      grid: { left: 8, right: 12, top: 26, bottom: 22, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(6,8,12,0.94)',
        borderColor: 'rgba(194,244,255,0.28)',
        borderWidth: 1,
        textStyle: { color: '#fff', fontSize: 12 },
        formatter: (params: any[]) => {
          const idx = params[0]?.dataIndex ?? 0
          const p = timeline[idx]
          return `<div style="font-weight:800;letter-spacing:.08em;text-transform:uppercase;font-size:12px;opacity:.6">${labels[idx]} hold</div>
            <div style="margin-top:6px">expected <b style="color:${C.green}">${usdExact(p.net)}</b></div>
            <div>1.28σ range <b>${usdExact(p.low)} → ${usdExact(p.high)}</b></div>`
        },
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: 'rgba(255,255,255,0.18)' } },
        axisTick: { show: false },
        axisLabel: { color: 'rgba(255,255,255,0.45)', fontSize: 12, fontWeight: 700 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(255,255,255,0.06)', type: 'dashed' } },
        axisLabel: {
          color: 'rgba(255,255,255,0.4)',
          fontSize: 12,
          formatter: (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${Math.round(v)}`),
        },
      },
      series: [
        {
          name: 'floor',
          type: 'line',
          stack: 'band',
          symbol: 'none',
          lineStyle: { opacity: 0 },
          areaStyle: { opacity: 0 },
          data: lows,
        },
        {
          name: '1.28σ band',
          type: 'line',
          stack: 'band',
          symbol: 'none',
          lineStyle: { opacity: 0 },
          areaStyle: { color: 'rgba(198,192,255,0.22)' },
          data: band,
        },
        {
          name: 'expected net',
          type: 'line',
          symbol: 'circle',
          symbolSize: 6,
          smooth: true,
          lineStyle: { width: 3, color: C.green, shadowBlur: 16, shadowColor: `${C.green}88` },
          itemStyle: { color: C.green },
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
          data: net,
        },
      ],
    }
  }, [timeline])

  return (
    <Panel padding="p-5" glow={C.green}>
      <SectionTitle
        label="Position simulator"
        hint={opp ? `${opp.base} · ${opp.headline}` : 'pick an opportunity'}
        icon={opp ? <AssetLogo base={opp.base} size={26} /> : undefined}
        accent={C.green}
        right={
          isFetching ? (
            <Chip size="sm" color={C.green}>
              recalculating
            </Chip>
          ) : showingLastGood ? (
            <Chip size="sm" color="#E8C48A">
              last priced {lastGood ? agoLabel(lastGood.at) : ''}
            </Chip>
          ) : (
            <Chip size="sm" color={C.green} active>
              live model
            </Chip>
          )
        }
      />

      {showingLastGood && lastGood ? (
        <div
          className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border-2 px-3 py-2 text-[12px]"
          style={{ borderColor: 'rgba(232,196,138,0.34)', background: 'rgba(232,196,138,0.07)', color: '#E8C48A' }}
        >
          <span className="font-black uppercase tracking-[0.12em]">last priced result</span>
          <span className="text-white/70">
            from {agoLabel(lastGood.at)} — the engine is sweeping again, and these numbers are replaced the moment a
            fresh one lands.
          </span>
        </div>
      ) : null}

      {!opp ? (
        <div className="mt-5 rounded-2xl border-2 border-white/10 p-6 text-center text-[12px] text-white/40">
          Select an opportunity card to model position size, fees, breakeven and funding risk.
        </div>
      ) : unavailable ? (
        <div
          className="mt-5 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border-2 px-4 py-3 text-[12px] leading-relaxed"
          style={{ borderColor: 'rgba(232,196,138,0.34)', background: 'rgba(232,196,138,0.08)', color: '#E8C48A' }}
        >
          <span className="font-black uppercase tracking-[0.12em]">this setup left the board</span>
          <span className="text-white/70">
            {opp.base} is not in the current sweep any more — the pair stopped qualifying after the last refresh, so
            there is nothing to price. Pick another setup below; the numbers here never carry over from the old sweep.
          </span>
        </div>
      ) : error ? (
        <div
          className="mt-5 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border-2 px-4 py-3 text-[12px] leading-relaxed"
          style={{ borderColor: 'rgba(232,196,138,0.34)', background: 'rgba(232,196,138,0.08)', color: '#E8C48A' }}
        >
          <span className="font-black uppercase tracking-[0.12em]">engine busy</span>
          <span className="text-white/70">
            the simulator did not answer — it retries on its own. The board numbers above are unchanged.
          </span>
        </div>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Field label="Position size" value={sizeUsd} onChange={setSizeUsd} suffix="USD" min={1000} step={1000} color={C.white} />
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] uppercase tracking-[0.12em] text-white/40">board sizes</span>
                {[10000, 25000, 50000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setSizeUsd(v)}
                    className="rounded-lg border-2 px-2 py-1 text-[12px] font-black uppercase tracking-[0.08em] transition-all duration-200 hover:-translate-y-[1px]"
                    style={{
                      borderColor: sizeUsd === v ? `${C.cyan}aa` : 'rgba(255,255,255,0.14)',
                      color: sizeUsd === v ? C.cyan : 'rgba(255,255,255,0.6)',
                      background: sizeUsd === v ? `${C.cyan}14` : 'transparent',
                    }}
                    title="the card shows measured nets at exactly these sizes"
                  >
                    ${v / 1000}k
                  </button>
                ))}
              </div>
            </div>
            <Field label="Hold" value={holdDays} onChange={setHoldDays} suffix="days" min={1} max={90} color={C.white} />
            <div>
              <span className="mb-2 block text-[12px] font-bold uppercase tracking-[0.2em] text-white/40">
                Fee leg
              </span>
              <div className="flex flex-col gap-2">
                <Segmented
                  options={[
                    { value: 'venue', label: 'venue fee' },
                    { value: 'taker', label: 'taker' },
                    { value: 'maker', label: 'maker' },
                  ]}
                  value={feeMode}
                  onChange={(v) => {
                    setFeeMode(v as 'venue' | 'taker' | 'maker')
                    setFeeBps(null)
                  }}
                  color={C.green}
                />
                <div className="flex items-center gap-2 text-[12px] text-white/40">
                  <input
                    type="number"
                    value={feeBps ?? (feeMode === 'venue' ? '' : feeMode === 'maker' ? 1.5 : 4.5)}
                    step={0.5}
                    min={0}
                    placeholder="venue"
                    onChange={(e) => setFeeBps(e.target.value === '' ? null : Number(e.target.value))}
                    className="ps-tabular w-[70px] rounded-lg border-2 border-white/12 bg-white/[0.03] px-2 py-1 text-[12px] font-bold outline-none"
                    style={{ borderColor: 'rgba(255,255,255,0.12)' }}
                  />
                  <span>bps per leg {feeMode === 'venue' ? '· blank = venue fee' : ''}</span>
                </div>
              </div>
            </div>
          </div>

          {opp?.kind === 'spread' ? (
            <div
              className="mt-4 rounded-xl border-2 px-3 py-2 text-[12px] leading-relaxed text-white/60"
              style={{ borderColor: 'rgba(232,196,138,0.32)', background: 'rgba(232,196,138,0.08)' }}
            >
              This is a cross-DEX price spread: a one-shot trade, not a funding carry. The card shows the net if the
              gap closes ({((opp.metrics?.oneShotPct as number) || 0).toFixed(3)}%); this simulator models the funding
              you would collect while the position is open.
            </div>
          ) : null}
          {recon ? (
            <div
              className="mt-4 flex items-center gap-2.5 rounded-xl border-2 px-3 py-2"
              style={{
                borderColor: recon.ok ? 'rgba(0,229,176,0.34)' : 'rgba(255,124,143,0.45)',
                background: recon.ok ? 'rgba(0,229,176,0.07)' : 'rgba(255,124,143,0.1)',
              }}
              title={recon.message}
            >
              <span
                className="rounded-md px-2 py-[2px] text-[12px] font-black uppercase tracking-[0.1em]"
                style={{ color: recon.kind === 'same' ? C.pos : recon.kind === 'mismatch' ? C.neg : C.warn }}
              >
                {recon.kind === 'same'
                  ? 'board ✓ same maths'
                  : recon.kind === 'custom'
                    ? 'board · custom size'
                    : recon.kind === 'moved'
                      ? 'board · newer sweep available'
                      : 'board ✗ mismatch logged'}
              </span>
              {recon.kind === 'moved' && onRefresh ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  className="rounded-lg border px-2 py-[2px] text-[12px] font-black uppercase tracking-[0.1em]"
                  style={{ borderColor: `${C.green}55`, color: C.green }}
                >
                  refresh board
                </button>
              ) : null}
              <span className="text-[12px] leading-tight text-white/70">
                {recon.kind === 'same' ? (
                  <>
                    card <span className="ps-tabular font-black">{fmtPct(recon.board?.net)}</span> · simulator{' '}
                    <span className="ps-tabular font-black">{fmtPct(recon.sim?.net)}</span> over {recon.hold}d at $
                    {(recon.size / 1000).toFixed(0)}k
                    <span className="ml-2 text-white/45">
                      (APR {fmtApr(recon.board?.apr)} vs {fmtApr(recon.sim?.apr)} · breakeven{' '}
                      {fmtHours(recon.board?.be)} vs {fmtHours(recon.sim?.be)})
                    </span>
                  </>
                ) : (
                  recon.message
                )}
              </span>
            </div>
          ) : null}

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <BigStat
              label="Funding income 8h"
              value={totals ? usdExact(totals.income8h) : '—'}
              color={carryTone(totals?.income8h)}
            />
            <BigStat
              label="Funding income 24h"
              value={totals ? usdExact(totals.income24h) : '—'}
              color={carryTone(totals?.income24h)}
            />
            <BigStat
              label="Funding income 7d"
              value={totals ? usdExact(totals.income7d) : '—'}
              color={carryTone(totals?.income7d)}
            />
            <BigStat
              label={`Net over ${holdDays}d`}
              value={totals ? usdExact(totals.netHold) : '—'}
              color={(totals?.netHold ?? 0) >= 0 ? C.white : '#ff9d9d'}
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <InfoTile
              icon={<Scale size={13} />}
              label="Total fees, both legs"
              value={totals ? usdExact(totals.totalCost) : '—'}
              sub={
                totals
                  ? `entry ${usdExact(totals.feesEntry)} · exit ${usdExact(totals.feesExit)} · slip ${usdExact(totals.slipUsd)}`
                  : ''
              }
              color={C.cyan}
            />
            <InfoTile
              icon={<Clock size={13} />}
              label="Breakeven"
              value={
                shown?.breakeven?.hours !== null && shown?.breakeven?.hours !== undefined
                  ? `${shown.breakeven.hours.toFixed(1)}h`
                  : totals
                    ? 'never at this carry'
                    : '—'
              }
              sub={
                !totals
                  ? 'waiting for the engine to price this setup'
                  : shown?.breakeven?.hours
                    ? `${(shown.breakeven.hours / 24).toFixed(2)} days of carry to cover cost`
                    : 'funding does not cover fees'
              }
              color="#ffd9a0"
            />
            <InfoTile
              icon={<Sigma size={13} />}
              label="Funding can decay by"
              value={totals ? `${((shown.breakeven?.tolerancePct as number) || 0).toFixed(0)}%` : '—'}
              sub="before the hold turns negative"
              color={C.purple}
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1.1fr]">
            <div className="rounded-2xl border-2 border-white/[0.08] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold uppercase tracking-[0.2em] text-white/40">
                  Risk of adverse funding
                </span>
                {shown?.risk?.historyAvailable === false ? (
                  <Chip size="sm" color="#ffd9a0">
                    <AlertTriangle size={10} className="mr-1 inline" />
                    no funding history yet
                  </Chip>
                ) : (
                  <Chip size="sm" color={(shown?.risk?.pLoss ?? 0) > 0.4 ? '#ff9d9d' : C.green}>
                    <AlertTriangle size={10} className="mr-1 inline" />
                    {((shown?.risk?.pLoss ?? 0) * 100).toFixed(1)}% loss odds
                  </Chip>
                )}
              </div>
              <div className="mt-3 h-[10px] overflow-hidden rounded-full bg-white/[0.07]">
                {shown?.risk?.historyAvailable === false ? (
                  <div
                    className="h-full rounded-full"
                    style={{ width: '100%', background: 'repeating-linear-gradient(90deg, rgba(255,217,160,.35) 0 6px, transparent 6px 12px)' }}
                  />
                ) : (
                  <div
                    className="h-full rounded-full transition-[width] duration-700"
                    style={{
                      width: `${Math.min(100, (shown?.risk?.pLoss ?? 0) * 100)}%`,
                      background: 'linear-gradient(90deg,#b1ffc2,#ffd9a0,#ff9d9d)',
                    }}
                  />
                )}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-3 text-[12px] text-white/45">
                <div>
                  <div className="uppercase tracking-[0.14em] text-white/30">flip rate</div>
                  <div className="ps-tabular text-[13px] font-black text-white/80">
                    {shown?.risk?.flipRate === null || shown?.risk?.flipRate === undefined
                      ? '—'
                      : `${Math.round(shown.risk.flipRate * 100)}%`}
                  </div>
                </div>
                <div>
                  <div className="uppercase tracking-[0.14em] text-white/30">hourly σ</div>
                  <div className="ps-tabular text-[13px] font-black text-white/80">
                    {(((shown?.risk?.sdHourly ?? 0) as number) * 100).toFixed(4)}%
                  </div>
                </div>
                <div>
                  <div className="uppercase tracking-[0.14em] text-white/30">σ / 8h</div>
                  <div className="ps-tabular text-[13px] font-black text-white/80">
                    {usdExact((shown?.risk?.adverseMove8h ?? 0) * sizeUsd)}
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[12px] leading-relaxed text-white/35">
                {shown?.risk?.note ||
                  'Loss odds come from the historical hourly funding differential of this exact venue pair.'}
              </p>
            </div>

            <div className="rounded-2xl border-2 border-white/[0.08] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold uppercase tracking-[0.2em] text-white/40">
                  Carry waterfall · {holdDays}d
                </span>
                <Chip size="sm" color={C.purple}>
                  <Percent size={10} className="mr-1 inline" />
                  {apr(totals?.netApr ?? 0, 1)} net
                </Chip>
              </div>
              <div className="mt-3 space-y-2">
                {waterfall.map((w) => {
                  const width = Math.min(100, (Math.abs(w.value) / maxAbs) * 100)
                  const positive = w.kind === 'gain' || (w.kind === 'net' && w.value >= 0)
                  const color = positive ? C.green : w.kind === 'net' ? '#ff9d9d' : '#ffd9a0'
                  return (
                    <div key={w.label} className="flex items-center gap-3">
                      <span className="w-[124px] shrink-0 text-[12px] uppercase tracking-[0.1em] text-white/45">
                        {w.label}
                      </span>
                      <span className="h-[14px] flex-1 overflow-hidden rounded-full bg-white/[0.05]">
                        <span
                          className="block h-full rounded-full transition-[width] duration-700 ease-out"
                          style={{
                            width: `${width}%`,
                            background: `linear-gradient(90deg, ${color}cc, ${color}33)`,
                            boxShadow: `0 0 16px -4px ${color}`,
                          }}
                        />
                      </span>
                      <span
                        className="ps-tabular w-[92px] shrink-0 text-right text-[12px] font-black"
                        style={{ color }}
                      >
                        {w.value >= 0 ? '+' : '−'}
                        {usdExact(Math.abs(w.value))}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-2xl border-2 border-white/[0.08] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-bold uppercase tracking-[0.2em] text-white/40">
                Cumulative carry vs cost
              </span>
              <span className="flex items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-white/35">
                <Zap size={11} style={{ color: C.green }} /> expected net with 1.28σ band
              </span>
            </div>
            <div className="mt-2 h-[200px]">
              {chartOption ? (
                <ReactECharts option={chartOption} style={{ height: '100%', width: '100%' }} notMerge />
              ) : (
                <div className="flex h-full items-center justify-center text-[12px] text-white/35">
                  <Gauge size={14} className="mr-2" /> model warming up…
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[12px] text-white/35">
              Fees default to the venue schedule pulled live from Surf; HIP-3 builder markets are
              deployer-set, so override them above.
            </span>
            {onOpenShare ? (
              <GlowButton onClick={onOpenShare} color={C.cyan}>
                Share this setup
              </GlowButton>
            ) : null}
          </div>
        </>
      )}
    </Panel>
  )
}

function BigStat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div
      className="rounded-2xl border-2 px-3.5 py-3"
      style={{ borderColor: 'rgba(255,255,255,0.09)', background: 'rgba(255,255,255,0.02)' }}
    >
      <div className="text-[12px] font-bold uppercase tracking-[0.16em] text-white/35">{label}</div>
      <div className="ps-tabular mt-1.5 text-[17px] font-black leading-none" style={{ color }}>
        {value}
      </div>
    </div>
  )
}

function InfoTile({
  icon,
  label,
  value,
  sub,
  color,
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub: string
  color: string
}) {
  return (
    <div className="rounded-2xl border-2 border-white/[0.08] p-3.5">
      <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.16em] text-white/35">
        <span style={{ color }}>{icon}</span>
        {label}
      </div>
      <div className="ps-tabular mt-1.5 text-[16px] font-black" style={{ color }}>
        {value}
      </div>
      <div className="mt-1 text-[12px] text-white/35">{sub}</div>
    </div>
  )
}
