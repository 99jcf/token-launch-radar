# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/99jcf/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/99jcf/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of every tracked protocol, finds the ones that record no token yet (and are not a wrapped, staked, bridged or exchange product of one that trades), and ranks them by what their launch would be worth — each with the concrete steps to farm it, in a static dashboard that renders with no network.

The model (radar-3) is fitted from the snapshot itself, not hardcoded, and every protocol is accounted for: 198 ranked (records no token, not a product of a traded token) + 416 already trading + 144 set aside with reasons = 758. Expected value is launch value × token odds. Launch value is a Huber-weighted size curve (log market cap on log TVL, slope 0.5513) fitted on the 128 protocols whose token already trades, plus a category offset shrunk toward zero; held out it misses by ×3.36 median (5-fold) and ×3.03 walk-forward, against ×5.22 for the category-median multiple it replaced. Token odds come from a logistic model over the 614-protocol peer record (TVL, age, chains, 7-day growth, category token rate); held out, AUC 0.822 and Brier 0.158 against a 0.218 base rate. Bands and rank ranges are 160 seeded bootstrap refits, so reruns are byte-identical. Farm verdicts (FARM / MARGINAL / WAIT / SKIP) price a stated airdrop pool against gas, T-bill carry and time; each row carries 8 costed farm steps. The evidence is printed on the dashboard cover and the full derivation is in `lib/model.ts`.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input
```

`--input` takes the snapshot file or the directory holding `snapshot.json`. The run writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory. Node.js 22.18 or later, standard library only.

---

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
