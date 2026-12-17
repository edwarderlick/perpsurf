/**
 * Durable board cache backed by Upstash Redis / Vercel KV REST API.
 *
 * Uses native fetch + node:zlib gzip compression (zero extra dependencies).
 * Automatically picks up standard Vercel Storage (KV_REST_API_*) or Upstash
 * (UPSTASH_REDIS_REST_*) environment variables. Never logs tokens.
 */
const zlib = require('node:zlib')

const KEY = process.env.PERPSURF_KV_KEY || 'perpsurf:board:v1'
const TTL_SECONDS = 24 * 3600

function getConfig() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '')
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim()
  if (!url || !token) return null
  return { url, token }
}

function isConfigured() {
  return Boolean(getConfig())
}

async function execCommand(command, timeoutMs) {
  const cfg = getConfig()
  if (!cfg) return null
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    throw new Error(`KV HTTP ${res.status}`)
  }
  const data = await res.json()
  if (data && data.error) {
    throw new Error(`KV error: ${data.error}`)
  }
  return data ? data.result : null
}

/**
 * Read the last persisted board rows (same shape as `SELECT ... FROM ps_board`).
 * Returns null if KV is unconfigured, empty, unreadable, or slow (>2.5s).
 */
async function readBoardRows() {
  if (!isConfigured()) return null
  try {
    const raw = await execCommand(['GET', KEY], 2500)
    if (!raw || typeof raw !== 'string') return null
    const buf = zlib.gunzipSync(Buffer.from(raw, 'base64'))
    const parsed = JSON.parse(buf.toString('utf8'))
    if (!parsed || !Array.isArray(parsed.rows) || !parsed.rows.length) return null
    return {
      rows: parsed.rows,
      savedAt: Number(parsed.savedAt) || null,
    }
  } catch (err) {
    console.warn(`[kv] readBoardRows failed: ${err.message}`)
    return null
  }
}

/**
 * Persist the board rows compressed as gzip+base64 under a single key.
 * Typical size: ~250–380 KB base64 (well under Upstash's 1 MB command limit).
 */
async function writeBoardRows(rows) {
  if (!isConfigured()) return { ok: false, skipped: true }
  if (!Array.isArray(rows) || !rows.length) return { ok: false, skipped: true }
  try {
    const json = JSON.stringify({ v: 1, savedAt: Date.now(), rows })
    const encoded = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 6 }).toString('base64')
    if (encoded.length > 950_000) {
      console.warn(`[kv] board payload too large (${Math.round(encoded.length / 1024)}KB) — skipped`)
      return { ok: false, error: 'payload_too_large' }
    }
    await execCommand(['SET', KEY, encoded, 'EX', String(TTL_SECONDS)], 4500)
    return { ok: true, bytes: encoded.length }
  } catch (err) {
    console.warn(`[kv] writeBoardRows failed: ${err.message}`)
    return { ok: false, error: err.message }
  }
}

module.exports = {
  isConfigured,
  readBoardRows,
  writeBoardRows,
  KEY,
}

