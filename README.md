# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/99jcf/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/99jcf/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of every tracked protocol, finds the ones that record no token yet (and are not a wrapped, staked, bridged or exchange product of one that trades), and ranks them by what their launch would be worth — each with the concrete steps to farm it, in a static dashboard that renders with no network.

The implied-value model is derived from the snapshot itself, not hardcoded: each category's multiple is the median market-cap / TVL of that category's already-trading protocols in the same snapshot, shrunk toward the global median, then adjusted per protocol for 7-day TVL momentum, tokenless age and chain reach. The full formula is stated in `lib/model.ts` and explained on the dashboard.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input
```

`--input` takes the snapshot file or the directory holding `snapshot.json`. The run writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory. Node.js 22.18 or later, standard library only.

---

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
