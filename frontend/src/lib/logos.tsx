/**
 * Brand + asset marks.
 *
 * Venue logos come from DefiLlama's public protocol icon CDN (the venues' own
 * published marks), then the monogram — no third-party favicon service is
 * hotlinked. Asset marks are **self-hosted**: the logo pack in
 * `public/logos/` carries one verified mark per ticker, so the app never
 * hotlinks an icon CDN (jsDelivr and CoinCap are ORB-blocked in Chromium, and a
 * symbol CDN answers a perp ticker with whichever company shares it).
 *
 * Resolution, in order (see `logo-pack.ts`):
 *   1. the ticker as the venue writes it, then the normalised symbol, then the
 *      pack's aliases — from `public/logos/{TICKER}.png` (or `.svg`)
 *   2. a verified CoinGecko id, when the pack does not carry the ticker yet
 *   3. a styled letter avatar — never a broken frame, never a wrong brand
 */
import { useEffect, useMemo, useState } from 'react'
import { avatarLabel, coinGeckoId, localMark } from './logo-pack'

const llama = (slug: string) => `https://icons.llamao.fi/icons/protocols/${slug}?w=64&h=64`
const coingecko = (path: string) => `https://coin-images.coingecko.com/${path}`

/**
 * Lighter's own published app mark (app.lighter.xyz/apple-touch-icon.png) —
 * the icon the venue ships with its product, used for both the venue tile and
 * the LIGHTER token so the two never disagree.
 */
const LIGHTER_MARK = [
  'https://app.lighter.xyz/apple-touch-icon.png',
  llama('lighter'),
  llama('lighter-perps'),
]

/**
 * Verified marks for tickers the pack does not carry. Each URL was checked
 * against the project itself; nothing here is resolved by ticker from a
 * generic symbol CDN, because a collision would put another company's brand on
 * a market. When there is no entry the row falls through to the letter avatar.
 */
const EXTRA_MARKS: Record<string, string[]> = {
  // Plasma trades as XPL (in the pack); the project's own name still resolves
  PLASMA: [coingecko('coins/images/66489/large/Plasma-symbol-green-1.png')],
}

export const VENUE_LOGOS: Record<string, string[]> = {
  main: [llama('hyperliquid'), llama('hyperliquid-perps')],
  qfx: [llama('qfex')],
  arcus: [llama('arcus')],
  bulk: [llama('bulk')],
  lighter: LIGHTER_MARK,
  aster: [llama('aster')],
  io: [llama('entropy.io')],
  txflow: [llama('txflow')],
  variational: [llama('variational')],
  pacifica: [llama('pacifica')],
  risex: [llama('risex')],
  hertzflow: [llama('hertzflow')],
  popdex: [llama('popdex')],
  grvt: [llama('grvt')],
  jupiter: [llama('jupiter')],
  tradexyz: [llama('tradexyz')],
  ondo: [llama('ondo-finance')],
  n1: [llama('n1-exchange-perps')],
}

/** issuer domains for assets whose brand is a company rather than a coin */
const cache = new Map<string, string[]>()

/**
 * Ordered candidate logo URLs for an asset base symbol. The self-hosted pack
 * answers for almost every ticker; the rest get a verified extra mark or the
 * letter avatar, and no request is made that cannot succeed.
 */
export function assetSources(base: string): string[] {
  const raw = String(base || '').trim().toUpperCase()
  // no symbol, no request — the monogram handles it
  if (!raw || raw === '—' || raw === '-') return []
  if (cache.has(raw)) return cache.get(raw)!

  const local = localMark(raw)
  if (local) {
    const out = [local]
    cache.set(raw, out)
    return out
  }

  const extra = EXTRA_MARKS[raw]
  if (extra) {
    cache.set(raw, extra)
    return extra
  }

  // no verified mark: an empty list renders the letter avatar without a request
  cache.set(raw, [])
  return []
}

/**
 * CoinGecko fallback for tickers the pack does not carry yet. Only tickers with
 * a verified id are looked up (never by symbol — a ticker alone can resolve to
 * a different project), the result is cached, and the whole path is budgeted so
 * a page full of new listings can never hammer the API. It is unused today: the
 * pack covers every ticker that has a verified id.
 */
const cgMarks = new Map<string, string | null>()
let cgBudget = 12

function useCoinGeckoMark(id: string | null): string | null {
  const [url, setUrl] = useState<string | null>(() => (id ? cgMarks.get(id) ?? null : null))
  useEffect(() => {
    if (!id || cgMarks.has(id) || cgBudget <= 0) return
    cgBudget -= 1
    let alive = true
    const stop = () => {
      alive = false
    }
    const timer = setTimeout(stop, 6000)
    fetch(
      `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}` +
        '?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false'
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const img = (d && d.image && (d.image.large || d.image.small)) || null
        cgMarks.set(id, img)
        if (alive && img) setUrl(img)
      })
      .catch(() => cgMarks.set(id, null))
      .finally(() => clearTimeout(timer))
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [id])
  return url
}

const TONES = ['#00E5B0', '#c2f4ff', '#c6c0ff', '#b1ffc2', '#ffd9a0', '#ffb3c1', '#8fe3ff']

function toneFor(seed: string) {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 9973
  return TONES[h % TONES.length]
}

function Monogram({ label, size }: { label: string; size: number }) {
  const tone = toneFor(label)
  // the underlying symbol, so `1000AIA` reads as AI rather than 10
  const text = avatarLabel(label).replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '??'
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full font-black"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, Math.round(size * 0.42)),
        letterSpacing: '0.02em',
        color: tone,
        background: `${tone}1c`,
        boxShadow: `inset 0 0 0 1px ${tone}44`,
      }}
      aria-hidden="true"
    >
      {text}
    </span>
  )
}

/**
 * URLs that already failed somewhere in this session. A dead logo is skipped
 * from then on, so a missing asset never floods the console with 404s on every
 * re-render or every table row.
 */
const DEAD_KEY = 'ps-dead-logos'
const deadLogos = new Set<string>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(DEAD_KEY) || '[]') as string[]
    } catch {
      return []
    }
  })()
)

/** remember a dead mark across reloads so it is never requested again */
function markDead(url: string) {
  if (deadLogos.has(url)) return
  deadLogos.add(url)
  try {
    localStorage.setItem(DEAD_KEY, JSON.stringify([...deadLogos].slice(-400)))
  } catch {
    /* storage full or blocked — the in-memory set still does the job */
  }
}

/** first source we have not already seen fail — null when they are all dead */
function firstAlive(sources: string[]): string | null {
  for (const url of sources) if (!deadLogos.has(url)) return url
  return null
}

function Chain({ sources, label, size }: { sources: string[]; label: string; size: number }) {
  const [src, setSrc] = useState<string | null>(() => firstAlive(sources))
  useEffect(() => {
    setSrc(firstAlive(sources))
  }, [sources])

  if (!sources.length || !src) return <Monogram label={label} size={size} />
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="shrink-0 rounded-full object-contain"
      style={{ width: size, height: size, background: 'rgba(255,255,255,0.05)' }}
      onError={() => {
        markDead(src)
        const next = firstAlive(sources)
        setSrc(next)
      }}
    />
  )
}

/** venue mark for a dex id (main, lighter, grvt, …) */
export function VenueLogo({ id, name, size = 22 }: { id?: string | null; name?: string; size?: number }) {
  const sources = useMemo(() => (id ? VENUE_LOGOS[id] || [] : []), [id])
  return <Chain sources={sources} label={name || id || '?'} size={size} />
}

/** asset mark for a base symbol (BTC, ANTHROPIC, TSLA, …) */
export function AssetLogo({ base, size = 22 }: { base: string; size?: number }) {
  const packed = useMemo(() => assetSources(base), [base])
  // only asked for when the pack has no mark for the ticker at all
  const remote = useCoinGeckoMark(packed.length ? null : coinGeckoId(base))
  const sources = useMemo(() => (packed.length ? packed : remote ? [remote] : []), [packed, remote])
  return <Chain sources={sources} label={base} size={size} />
}

/** the official Surf mark, inlined so it needs no external request */
export function SurfMark({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="1.6 1.2 18.6 17.7"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Surf"
      role="img"
    >
      <path
        d="M15.583 13.333C15.9931 13.3331 16.3814 13.5196 16.6377 13.8398L18.7666 16.5019C18.7956 16.5382 18.8261 16.5719 18.8574 16.6035C19.2049 16.954 19.6484 17.3405 19.6484 17.834C19.6484 18.3399 19.2383 18.75 18.7324 18.75H18.4668C18.1079 18.75 17.7682 18.5868 17.5439 18.3066L16.3633 16.831C15.6565 15.9476 14.2315 16.4477 14.2314 17.5791V18.6494C14.2314 18.7061 14.1827 18.7499 14.126 18.75H12.2529C11.6074 18.75 10.997 18.4562 10.5938 17.9521L9.69629 16.831C8.98948 15.9478 7.56544 16.4478 7.56543 17.5791V18.6494C7.56542 18.7062 7.51669 18.7499 7.45996 18.75H5.58594C4.94038 18.7499 4.32999 18.4563 3.92676 17.9521L3.03027 16.831C2.67436 16.3862 2.14844 15.9311 2.14844 15.3613V13.4385C2.14851 13.3817 2.19228 13.333 2.24902 13.333C2.65919 13.333 3.04737 13.5197 3.30371 13.8398L5.43359 16.5019C6.14031 17.3853 7.56521 16.8861 7.56543 15.7549V14.6846C7.56543 13.9385 8.16998 13.333 8.91602 13.333C9.32621 13.333 9.71437 13.5196 9.9707 13.8398L12.1006 16.5019C12.8052 17.3827 14.2227 16.8887 14.2314 15.7646V14.6846C14.2314 13.9385 14.837 13.333 15.583 13.333ZM15.583 6.66698C15.9932 6.66711 16.3814 6.8535 16.6377 7.17382L18.7666 9.83593C19.1224 10.2806 19.6484 10.7352 19.6484 11.3047V13.2266C19.6483 13.2833 19.6046 13.333 19.5479 13.333C19.1375 13.333 18.7495 13.1466 18.4932 12.8262L16.3633 10.1641C15.6565 9.28087 14.2315 9.78081 14.2314 10.9121V11.9824C14.2314 12.7284 13.6269 13.333 12.8809 13.333C12.4706 13.3329 12.0825 13.1465 11.8262 12.8262L9.69629 10.1641C8.98942 9.28109 7.56544 9.78088 7.56543 10.9121V11.9824C7.56543 12.7282 6.96062 13.3327 6.21484 13.333C5.80451 13.333 5.41551 13.1466 5.15918 12.8262L3.03027 10.1641C2.67435 9.71918 2.14844 9.26406 2.14844 8.69433V6.77245C2.14851 6.71573 2.19228 6.66699 2.24902 6.66698C2.65936 6.66698 3.04738 6.8534 3.30371 7.17382L5.43359 9.83593C6.14042 10.7191 7.56543 10.2192 7.56543 9.08788V8.01757C7.56543 7.27154 8.16998 6.66698 8.91602 6.66698C9.32634 6.66701 9.71437 6.85341 9.9707 7.17382L12.1006 9.83593C12.8052 10.7162 14.2225 10.2223 14.2314 9.09863V8.01757C14.2314 7.27154 14.837 6.66698 15.583 6.66698ZM3.33008 1.24999C3.68899 1.24999 4.02863 1.41318 4.25293 1.69335L5.43359 3.16894C6.14036 4.0524 7.56543 3.55227 7.56543 2.42089V1.35058C7.56544 1.29384 7.61417 1.25007 7.6709 1.24999H9.54395C10.1895 1.24999 10.7999 1.54378 11.2031 2.04784L12.1006 3.16894C12.8052 4.04953 14.2227 3.5556 14.2314 2.43163V1.35058C14.2315 1.29384 14.2802 1.25007 14.3369 1.24999H16.2109C16.8565 1.25014 17.4669 1.54375 17.8701 2.04784L18.7666 3.16894C19.1223 3.61354 19.6481 4.06741 19.6484 4.63671V6.56054C19.6483 6.61728 19.6046 6.66698 19.5479 6.66698C19.1377 6.66698 18.7495 6.48034 18.4932 6.16015L16.3633 3.49804C15.6566 2.61465 14.2317 3.11391 14.2314 4.24511V5.3164C14.2312 6.06217 13.6267 6.66698 12.8809 6.66698C12.4707 6.66693 12.0825 6.48039 11.8262 6.16015L9.69629 3.49804C8.98957 2.61465 7.56565 3.11391 7.56543 4.24511V5.3164C7.56518 6.06202 6.96046 6.66673 6.21484 6.66698C5.80453 6.66698 5.41551 6.48054 5.15918 6.16015L3.03027 3.49804C3.00109 3.46156 2.97093 3.42724 2.93945 3.3955C2.59217 3.04543 2.14867 2.65906 2.14844 2.16601C2.14844 1.66032 2.55877 1.24999 3.06445 1.24999H3.33008Z"
        fill="currentColor"
      />
    </svg>
  )
}
