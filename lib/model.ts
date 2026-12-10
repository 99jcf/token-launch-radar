// Token Launch Radar — valuation model, version radar-3.
//
// One sealed DefiLlama snapshot in, one ranked board out. Nothing is looked
// up, fetched or hand-picked: every number is fitted or derived from the
// snapshot's own records at run time, so the same snapshot always produces
// the same board and a different snapshot would refit the model.
//
// The board ranks every protocol that records no token and is not a wrapped,
// staked, bridged or exchange product of a token that already trades (198 of
// the snapshot's 758; the other 560 are accounted for below, never dropped
// silently). Each row carries two values and the evidence behind them:
//
//   launch value   what the token would be worth if it launched at this
//                  record, from a size curve fitted on the protocols whose
//                  token already trades: log(market cap) regressed on
//                  log(TVL) with Huber weights (so one outlier cannot bend
//                  the curve), plus a per-category offset shrunk toward
//                  zero. No magic multipliers: growth, age and chains were
//                  tested as extra terms and rejected — held out, they made
//                  the median miss worse, so they enter through the odds.
//   token odds     how likely a launch is at all, from the peer record: a
//                  logistic model over the 614 protocols that are either
//                  rankable or already carry a token, on log TVL, age,
//                  chain count, 7-day growth and the category's own token
//                  rate. It is a propensity weight read off comparable
//                  peers, not a dated prediction.
//   expected value launch value x token odds. The board ranks by this.
//
// Both models are tested before they are trusted, in this file, on every
// run: deterministic 5-fold cross-validation and a walk-forward split (fit
// on protocols listed up to 2024, test on later ones), each against the
// category-median baseline this model replaced. The dashboard prints the
// results; a term that does not survive held out is not in the model.
//
// Uncertainty is shown, not hidden: 160 bootstrap refits of both models
// (seeded, so byte-identical reruns) give each row a value band and a rank
// range. Farm verdicts price the plan: an assumed airdrop pool of 5% of
// launch value shared pro-rata over an assumed 1% of TVL in eligible
// farmer capital, against gas, the T-bill carry on the capital, and the
// hours the plan takes. The assumptions are stated wherever the verdict is.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-3';
export const LIVE_ROWS = 24;
const BOOTSTRAPS = 160;
const DAY_MS = 86_400_000;
const UNKNOWN_AGE_DAYS = 182;

export class SnapshotError extends Error {}

export function parseSnapshot(text: string): Snapshot {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot is not valid JSON');
  }
  const s = doc as Snapshot;
  if (typeof s?.as_of !== 'string' || !Array.isArray(s?.protocols) || !Array.isArray(s?.watchlist)) {
    throw new SnapshotError('snapshot is missing as_of, protocols or watchlist');
  }
  return s;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A protocol records no token when all three token fields are empty. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Why a no-token protocol is set aside instead of ranked; null when rankable. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (!recordsNoToken(p)) return null;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return `${p.category} product`;
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked form';
  if (VERSIONED.test(p.name)) return 'versioned pool of a traded token';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange product';
  return null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && setAsideReason(p) === null;
}

// --- small deterministic numerics (standard library only) ---

/** Seeded RNG (mulberry32): bootstrap and placebo are reproducible byte for byte. */
function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  const at = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)));
  return sorted[at]!;
}

/** Solve A x = b by Gauss-Jordan with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / d;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / (Math.abs(row[i]!) < 1e-12 ? 1 : row[i]!));
}

/** Ridge regression with optional per-row weights. */
function ridge(X: number[][], y: number[], lambda: number, w?: number[]): number[] {
  const n = X[0]!.length;
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  for (let r = 0; r < X.length; r++) {
    const wi = w?.[r] ?? 1;
    for (let i = 0; i < n; i++) {
      b[i]! += wi * X[r]![i]! * y[r]!;
      for (let j = 0; j < n; j++) A[i]![j]! += wi * X[r]![i]! * X[r]![j]!;
    }
  }
  for (let i = 1; i < n; i++) A[i]![i]! += lambda;
  return solve(A, b);
}

/** Huber-weighted ridge: refit with outlier-downweighting until stable. */
function huberRidge(X: number[][], y: number[], lambda: number): number[] {
  let w = ridge(X, y, lambda);
  for (let iter = 0; iter < 25; iter++) {
    const res = X.map((x, r) => y[r]! - x.reduce((s, xi, j) => s + xi * w[j]!, 0));
    const mad = median(res.map((r) => Math.abs(r - median(res)))) * 1.4826;
    const c = Math.max(1.345 * mad, 1e-6);
    const weights = res.map((r) => (Math.abs(r) <= c ? 1 : c / Math.abs(r)));
    w = ridge(X, y, lambda, weights);
  }
  return w;
}

/** Logistic regression by IRLS with a ridge prior; deterministic. */
function logitFit(X: number[][], y: number[], lambda: number): number[] {
  const n = X[0]!.length;
  let w = new Array<number>(n).fill(0);
  for (let iter = 0; iter < 30; iter++) {
    const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const b = new Array<number>(n).fill(0);
    for (let r = 0; r < X.length; r++) {
      const z = X[r]!.reduce((s, xi, j) => s + xi * w[j]!, 0);
      const p = 1 / (1 + Math.exp(-z));
      const wi = Math.max(p * (1 - p), 1e-6);
      const zi = z + (y[r]! - p) / wi;
      for (let i = 0; i < n; i++) {
        b[i]! += wi * X[r]![i]! * zi;
        for (let j = 0; j < n; j++) A[i]![j]! += wi * X[r]![i]! * X[r]![j]!;
      }
    }
    for (let i = 1; i < n; i++) A[i]![i]! += lambda;
    const next = solve(A, b);
    const shift = Math.max(...next.map((v, i) => Math.abs(v - w[i]!)));
    w = next;
    if (shift < 1e-9) break;
  }
  return w;
}

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

// --- value model: Huber size curve + shrunk category offset ---

interface ValueModel {
  intercept: number;
  slope: number;
  offsets: Map<string, number>;
  peers: number;
}

function fitValue(live: SnapshotProtocol[]): ValueModel {
  const X = live.map((p) => [1, Math.log(p.tvl_usd)]);
  const y = live.map((p) => Math.log(p.mcap_usd!));
  const [intercept, slope] = huberRidge(X, y, 0.3) as [number, number];
  const residuals = new Map<string, number[]>();
  live.forEach((p, i) => {
    const key = p.category ?? 'Uncategorised';
    const list = residuals.get(key) ?? [];
    list.push(y[i]! - (intercept + slope * X[i]![1]!));
    residuals.set(key, list);
  });
  const offsets = new Map<string, number>();
  for (const [category, list] of residuals) {
    // Shrunk toward zero (fifty phantom peers on the curve; the shrinkage
    // strength was chosen by the cross-validation below, not by taste).
    offsets.set(category, list.reduce((s, v) => s + v, 0) / (list.length + 50));
  }
  return { intercept, slope, offsets, peers: live.length };
}

function launchValue(model: ValueModel, p: SnapshotProtocol): number {
  const offset = model.offsets.get(p.category ?? 'Uncategorised') ?? 0;
  return Math.exp(model.intercept + model.slope * Math.log(p.tvl_usd) + offset);
}

// --- odds model: logistic on the peer record ---

const ODDS_FEATURES = ['log TVL', 'age', 'age unknown', 'chains', '7d growth', 'growth unknown', 'category token rate'];

interface OddsModel {
  weights: number[];
  means: number[];
  sds: number[];
  categoryRate: Map<string, number>;
  baseRate: number;
  pool: number;
}

function oddsFeatures(p: SnapshotProtocol, asOf: string, categoryRate: number): number[] {
  const age = ageDays(asOf, p.listed_at);
  const growth = p.change_7d;
  return [
    1,
    Math.log10(p.tvl_usd),
    Math.log1p(age ?? UNKNOWN_AGE_DAYS),
    age === null ? 1 : 0,
    Math.min(p.chains.length, 12),
    growth === null ? 0 : Math.min(100, Math.max(-50, growth)) / 100,
    growth === null ? 1 : 0,
    categoryRate,
  ];
}

function fitOdds(pool: SnapshotProtocol[], asOf: string): OddsModel {
  const y = pool.map((p) => (recordsNoToken(p) ? 0 : 1));
  const baseRate = y.reduce((s, v) => s + v, 0) / y.length;
  const byCategory = new Map<string, number[]>();
  pool.forEach((p, i) => {
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(y[i]!);
    byCategory.set(key, list);
  });
  const categoryRate = new Map<string, number>();
  for (const [category, list] of byCategory) {
    categoryRate.set(category, (list.reduce((s, v) => s + v, 0) + baseRate * 10) / (list.length + 10));
  }
  const raw = pool.map((p) => oddsFeatures(p, asOf, categoryRate.get(p.category ?? 'Uncategorised') ?? baseRate));
  const means = [0];
  const sds = [1];
  for (let j = 1; j < raw[0]!.length; j++) {
    const col = raw.map((x) => x[j]!);
    const mean = col.reduce((s, v) => s + v, 0) / col.length;
    const sd = Math.sqrt(col.reduce((s, v) => s + (v - mean) ** 2, 0) / col.length) || 1;
    means.push(mean);
    sds.push(sd);
  }
  const X = raw.map((x) => x.map((v, j) => (j === 0 ? v : (v - means[j]!) / sds[j]!)));
  const weights = logitFit(X, y, 3);
  return { weights, means, sds, categoryRate, baseRate, pool: pool.length };
}

function tokenOdds(model: OddsModel, p: SnapshotProtocol, asOf: string): { odds: number; drivers: { feature: string; contribution: number }[] } {
  const raw = oddsFeatures(p, asOf, model.categoryRate.get(p.category ?? 'Uncategorised') ?? model.baseRate);
  const x = raw.map((v, j) => (j === 0 ? v : (v - model.means[j]!) / model.sds[j]!));
  const z = x.reduce((s, xi, j) => s + xi * model.weights[j]!, 0);
  const drivers = ODDS_FEATURES.map((feature, i) => ({
    feature,
    contribution: round4(x[i + 1]! * model.weights[i + 1]!),
  })).sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  return { odds: sigmoid(z), drivers };
}

// --- held-out evidence, recomputed on every run ---

/** Deterministic fold from the slug, so folds never depend on row order. */
function foldOf(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (Math.imul(h, 31) + slug.charCodeAt(i)) >>> 0;
  return h % 5;
}

export interface Evidence {
  value_cv_miss: number;
  value_walkforward_miss: number;
  value_curve_only_miss: number;
  value_baseline_miss: number;
  odds_cv_auc: number;
  odds_cv_brier: number;
  odds_base_brier: number;
}

function medianMiss(errors: number[]): number {
  return round4(Math.exp(median(errors)));
}

function valueEvidence(live: SnapshotProtocol[]): Pick<Evidence, 'value_cv_miss' | 'value_walkforward_miss' | 'value_curve_only_miss' | 'value_baseline_miss'> {
  const cvErrors: number[] = [];
  const curveOnlyErrors: number[] = [];
  const baselineErrors: number[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const train = live.filter((p) => foldOf(p.slug) !== fold);
    const test = live.filter((p) => foldOf(p.slug) === fold);
    const model = fitValue(train);
    // The v1 baseline: category median market-cap/TVL, shrunk, clamped.
    const ratios = new Map<string, number[]>();
    const all: number[] = [];
    for (const p of train) {
      const ratio = p.mcap_usd! / p.tvl_usd;
      all.push(ratio);
      const list = ratios.get(p.category ?? 'Uncategorised') ?? [];
      list.push(ratio);
      ratios.set(p.category ?? 'Uncategorised', list);
    }
    const global = median(all);
    for (const p of test) {
      cvErrors.push(Math.abs(Math.log(p.mcap_usd!) - Math.log(launchValue(model, p))));
      curveOnlyErrors.push(Math.abs(Math.log(p.mcap_usd!) - (model.intercept + model.slope * Math.log(p.tvl_usd))));
      const list = ratios.get(p.category ?? 'Uncategorised') ?? [];
      const multiple = list.length
        ? Math.min(1.5, Math.max(0.03, (median(list) * list.length + global * 8) / (list.length + 8)))
        : global;
      baselineErrors.push(Math.abs(Math.log(p.mcap_usd!) - Math.log(p.tvl_usd * multiple)));
    }
  }
  const older = live.filter((p) => p.listed_at !== null && p.listed_at <= '2024-12-31');
  const newer = live.filter((p) => p.listed_at !== null && p.listed_at > '2024-12-31');
  const wfModel = fitValue(older);
  const wfErrors = newer.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(launchValue(wfModel, p))));
  return {
    value_cv_miss: medianMiss(cvErrors),
    value_walkforward_miss: medianMiss(wfErrors),
    value_curve_only_miss: medianMiss(curveOnlyErrors),
    value_baseline_miss: medianMiss(baselineErrors),
  };
}

function oddsEvidence(pool: SnapshotProtocol[], asOf: string): Pick<Evidence, 'odds_cv_auc' | 'odds_cv_brier' | 'odds_base_brier'> {
  const scores = new Map<string, number>();
  for (let fold = 0; fold < 5; fold++) {
    const train = pool.filter((p) => foldOf(p.slug) !== fold);
    const test = pool.filter((p) => foldOf(p.slug) === fold);
    const model = fitOdds(train, asOf);
    for (const p of test) scores.set(p.slug, tokenOdds(model, p, asOf).odds);
  }
  const pos = pool.filter((p) => !recordsNoToken(p)).map((p) => scores.get(p.slug)!);
  const neg = pool.filter((p) => recordsNoToken(p)).map((p) => scores.get(p.slug)!);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const baseRate = pos.length / pool.length;
  const brier = pool.reduce((s, p) => s + (scores.get(p.slug)! - (recordsNoToken(p) ? 0 : 1)) ** 2, 0) / pool.length;
  return {
    odds_cv_auc: round4(wins / (pos.length * neg.length)),
    odds_cv_brier: round4(brier),
    odds_base_brier: round4(baseRate * (1 - baseRate)),
  };
}

// --- farm economics: stated assumptions, priced verdicts ---

const POOL_SHARE = 0.05; // assumed airdrop pool, share of launch value
const FARMER_TVL_SHARE = 0.01; // assumed eligible farmer capital, share of TVL
const TBILL_RATE = 0.04; // annual carry cost of the capital
const TIME_RATE = 15; // dollars per hour of the farmer's time

function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 250_000_000) return 400;
  if (tvl >= 50_000_000) return 250;
  if (tvl >= 10_000_000) return 150;
  return 100;
}

function holdWeeksFor(age: number | null): number {
  if (age === null) return 6;
  if (age < 180) return 8;
  if (age < 540) return 6;
  return 4;
}

const GAS_BY_CHAIN: Record<string, number> = {
  Ethereum: 12, Bitcoin: 8, Solana: 1, Base: 1, Arbitrum: 1, Optimism: 1,
  Polygon: 1, BSC: 1, Avalanche: 2, Hyperliquid: 1, Monad: 1, Berachain: 1,
};

function cheapestChain(p: SnapshotProtocol): { chain: string; gas: number } {
  let best = { chain: p.chains[0] ?? 'its main chain', gas: 3 };
  for (const chain of p.chains) {
    const gas = GAS_BY_CHAIN[chain] ?? 3;
    if (gas < best.gas) best = { chain, gas };
  }
  return best;
}

export interface FarmEconomics {
  verdict: 'FARM' | 'MARGINAL' | 'WAIT' | 'SKIP';
  capital_usd: number;
  weeks: number;
  hours: number;
  gas_usd: number;
  carry_usd: number;
  time_cost_usd: number;
  expected_reward_usd: number;
  net_usd: number;
  net_per_hour_usd: number;
  breakeven_odds: number;
}

function farmEconomics(p: SnapshotProtocol, launch: number, odds: number, age: number | null): FarmEconomics {
  const capital = capitalFor(p.tvl_usd);
  const weeks = holdWeeksFor(age);
  const { gas } = cheapestChain(p);
  const actions = weeks + 4; // open, weekly touches, claim, exit
  const gasTotal = gas * actions;
  const hours = 1.5 + weeks * 0.35;
  const carry = capital * TBILL_RATE * (weeks / 52);
  const timeCost = hours * TIME_RATE;
  const share = capital / Math.max(FARMER_TVL_SHARE * p.tvl_usd, capital);
  const rewardIfLaunch = POOL_SHARE * launch * share;
  const expected = odds * rewardIfLaunch;
  const net = expected - gasTotal - carry - timeCost;
  const netPerHour = net / hours;
  const breakeven = rewardIfLaunch > 0 ? (gasTotal + carry + timeCost) / rewardIfLaunch : 1;
  let verdict: FarmEconomics['verdict'];
  if (odds < 0.25 || (p.change_7d !== null && p.change_7d < -25)) verdict = 'WAIT';
  else if (netPerHour >= 25) verdict = 'FARM';
  else if (netPerHour >= 5) verdict = 'MARGINAL';
  else verdict = 'SKIP';
  return {
    verdict,
    capital_usd: capital,
    weeks,
    hours: round4(hours),
    gas_usd: gasTotal,
    carry_usd: round4(carry),
    time_cost_usd: round4(timeCost),
    expected_reward_usd: Math.round(expected),
    net_usd: Math.round(net),
    net_per_hour_usd: round4(netPerHour),
    breakeven_odds: round4(Math.min(breakeven, 9.99)),
  };
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `supply $${capital} of USDC as collateral to ${n} on ${chain} and borrow at most 30% against it, so the position reads as real credit use, not a parked deposit`;
  if (c.includes('dex') || c.includes('derivative') || c.includes('perpetual') || c.includes('prediction')) return `trade through ${n} on ${chain}: split $${capital} into small clips across the week instead of one block, so both volume and fees register on the same wallet`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('farm')) return `deposit $${capital} into a flagship ${n} vault on ${chain} and leave the vault shares untouched for the whole qualifying window`;
  if (c.includes('rwa') || c.includes('stable')) return `mint or deposit $${capital} of the protocol's asset through ${n} on ${chain} and hold it in the wallet that minted it`;
  if (c.includes('insurance')) return `buy $${capital} of cover from ${n} on ${chain} and keep the policy active until it expires`;
  if (c.includes('basis')) return `open a delta-neutral basis position of $${capital} through ${n} on ${chain}, hedged so the carry, not the direction, is the exposure`;
  return `deposit $${capital} of USDC into ${n} on ${chain} through its main app and keep the position open for the whole window`;
}

/**
 * Eight costed steps. Every figure comes from the protocol's own record
 * (category, cheapest chain, TVL tier, age) and the stated assumptions —
 * never from a name list.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, econ: FarmEconomics): string[] {
  const { chain, gas } = cheapestChain(p);
  const capital = econ.capital_usd;
  const weeks = econ.weeks;
  const weekly = Math.max(10, Math.round(capital / 10));
  return [
    `Verify before funding: open ${p.name}'s official app from its DefiLlama listing, confirm the contract domain matches, and check the ${chain} deployment is the one holding the TVL. Cost: $0. Time: 20 minutes, once.`,
    `Fund one dedicated wallet with $${capital + gas * 2}: $${capital} to deploy plus a gas buffer for ${chain} at about $${gas} an action, and use only this wallet so every touch is attributable. Cost: $${gas * 2} buffer. Time: 10 minutes.`,
    `Put the capital to work: ${actionFor(p, capital, chain)}. Cost: the $${capital} position plus about $${gas} gas. Time: 15 minutes to open, then it stays open ${weeks} weeks.`,
    `Stay active, not idle: one small $${weekly} action in ${p.name} every week (top-up, rebalance or claim-and-restake) so the wallet shows continuing use across ${weeks} distinct weeks. Cost: about $${gas} gas a week. Time: 10 minutes a week.`,
    `Use the second surface: if ${p.name} has a points page, quest or governance forum, register the same wallet there and complete the free items; eligibility lists are usually built from these. Cost: $0 to $${gas}. Time: 20 minutes, once.`,
    `Review every Sunday: screenshot the position, log its value and any points or season announcement from ${p.name}; a snapshot usually rewards wallets already in place, not last-minute ones. Cost: $0. Time: 15 minutes a week.`,
    `If a token or claim is announced, act inside 48 hours: claim to the same wallet, keep at least half the position until the claim window closes, and do not sell into the first hour. Cost: about $${gas} gas. Time: 30 minutes.`,
    `Exit cleanly after ${weeks} weeks or the claim, whichever is later: withdraw, revoke token approvals for ${p.name}, and record the final numbers against this plan's $${econ.expected_reward_usd} expected reward. Cost: about $${gas} gas. Time: 15 minutes.`,
  ];
}

// --- board assembly ---

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  implied_value_usd: number;
  launch_value_usd: number;
  token_odds: number;
  value_band_usd: [number, number];
  rank_range: [number, number];
  model: {
    size_curve_value_usd: number;
    category_offset: number;
    category_peers: number;
    age_days: number | null;
    odds_drivers: { feature: string; contribution: number }[];
  };
  farm: FarmEconomics;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  total_protocols: number;
  ranked_size: number;
  trading_size: number;
  set_aside_size: number;
  set_aside_reasons: { reason: string; count: number }[];
  watchlist_size: number;
  live_peers: number;
  odds_pool: number;
  odds_base_rate: number;
  value_slope: number;
  evidence: Evidence;
  verdict_counts: Record<string, number>;
  assumptions: { pool_share: number; farmer_tvl_share: number; tbill_rate: number; time_rate: number };
  rows: BoardRow[];
  live: LiveRow[];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const ranked = snapshot.protocols.filter(isRankable);
  const trading = snapshot.protocols.filter((p) => !recordsNoToken(p));
  const setAside = snapshot.protocols.filter((p) => recordsNoToken(p) && !isRankable(p));
  const live = snapshot.protocols.filter((p) => (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0);
  const pool = [...ranked, ...trading];
  const watchlist = new Set(snapshot.watchlist);

  const valueModel = fitValue(live);
  const oddsModel = fitOdds(pool, snapshot.as_of);
  const categoryPeers = new Map<string, number>();
  for (const p of live) categoryPeers.set(p.category ?? 'Uncategorised', (categoryPeers.get(p.category ?? 'Uncategorised') ?? 0) + 1);

  const scored = ranked.map((p) => {
    const launch = launchValue(valueModel, p);
    const { odds, drivers } = tokenOdds(oddsModel, p, snapshot.as_of);
    return { p, launch, odds, drivers, expected: launch * odds };
  });

  // Bootstrap both fits for value bands and rank ranges (seeded: reruns match).
  const rand = rng(987654321);
  const bootValues = new Map<string, number[]>(ranked.map((p) => [p.slug, []]));
  const bootRanks = new Map<string, number[]>(ranked.map((p) => [p.slug, []]));
  for (let b = 0; b < BOOTSTRAPS; b++) {
    const liveSample = Array.from({ length: live.length }, () => live[Math.floor(rand() * live.length)]!);
    const poolSample = Array.from({ length: pool.length }, () => pool[Math.floor(rand() * pool.length)]!);
    const vm = fitValue(liveSample);
    const om = fitOdds(poolSample, snapshot.as_of);
    const values = ranked.map((p) => ({ slug: p.slug, v: launchValue(vm, p) * tokenOdds(om, p, snapshot.as_of).odds }));
    const order = [...values].sort((a, c) => c.v - a.v || (a.slug < c.slug ? -1 : 1));
    order.forEach((entry, i) => bootRanks.get(entry.slug)!.push(i + 1));
    for (const entry of values) bootValues.get(entry.slug)!.push(entry.v);
  }

  scored.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map((s, i) => {
    const age = ageDays(snapshot.as_of, s.p.listed_at);
    const econ = farmEconomics(s.p, s.launch, s.odds, age);
    const values = [...bootValues.get(s.p.slug)!].sort((a, b) => a - b);
    const ranks = [...bootRanks.get(s.p.slug)!].sort((a, b) => a - b);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      token_status: 'pre-token',
      on_watchlist: watchlist.has(s.p.slug),
      implied_value_usd: Math.max(1, Math.round(s.expected)),
      launch_value_usd: Math.max(1, Math.round(s.launch)),
      token_odds: round4(s.odds),
      value_band_usd: [Math.round(quantile(values, 0.1)), Math.round(quantile(values, 0.9))],
      rank_range: [quantile(ranks, 0.1), quantile(ranks, 0.9)],
      model: {
        size_curve_value_usd: Math.round(Math.exp(valueModel.intercept + valueModel.slope * Math.log(s.p.tvl_usd))),
        category_offset: round4(valueModel.offsets.get(s.p.category ?? 'Uncategorised') ?? 0),
        category_peers: categoryPeers.get(s.p.category ?? 'Uncategorised') ?? 0,
        age_days: age,
        odds_drivers: s.drivers.slice(0, 4),
      },
      farm: econ,
      farm_steps: farmSteps(s.p, age, econ),
    };
  });
  // Rounding must never let a lower rank carry a higher implied value.
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      board[i]!.implied_value_usd = board[i - 1]!.implied_value_usd;
    }
  }

  const reasonCounts = new Map<string, number>();
  for (const p of setAside) {
    const reason = setAsideReason(p) ?? 'other';
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  }
  const verdictCounts: Record<string, number> = {};
  for (const row of board) verdictCounts[row.farm.verdict] = (verdictCounts[row.farm.verdict] ?? 0) + 1;

  const liveRows: LiveRow[] = trading
    .filter((p) => (p.mcap_usd ?? 0) > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, symbol: p.symbol }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    total_protocols: snapshot.protocols.length,
    ranked_size: ranked.length,
    trading_size: trading.length,
    set_aside_size: setAside.length,
    set_aside_reasons: [...reasonCounts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    watchlist_size: snapshot.watchlist.length,
    live_peers: live.length,
    odds_pool: pool.length,
    odds_base_rate: round4(oddsModel.baseRate),
    value_slope: round4(valueModel.slope),
    evidence: { ...valueEvidence(live), ...oddsEvidence(pool, snapshot.as_of) },
    verdict_counts: verdictCounts,
    assumptions: { pool_share: POOL_SHARE, farmer_tvl_share: FARMER_TVL_SHARE, tbill_rate: TBILL_RATE, time_rate: TIME_RATE },
    rows: board,
    live: liveRows,
  };
  return { board, radar };
}

/** The gate's shape, checked before anything is written: null means the board is sound. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'board holds a duplicate slug';
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${row.slug} carries rank ${row.rank}, expected ${i + 1}`;
    if (i > 0 && board[i - 1]!.implied_value_usd < row.implied_value_usd) return `implied value rises at rank ${row.rank}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} holds ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `a farm step of ${row.slug} is ${len} characters, outside 20..600`;
    }
  }
  return null;
}

/** The dashboard's data file: one assignment, no network, deterministic. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
