// The token radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds the
// strongest pre-token protocols below the floor: the early rows a radar exists to find. Wrapped,
// staked and bridged products of tokens that already trade are excluded from the early set by the
// same rule the house drew the watchlist with, because a derivative of a traded token is not a
// launch that has not happened yet.
//
// The implied value is fitted, not asserted. The snapshot carries the protocols whose tokens
// already trade, each with a market cap and a TVL, and the model learns what a dollar of TVL is
// worth from them:
//
//   fit        over the traded peers, regress ln(mcap / tvl) on ln(tvl): a size curve, because a
//              large protocol's token is rarely worth as many times its TVL as a small one's
//   offset     each category keeps the median of its peers' residuals, shrunk toward zero by
//              n / (n + 3), so a category with two peers moves the value a little and one with
//              forty moves it a lot
//   base       = tvl x exp(fit(ln tvl) + offset(category))
//   growth     = 1 + clamp(change_7d, -60, 120) / 100 x 0.5: half of one week's TVL momentum is
//              carried into the launch value, no more
//   maturity   = 0.65 + 0.35 x min(age_days, 1095) / 1095: a protocol that has run for years at
//              scale with no token launches on a track record; one listed last month has still
//              to prove it stays (age unknown: 365 days)
//   implied    = max(1, round(base x growth x maturity))
//
// The band around a value is one standard deviation of the peers' log residuals after their
// category offsets: the spread the market itself shows between comparable protocols. No protocol
// name is ever special-cased: one function scores every row, and every constant is stated here
// and in the dashboard's method view.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label: the dashboard names it and the board's rows carry it. */
export const MODEL_VERSION = 'peerfit-1';

/** The board never holds more rows than this, watchlist first, then the early set by TVL. */
export const BOARD_CAP = 260;

/** The most live-token protocols the dashboard's peer-evidence view carries, by market cap. */
export const LIVE_ROWS = 24;

/** The model's stated constants: the dashboard's method view quotes them verbatim. */
export const CONSTANTS = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.65,
  maturity_range: 0.35,
  maturity_days: 1095,
  unknown_age_days: 365,
  offset_shrink: 3,
  rate_shrink: 8,
  mult_min: 0.005,
  mult_max: 30,
} as const;

/** One traded peer a row is compared against: the evidence behind its multiple. */
export interface PeerRef {
  name: string;
  slug: string;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

/** What the fit learned about one category, stated in the dashboard's method view. */
export interface CategoryFit {
  category: string;
  peers: number;
  pre_token: number;
  median_ratio: number | null;
  offset: number;
  token_rate: number;
}

/** The fitted size curve and the spread of its residuals. */
export interface PeerFit {
  peers: number;
  intercept: number;
  slope: number;
  sigma: number;
  global_median_ratio: number;
  global_token_rate: number;
  categories: CategoryFit[];
}

/** A farm step before it is flattened: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  set: 'watchlist' | 'early';
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  base_value_usd: number;
  model: {
    version: string;
    peer_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    category_token_rate: number;
  };
  peers: PeerRef[];
  farm_steps: string[];
}

/** The dashboard's view of one row: the board row itself, farm plan included. */
export type RadarRow = BoardRow;

/** A live-token protocol: it already trades, so the page shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  ratio: number | null;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  constants: typeof CONSTANTS;
  fit: PeerFit;
  universe_size: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round3 = (n: number): number => Math.round(n * 1e3) / 1e3;
const bySlugAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list, on a sorted copy: the input is never mutated. */
function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are a wrapped, staked or bridged product of another asset, or an exchange. */
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A whole word that marks a name as a wrapped or staked product of another asset. */
const DERIVATIVE_NAME = /\b(wrapped|staked|staking)\b/i;

/** Names that begin with an exchange's name are that exchange's product, not a launch. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Whether a pre-token protocol is a launch candidate of its own: not a versioned pool, not a
 * wrapped, staked or bridged product of a token that trades, and not an exchange's own product.
 * The watchlist's rule, applied to the early set as well.
 */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (DERIVATIVE_NAME.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** A traded peer the fit may learn from: a token with a market cap, a TVL, and not an exchange. */
function isPeer(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX';
}

interface PeerPoint {
  p: SnapshotProtocol;
  x: number;
  y: number;
}

/**
 * Fit the size curve and the category offsets from the snapshot's traded peers. Every figure is a
 * closed-form function of the snapshot, so two runs on the same bytes agree to the last digit.
 */
export function fitPeers(snapshot: Snapshot): PeerFit {
  const peers = snapshot.protocols.filter(isPeer);
  const points: PeerPoint[] = peers.map((p) => {
    const ratio = p.mcap_usd! / p.tvl_usd;
    const y = Math.min(4.6, Math.max(-7, Math.log(ratio)));
    return { p, x: Math.log(p.tvl_usd), y };
  });

  let intercept = 0;
  let slope = 0;
  if (points.length >= 8) {
    const n = points.length;
    const mx = points.reduce((s, q) => s + q.x, 0) / n;
    const my = points.reduce((s, q) => s + q.y, 0) / n;
    let sxx = 0;
    let sxy = 0;
    for (const q of points) {
      sxx += (q.x - mx) * (q.x - mx);
      sxy += (q.x - mx) * (q.y - my);
    }
    slope = sxx > 0 ? sxy / sxx : 0;
    intercept = my - slope * mx;
  } else if (points.length > 0) {
    intercept = median(points.map((q) => q.y));
  }

  const globalMedian = points.length > 0 ? Math.exp(median(points.map((q) => q.y))) : 0;
  const preTotal = snapshot.protocols.filter(isPreToken).length;
  const globalRate = points.length + preTotal > 0 ? points.length / (points.length + preTotal) : 0;

  // Category offsets: the median residual of the category's peers, shrunk toward zero.
  const byCategory = new Map<string, PeerPoint[]>();
  for (const q of points) {
    const c = q.p.category ?? '(none)';
    const list = byCategory.get(c) ?? [];
    list.push(q);
    byCategory.set(c, list);
  }
  const offsetOf = new Map<string, number>();
  for (const [c, list] of byCategory) {
    const med = median(list.map((q) => q.y - (intercept + slope * q.x)));
    offsetOf.set(c, med * (list.length / (list.length + CONSTANTS.offset_shrink)));
  }

  // The spread left after the offsets: one standard deviation of it is the value band.
  let sigma = 0;
  if (points.length > 0) {
    let ss = 0;
    for (const q of points) {
      const r = q.y - (intercept + slope * q.x) - (offsetOf.get(q.p.category ?? '(none)') ?? 0);
      ss += r * r;
    }
    sigma = Math.sqrt(ss / points.length);
  }

  // The category table the method view states: peers, pre-token count, median ratio, offset, rate.
  const preByCategory = new Map<string, number>();
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    const c = p.category ?? '(none)';
    preByCategory.set(c, (preByCategory.get(c) ?? 0) + 1);
  }
  const categories: CategoryFit[] = [];
  const names = new Set<string>([...byCategory.keys(), ...preByCategory.keys()]);
  for (const c of names) {
    const list = byCategory.get(c) ?? [];
    const pre = preByCategory.get(c) ?? 0;
    categories.push({
      category: c,
      peers: list.length,
      pre_token: pre,
      median_ratio: list.length > 0 ? round4(Math.exp(median(list.map((q) => q.y)))) : null,
      offset: round4(offsetOf.get(c) ?? 0),
      token_rate: round3((list.length + CONSTANTS.rate_shrink * globalRate) / (list.length + pre + CONSTANTS.rate_shrink)),
    });
  }
  categories.sort((a, b) => b.peers + b.pre_token - (a.peers + a.pre_token) || bySlugAsc(a.category, b.category));

  return {
    peers: points.length,
    intercept: round4(intercept),
    slope: round4(slope),
    sigma: round4(sigma),
    global_median_ratio: round4(globalMedian),
    global_token_rate: round3(globalRate),
    categories,
  };
}

/** The category fit for one protocol's category, or null when the fit never saw the category. */
function categoryFit(fit: PeerFit, category: string | null): CategoryFit | null {
  const c = category ?? '(none)';
  return fit.categories.find((k) => k.category === c) ?? null;
}

/** The effective peer multiple for a protocol of this TVL and category, before adjustments. */
function peerMultiple(fit: PeerFit, tvl: number, category: string | null): number {
  const ln = fit.intercept + fit.slope * Math.log(Math.max(1, tvl)) + (categoryFit(fit, category)?.offset ?? 0);
  return Math.min(CONSTANTS.mult_max, Math.max(CONSTANTS.mult_min, Math.exp(ln)));
}

/** The three traded peers of a category with the most TVL: the row's named comparables. */
function topPeers(snapshot: Snapshot, category: string | null): PeerRef[] {
  const same = snapshot.protocols.filter((p) => isPeer(p) && p.category === category);
  const pool = same.length > 0 ? same : snapshot.protocols.filter(isPeer);
  return [...pool]
    .sort((a, b) => b.tvl_usd - a.tvl_usd || bySlugAsc(a.slug, b.slug))
    .slice(0, 3)
    .map((p) => ({ name: p.name, slug: p.slug, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, ratio: round3(p.mcap_usd! / p.tvl_usd) }));
}

/** One protocol's valuation: the fitted base, the two adjustments, and the one-sigma band. */
export interface Valuation {
  base: number;
  multiple: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  implied: number;
  low: number;
  high: number;
  tokenRate: number;
}

/** Score one pre-token protocol under the fit. The same function scores every row. */
export function valueOf(p: SnapshotProtocol, asOf: string, fit: PeerFit): Valuation {
  const age = ageDays(asOf, p.listed_at);
  const multiple = peerMultiple(fit, p.tvl_usd, p.category);
  const base = p.tvl_usd * multiple;
  const growthPct = Math.min(CONSTANTS.growth_cap, Math.max(CONSTANTS.growth_floor, finite(p.change_7d, 0)));
  const growthMult = 1 + (growthPct / 100) * CONSTANTS.growth_weight;
  const ageForModel = age ?? CONSTANTS.unknown_age_days;
  const maturityMult =
    CONSTANTS.maturity_floor + (Math.min(Math.max(ageForModel, 0), CONSTANTS.maturity_days) / CONSTANTS.maturity_days) * CONSTANTS.maturity_range;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  const low = Math.max(1, Math.min(implied, Math.round(base * Math.exp(-fit.sigma) * growthMult * maturityMult)));
  const high = Math.max(implied, Math.round(base * Math.exp(fit.sigma) * growthMult * maturityMult));
  return {
    base: Math.round(base),
    multiple: round4(multiple),
    growthPct,
    growthMult: round4(growthMult),
    maturityMult: round4(maturityMult),
    age,
    implied,
    low,
    high,
    tokenRate: categoryFit(fit, p.category)?.token_rate ?? fit.global_token_rate,
  };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas wording for a chain: mainnet is dear, the rest is not, and the plan says which it assumed. */
function gasOf(chain: string): { setup: string; weekly: string } {
  if (chain === 'Ethereum') return { setup: 'about $12 of gas on Ethereum mainnet', weekly: 'about $6 of gas a week' };
  if (chain === 'Solana') return { setup: 'a few cents of Solana fees', weekly: 'a few cents a week' };
  return { setup: 'about $2 of gas', weekly: 'about $1 of gas a week' };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's core action and its second beat, in words a farmer can follow. */
function actionsFor(p: SnapshotProtocol, capital: number, chain: string): { action: string; deepen: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator'))
    return {
      action: `Deposit $${capital} of USDC into a vault ${name} curates on ${chain} and keep the vault shares in the wallet.`,
      deepen: `Split a second, smaller deposit across another of ${name}'s vaults with a different risk profile, so the wallet holds more than one of its strategies.`,
    };
  if (c.includes('allocator'))
    return {
      action: `Deposit $${capital} of USDC into ${name}'s main allocation vault on ${chain} and keep the shares.`,
      deepen: `Turn on the vault's auto-compound where the app offers it, and leave the position untouched for a full week before adding to it.`,
    };
  if (c.includes('basis'))
    return {
      action: `Deposit $${capital} of USDC into ${name}'s delta-neutral basis vault on ${chain}; the vault, not you, runs the hedge.`,
      deepen: `Add a second tranche after one full funding cycle has passed, so the wallet's history spans more than one market regime.`,
    };
  if (c.includes('lend'))
    return {
      action: `Supply $${capital} of USDC to ${name} on ${chain} and keep the supply position open.`,
      deepen: `Borrow a small amount (at most a quarter of the supply) against the position and re-supply part of it, so the wallet shows both sides of the market.`,
    };
  if (c.includes('cdp'))
    return {
      action: `Deposit $${capital} of collateral into ${name} on ${chain} and mint a modest amount of its stablecoin against it, keeping the health factor comfortably high.`,
      deepen: `Hold part of the minted stablecoin in the protocol's own pool or vault where the app offers one, rather than swapping it away at once.`,
    };
  if (c.includes('dex'))
    return {
      action: `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`,
      deepen: `Route your weekly swaps through ${name}'s own interface instead of an aggregator, so the wallet's volume is the protocol's volume.`,
    };
  if (c.includes('derivative') || c.includes('perpetual'))
    return {
      action: `Deposit $${capital} of USDC as margin on ${name} and open one small position hedged with an opposite spot holding, so the farm is the activity, not the price bet.`,
      deepen: `Close and reopen a small hedged position once a week; never widen the size to chase a loss.`,
    };
  if (c.includes('rwa'))
    return {
      action: `Complete the eligibility checks ${name}'s own app asks for, then mint $${capital} of its tokenised asset on ${chain} and hold it in the wallet.`,
      deepen: `Where the app offers it, stake or deposit the receipt token in the protocol's own vault so the holding is active, not idle.`,
    };
  if (c.includes('insurance'))
    return {
      action: `Buy $${capital} of cover from ${name} on ${chain} against a position you actually hold, and keep the policy to its term.`,
      deepen: `Extend or renew the cover once before it lapses, so the wallet shows a second policy period.`,
    };
  if (c.includes('payment'))
    return {
      action: `Fund a ${name} account with $${capital} and make your real transfers and payments through it on ${chain}.`,
      deepen: `Keep a standing balance in the account and route at least one genuine payment a week through it.`,
    };
  if (c.includes('chain'))
    return {
      action: `Bridge $${capital} to ${name}'s chain and hold the gas asset, then use two or three of the chain's native apps so the wallet is a real user of the chain.`,
      deepen: `Pay for ordinary transactions on the chain every week (transfers, a swap, a vote where one is open) rather than letting the wallet sit idle.`,
    };
  if (c.includes('staking') || c.includes('restak'))
    return {
      action: `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token in the wallet.`,
      deepen: `Choose a second operator or vault inside ${name} for a smaller stake, so the wallet is not tied to a single validator.`,
    };
  if (c.includes('stable'))
    return {
      action: `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`,
      deepen: `Provide a small amount of liquidity for the stable asset in the protocol's own pool where it has one, and keep both positions open.`,
    };
  if (c.includes('yield'))
    return {
      action: `Deposit $${capital} of USDC into ${name}'s largest vault on ${chain} and keep the shares.`,
      deepen: `Harvest the vault's yield once a week and re-deposit it, so the wallet's balance and history both grow.`,
    };
  if (c.includes('governance') || c.includes('cedefi'))
    return {
      action: `Deposit $${capital} of USDC into ${name}'s main product on ${chain} and enrol the wallet in the incentive programme its app runs.`,
      deepen: `Complete the programme's weekly tasks in the app (a deposit, a vote where one is open, a claim check) rather than only holding the deposit.`,
    };
  return {
    action: `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`,
    deepen: `Repeat the core action once more after a week, on the same chain, so the wallet shows a returning user and not a single visit.`,
  };
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time, derived from the
 * protocol's own record (category, first chain, TVL, age) and nothing else. Where the snapshot
 * names no points programme, the plan says to read the one in the protocol's own app: it never
 * invents a programme, a rate or an address.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasOf(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const { action, deepen } = actionsFor(p, capital, chain);
  return [
    {
      text: `Start from a fresh wallet that holds only the funds you plan to farm with, and keep its seed phrase offline and written down.`,
      cost: 'nothing but five minutes of care',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and ${gas.setup}`,
      time: '15 minutes to set up',
    },
    {
      text: deepen,
      cost: `about $${Math.max(25, Math.floor(capital / 4))} more capital and ${gas.setup}`,
      time: '10 minutes, a week later',
    },
    {
      text: `Make one qualifying action in the app every week (a deposit, a swap, a borrow, a vote or a harvest, whichever the product uses), so the wallet builds a history instead of a single visit.`,
      cost: gas.weekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days, so the activity stands in more than one weekly snapshot of the protocol.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Open the rewards or points page inside the protocol's own app and note what it counts; claim only from a link that page itself shows, and never pay a fee or a stranger to claim for you.`,
      cost: 'no fee to check; a claim that asks for a fee is not the protocol',
      time: '10 minutes',
    },
    {
      text: `Keep a farm log: the wallet, the dates, the amounts and the transaction hashes, so the position can be repeated, proven or unwound without guessing.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The protocols the board ranks: the whole watchlist, then the early set by TVL to the cap. */
export function buildBoard(snapshot: Snapshot, fit: PeerFit): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, 'watchlist' | 'early'>();
  for (const slug of snapshot.watchlist) {
    if (index.has(slug)) chosen.set(slug, 'watchlist');
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isLaunchCandidate(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || bySlugAsc(a.slug, b.slug))
    .slice(0, Math.max(0, BOARD_CAP - chosen.size));
  for (const p of early) chosen.set(p.slug, 'early');

  const scored = [...chosen.entries()].map(([slug, set]) => {
    const p = index.get(slug)!;
    return { p, set, v: valueOf(p, snapshot.as_of, fit) };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || bySlugAsc(a.p.slug, b.p.slug));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    set: s.set,
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    implied_low_usd: s.v.low,
    implied_high_usd: s.v.high,
    base_value_usd: s.v.base,
    model: {
      version: MODEL_VERSION,
      peer_multiple: s.v.multiple,
      growth_pct: s.v.growthPct,
      growth_multiplier: s.v.growthMult,
      maturity_multiplier: s.v.maturityMult,
      age_days: s.v.age,
      category_token_rate: s.v.tokenRate,
    },
    peers: topPeers(snapshot, s.p.category),
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's peer-evidence view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || bySlugAsc(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round3(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** Everything the dashboard renders, from the snapshot and the fit. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitPeers(snapshot);
  const board = buildBoard(snapshot, fit);
  const live = liveRows(snapshot);
  const rows: RadarRow[] = board.map((r) => ({ ...r }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    constants: CONSTANTS,
    fit,
    universe_size: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => r.set === 'early').length,
    live_size: live.length,
    rows,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null when it is. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set<string>();
  for (const r of board) {
    if (slugs.has(r.slug)) return `slug ${r.slug} appears twice`;
    slugs.add(r.slug);
    if (!snapshot.protocols.some((p) => p.slug === r.slug)) return `slug ${r.slug} is not one of the snapshot's protocols`;
  }
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[board.length - 1]!.implied_value_usd) return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_low_usd > r.implied_value_usd || r.implied_high_usd < r.implied_value_usd) return `${r.slug} has a band that excludes its own value`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
