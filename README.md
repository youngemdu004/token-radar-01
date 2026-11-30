# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/youngemdu004/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/youngemdu004/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed snapshot of every protocol DefiLlama tracks, works out which ones still record no token and are not a wrapped or staked product of one that trades, and ranks them by what their launch would be worth — each with the concrete steps to farm it.

The implied values are **fitted, not asserted**. The snapshot's traded protocols (each with a market cap and a TVL) teach the model what a dollar of TVL is worth: a least-squares size curve of `ln(mcap / tvl)` on `ln(tvl)`, a per-category offset (the median of the category peers' residuals, shrunk toward zero for thin categories), then two stated adjustments — half of the week's TVL momentum, and a maturity factor that rises over three tokenless years. Every row also carries a one-sigma peer band and its category's named traded peers as comparables. No protocol name is special-cased; one function scores every row, and the dashboard's method view states the fit's own numbers.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18 or later, standard library only, no network. The program writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` (via `vendor/makefun-board.ts`) into the output directory, and is deterministic: two runs on the same snapshot write the same bytes. Open `out/dashboard/index.html` to read the board.

## Layout

- `main.ts` — the entry point: snapshot in, board, dashboard data, copies and dossier out.
- `lib/model.ts` — the model: the peer fit, the valuation, the farm plans, the board.
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored verbatim from the competition kit.
- `dashboard/` — the static page (board, per-protocol detail, method, peer evidence); renders with no network.
- `screenshots/` — the board, a detail view and a filtered view, captured from the page itself.

---

<sub>Entered on [make.fun](https://make.fun/?ref=f59rjh6w&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
