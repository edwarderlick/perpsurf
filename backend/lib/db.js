/**
 * Local SQLite for pins, ticks, detected log, setup snapshots and board cache.
 * Drop-in for `@surf-ai/sdk/db` `dbQuery(sql, params)` → `{ rows, rowCount }`.
 * Postgres-flavoured SQL from the engine is rewritten to SQLite on the way in.
 */
const fs = require('node:fs')
const path = require('node:path')

let DatabaseSync = null
try {
  ;({ DatabaseSync } = require('node:sqlite'))
} catch (err) {
  console.warn('[perp] node:sqlite not in this runtime — tape disabled', err.message)
}

const DATA_DIR = path.join(__dirname, '..', 'data')
const DB_PATH = process.env.PERPSURF_SQLITE || path.join(DATA_DIR, 'perpsurf.sqlite')

try {
  fs.mkdirSync(DATA_DIR, { recursive: true })
} catch {
  /* /tmp is used on Vercel; local data dir may already exist */
}

function openDb(retries = 8) {
  if (!DatabaseSync) return null
  let last
  for (let i = 0; i < retries; i++) {
    try {
      const instance = new DatabaseSync(DB_PATH)
      instance.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 8000;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
      `)
      return instance
    } catch (err) {
      last = err
      if (!/locked/i.test(err.message) || i === retries - 1) {
        console.warn('[perp] sqlite open failed — tape disabled', err.message)
        return null
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200 * (i + 1))
    }
  }
  console.warn('[perp] sqlite open failed — tape disabled', last && last.message)
  return null
}

const db = openDb()

if (db) db.exec(`
  CREATE TABLE IF NOT EXISTS ps_pins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    label TEXT NOT NULL,
    sub TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ps_pins_ref_kind ON ps_pins (ref, kind);

  CREATE TABLE IF NOT EXISTS ps_opportunities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dedupe_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    base TEXT NOT NULL,
    long_dex TEXT,
    short_dex TEXT,
    score REAL NOT NULL,
    best_score REAL,
    gross_apy REAL,
    net_apy REAL,
    risk_grade TEXT,
    payload TEXT,
    first_seen TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen TEXT NOT NULL DEFAULT (datetime('now')),
    seen_count INTEGER DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS ps_ticks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dex TEXT NOT NULL,
    base TEXT NOT NULL,
    funding_apr REAL,
    mark_px REAL,
    oi_usd REAL,
    vol_24h REAL,
    captured_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ps_ticks_captured ON ps_ticks (captured_at);
  CREATE INDEX IF NOT EXISTS ps_ticks_market ON ps_ticks (dex, base, captured_at);

  CREATE TABLE IF NOT EXISTS ps_setup_snapshots (
    key TEXT PRIMARY KEY,
    base TEXT,
    kind TEXT,
    payload TEXT NOT NULL,
    captured_at TEXT NOT NULL DEFAULT (datetime('now')),
    seen_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ps_board (
    scope TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    built_at REAL,
    generated_at REAL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`)

function pgToSqlite(sql) {
  let s = String(sql)
  s = s.replace(
    /EXTRACT\s*\(\s*EPOCH\s+FROM\s*\(\s*now\(\)\s*-\s*captured_at\s*\)\s*\)/gi,
    "(julianday('now') - julianday(captured_at)) * 86400"
  )
  s = s.replace(
    /now\(\)\s*-\s*interval\s+'(\d+)\s+(hours?|days?|minutes?)'/gi,
    (_, n, unit) => `datetime('now', '-${n} ${unit}')`
  )
  s = s.replace(/\bGREATEST\s*\(/gi, 'max(')
  s = s.replace(/\bnow\(\)/gi, "datetime('now')")
  s = s.replace(/::int\b/gi, '')
  s = s.replace(/::float\b/gi, '')
  s = s.replace(/::text\b/gi, '')
  return s
}

function expandParams(sql, params) {
  const list = Array.isArray(params) ? params : []
  const values = []
  const out = sql.replace(/\$(\d+)/g, (_, n) => {
    values.push(list[Number(n) - 1] ?? null)
    return '?'
  })
  return { sql: out, values }
}

function isoStamp(v) {
  if (typeof v !== 'string') return v
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(v)) return v.replace(' ', 'T') + 'Z'
  return v
}

function normalizeRow(row) {
  const out = {}
  for (const [k, v] of Object.entries(row)) out[k] = isoStamp(v)
  return out
}

function bindable(v) {
  if (v === undefined) return null
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'object' && v !== null && !(v instanceof Date)) {
    // sqlite only takes numbers / strings / bigints / buffers / null
    if (Buffer.isBuffer(v)) return v
    return JSON.stringify(v)
  }
  if (v instanceof Date) return v.toISOString()
  return v
}

function dbQuery(sql, params) {
  if (!db) return Promise.resolve({ rows: [], rowCount: 0, fields: [] })
  const rewritten = pgToSqlite(sql)
  const { sql: sqliteSql, values } = expandParams(rewritten, params)
  const bound = values.map(bindable)
  const trimmed = sqliteSql.trim()
  const isSelect = /^\s*(SELECT|WITH|RETURNING)\b/i.test(trimmed) || /\bRETURNING\b/i.test(trimmed)
  try {
    const stmt = db.prepare(sqliteSql)
    if (isSelect) {
      const rows = stmt.all(...bound).map(normalizeRow)
      return Promise.resolve({ rows, rowCount: rows.length, fields: [] })
    }
    const info = stmt.run(...bound)
    return Promise.resolve({ rows: [], rowCount: info.changes || 0, fields: [] })
  } catch (err) {
    err.message = `${err.message} | sql: ${trimmed.slice(0, 180)}`
    return Promise.reject(err)
  }
}

let logged = false
function logReady() {
  if (logged) return
  logged = true
  if (!db) {
    console.warn('[perp] sqlite unavailable — board still live, tape off')
    return
  }
  console.log(`[perp] local sqlite ready at ${DB_PATH}`)
}
logReady()

module.exports = { dbQuery, DB_PATH }
