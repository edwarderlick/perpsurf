import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'

// ------------------------------------------------------------------ fetching

async function getJson<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && `${v}`.length > 0) search.set(k, String(v))
  }
  const url = `${api(path)}${search.toString() ? `?${search.toString()}` : ''}`
  let res: Response
  try {
    res = await fetch(url, { headers: { accept: 'application/json' } })
  } catch (err) {
    // connection closed / proxy reset — surfaced so react-query backs off and
    // retries, while the UI keeps the board it already has
    throw new Error(`network: ${(err as Error)?.message || 'failed'}`)
  }
  if (!res.ok) throw new Error(`http ${res.status}`)
  try {
    return (await res.json()) as T
  } catch {
    // a 200 with a truncated body (proxy cut the connection mid-stream) must not
    // be mistaken for an empty board
    throw new Error('malformed response')
  }
}

export function useOverview() {
  return useQuery({
    queryKey: ['perp', 'overview'],
    queryFn: () => getJson<any>('perp/overview'),
    refetchInterval: (query: any) => {
      const d = query?.state?.data
      if (d?.warming) return 2000
      if ((d?.venues || []).some((v: any) => v.feedPending || v.status === 'loading')) return 3000
      return 30_000
    },
    staleTime: 8_000,
    retry: 4,
    retryDelay: (attempt: number) => Math.min(1200 * 2 ** attempt, 12_000),
    placeholderData: (prev: any) => prev,
  })
}

export type OppFilters = {
  kind: string[]
  dexes: string[]
  q: string
  minApy: number
  maxRisk: string | null
  sort: string
  /** fetch the whole pool (including unverified / unprofitable) so the browser
   *  can gate and count it itself — one array, one moment, no mixed refreshes */
  fullPool?: boolean
}

/**
 * One setup by key, from the sweep the server is holding — used by shared links
 * (?setup=...) so a link to a setup that is not on the ranked board still lands
 * on that setup, with its reasons, instead of a silent default board.
 */
export function useSetupLookup(key: string, enabled: boolean) {
  return useQuery({
    queryKey: ['perp', 'setup', key],
    queryFn: () => getJson<any>('perp/setup', { key } as any),
    enabled: !!key && enabled,
    staleTime: 10_000,
    retry: 3,
    retryDelay: (attempt: number) => Math.min(1000 * 2 ** attempt, 8000),
  })
}

export function useOpportunities(filters: OppFilters & { enabled?: boolean }) {
  const params = useMemo(
    () => ({
      kind: filters.kind.join(','),
      dexes: filters.dexes.join(','),
      q: filters.q,
      minApy: filters.minApy > 0 ? filters.minApy : undefined,
      maxRisk: filters.maxRisk || undefined,
      sort: filters.sort,
      limit: filters.fullPool ? 400 : 120,
      showUnverified: filters.fullPool ? 1 : undefined,
      showUnprofitable: filters.fullPool ? 1 : undefined,
      // the browser splits hedged / unhedged itself, so it needs the whole sweep
      hedgedOnly: filters.fullPool ? 0 : undefined,
    }),
    [filters]
  )
  return useQuery({
    queryKey: ['perp', 'opportunities', params],
    queryFn: () => getJson<any>('perp/opportunities', params as any),
    // while the engine is still building its first sweep, ask again quickly —
    // a warming payload is a signal to retry, not a board with nothing on it
    refetchInterval: (query: any) => (query?.state?.data?.warming ? 2500 : 25_000),
    staleTime: 8_000,
    placeholderData: (prev: any) => prev,
    retry: 4,
    retryDelay: (attempt: number) => Math.min(1200 * 2 ** attempt, 12_000),
    enabled: filters.enabled !== false,
  })
}

/**
 * The fallback for a search that matches no setup: find the asset itself.
 *
 * A pasted trade plan is not a search — a long or multi-line query is skipped
 * entirely rather than shipped to the market endpoint.
 */
export function isSearchableQuery(query: string): boolean {
  const q = (query || '').trim()
  if (!q) return false
  if (q.length > 40) return false
  if (/[\n\r\t]/.test(q)) return false
  if (q.split(/\s+/).length > 4) return false
  return true
}

/** waits for the typing to stop — one request per search, not one per key */
export function useDebounced<T>(value: T, delayMs = 400): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(id)
  }, [value, delayMs])
  return debounced
}

export function useAssetSearch(query: string) {
  return useQuery({
    queryKey: ['perp', 'asset-search', query],
    enabled: isSearchableQuery(query),
    queryFn: () => getJson<any>('perp/markets', { q: query.trim(), limit: 60, sort: 'vol24h' } as any),
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
}

/** feed keys the URL and the API both accept (Hyperliquid is `main`, Entropy is `io`) */
const DEX_ALIASES: Record<string, string> = {
  entropy: 'io',
  hyperliquid: 'main',
  hl: 'main',
  'trade.xyz': 'tradexyz',
  tradexyz: 'tradexyz',
  qfex: 'qfx',
  qfx: 'qfx',
  'jupiter perps': 'jupiter',
  'ondo perps': 'ondo',
  'trade xyz': 'tradexyz',
}

export function canonicalDex(id: string): string {
  const raw = String(id || '').trim().toLowerCase()
  return DEX_ALIASES[raw] || raw
}

/**
 * Live `/perp/markets` rows for one venue tab. Filters by the payload's own
 * `dex` field (and `scope` when that is all we have) so a cache-key mismatch
 * cannot hide a real list behind an infinite skeleton.
 */
export function marketsForVenue(data: any, venueId: string | null | undefined): any[] {
  if (!data || !venueId || venueId === 'all') return []
  const items = Array.isArray(data.items) ? data.items : []
  if (!items.length) return []
  const want = canonicalDex(venueId)
  const matched = items.filter((m: any) => canonicalDex(String(m?.dex || '')) === want)
  if (matched.length) return matched
  const scopeIds = String(data.scope || '')
    .split(',')
    .map((s) => canonicalDex(s.trim()))
    .filter((s) => s && s !== 'all')
  if (scopeIds.length === 1 && scopeIds[0] === want) return items
  return []
}

/**
 * Walk /perp/markets until hasMore is false. Aster lists 700+ markets and the
 * all-venues matrix is ~2k rows — a single 400-row page left those boards
 * looking empty or truncated. Every page is the live feed, concatenated.
 */
async function fetchMarketPages(params: Record<string, string | number | undefined>): Promise<any> {
  const pageSize = 500
  const acc: any[] = []
  let offset = 0
  let last: any = null
  for (let i = 0; i < 8; i++) {
    const data = await getJson<any>('perp/markets', { ...params, limit: pageSize, offset })
    last = data
    const items = Array.isArray(data?.items) ? data.items : []
    if (data?.warming && !items.length && !acc.length) return data
    acc.push(...items)
    if (!data?.hasMore || !items.length) break
    offset = Number(data.nextOffset ?? offset + items.length)
    if (!Number.isFinite(offset) || offset <= 0) break
  }
  return {
    ...last,
    items: acc,
    pageSize: acc.length,
    hasMore: false,
    nextOffset: null,
  }
}

export function useMarkets(filters: { dexes: string[]; q: string; sort: string; minVol: number; enabled?: boolean }) {
  const params = useMemo(
    () => ({
      dexes: filters.dexes.join(','),
      q: filters.q,
      sort: filters.sort,
      minVol: filters.minVol || undefined,
    }),
    [filters]
  )
  return useQuery({
    queryKey: ['perp', 'markets', params],
    queryFn: () => fetchMarketPages(params as any),
    refetchInterval: (query: any) => (query?.state?.data?.warming ? 2500 : 45_000),
    staleTime: 20_000,
    retry: 4,
    retryDelay: (attempt: number) => Math.min(1200 * 2 ** attempt, 12_000),
    placeholderData: (prev: any) => prev,
    // a venue tab that is not open has nothing to fetch
    enabled: filters.enabled !== false,
  })
}

export function useFeed(enabled = true) {
  return useQuery({
    queryKey: ['perp', 'feed'],
    queryFn: () => getJson<any>('perp/feed', { limit: 40 }),
    refetchInterval: (query: any) => (query?.state?.data?.warming ? 2500 : 25_000),
    staleTime: 12_000,
    retry: 4,
    retryDelay: (attempt: number) => Math.min(1200 * 2 ** attempt, 12_000),
    placeholderData: (prev: any) => prev,
    enabled,
  })
}

export function useAsset(key: string | null) {
  return useQuery({
    queryKey: ['perp', 'asset', key],
    queryFn: () => getJson<any>('perp/asset', { key: key as string }),
    enabled: !!key,
    refetchInterval: 20_000,
    staleTime: 10_000,
  })
}

export function useLiquidations(symbol: string, enabled = true) {
  return useQuery({
    queryKey: ['perp', 'liquidations', symbol],
    queryFn: () => getJson<any>('perp/liquidations', { symbol }),
    enabled,
    refetchInterval: (query: any) => (query?.state?.data?.warming ? 2500 : 60_000),
    staleTime: 30_000,
    retry: 4,
    retryDelay: (attempt: number) => Math.min(1200 * 2 ** attempt, 12_000),
    placeholderData: (prev: any) => prev,
  })
}

export function useTicks(dex: string | undefined, base: string | undefined) {
  return useQuery({
    queryKey: ['perp', 'ticks', dex, base],
    queryFn: () => getJson<any>('perp/ticks', { dex, base, limit: 300 }),
    enabled: !!base,
    refetchInterval: 60_000,
  })
}

export function useCrossVenue(params: { q?: string; minNet?: number; limit?: number; enabled?: boolean } = {}) {
  const search = useMemo(
    () => ({ q: params.q || undefined, minNet: params.minNet || undefined, limit: params.limit || 80 }),
    [params.q, params.minNet, params.limit]
  )
  return useQuery({
    queryKey: ['perp', 'crossvenue', search],
    queryFn: () => getJson<any>('perp/crossvenue', search as any),
    refetchInterval: (query: any) => (query?.state?.data?.warming ? 2500 : 25_000),
    staleTime: 12_000,
    retry: 4,
    retryDelay: (attempt: number) => Math.min(1200 * 2 ** attempt, 12_000),
    placeholderData: (prev: any) => prev,
    enabled: params.enabled !== false,
  })
}

export function usePins() {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['perp', 'pins'],
    queryFn: () => getJson<any>('perp/pins'),
    refetchInterval: 60_000,
  })
  const toggle = useCallback(
    async (payload: { kind: string; ref: string; label: string; sub?: string }) => {
      const res = await fetch(api('perp/pins'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(`pin ${res.status}`)
      qc.invalidateQueries({ queryKey: ['perp', 'pins'] })
    },
    [qc]
  )
  const pinnedRefs = useMemo(
    () => new Set<string>((query.data?.items || []).map((p: any) => p.ref)),
    [query.data]
  )
  return { ...query, toggle, pinnedRefs }
}

export async function postSimulate(body: any) {
  const res = await fetch(api('perp/simulate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`simulate ${res.status}`)
  return res.json()
}

export function useSimulation(payload: any | null) {
  return useQuery({
    queryKey: ['perp', 'simulate', payload],
    queryFn: () => postSimulate(payload),
    enabled: !!payload?.oppKey,
    staleTime: 10_000,
  })
}

// ------------------------------------------------------------- interactions

/** Tween a number toward a live value so updates feel continuous. */
export function useCountUp(value: number, duration = 650): number {
  const [display, setDisplay] = useState(value)
  const fromRef = useRef(value)
  const startRef = useRef(0)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    if (!isFinite(value)) return
    if (value === display) return
    fromRef.current = display
    startRef.current = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - startRef.current) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(fromRef.current + (value - fromRef.current) * eased)
      if (t < 1) rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, duration])

  return display
}

/** Soft 3D tilt that follows the pointer. */
export function useTilt(strength = 9) {
  const ref = useRef<HTMLDivElement | null>(null)

  const onMove = useCallback(
    (e: React.MouseEvent) => {
      const el = ref.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const px = (e.clientX - rect.left) / rect.width - 0.5
      const py = (e.clientY - rect.top) / rect.height - 0.5
      el.style.transform = `perspective(1200px) rotateY(${px * strength}deg) rotateX(${-py * strength}deg) translateZ(6px)`
      el.style.setProperty('--mx', `${(px + 0.5) * 100}%`)
      el.style.setProperty('--my', `${(py + 0.5) * 100}%`)
    },
    [strength]
  )

  const onLeave = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.transform = 'perspective(1200px) rotateY(0deg) rotateX(0deg) translateZ(0)'
  }, [])

  return { ref, onMouseMove: onMove, onMouseLeave: onLeave }
}

export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

export function useMounted(delay = 60): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setOn(true), delay)
    return () => clearTimeout(id)
  }, [delay])
  return on
}
