import {
  Activity,
  ArrowLeftRight,
  Calculator,
  Flame,
  Layers,
  Radar,
  Radio,
  Trophy,
  Waves,
} from 'lucide-react'
import { C } from '../lib/format'

export type SectionId =
  | 'overview'
  | 'hot'
  | 'simulator'
  | 'top'
  | 'funding'
  | 'spreads'
  | 'liquidations'
  | 'ranked'
  | 'detected'

export const SECTIONS: {
  id: SectionId
  label: string
  icon: typeof Flame
  color: string
  hint: string
}[] = [
  { id: 'overview', label: 'Overview', icon: Layers, color: C.cyan, hint: 'whole board' },
  { id: 'hot', label: 'Hottest', icon: Flame, color: '#ff8fb0', hint: 'live feed' },
  { id: 'simulator', label: 'Simulator', icon: Calculator, color: C.green, hint: 'position maths' },
  { id: 'top', label: 'Top setups', icon: Trophy, color: C.green, hint: 'ranked' },
  { id: 'funding', label: 'Funding', icon: Waves, color: C.cyan, hint: 'rates' },
  { id: 'spreads', label: 'Spreads', icon: ArrowLeftRight, color: C.pos, hint: 'cross-DEX' },
  { id: 'liquidations', label: 'Liquidations', icon: Radio, color: '#ffd9a0', hint: 'tape' },
  { id: 'ranked', label: 'All setups', icon: Activity, color: C.purple, hint: 'scored' },
  { id: 'detected', label: 'New', icon: Radar, color: C.cyan, hint: 'detected' },
]

export function SectionRail({
  active,
  onChange,
  counts,
  stickyTop = 148,
}: {
  active: SectionId
  onChange: (id: SectionId) => void
  counts?: Partial<Record<SectionId, number | string>>
  /** px offset under the sticky control deck — the simulator has no deck */
  stickyTop?: number
}) {
  return (
    <nav className="lg:sticky lg:self-start" style={{ top: stickyTop }}>
      {/*
        * At 390px the old rail was wide enough for two labels and sliced the
        * third ("SIMULATOR" showed as "SI"). Compact items plus a fade mean the
        * first three sections are fully readable and the rest are visibly a
        * scroll rather than a clipped label.
        */}
      <div className="relative">
        <div className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:gap-1.5 lg:overflow-visible lg:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {SECTIONS.map((s) => {
          const Icon = s.icon
          const isActive = active === s.id
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onChange(s.id)}
              className="group relative flex shrink-0 items-center gap-2 overflow-hidden rounded-xl py-2.5 pl-2.5 pr-3 text-left transition-all duration-200 lg:w-full lg:gap-3 lg:py-3 lg:pl-3.5 lg:pr-3.5"
              style={{
                background: isActive
                  ? 'linear-gradient(96deg, rgba(0,229,176,0.26), rgba(194,244,255,0.08) 62%, transparent)'
                  : 'rgba(255,255,255,0.014)',
                boxShadow: isActive
                  ? 'inset 0 0 0 1px rgba(0,229,176,0.55), 0 0 26px -12px rgba(0,229,176,0.9)'
                  : 'inset 0 0 0 1px rgba(30,45,61,0.9)',
              }}
            >
              {/* cyan accent bar on the active section */}
              <span
                className="absolute left-0 top-1/2 w-[3px] -translate-y-1/2 rounded-r-full transition-all duration-200"
                style={{
                  height: isActive ? '74%' : '0%',
                  width: isActive ? '4px' : '3px',
                  background: 'linear-gradient(180deg, #c2f4ff, #00E5B0)',
                  boxShadow: isActive ? '0 0 16px rgba(0,229,176,0.9)' : 'none',
                }}
              />
              <span
                className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-lg transition-colors duration-200 lg:h-[26px] lg:w-[26px]"
                style={{
                  background: isActive ? 'rgba(0,229,176,0.3)' : 'rgba(255,255,255,0.045)',
                  boxShadow: isActive ? 'inset 0 0 0 1px rgba(0,229,176,0.5)' : 'none',
                }}
              >
                <Icon size={15} style={{ color: isActive ? '#ffffff' : 'rgba(255,255,255,0.5)' }} />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className="block whitespace-nowrap text-[11px] font-black uppercase leading-[1.2] tracking-[0.04em] lg:truncate lg:text-[13px] lg:tracking-[0.05em]"
                  style={{ color: isActive ? '#ffffff' : 'rgba(255,255,255,0.6)' }}
                >
                  {s.label}
                </span>
                {/* the count line is desktop-only, and keeps a real line box so
                    the caps are never shaved by the rounded container */}
                <span
                  className="mt-[4px] hidden truncate text-[12px] font-bold uppercase leading-[1.25] tracking-[0.12em] lg:block"
                  style={{ color: isActive ? 'rgba(0,229,176,0.9)' : 'rgba(255,255,255,0.26)' }}
                >
                  {counts?.[s.id] !== undefined ? counts[s.id] : s.hint}
                </span>
              </span>
            </button>
          )
        })}
        </div>
        <div
          className="pointer-events-none absolute inset-y-0 right-0 w-8 lg:hidden"
          style={{ background: 'linear-gradient(90deg, rgba(11,14,19,0), rgba(11,14,19,0.92))' }}
        />
      </div>
    </nav>
  )
}
