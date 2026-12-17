# PerpSurf logo pack

256x256 transparent PNGs, filename = venue ticker as the app uses it (uppercase).

- `png/{TICKER}.png` — copy these into `/public/logos/`
- `svg/{TICKER}.svg` — official SVG kept when we had one (optional)
- `manifest.json` — ticker → file, source URL, asset name, kind, method
- `cg_id_map.json` — verified CoinGecko ids (do not match by ticker alone)
- `contact_sheet.png` — all logos
- `review_sheet.png` — priority visual QA set

## Resolver (see also /workspace/perpsurf_audit/v7/logo_fix_prompt.md)

1. `/logos/{NORMALISED_TICKER}.png` (self-hosted)
2. CoinGecko `image.large` via `cg_id_map.json` only
3. Styled 2-letter avatar (never a broken image)

Do not hotlink jsDelivr or CoinCap (ORB-blocked in Chromium).

## Aliases

Normalise before lookup: strip `1000` / `k` prefixes, `USD1` / `USDT` / `PERP` suffixes, `xyz:` venue prefixes, then apply aliases such as ANTH→ANTHROPIC, SPCX→SPACEX, OAI→OPENAI, US100S→US100, GOLD→XAU, PUMPFUN→PUMP, LIGHTER→LIT.

## Gaps

No verified official logo was found for: 1000AITO, 1000IOXIA, 1000ITE, 1000ORU, 1000OSPI, 1000STR, BITU, BOT, BTCU, BULLA, COPPP, CXMT, DXIP, ESPORTS, GIGADEV, LYN, PURRDAT, SHAZ, SNXX, TWIS, UAI. Use the letter avatar for these until a confirmed official asset is added. Do not guess a same-ticker coin or stock.
