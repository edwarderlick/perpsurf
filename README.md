# PerpSurf

**Live:** [https://perpsurf.online/](https://perpsurf.online/)

PerpSurf is a perpetual DEX command center built on **[Surf](https://asksurf.ai/studio)** — live funding, books, liquidations, and ranked carry across 18 perp venues. No CEX data. The board is one sweep, every number on screen comes from that sweep.

[Surf](https://asksurf.ai/studio) is the intelligence layer for open financial markets. PerpSurf is what that looks like as a trader terminal: ranked setups, a position simulator, a liquidation tape, and a New log that remembers first-seen time.

---

## Built on Surf

Surf Studio is moving onto your machine. PerpSurf was designed in Studio, talks to the **Surf API** through `@surf-ai/sdk`, and keeps running locally with **Surf Dev Kit**.

![Keep building locally with Surf Dev Kit](docs/surf-dev-kit.png)

Send this line to a coding agent to install and verify the kit:

```text
Read https://raw.githubusercontent.com/asksurf-ai/surf-devkit/main/INSTALL.md and install and verify Surf Dev Kit for the current agent.
```

### What Surf gives this app

| Piece | What PerpSurf uses it for |
| --- | --- |
| **Surf API** | Liquidations and history for Hyperliquid, Aster, and Lighter. Auth is `SURF_API_KEY` on the backend only. |
| **Surf CLI** | Query live crypto data from the terminal. |
| **Data skill** | Find and use Surf datasets from an agent. |
| **App skill** | Scaffold and run Surf apps locally. |
| **Next.js 16 template** | Official starter with Surf data already wired in. PerpSurf itself is the original Studio export: Vite + Express + `@surf-ai/sdk`. |
| **Monthly API credits** | PRO and MAX subscriptions include a monthly Surf API credit grant (expires after one month). Keys live in the [API Developer Console](https://asksurf.ai/studio). |

Get a key, put it in `backend/.env` as `SURF_API_KEY`, never in the frontend, never in git.

More: [asksurf.ai/studio](https://asksurf.ai/studio) · [Surf Dev Kit INSTALL.md](https://raw.githubusercontent.com/asksurf-ai/surf-devkit/main/INSTALL.md)

---

## What PerpSurf does

Eighteen perp DEXes on one board: Hyperliquid, QFEX, Arcus, bulk, Lighter, Aster, Entropy, TxFlow, variational, pacifica, RiseX, hertzFlow, popDex, GRVT, Jupiter Perps, trade.xyz, Ondo Perps, n1.

- **Ranked carry** — long one venue, short another. Score is net edge per day after fees and slippage, with measured book depth. Verified rows and caution rows are separate tiers.
- **Cross-DEX spreads** — mark gaps large enough to trade, with both legs named.
- **Funding matrix** — native rate, APR, mark, OI, volume, next settlement, per venue, per asset.
- **Hottest + New** — live feed of liquidations and new setups. First-seen time and sweep count persist in local SQLite.
- **Liquidation tape** — Surf-backed prints on Hyperliquid, Aster, and Lighter, plus 24h flow by venue.
- **Position simulator** — size and hold period in, 8h / 24h / 7d income, both-leg fees, breakeven, funding-flip risk, waterfall.
- **Pins** — save a setup. Stored locally, not on Studio’s hosted DB.
- **Share + copy plan** — one setup, one sweep, same numbers in the card, the drawer, and the simulator.
- **Honest empty states** — a quiet venue is “no feed” or “did not answer”, never a fake zero.

### Venues

Public venue feeds for marks, funding, OI, and volume. Surf API for liquidation history. Local SQLite (`backend/data/perpsurf.sqlite`) for pins, ticks, the New log, setup snapshots, and board restore after a restart.

---

## Run locally

Needs **Node 22.18+** (22.24 is fine).

```bash
git clone https://github.com/edwarderlick/perpsurf.git
cd perpsurf
```

**Backend**

```bash
cd backend
cp .env.example .env
# set SURF_API_KEY from the Surf API Developer Console
npm install
npm run dev
```

**Frontend** (another terminal)

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Vite proxies `/api` to the Express server on port 3001.

| File | Vars |
| --- | --- |
| `backend/.env` | `BACKEND_PORT=3001`, `SURF_API_KEY=` |
| `frontend/.env` | `PORT=5173`, `BACKEND_PORT=3001`, `BASE_PATH=` |

`SURF_API_KEY` stays on the server. Do not prefix it with `VITE_`. Do not paste it into Vercel “frontend” env.

---

## Deploy (Vercel + custom domain)

The site is [https://perpsurf.online/](https://perpsurf.online/). Point that domain at Vercel after you import this repo.

1. Import [edwarderlick/perpsurf](https://github.com/edwarderlick/perpsurf) into Vercel.
2. This repo’s `vercel.json` builds the Vite client (`frontend/dist/client`) and SPA-rewrites everything except `/api/*`.
3. Run the **Express backend** on a Node 22 host (the sweeper is a long-lived process). Set `SURF_API_KEY` there only.
4. In Vercel, rewrite `/api/:path*` to that backend so the UI and the API share `https://perpsurf.online/`.
5. Add `perpsurf.online` as the custom domain. Do not treat the `*.vercel.app` URL as canonical.

Frontend build command is already `npm run build:client --prefix frontend`. Optional Vercel env: `BASE_PATH=/`, `BACKEND_PORT=3001`. Never `SURF_API_KEY` on the static app.

---

## Stack

- **Surf** — API, SDK (`@surf-ai/sdk` 1.0.5), Dev Kit, Studio
- Vite 6 + React 19 + Tailwind, Banana Grotesk
- Express via `createServer()` from `@surf-ai/sdk/server`
- Local SQLite (`node:sqlite`) for tape and pins

Palette: `#000` / `#c2f4ff` / `#c6c0ff` / `#b1ffc2` / `#fff`.

---

## Repo layout

```
frontend/     Vite app (do not fetch Surf from the browser)
backend/      Express + Surf SDK + sweeper + SQLite
docs/         Surf Dev Kit card used in this README
```

Studio hosted SQL is retired (410). PerpSurf does not use it.

---

## License

Private product source for [perpsurf.online](https://perpsurf.online/). Surf, Surf Studio, Surf Dev Kit, and the Surf API are trademarks of their owners.
