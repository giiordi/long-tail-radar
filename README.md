# Long Tail Radar

A working, single-page Solana token discovery dashboard for the **Superteam × CoinGecko Long Tail hackathon — Analytics / Data / Media track**.

## Run

Open `index.html` directly in a modern browser, or serve the directory:

```sh
python3 -m http.server 8000
```

Visit http://localhost:8000. There is no build step, package installation, backend, account, API key, or paid service. All market data is fetched directly from **the free public CoinGecko API, with no key**. An internet connection is required. Google Fonts are optional; system fonts work if they cannot load.

## Features

- Full Solana category market cap and 24h volume, plus counts for the loaded token universe. (If CoinGecko returns null category totals, the header falls back to the sum of the loaded tokens and says so.)
- CoinGecko trending tokens matched by ID against the loaded Solana category. Matches expand when more markets are loaded; an honest empty state appears when there are none.
- Markets ordered by market cap, icons, USD prices, 24h and 7d changes, volumes, caps, and real inline SVG seven-day sparklines.
- Search name/symbol, minimum/maximum market cap and minimum 24h volume (absolute USD amounts), gainers/losers, and sortable data columns. “Last 7 days” sorts by seven-day percentage return.
- Long Tail view: known positive market cap **under $100 million**, initially sorted by 24h volume. The request's “under 0M” was interpreted as $100M. This is an alternative discovery view, not a claim that tokens are newly listed. Unknown/zero market caps are excluded.
- Token details fetched on demand: first description paragraph, homepage/explorer links when available, price, market cap, volume, ATH, ATL, and a responsive canvas chart with price labels and dates. Escape or clicking outside closes the dialog.
- Stars persist a watchlist in localStorage. If browser storage is blocked, the app keeps a session watchlist and displays a message. Watchlist view only includes tokens in loaded pages.
- Responsive dark interface, loading skeletons, keyboard navigation, empty states, and accessible dialog.

## CoinGecko endpoints

Base URL: `https://api.coingecko.com/api/v3`

| Endpoint | Purpose |
| --- | --- |
| `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&sparkline=true&price_change_percentage=24h,7d` | Market table and `sparkline_in_7d.price`; Load more increments `page` |
| `/search/trending` | Trending coins, intersected with loaded Solana coin IDs |
| `/coins/categories` | Full Solana ecosystem market cap and 24h volume; match `id=solana-ecosystem` |
| `/coins/{id}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false` | Details, description, links, and stats |
| `/coins/{id}/market_chart?vs_currency=usd&days=7` | Seven-day USD chart |

Every number displayed comes from API responses; unavailable fields show an em dash rather than an invented zero. Market-cap ranks are CoinGecko global ranks. The first page loads up to 250 markets. Use **Load more tokens** for broader coverage. Filters and watchlists operate locally on loaded markets, while header category totals cover the full ecosystem.

## Rate limits and errors

Requests are serialized with at least 2.5 seconds between starts. Last successful responses are cached in memory for two minutes; existing displayed data remains if refresh fails. Refresh and Retry explicitly revalidate data. There is no automatic polling. HTTP 429 honors `Retry-After` (60 seconds when missing), reports a clear cooldown time, and prevents further calls during cooldown. Network errors, CORS problems, other HTTP errors, and 20-second timeouts are reported honestly. Details and charts have an independent retry action. Failed pagination can be retried with Load more.

CoinGecko's public API may impose variable rate limits or browser/network restrictions. Opening the file locally still requires CoinGecko to allow the browser origin; use the static server if your browser restricts file-origin requests. No proxy or fabricated fallback data is used. Cached data lasts only for the current page session; watchlist IDs persist. Research tool, not investment advice.

## Files

- `index.html` — semantic single-page interface
- `styles.css` — responsive theme and skeletons
- `app.js` — API requests, cache, filters, localStorage, SVG sparklines, canvas chart

## Demo video

`demo/long-tail-radar-demo.mp4` (77 seconds) — screen recording of the working
product with live CoinGecko data: ecosystem stats, trending, the Long Tail view,
filters, watchlist, and a token detail with a 7-day chart.
