/**
 * Build the deployable archive.
 *
 * The host serves a self-contained bundle: `server.js` (Express) mounts
 * `backend/routes/*` and serves `dist/client`. Publishing has been serving a
 * stale copy of that bundle, so this script rebuilds it from the current
 * workspace — the same shape the host produced on its last successful publish —
 * and writes it to `outputs/<project>.tar.gz`.
 *
 *   node scripts/package-deploy.mjs
 *
 * It refuses to package a build whose HTML still carries the staging badges or
 * an unreplaced title token, and it prints the hashes the acceptance check looks
 * at, so the artifact can be verified before it is uploaded.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..', '..')
const OUT_DIR = path.join(ROOT, 'outputs')
const DIST = path.join(ROOT, 'frontend', 'dist', 'client')
const BACKEND = path.join(ROOT, 'backend')

function findSlug() {
  if (process.env.PROJECT_SLUG) return process.env.PROJECT_SLUG
  const existing = fs.existsSync(OUT_DIR)
    ? fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.tar.gz'))
    : []
  if (existing.length) return existing[0].replace(/\.tar\.gz$/, '')
  throw new Error('no existing archive to take the project name from — set PROJECT_SLUG')
}

function copyDir(from, to, skip = () => false) {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip(entry.name)) continue
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    // a dependency tree can be rewritten under us (a package manager running in
    // the workspace) — a file that vanished mid-copy is not a reason to leave a
    // half-written artifact behind
    try {
      if (entry.isDirectory()) copyDir(src, dst, skip)
      else if (entry.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), dst)
      else fs.copyFileSync(src, dst)
    } catch (err) {
      console.warn(`  skipped ${path.relative(process.cwd(), src)} — ${err.code || err.message}`)
    }
  }
}

const slug = findSlug()
const stage = path.join('/tmp', `ps-deploy-${Date.now()}`)
fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(stage, { recursive: true })

// 1. the frontend build must exist and must be the current one
if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  throw new Error('frontend/dist/client/index.html is missing — run `cd frontend && bun run build` first')
}
const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf-8')
if (/#(surf|plaza)-badge/.test(html)) throw new Error('the built HTML still contains a staging badge')
// The host serves the app at the site root, so a client built for the sandbox's
// preview prefix would ask for /preview/production/<id>/assets/... and every
// asset — including the logo pack — would 404 in production.
if (/\/preview\/production/.test(html)) {
  throw new Error('the built client targets the preview prefix — rebuild with BASE_PATH=/ before packaging')
}
if (!/<title[^>]*>PerpSurf/.test(html)) throw new Error('the built HTML has no product title')
if (!/og:image/.test(html)) throw new Error('the built HTML has no social card')

// 2. server.js and package.json come from the host's own template
const oldArchive = fs
  .readdirSync(OUT_DIR)
  .filter((f) => f.endsWith('.tar.gz'))
  .map((f) => path.join(OUT_DIR, f))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
if (!oldArchive) throw new Error('no previous archive to take server.js from')
for (const file of ['server.js', 'package.json']) {
  const text = execFileSync('tar', ['xzOf', oldArchive, `./${file}`], { maxBuffer: 64 * 1024 * 1024 })
  fs.writeFileSync(path.join(stage, file), text)
}

// 3. the app itself
copyDir(DIST, path.join(stage, 'dist', 'client'))
// The backend ships as source only: its dependencies are installed once at the
// archive root (node 18+ resolves them by walking up from backend/routes), so
// copying backend/node_modules too would ship the whole tree twice.
copyDir(
  BACKEND,
  path.join(stage, 'backend'),
  (name) => name === 'node_modules' || name === '.ps-verify' || name.startsWith('.ps-verify')
)
if (fs.existsSync(path.join(ROOT, 'uploads'))) {
  // attachments the app serves, not the source archives and briefs they came
  // from — a multi-megabyte zip is an input, and the marks inside it are
  // already shipped in dist/client/logos
  copyDir(path.join(ROOT, 'uploads'), path.join(stage, 'uploads'), (name) => {
    if (/\.(zip|tar|tgz|tar\.gz)$/i.test(name)) return true
    try {
      return fs.statSync(path.join(ROOT, 'uploads', name)).size > 10 * 1024 * 1024
    } catch {
      return false
    }
  })
}

/**
 * 4. runtime dependencies: everything the backend resolves at boot.
 * The dev-only tooling (the drizzle CLI, the TS runners, the bundlers) is left
 * out — nothing the deployed `node server.js` loads needs it, and it is most of
 * the archive's weight.
 */
const DEV_ONLY = new Set([
  'drizzle-kit',
  'tsx',
  'esbuild',
  '@esbuild',
  '@esbuild-kit',
  'typescript',
  'vite',
  'vitest',
])
fs.mkdirSync(path.join(stage, 'node_modules'), { recursive: true })
const backendModules = path.join(BACKEND, 'node_modules')
if (fs.existsSync(backendModules)) {
  for (const name of fs.readdirSync(backendModules)) {
    if (name.startsWith('.') || DEV_ONLY.has(name)) continue
    const src = path.join(backendModules, name)
    const dst = path.join(stage, 'node_modules', name)
    if (fs.existsSync(dst)) continue
    if (name.startsWith('@')) {
      // scoped packages: copy the scope folder without its dev-only members
      fs.mkdirSync(dst, { recursive: true })
      for (const inner of fs.readdirSync(src)) {
        if (DEV_ONLY.has(`${name}/${inner}`) || DEV_ONLY.has(inner)) continue
        try {
          copyDir(path.join(src, inner), path.join(dst, inner))
        } catch (err) {
          console.warn(`  skipped ${name}/${inner} — ${err.code || err.message}`)
        }
      }
    } else if (fs.statSync(src).isDirectory()) copyDir(src, dst)
  }
}

// 5. archive it under the name the host expects. It is written next to the
// target and renamed into place, so a failure can never leave a truncated
// bundle for the host to publish.
fs.mkdirSync(OUT_DIR, { recursive: true })
const target = path.join(OUT_DIR, `${slug}.tar.gz`)
const tmpTarget = `${target}.building`
fs.rmSync(tmpTarget, { force: true })
execFileSync('tar', ['czf', tmpTarget, '-C', stage, '.'], { stdio: 'inherit' })

// 6. verify the archive before it replaces the published one
const listed = execFileSync('tar', ['tzf', tmpTarget], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 }).split('\n')
const count = (re) => listed.filter((f) => re.test(f)).length
const checks = [
  ['index.html', listed.includes('./dist/client/index.html') || listed.includes('dist/client/index.html')],
  ['app bundle', count(/dist\/client\/assets\/App-.*\.js$/) >= 1],
  ['logo pack', count(/dist\/client\/logos\/.*\.(png|svg)$/) >= 700],
  ['server.js', listed.some((f) => /^(\.\/)?server\.js$/.test(f))],
  ['backend routes', count(/backend\/routes\/.*\.js$/) >= 1],
  ['backend engine', count(/backend\/lib\/.*\.js$/) >= 2],
  ['runtime deps', count(/node_modules\/(express|cors|croner)\//) >= 3],
]
const failed = checks.filter(([, ok]) => !ok).map(([name]) => name)
if (failed.length) {
  fs.rmSync(tmpTarget, { force: true })
  throw new Error(`the archive is incomplete (${failed.join(', ')}) — nothing was published`)
}
fs.rmSync(target, { force: true })
fs.renameSync(tmpTarget, target)
fs.rmSync(stage, { recursive: true, force: true })

const size = (fs.statSync(target).size / 1024 / 1024).toFixed(1)
const appChunk = fs
  .readdirSync(path.join(DIST, 'assets'))
  .filter((f) => f.startsWith('App-'))
  .sort()[0]
console.log(`\npackaged ${path.relative(ROOT, target)} — ${size}MB`)
console.log(`  app chunk:  assets/${appChunk}`)
// read the title tag itself, not the comment above it
const titleTag = html.match(/<title\b[^>]*>([^<]*)<\/title>/)
console.log(`  title:      ${titleTag ? titleTag[1].trim() : 'MISSING'}`)
console.log(`  badges:     ${/#(surf|plaza)-badge/.test(html) ? 'PRESENT' : 'none'}`)
console.log(`  social:     ${/og:image/.test(html) ? 'present' : 'MISSING'}`)
