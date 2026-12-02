// Token Launch Radar — valuation model, version radar-2.
//
// One sealed DefiLlama snapshot in, one ranked board out. Nothing here is
// looked up, fetched or hand-picked: every number an entry carries is derived
// from the snapshot's own records at run time, so the same snapshot always
// produces the same board and a different snapshot would re-derive the model.
//
// How an implied value is built, in four stated steps:
//
//   1. Category multiple. Protocols whose token already trades reveal what the
//      market pays per dollar of TVL. For each category we take the median
//      market-cap / TVL ratio of its live protocols, shrunk toward the global
//      median as if the global median were eight extra peers (so a category
//      priced by a single live peer cannot dominate the board on one ratio),
//      and clamp the result to [0.03, 1.50]. A pre-token protocol is
//      first valued as if it were an average live peer of its own category:
//          base = tvl_usd x category_multiple
//   2. Momentum. Seven-day TVL change, clamped to [-50, +100] percent, moves
//      the value by up to a quarter in either direction:
//          momentum = 1 + clamp(change_7d) / 100 x 0.25   (no reading: 1)
//   3. Maturity. A protocol that has run longer with no token has had more
//      time to prove the TVL is real, so age earns a premium that saturates
//      at three years; an unknown listing date is scored as half a year:
//          maturity = 0.80 + 0.40 x min(age_days, 1095) / 1095
//   4. Reach. Each extra chain is distribution a launch can be priced on:
//          reach = 1 + 0.02 x min(chains - 1, 10)          (at most +20%)
//
//   implied_value_usd = round(base x momentum x maturity x reach), at least 1.
//
// The board is the snapshot's watchlist in full (the floor: TVL at or above
// the snapshot's floor, no token recorded, not a wrapped, staked, bridged or
// exchange product) plus the strongest early protocols below the floor that
// pass the same product exclusions. Protocols whose token already trades are
// never ranked: they are carried separately, at the market's own values, as
// the comparison set the multiples were calibrated from.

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

export const MODEL_VERSION = 'radar-2';
export const EARLY_ROWS = 200;
export const LIVE_ROWS = 24;

const DAY_MS = 86_400_000;
const MULT_MIN = 0.03;
const MULT_MAX = 1.5;
const SHRINK_PEERS = 8;
const UNKNOWN_AGE_DAYS = 182;

export class SnapshotError extends Error {}

/** Parse and lightly validate the sealed snapshot document. */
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

/** Whole days from listed_at to the snapshot date; null when either is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface Calibration {
  global_multiple: number;
  by_category: Map<string, { multiple: number; peers: number }>;
  live_peers: number;
}

/**
 * Derive the category multiples from the snapshot's own live protocols:
 * median market-cap / TVL per category, shrunk toward the global median.
 */
export function calibrate(snapshot: Snapshot): Calibration {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      const ratio = p.mcap_usd / p.tvl_usd;
      all.push(ratio);
      const key = p.category ?? 'Uncategorised';
      const list = ratios.get(key);
      if (list === undefined) ratios.set(key, [ratio]);
      else list.push(ratio);
    }
  }
  if (all.length === 0) throw new SnapshotError('snapshot holds no live protocol to calibrate from');
  const global = median(all);
  const byCategory = new Map<string, { multiple: number; peers: number }>();
  for (const [category, list] of ratios) {
    const shrunk = (median(list) * list.length + global * SHRINK_PEERS) / (list.length + SHRINK_PEERS);
    byCategory.set(category, { multiple: Math.min(MULT_MAX, Math.max(MULT_MIN, shrunk)), peers: list.length });
  }
  return { global_multiple: global, by_category: byCategory, live_peers: all.length };
}

/** A protocol records no token when all three token fields are empty. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * A protocol is rankable when it records no token and is not itself a product
 * of a token that already trades: no versioned pool, no wrapped or staked
 * product, no bridge or exchange category, no exchange-branded name.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

export interface ValueBreakdown {
  category_multiple: number;
  category_peers: number;
  momentum_multiplier: number;
  maturity_multiplier: number;
  reach_multiplier: number;
  age_days: number | null;
  implied_value_usd: number;
}

/** The four stated steps of the model, for one protocol. */
export function impliedValue(p: SnapshotProtocol, asOf: string, cal: Calibration): ValueBreakdown {
  const entry = cal.by_category.get(p.category ?? 'Uncategorised');
  const multiple = entry?.multiple ?? cal.global_multiple;
  const peers = entry?.peers ?? 0;
  const growth = p.change_7d === null ? 0 : Math.min(100, Math.max(-50, p.change_7d));
  const momentum = 1 + (growth / 100) * 0.25;
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? UNKNOWN_AGE_DAYS;
  const maturity = 0.8 + 0.4 * (Math.min(ageForModel, 1095) / 1095);
  const reach = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 10);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * maturity * reach));
  return {
    category_multiple: round4(multiple),
    category_peers: peers,
    momentum_multiplier: round4(momentum),
    maturity_multiplier: round4(maturity),
    reach_multiplier: round4(reach),
    age_days: age,
    implied_value_usd: implied,
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Capital for one farm position, scaled to the protocol's own TVL tier. */
function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 200;
  if (tvl >= 50_000_000) return 150;
  if (tvl >= 10_000_000) return 100;
  return 50;
}

/** Weeks to hold, from the protocol's age: younger protocols qualify slower. */
function holdWeeksFor(age: number | null): number {
  if (age === null) return 6;
  if (age < 180) return 8;
  if (age < 540) return 6;
  return 4;
}

/** The category's core farming action, in words a reader can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `supply $${capital} of USDC as collateral to ${n} on ${chain} and borrow at most 30% against it, so the position reads as real credit use`;
  if (c.includes('dex') || c.includes('derivative') || c.includes('perpetual')) return `trade through ${n} on ${chain}: swap $${capital} in small clips across the week rather than in one block, so volume and fees both register`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield')) return `deposit $${capital} into a flagship ${n} vault on ${chain} and keep the vault shares untouched for the whole qualifying window`;
  if (c.includes('rwa') || c.includes('stable')) return `mint or deposit $${capital} of the protocol's asset through ${n} on ${chain} and hold it in the same wallet that minted it`;
  if (c.includes('bridge')) return `bridge $${capital} of USDC to ${chain} through ${n}, then use the bridged funds inside one destination app the same week`;
  if (c.includes('insurance')) return `buy $${capital} of cover from ${n} on ${chain} and keep the policy active until it expires`;
  return `deposit $${capital} of USDC into ${n} on ${chain} through its main app and keep the position open for the whole window`;
}

/**
 * A farm plan for one protocol: five steps, each naming the action, what it
 * costs and how long it takes. Every figure comes from the protocol's own
 * record (category, first chain, TVL tier, age), never from a name list.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p.tvl_usd);
  const weeks = holdWeeksFor(age);
  const gas = chain === 'Ethereum' ? 12 : 3;
  return [
    `Verify before funding: open ${p.name}'s official app from its DefiLlama listing, confirm the contract domain matches, and check the ${chain} deployment is the one holding the TVL. Cost: $0. Time: 20 minutes, once.`,
    `Fund one wallet with $${capital + gas}: $${capital} to deploy plus about $${gas} for ${chain} gas, kept in the same wallet for the whole plan so activity is attributable. Cost: $${gas} in gas at most. Time: 10 minutes.`,
    `Put the capital to work: ${actionFor(p, capital, chain)}. Cost: the $${capital} position plus about $${gas} gas. Time: 15 minutes to open, then it stays open ${weeks} weeks.`,
    `Stay active, not idle: repeat one small $${Math.max(10, Math.round(capital / 10))} action in ${p.name} each week (a top-up, a rebalance or a claim-and-restake) so the wallet shows continuing use, not a single touch. Cost: about $${gas} gas a week. Time: 10 minutes a week for ${weeks} weeks.`,
    `Review every Sunday: screenshot the position, record its value and any points or season announcement from ${p.name}; if a snapshot or claim is announced, act within 48 hours and keep the position until the claim closes. Cost: $0. Time: 15 minutes a week.`,
  ];
}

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
  model: ValueBreakdown;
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
  global_multiple: number;
  live_peers: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  rows: BoardRow[];
  live: LiveRow[];
}

/** Build the ranked board and the dashboard's data from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const cal = calibrate(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const watchlist = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => ({ p, value: impliedValue(p, snapshot.as_of, cal) }));
  scored.sort((a, b) => b.value.implied_value_usd - a.value.implied_value_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map((s, i) => ({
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
    implied_value_usd: s.value.implied_value_usd,
    model: s.value,
    farm_steps: farmSteps(s.p, s.value.age_days),
  }));

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, symbol: p.symbol }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    global_multiple: round4(cal.global_multiple),
    live_peers: cal.live_peers,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.length - snapshot.watchlist.length,
    rows: board,
    live,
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
