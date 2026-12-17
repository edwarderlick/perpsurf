import viteErrorReporter from "./.vulcan-error-reporter.js";
import fs from 'node:fs'
import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Launch metadata. The title, description and social cards live in the served
 * HTML so a link preview and a crawler see them without running React.
 *
 * Social crawlers ignore relative image URLs, and a sitemap's <loc> must be
 * absolute, so every URL is built from the origin the app is actually served
 * from. That origin is the surf.computer host until perpsurf.com is connected —
 * set PUBLIC_SITE_URL to the real domain at that point and nothing else changes.
 */
const LIVE_ORIGIN = 'https://perpsurf-project-overview-9a53d9.surf.computer'
const SITE_URL = (process.env.PUBLIC_SITE_URL || process.env.SITE_URL || LIVE_ORIGIN).replace(/\/+$/, '')
const OG_IMAGE = `${SITE_URL}/og.png`
const CANONICAL = `  <link rel="canonical" href="${SITE_URL}/" />\n    <meta property="og:url" content="${SITE_URL}/" />`

function launchMeta() {
  return {
    name: 'perpsurf-launch-meta',
    transformIndexHtml(html: string) {
      return html.replaceAll('%OG_IMAGE%', OG_IMAGE).replaceAll('%CANONICAL%', CANONICAL)
    },
    writeBundle() {
      // a sitemap's <loc> must be absolute — crawlers reject a relative one, so
      // this is written from the configured domain instead of shipped as a file
      const base = SITE_URL
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${base}/</loc>
    <changefreq>hourly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`
      const robots = `User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${base}/sitemap.xml
`
      /**
       * A real web app manifest — the host serves `dist/client` statically, so a
       * linked manifest that is not a file falls through to the SPA HTML and
       * arrives as text/html, which browsers reject as a manifest.
       */
      const manifest = JSON.stringify(
        {
          name: 'PerpSurf — perpetual DEX command center',
          short_name: 'PerpSurf',
          description:
            'Live funding, book depth and cross-venue carry across 18 perpetual DEXes, ranked by net edge per day after fees and slippage.',
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#0B0E13',
          theme_color: '#0B0E13',
          icons: [
            { src: './favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
            { src: './apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
          ],
        },
        null,
        2
      )
      try {
        const dir = path.resolve(__dirname, 'dist/client')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'sitemap.xml'), xml)
        fs.writeFileSync(path.join(dir, 'robots.txt'), robots)
        fs.writeFileSync(path.join(dir, 'manifest.json'), manifest)
      } catch (err) {
        console.warn('[launch-meta] could not write sitemap/robots:', err?.message)
      }
    },
  }
}

export default defineConfig(() => {
  const frontendPort = Number.parseInt(process.env.PORT || '', 10)
  const backendPort = Number.parseInt(process.env.BACKEND_PORT || '', 10)
  const base = process.env.BASE_PATH || './'
  const hasAbsBase = base.startsWith('/')
  const apiBasePrefix = hasAbsBase ? base.replace(/\/$/, '') : ''

  const backendProxy = {
    target: `http://127.0.0.1:${backendPort}`,
    changeOrigin: true,
    ...(hasAbsBase && {
      rewrite: (requestPath: string) => requestPath.replace(base, '/'),
    }),
  }

  return {
    cacheDir: process.env.VITE_CACHE_DIR || 'node_modules/.vite',
    plugins: [
      viteErrorReporter({ vulcanDir: "/workspaces/.vulcan" }), launchMeta(), react(), tailwindcss()],
    server: {
      allowedHosts: true,
      host: '0.0.0.0',
      port: frontendPort || undefined,
      proxy: {
        [`${apiBasePrefix}/api`]: backendProxy,
      },
      hmr: {
        path: 'ws/vite-hmr',
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
      dedupe: ['react', 'react-dom'],
      preserveSymlinks: true,
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-dev-runtime',
        'react/jsx-runtime',
        '@tanstack/react-query',
        '@tanstack/query-core',
      ],
    },
    base,
  }
})
