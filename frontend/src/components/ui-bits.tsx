import React, { useMemo } from 'react'
import { C } from '../lib/format'
import { useCountUp, useTilt } from '../lib/hooks'

// ------------------------------------------------------------------- shells

export function Panel({
  children,
  className = '',
  glow,
  padding = 'p-4 sm:p-5',
  tone = 'panel',
}: {
  children: React.ReactNode
  className?: string
  glow?: string
  padding?: string
  tone?: 'panel' | 'plain'
}) {
  return (
    <div
      className={`ps-panel group/panel relative overflow-hidden rounded-2xl border ${padding} ${className}`}
      style={{
        borderColor: glow ? `${glow}55` : C.border,
        background:
          tone === 'panel'
            ? 'linear-gradient(158deg, rgba(255,255,255,0.032) 0%, rgba(255,255,255,0.008) 46%, rgba(0,0,0,0.3) 100%)'
            : 'transparent',
        backdropFilter: 'blur(18px)',
        boxShadow: glow
          ? `0 24px 60px -46px ${glow}cc, inset 0 1px 0 rgba(255,255,255,0.05)`
          : 'inset 0 1px 0 rgba(255,255,255,0.045), 0 24px 50px -42px rgba(0,0,0,0.9)',
      }}
    >
      {children}
    </div>
  )
}

export function SectionTitle({
  label,
  hint,
  accent = C.cyan,
  right,
  icon,
}: {
  label: string
  hint?: string
  accent?: string
  right?: React.ReactNode
  icon?: React.ReactNode
}) {
  return (
    <div className="flex items-end justify-between gap-4 flex-wrap">
      <div className="flex items-end gap-3">
        <span
          className="block h-[30px] w-[5px] rounded-full"
          style={{ background: accent, boxShadow: `0 0 18px ${accent}` }}
        />
        {icon ? <span className="mb-0.5 flex items-center">{icon}</span> : null}
        <div>
          <h2 className="ps-kinetic text-[21px] sm:text-[25px] font-black tracking-[0.12em] uppercase leading-[1.1]">
            {label}
          </h2>
          {hint ? (
            <p className="mt-2 text-[12px] tracking-[0.14em] uppercase text-white/40">{hint}</p>
          ) : null}
        </div>
      </div>
      {right}
    </div>
  )
}

export function Chip({
  children,
  active,
  color = C.cyan,
  onClick,
  title,
  size = 'md',
}: {
  children: React.ReactNode
  active?: boolean
  color?: string
  onClick?: () => void
  title?: string
  size?: 'sm' | 'md'
}) {
  const pad = size === 'sm' ? 'px-2.5 py-1 text-[12px]' : 'px-3.5 py-1.5 text-[12px]'
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`${pad} rounded-full border-2 font-bold uppercase tracking-[0.13em] transition-all duration-300 ${
        onClick ? 'cursor-pointer hover:-translate-y-[2px]' : 'cursor-default'
      }`}
      style={{
        borderColor: active ? color : 'rgba(255,255,255,0.12)',
        color: active ? '#EAF6FF' : 'rgba(255,255,255,0.55)',
        background: active ? `linear-gradient(180deg, ${color}45, ${color}26)` : 'rgba(255,255,255,0.02)',
        boxShadow: active ? `0 0 24px -6px ${color}, inset 0 0 0 1px ${color}88` : 'none',
      }}
    >
      {children}
    </button>
  )
}

export function LiveDot({ color = C.green, size = 8 }: { color?: string; size?: number }) {
  return (
    <span className="relative inline-flex" style={{ width: size, height: size }}>
      <span
        className="absolute inset-0 rounded-full ps-ping"
        style={{ background: color, opacity: 0.5 }}
      />
      <span
        className="absolute inset-0 rounded-full"
        style={{ background: color, boxShadow: `0 0 12px ${color}` }}
      />
    </span>
  )
}

// ------------------------------------------------------------------ numbers

export function Kinetic({
  value,
  format,
  className = '',
  duration = 700,
  style,
}: {
  value: number
  format: (v: number) => string
  className?: string
  duration?: number
  style?: React.CSSProperties
}) {
  const animated = useCountUp(value, duration)
  return (
    <span className={`ps-tabular ${className}`} style={style}>
      {format(animated)}
    </span>
  )
}

export function ScoreRing({
  score,
  size = 92,
  color = C.cyan,
  label = 'SCORE',
  stroke = 7,
}: {
  score: number
  size?: number
  color?: string
  label?: string
  stroke?: number
}) {
  const animated = useCountUp(score, 900)
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const dash = (Math.max(0, Math.min(100, animated)) / 100) * circ
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <span
        className="absolute inset-0 rounded-full"
        style={{ background: `radial-gradient(circle at 50% 50%, ${color}22, transparent 68%)` }}
      />
      <svg width={size} height={size} className="relative -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circ}`}
          style={{ filter: `drop-shadow(0 0 10px ${color})` }}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r - stroke - 3}
          fill="none"
          stroke={`${color}33`}
          strokeWidth={1}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="ps-tabular text-[26px] font-black leading-none"
          style={{ color, textShadow: `0 0 22px ${color}88` }}
        >
          {Math.round(animated)}
        </span>
        <span className="mt-1 text-[12px] font-bold tracking-[0.2em] text-white/45">{label}</span>
      </div>
    </div>
  )
}

export function Meter({
  value,
  color = C.cyan,
  height = 6,
  track = 'rgba(255,255,255,0.08)',
}: {
  value: number
  color?: string
  height?: number
  track?: string
}) {
  const v = isFinite(value) ? Math.max(0, Math.min(100, value)) : 0
  return (
    <div className="w-full overflow-hidden rounded-full" style={{ height, background: track }}>
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out"
        style={{ width: `${v}%`, background: color, boxShadow: `0 0 12px ${color}88` }}
      />
    </div>
  )
}

export function Sparkline({
  points,
  color = C.cyan,
  width = 160,
  height = 40,
  fill = true,
  strokeWidth = 2,
}: {
  points: number[]
  color?: string
  width?: number
  height?: number
  fill?: boolean
  strokeWidth?: number
}) {
  const { path, area, last } = useMemo(() => {
    const clean = (points || []).filter((p) => isFinite(p))
    if (clean.length < 2) return { path: '', area: '', last: null as null | [number, number] }
    const min = Math.min(...clean)
    const max = Math.max(...clean)
    const span = max - min || 1
    const step = width / (clean.length - 1)
    const coords = clean.map((p, i) => {
      const x = i * step
      const y = height - ((p - min) / span) * (height - 4) - 2
      return [x, y] as [number, number]
    })
    const d = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c[0].toFixed(2)},${c[1].toFixed(2)}`).join(' ')
    const a = `${d} L${width},${height} L0,${height} Z`
    return { path: d, area: a, last: coords[coords.length - 1] }
  }, [points, width, height])

  if (!path) {
    return <div style={{ width, height }} className="rounded-lg bg-white/[0.03]" />
  }

  const gid = `spark-${color.replace('#', '')}`
  return (
    <svg width={width} height={height} className="overflow-visible">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.4" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill ? <path d={area} fill={`url(#${gid})`} /> : null}
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        style={{ filter: `drop-shadow(0 0 6px ${color}77)` }}
      />
      {last ? <circle cx={last[0]} cy={last[1]} r={2.6} fill={color} /> : null}
    </svg>
  )
}

export function TiltCard({
  children,
  className = '',
  strength = 8,
  glow,
  onClick,
  ...rest
}: {
  children: React.ReactNode
  className?: string
  strength?: number
  glow?: string
  onClick?: () => void
  [key: `data-${string}`]: string | undefined
}) {
  const tilt = useTilt(strength)
  return (
    <div
      ref={tilt.ref}
      onMouseMove={tilt.onMouseMove}
      onMouseLeave={tilt.onMouseLeave}
      onClick={onClick}
      {...rest}
      className={`ps-tilt group relative ${className}`}
      style={{
        transition: 'transform 500ms cubic-bezier(0.16,1,0.3,1)',
        boxShadow: glow ? `0 40px 90px -60px ${glow}` : undefined,
      }}
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        style={{
          background: `radial-gradient(420px circle at var(--mx,50%) var(--my,50%), ${
            glow || C.cyan
          }22, transparent 60%)`,
        }}
      />
      {children}
    </div>
  )
}

export function Segmented({
  options,
  value,
  onChange,
  color = C.cyan,
}: {
  options: { value: string; label: string }[]
  value: string
  onChange: (v: string) => void
  color?: string
}) {
  return (
    <div
      className="inline-flex rounded-full border-2 p-1"
      style={{ borderColor: 'rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.02)' }}
    >
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`relative rounded-full px-4 py-1.5 text-[12px] font-black uppercase tracking-[0.14em] transition-all duration-300 ${
              active ? '' : 'hover:text-white/70'
            }`}
            style={{
              background: active ? `linear-gradient(180deg, ${color}, ${color}d0)` : 'transparent',
              color: active ? '#05100C' : 'rgba(255,255,255,0.45)',
              boxShadow: active
                ? `inset 0 0 0 1px ${color}, 0 0 26px -6px ${color}, 0 3px 12px -8px #000`
                : 'none',
            }}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

export function Field({
  label,
  value,
  suffix,
  onChange,
  min,
  max,
  step = 1,
  color = C.cyan,
}: {
  label: string
  value: number
  suffix?: string
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  color?: string
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-[12px] font-bold uppercase tracking-[0.2em] text-white/40">
        {label}
      </span>
      <div
        className="flex items-center gap-2 rounded-2xl border-2 px-3.5 py-2.5 transition-colors duration-300 focus-within:border-white/30"
        style={{ borderColor: 'rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.03)' }}
      >
        <input
          type="number"
          value={Number.isFinite(value) ? value : ''}
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange(Number(e.target.value))}
          className="ps-tabular w-full bg-transparent text-[16px] font-bold outline-none placeholder:text-white/25"
          style={{ color }}
        />
        {suffix ? <span className="text-[12px] font-bold uppercase text-white/35">{suffix}</span> : null}
      </div>
    </label>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-2xl ${className}`}
      style={{ background: 'linear-gradient(90deg, rgba(255,255,255,0.05), rgba(255,255,255,0.02))' }}
    />
  )
}

export function KeyStat({
  label,
  value,
  sub,
  color = C.white,
  align = 'left',
}: {
  label: string
  value: React.ReactNode
  sub?: React.ReactNode
  color?: string
  align?: 'left' | 'right'
}) {
  return (
    <div className={align === 'right' ? 'text-right' : ''}>
      <div className="text-[12px] font-bold uppercase tracking-[0.18em] text-white/45">{label}</div>
      <div className="ps-tabular mt-1.5 text-[21px] font-black leading-none" style={{ color }}>
        {value}
      </div>
      {sub ? <div className="mt-1.5 text-[12px] text-white/45">{sub}</div> : null}
    </div>
  )
}

export function GlowButton({
  children,
  onClick,
  color = C.cyan,
  variant = 'solid',
  className = '',
  disabled,
}: {
  children: React.ReactNode
  onClick?: () => void
  color?: string
  variant?: 'solid' | 'ghost'
  className?: string
  disabled?: boolean
}) {
  const solid = variant === 'solid'
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`ps-tabular rounded-2xl border-2 px-4 py-2.5 text-[12px] font-black uppercase tracking-[0.16em] transition-all duration-300 hover:-translate-y-[2px] disabled:opacity-40 ${className}`}
      style={{
        borderColor: solid ? color : `${color}55`,
        background: solid ? color : `${color}12`,
        color: solid ? '#04060a' : color,
        boxShadow: `0 18px 40px -24px ${color}`,
      }}
    >
      {children}
    </button>
  )
}
