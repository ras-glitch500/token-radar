# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ras-glitch500/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ras-glitch500/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar of DeFi protocols whose token does not exist yet, ranked by what a launch would be worth, with a
farm plan for each. Built for make.fun's `token-radar-01` bounty, against the competition's sealed
snapshot of DefiLlama's protocol record.

![The board](screenshots/1-board.png)

## Run it

Node 22, no dependencies, no build step:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

In the grader's container the snapshot is at `/input/snapshot.json` and the output goes to `/output`;
`--input` and `--output` (or `MAKEFUN_OUTPUT_DIR`) stand in outside it. The program writes:

| Path | What |
| --- | --- |
| `out/board.json` | the ranked board: every pre-token protocol, its rank, implied value and farm plan |
| `out/data.js` | the page's data (`window.RADAR`), written from the same board |
| `out/dashboard/` | `index.html`, `app.css`, `app.js`, copied from this repository |
| `out/screenshots/` | the three screenshots, copied from this repository |
| `out/dossier.json` | `buildDossier('/output', {text_max_bytes: 65536})` from `vendor/makefun-board.ts` |

`node scripts/check-gate.mjs out` re-reads the seven gate rows on what was written, and rebuilds the
dossier to compare it byte for byte.

## The model

```text
implied = TVL × category multiple × momentum × seasoning × breadth
```

Every factor is read off the snapshot's own figures, and every constant is stated in `lib/model.ts`:

1. **The multiple** is what the market already pays per dollar of TVL in the protocol's category: the
   median `mcap_usd / tvl_usd` of the snapshot's own token-bearing protocols in that category,
   winsorised at the snapshot's 90th percentile so one 400× reading cannot set a benchmark, shrunk
   toward the snapshot-wide median by three pseudo-peers so a category with four peers does not speak
   as loudly as one with forty, and clamped to `[0.02, 3]`. A category with fewer than three peers
   borrows its nearest neighbour's benchmark (Risk Curators borrows Yield Aggregator), and the page
   says so on the row.
2. **Momentum** is the protocol's seven-day TVL growth: `1 + 0.6 × change_7d/100`, clamped to
   `[0.7, 1.3]`, because a week is a noisy read of a trajectory.
3. **Seasoning** is `0.8 + 0.2 × min(age_days/912, 1)`: a protocol that has held TVL for years
   without a token has proven it can, and its claim on a launch is older.
4. **Breadth** is `1 + 0.03 × (chains − 1)`, capped at six chains: TVL spread wider reaches more
   users.

The board ranks every pre-token protocol the snapshot carries, not only the watchlist's forty: the
watchlist is a floor, never a ceiling. A protocol is pre-token when it records no market cap, no
CoinGecko id and no symbol; wrapped, staked, bridged and versioned products of tokens that already
trade are left out, by the same rule the watchlist uses.

Each row also carries a **risk score** (0-100: a category whose unit is a token by construction, TVL
volatility, immaturity, small TVL, a category that rarely launches, a thin benchmark) and a **model
band** built from the benchmark category's own interquartile spread, so the page can show a range
rather than a single confident number.

## The farm plan

Each row carries six steps: what to put in, on which chain and at what gas and bridge cost, the
protocol-specific move for its category (a lending position, an LP range, a bridge crossing, a card
spend), how to keep the position counted across snapshot dates, and what the season costs in total.
The position size scales with the protocol's implied value, and the costs are per-chain estimates,
not slogans.

## The page

`dashboard/` is a static page with no network calls: a leader panel with the top protocol's full
derivation, a filterable and sortable board (search, category, chain, risk ceiling, watchlist-only,
six sort orders), and a drawer per protocol with the arithmetic line by line, the record, the risk
breakdown, the farm plan and the token-bearing peers the multiple came from.

Every view is a link: `#q=…&cat=…&chain=…&risk=…&wl=1&sort=…&p=slug`.

| | |
| --- | --- |
| ![Detail view](screenshots/2-detail.png) | ![Filtered view](screenshots/3-filtered.png) |

## Layout

```text
main.ts                  reads the snapshot, writes the board, the page's data and the dossier
lib/model.ts             the model: the multiple, the three factors, the risk score, the farm plan
vendor/makefun-board.ts  make.fun's dossier library, copied byte for byte
dashboard/               index.html, app.css, app.js: the page, no framework and no network
screenshots/             the board, a detail view and a filtered view
scripts/check-gate.mjs   the seven gate rows, run locally on an output directory
```

## Limits

The snapshot is a record, not proof: a protocol can carry a token DefiLlama does not show, and a
category's peer multiple is a median of a small sample. The implied value is this radar's own claim,
never make.fun's, and the band is there to say so. Costs in the farm plans are estimates for a
typical week on each chain.

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

