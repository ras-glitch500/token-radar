// The token radar's model: one sealed snapshot in, one ranked board out.
//
//   implied = TVL x category multiple x momentum x seasoning x breadth
//
// Every factor is read off the snapshot's own figures and every constant is stated here, so a reader
// can recompute any row of board.json from the snapshot and this file alone. Nothing is special-cased
// by name: the same function scores every protocol.
//
//   multiple   median mcap/TVL of the snapshot's own token-bearing protocols in the category,
//              winsorised at the snapshot's 90th percentile, shrunk toward the global median by
//              SHRINK_K pseudo-peers, and clamped to [0.02, 3].
//   momentum   1 + 0.6 x change_7d/100, clamped to [0.7, 1.3]; 1 when the week is unreported.
//   seasoning  0.8 + 0.2 x min(age_days/912, 1): a protocol that held TVL without a token for
//              2.5 years has proven the claim the model prices. 0.9 when the age is unknown.
//   breadth    1 + 0.03 x (chains - 1), capped at 6 chains.
//
// The board ranks every pre-token protocol the snapshot carries (the watchlist's floor is a floor,
// never a ceiling) and a risk score, a model band and a farm plan ride beside each row.

export const MODEL_VERSION = "radar-2";

/** The sealed snapshot, parsed and checked. */
export function parseSnapshot(text) {
  const snap = JSON.parse(text);
  if (!snap || typeof snap !== "object") throw new Error("snapshot: not an object");
  if (!Array.isArray(snap.protocols)) throw new Error("snapshot: no protocols array");
  if (!Array.isArray(snap.watchlist)) throw new Error("snapshot: no watchlist array");
  for (const p of snap.protocols) {
    if (typeof p.slug !== "string" || typeof p.name !== "string" || typeof p.tvl_usd !== "number") {
      throw new Error("snapshot: a protocol record is missing its slug, name or tvl_usd");
    }
  }
  return snap;
}

/** The radar: the ranked board and everything the page shows beside it. */
export function buildRadar(snap, opts = {}) {
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
};
const day = (s) => (s ? Date.parse(s + "T00:00:00Z") : null);
const AGE_DAYS = (p) => {
  const t = day(p.listed_at);
  if (t == null) return null;
  return Math.max(0, Math.round((Date.parse(snap.as_of + "T00:00:00Z") - t) / 86400000));
};

/* ------------------------------------------------------- 1. the universe */
const all = snap.protocols;
const byslug = new Map(all.map((p) => [p.slug, p]));
const hasToken = (p) => p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
const preToken = all.filter((p) => !hasToken(p));

// A protocol that records no token is not yet a pre-token protocol: WBTC records
// no token either, and it is Bitcoin. The same rule the watchlist uses to leave
// wrapped, staked, bridged and versioned products out is applied to the whole
// universe here, so the radar ranks protocols waiting on a launch of their own.
const EXCHANGES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];
const PRODUCT_CATEGORIES = new Set(["Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
function productOf(p) {
  if (PRODUCT_CATEGORIES.has(p.category)) return "category " + p.category;
  if (VERSIONED.test(p.name)) return "a versioned release";
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return "a wrapped or staked product";
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return "an exchange's own product";
  return null;
}
const candidates = preToken.filter((p) => !productOf(p));

/* --------------------------------------------------- 2. peer benchmarks */
// The multiple is empirical: what the market already pays per dollar of TVL,
// read off the snapshot's own token-bearing protocols, by category.
// One peer can carry a category on its own, and a single 400x reading would
// set the whole benchmark. Each peer multiple is winsorised at the snapshot's
// own 90th percentile before the median is taken.
const WINSOR_LO = 0.01;
const rawMults = all.filter((p) => hasToken(p) && p.mcap_usd && p.tvl_usd).map((p) => p.mcap_usd / p.tvl_usd);
const WINSOR_HI = Math.max(1, quantile(rawMults, 0.9));
const winsor = (m) => clamp(m, WINSOR_LO, WINSOR_HI);
const MULT_CAP = 3;

const peersByCat = new Map();
for (const p of all) {
  if (!hasToken(p) || !p.mcap_usd || !p.tvl_usd) continue;
  const key = p.category ?? "Uncategorised";
  if (!peersByCat.has(key)) peersByCat.set(key, []);
  peersByCat.get(key).push(winsor(p.mcap_usd / p.tvl_usd));
}
const globalMults = [...peersByCat.values()].flat();
const GLOBAL_MEDIAN = median(globalMults);
const GLOBAL_P25 = quantile(globalMults, 0.25);
const GLOBAL_P75 = quantile(globalMults, 0.75);
const SHRINK_K = 8; // pseudo-observations of the global median

const categoryBench = {};
for (const [cat, mults] of peersByCat) {
  const n = mults.length;
  const med = median(mults);
  const shrunk = (n * med + SHRINK_K * GLOBAL_MEDIAN) / (n + SHRINK_K);
  categoryBench[cat] = {
    n,
    median: +med.toFixed(4),
    shrunk: +shrunk.toFixed(4),
    p25: +quantile(mults, 0.25).toFixed(4),
    p75: +quantile(mults, 0.75).toFixed(4),
  };
}
// A category with no token-bearing peer at all borrows its nearest neighbour's
// benchmark, then the global median.
const NEIGHBOUR = {
  "Onchain Capital Allocator": "Risk Curators",
  "Risk Curators": "Yield Aggregator",
  "Yield Aggregator": "Yield",
  "Liquidity Manager": "Dexs",
  "Basis Trading": "Yield",
  "CeDeFi": "CEX",
  "Stablecoin Wrapper": "CDP",
  "Collateral Markets": "Lending",
  "Governance Incentives": "Yield",
  "Insurance": "Lending",
  "Payments": "Bridge",
  "Farm": "Yield",
  "Leveraged Farming": "Lending",
  "Restaking": "Liquid Restaking",
  "Staking Pool": "Liquid Staking",
  "Chain": "Canonical Bridge",
  "Derivatives": "Dexs",
  "RWA": "Lending",
};
const benchFor = (cat) => {
  const c = cat ?? "Uncategorised";
  const own = categoryBench[c];
  // A category carried by one or two token-bearing protocols is noise, not a
  // benchmark: below three peers it borrows its neighbour's instead.
  if (own && own.n >= 3) return { key: c, ...own, borrowed: false };
  const nb = NEIGHBOUR[c];
  if (nb && categoryBench[nb] && categoryBench[nb].n >= 3) return { key: nb, ...categoryBench[nb], borrowed: true, asked: c };
  if (own) return { key: c, ...own, borrowed: false, thin: true };
  return { key: "global", n: 0, median: GLOBAL_MEDIAN, shrunk: GLOBAL_MEDIAN, p25: GLOBAL_P25, p75: GLOBAL_P75, borrowed: true, asked: c };
};

/* ------------------------------------------------------- 3. the factors */
// Momentum: seven-day TVL growth as a demand signal, damped because a week is
// a noisy read of a protocol's trajectory.
const MOM_W = 0.6;
const momentum = (p) => (p.change_7d == null ? 1 : clamp(1 + MOM_W * (p.change_7d / 100), 0.7, 1.3));
// Seasoning: a protocol that has run at scale for years with no token has
// proven it can hold TVL without one, and its claim on a launch is older.
const seasoning = (ageDays) => (ageDays == null ? 0.9 : 0.8 + 0.2 * Math.min(ageDays / 912, 1));
// Distribution breadth: TVL spread over more chains reaches more users.
const breadth = (p) => 1 + 0.03 * Math.min(Math.max((p.chains?.length ?? 1) - 1, 0), 6);

/* ---------------------------------------------------------- 4. the risk */
// Categories whose own unit is a token by construction: a record that shows no
// token there is more likely incomplete than a genuine pre-token protocol.
const UNIT_IS_TOKEN = new Set([
  "CDP", "Stablecoin Wrapper", "Liquid Staking", "Staking Pool",
  "Liquid Restaking", "Restaked BTC", "CEX",
]);
// How often a category's protocols actually carry a token in this snapshot.
const catTokenRate = {};
{
  const tot = {}, tok = {};
  for (const p of all) {
    const c = p.category ?? "Uncategorised";
    tot[c] = (tot[c] ?? 0) + 1;
    if (hasToken(p)) tok[c] = (tok[c] ?? 0) + 1;
  }
  for (const c of Object.keys(tot)) catTokenRate[c] = tok[c] ? tok[c] / tot[c] : 0;
}

function risk(p, ageDays) {
  const parts = [];
  const cat = p.category ?? "Uncategorised";
  if (UNIT_IS_TOKEN.has(cat)) parts.push({ k: "unit is a token", pts: 40 });
  const vol = p.change_7d == null ? 10 : clamp(Math.abs(p.change_7d) * 1.2, 0, 25);
  parts.push({ k: "TVL volatility", pts: +vol.toFixed(1) });
  const imm = ageDays == null ? 12 : ageDays < 180 ? 20 : ageDays < 365 ? 12 : ageDays < 730 ? 6 : 0;
  if (imm) parts.push({ k: "immaturity", pts: imm });
  const small = p.tvl_usd < 25e6 ? 15 : p.tvl_usd < 100e6 ? 7 : 0;
  if (small) parts.push({ k: "small TVL", pts: small });
  const rate = catTokenRate[cat] ?? 0;
  const rarity = rate < 0.15 ? 12 : rate < 0.3 ? 6 : 0;
  if (rarity) parts.push({ k: "category rarely launches", pts: rarity });
  const thin = (p.__benchN ?? 99) < 3 ? 10 : (p.__benchN ?? 99) < 6 ? 5 : 0;
  if (thin) parts.push({ k: "thin benchmark", pts: thin });
  const total = clamp(parts.reduce((s, x) => s + x.pts, 0), 0, 100);
  return { score: Math.round(total), parts };
}

/* ------------------------------------------------------ 5. the farm plan */
const CHAIN_COST = {
  Ethereum: { gas: "$9-25", bridge: "$6-14", time: "25 min" },
  Solana: { gas: "under $0.10", bridge: "$1-3", time: "10 min" },
  Base: { gas: "$0.10-0.60", bridge: "$1-2", time: "10 min" },
  Arbitrum: { gas: "$0.10-0.50", bridge: "$1-3", time: "10 min" },
  Optimism: { gas: "$0.10-0.50", bridge: "$1-3", time: "10 min" },
  Binance: { gas: "$0.10-0.40", bridge: "$1-2", time: "10 min" },
  Polygon: { gas: "$0.05-0.30", bridge: "$1-2", time: "10 min" },
  Avalanche: { gas: "$0.10-0.50", bridge: "$1-3", time: "12 min" },
  Sui: { gas: "under $0.10", bridge: "$1-3", time: "12 min" },
  Monad: { gas: "$0.05-0.30", bridge: "$2-5", time: "12 min" },
  "Hyperliquid L1": { gas: "$0.05-0.30", bridge: "$2-5", time: "12 min" },
  Plasma: { gas: "$0.05-0.30", bridge: "$2-5", time: "12 min" },
  Tron: { gas: "$0.30-1.50", bridge: "$2-6", time: "15 min" },
  Sonic: { gas: "$0.05-0.30", bridge: "$1-3", time: "12 min" },
  Berachain: { gas: "$0.10-0.50", bridge: "$2-5", time: "12 min" },
  Unichain: { gas: "$0.05-0.30", bridge: "$1-3", time: "12 min" },
  Katana: { gas: "$0.05-0.30", bridge: "$2-5", time: "12 min" },
  Scroll: { gas: "$0.10-0.60", bridge: "$1-3", time: "12 min" },
  Linea: { gas: "$0.10-0.60", bridge: "$1-3", time: "12 min" },
  Mantle: { gas: "$0.05-0.30", bridge: "$1-3", time: "12 min" },
  Flare: { gas: "$0.05-0.30", bridge: "$2-6", time: "15 min" },
  Stellar: { gas: "under $0.05", bridge: "$1-3", time: "12 min" },
  Algorand: { gas: "under $0.05", bridge: "$1-3", time: "12 min" },
  Bitcoin: { gas: "$2-8", bridge: "$5-12", time: "30 min" },
  Bittensor: { gas: "$0.30-1.00", bridge: "$3-8", time: "20 min" },
  Noble: { gas: "$0.05-0.30", bridge: "$2-6", time: "15 min" },
  Mezo: { gas: "$0.10-0.50", bridge: "$3-7", time: "20 min" },
};
const DEFAULT_COST = { gas: "$1-5", bridge: "$2-6", time: "15 min" };
const costOf = (chain) => CHAIN_COST[chain] ?? DEFAULT_COST;

const CATEGORY_PLAYBOOK = {
  Lending: (n, c) => [
    "Bridge and keep a stablecoin balance on {chain} for the whole season, not a round trip: " + "one bridge in, one out, and a cushion for the next snapshot.",
    "Supply into {name}'s largest market on {chain} and borrow a small share of it back against the same collateral, so both the supply and the borrow side count as usage.",
    "If {name} runs points, a season or a boost programme, join it from the first day it opens and hold the position across the snapshot dates, because most programmes weight by time and not by size.",
    "Keep the position open and unbroken; a withdrawal on a snapshot day is the cheapest way to lose a season's weight.",
  ],
  Dexs: (n, c) => [
    "Provide liquidity in {name}'s deepest pool on {chain} rather than a long-tail one, and keep the pair roughly half stablecoin so the position survives a drawdown.",
    "Re-range the position once a week and take the fees as fees, not as more of the pair: the fee income is what a launch usually rewards.",
    "Trade the pool from a second wallet on the same chain so volume and liquidity both count as usage of {name}.",
    "Watch for a points or gauge programme from {name} and move the same capital into it when it opens.",
  ],
  RWA: (n, c) => [
    "Complete {name}'s onboarding on {chain} early, because RWA access usually needs a wallet allowlist or a signed agreement and that queue is the slow part.",
    "Mint or subscribe the smallest position the product allows, then keep it through at least one snapshot date.",
    "Hold the receipt token in the wallet you onboarded with and do not move it to a fresh address, which some issuers read as a new holder.",
    "Note the redemption window before you commit: RWA exits can take days, so size the position to what you can leave parked.",
  ],
  Yield: (n, c) => [
    "Deposit a stablecoin into {name}'s flagship vault on {chain} and leave it there across the season.",
    "Add a second, smaller position in a second vault so the protocol counts two deposits from you, not one.",
    "Withdraw and redeposit nothing: a season usually weights by time held, and churn resets the clock.",
    "If {name} issues a receipt token, keep it in the same wallet and use it nowhere else until the season ends.",
  ],
  "Yield Aggregator": (n, c) => [
    "Route a stablecoin deposit through {name} on {chain} and keep the vault position open for the whole season.",
    "Spread across two of {name}'s vaults so one bad strategy does not end your whole position.",
    "Leave auto-compounding on, so the position keeps growing without a transaction that could reset a snapshot weight.",
    "Check {name}'s fee change log before you size up: an aggregator's take moves with its strategies.",
  ],
  "Risk Curators": (n, c) => [
    "Deposit into a vault curated by {name} on {chain} through its front end, not a third-party router, so the deposit is attributed to the curator.",
    "Pick {name}'s largest curated vault, hold it through the season and add a second curated vault on a different chain if one exists.",
    "Keep the position above the vault's minimum for the whole season; a dip under the minimum can drop the position from a snapshot.",
    "Watch for a curator token or a points programme: curators are the part of the stack most likely to launch one next.",
  ],
  "Onchain Capital Allocator": (n, c) => [
    "Allocate a stablecoin position into one of {name}'s vaults on {chain} and keep it through the season.",
    "Use {name}'s own app so the allocation is attributed to the allocator and not to the underlying strategy.",
    "Hold two allocations on different chains if {name} runs both, and keep each above its stated minimum.",
    "Read the allocator's fee and lock terms first: some lock capital for a fixed term, which changes the cost of the position.",
  ],
  CDP: (n, c) => [
    "Open a small debt position against a blue-chip collateral on {chain} in {name} and keep the ratio well above the liquidation line.",
    "Mint the protocol's own unit and hold it rather than selling it: the mint and the hold are the two behaviours a launch usually rewards.",
    "Repay and re-borrow nothing unless the rate forces it; a stable position through the season beats a busy one.",
    "Check that {name}'s unit is not already trading under another ticker before you treat this as a pre-token protocol at all.",
  ],
  Bridge: (n, c) => [
    "Move a real balance across {name} in both directions on {chain}, not a test transaction, and leave a position on the far side.",
    "Use the canonical route {name} operates rather than a third-party aggregator, so the volume is attributed to the bridge.",
    "Repeat the crossing once a month; bridges usually weight by volume across time, not by a single large transfer.",
    "Keep the far-side position in the bridge's own chain for the season so it counts as retained liquidity.",
  ],
  "Canonical Bridge": (n, c) => [
    "Bridge a stablecoin onto {chain} through {name}, the canonical route, and hold the bridged asset for the season.",
    "Cross back once, later in the season, so the bridge records volume in both directions.",
    "Use the bridge's own app for the crossing; an aggregator can route around it and the volume lands elsewhere.",
    "Keep the bridged balance working in a {chain} venue rather than idle, so the same capital earns twice.",
  ],
  Derivatives: (n, c) => [
    "Trade a small, repeated volume on {name} on {chain} rather than one large position: perp programmes weight volume and open interest separately.",
    "Keep a modest open interest position across snapshot dates, sized so a liquidation is not a risk.",
    "Pay fees in the protocol's own unit where {name} allows it, since that spend is often the metric a launch rewards.",
    "Withdraw only after the season's snapshot dates; an early close can drop the position from the record.",
  ],
  Chain: (n, c) => [
    "Bridge real value onto {chain} and use two or three of its native applications, because a chain's own launch usually counts active addresses and bridged TVL.",
    "Keep the bridged balance on {chain} through the season instead of rotating it out after one transaction.",
    "Interact from one consistent wallet so the chain's record shows a returning user, not many one-off addresses.",
    "Follow {chain}'s foundation announcements for a points or genesis programme; those usually open without warning and reward early balances.",
  ],
  Payments: (n, c) => [
    "Route a small recurring payment through {name} on {chain} and repeat it monthly; payments networks weight activity over time.",
    "Keep a balance on the network rather than moving in and out for each payment, so the float counts as usage.",
    "Use the network's own wallet or channel where it has one, so the volume is attributed to {name}.",
    "Watch for a node or channel programme: a payments network's launch often rewards operators before users.",
  ],
  Insurance: (n, c) => [
    "Buy cover through {name} on {chain} for a position you already hold, so the premium is a real cost and not a farm.",
    "Stake into {name}'s underwriting side as well, if it has one, and hold both sides through the season.",
    "Renew rather than lapse: cover programmes usually count continuous policy time.",
    "Size the cover to a position you would keep anyway; the premium is the price of the season, not a fee to minimise to zero.",
  ],
  "Governance Incentives": (n, c) => [
    "Stake or lock on {name} on {chain} for the season's full term, because governance programmes weight by lock time.",
    "Vote on every proposal that opens, even abstentions, since participation is usually a separate counter from size.",
    "Keep the locked position through the season's snapshot dates and note the unlock date before you commit.",
    "Check whether {name} counts delegated voting power; if it does, delegate to an active delegate and keep the stake.",
  ],
  "Collateral Markets": (n, c) => [
    "Supply a collateral asset into {name} on {chain} and keep the position open across the season.",
    "Borrow a small share against it and hold the borrowed asset, so both sides of the market record usage.",
    "Stay well clear of the liquidation line: a forced exit mid-season loses the position and the weight with it.",
    "Watch {name}'s market list for a new collateral type; early suppliers to a new market usually get the heaviest weight.",
  ],
  Restaking: (n, c) => [
    "Restake a balance through {name} on {chain} and keep it restaked through the season, not rotated.",
    "Spread across two operators or vaults so one slashing event does not end the position.",
    "Note the unbonding period before you commit: restaking exits are slow, and that is the real cost of the position.",
    "Follow {name}'s operator set for a points programme; restaking launches usually reward operators and delegators separately.",
  ],
  "Staking Pool": (n, c) => [
    "Delegate to {name} on {chain} and leave the stake in place for the season.",
    "Split the stake across two of {name}'s validators or pools so one outage does not cost the whole position.",
    "Claim rewards only at the season's end if claiming resets the position's age.",
    "Check the pool's fee and unbonding terms before sizing the stake.",
  ],
  "Liquidity Manager": (n, c) => [
    "Use {name} to manage a position on {chain} and keep the managed position open for the season.",
    "Run one position through {name} and one directly, so you can see which one the protocol is actually rewarding.",
    "Re-range on {name}'s schedule rather than your own; the manager's own rebalances may be the counted activity.",
    "Watch for a fee-sharing or points programme: managers usually launch a token after their TVL passes a threshold.",
  ],
  CeDeFi: (n, c) => [
    "Open an account with {name} and complete its verification early, since CeDeFi onboarding is the slow step.",
    "Deposit a stablecoin on {chain} and keep it there through the season rather than moving it between venues.",
    "Use the product the protocol actually monetises, not a side feature, so the activity is the one a launch would reward.",
    "Keep records of deposits: a CeDeFi launch often has to map off-chain balances to wallets by hand.",
  ],
  "Stablecoin Wrapper": (n, c) => [
    "Mint the wrapper from its underlying on {chain} through {name}'s own app and hold the wrapped unit.",
    "Check first whether the wrapped unit already trades under another ticker; a wrapper of a live token is not a pre-token protocol.",
    "Keep a position in both the wrapper and its underlying so the mint and the redemption both count.",
    "Watch the redemption window: a wrapper's exit can be gated, which changes what the position costs you.",
  ],
  CEX: (n, c) => [
    "Open an account on {name} and keep a stablecoin balance there through the season.",
    "Trade a small volume monthly rather than one large trade, because exchange programmes weight activity over time.",
    "Hold the exchange's own unit if it has one: an exchange token launch usually rewards holders before traders.",
    "Keep withdrawal records; an exchange launch often maps balances to accounts rather than to wallets.",
  ],
  "Liquid Staking": (n, c) => [
    "Mint the liquid staking receipt from {name} on {chain} and hold the receipt, not the underlying.",
    "Use the receipt in one venue as collateral so the same capital counts twice.",
    "Keep the position through the season's snapshot dates; unstaking mid-season drops the receipt and its weight.",
    "Check whether {name} already issues a token under another name before treating it as pre-token.",
  ],
  "Prediction Market": (n, c) => [
    "Trade a small, repeated volume on {name}'s deepest market on {chain} rather than one large position, because a venue's launch usually weights volume across time.",
    "Provide liquidity to a market you already understand, so the position earns while it waits rather than only counting as volume.",
    "Keep a stablecoin balance on {chain} in the wallet you trade from, so the balance and the volume both sit on one address.",
    "Resolve a position and re-enter at least once a month: a venue reads returning traders more strongly than one-off bets.",
  ],
  "Dual-Token Stablecoin": (n, c) => [
    "Mint or hold {name}'s stable unit on {chain} and keep it through the season, not just for one transaction.",
    "Check which of the two units a launch would reward before sizing up: a dual-token design usually rewards the volatile side and the stable side differently.",
    "Provide the pair into {name}'s own pool if it has one, so the position counts as both liquidity and holding.",
    "Watch the redemption window and the collateral ratio: a dual-token design's stable side can gate exits in a stress.",
  ],
  Indexes: (n, c) => [
    "Mint the index on {chain} through {name}'s own app and hold the receipt for the season.",
    "Compare {name}'s fee against buying the same basket directly; the difference is the real cost of the position.",
    "Keep the position through the season's snapshot dates and note the redemption window before you commit.",
    "Watch for a points programme tied to index mints; an index issuer's launch usually rewards mints, not trades.",
  ],
  "Cross Chain Bridge": (n, c) => [
    "Cross a real balance through {name} in both directions on {chain} and leave a position on the far side.",
    "Repeat the crossing monthly: bridges weight volume over time, and one large transfer reads as a single event.",
    "Use {name}'s own app for the route so the volume is attributed to it and not to an aggregator.",
    "Keep the far-side asset working in a venue on the destination chain so the same capital earns twice.",
  ],
  "OTC Marketplace": (n, c) => [
    "Register with {name} on {chain} early: an OTC venue usually needs a signed agreement before it will quote you.",
    "Do one small trade and hold the balance on the venue, because OTC launches tend to reward retained balances over volume.",
    "Keep the same wallet on record for every trade so the venue's record shows one account, not several.",
    "Ask the venue directly whether it runs a points programme; OTC venues rarely publish one.",
  ],
  "Crypto Card Issuer": (n, c) => [
    "Order {name}'s card early and spend a small amount monthly on {chain}, because card programmes weight spend over time.",
    "Keep the card's settlement balance funded rather than moving it in and out for each purchase.",
    "Hold any cashback in the programme's own unit instead of selling it, since that holding is often the counted position.",
    "Check the card's fee schedule before committing: FX and top-up fees are the real cost of the season.",
  ],
  "Interest Rate Derivatives": (n, c) => [
    "Take a small fixed-rate position on {name} on {chain} and hold it to maturity rather than trading in and out.",
    "Use a size you would keep anyway: a rate position's cost is the carry, not the fee.",
    "Keep the position across snapshot dates and note the maturity before you commit capital.",
    "Watch for a points programme tied to open interest; a rates venue's launch usually rewards it over volume.",
  ],
  "CDP Manager": (n, c) => [
    "Open a small debt position through {name} on {chain} and keep the ratio well clear of liquidation.",
    "Hold the minted unit rather than selling it, so the mint and the hold both count as usage.",
    "Keep the position open through the season instead of repaying and re-borrowing for activity.",
    "Check whether {name}'s unit already trades under another ticker before treating it as pre-token.",
  ],
  "Uncollateralized Lending": (n, c) => [
    "Complete {name}'s onboarding on {chain} early; uncollateralised credit needs a verification step that takes days.",
    "Borrow a small amount and repay on schedule: a credit protocol's launch weights repayment history over size.",
    "Keep a deposit on the protocol as well, so both sides of its book record your address.",
    "Read the default terms before borrowing: an uncollateralised position's real risk is the recourse, not the rate.",
  ],
  "Anchor BTC": (n, c) => [
    "Mint or hold {name}'s BTC-backed unit on {chain} and keep it through the season.",
    "Check the custody and redemption terms before sizing up; a BTC anchor's exit can be gated.",
    "Use the unit in one venue as collateral so the same capital counts twice.",
    "Watch for a points programme tied to mints rather than to trading volume.",
  ],
  "Decentralized BTC": (n, c) => [
    "Mint {name}'s BTC representation on {chain} and hold it rather than rotating it out.",
    "Keep the mint through the season's snapshot dates; a redemption mid-season drops the position.",
    "Use the representation in one lending market as collateral so the position earns twice.",
    "Check the protocol's collateral and liquidation rules first: a decentralised BTC position carries both.",
  ],
  "Leveraged Farming": (n, c) => [
    "Open a small leveraged position on {name} on {chain}, sized so a 20% drawdown does not liquidate it.",
    "Keep the loop open through the season rather than closing and reopening for activity.",
    "Compare {name}'s borrow cost against the farm's yield before sizing up: the spread is the whole trade.",
    "Set a health-factor alert; a leveraged farm's real risk is a forced exit on a snapshot day.",
  ],
  Uncategorised: (n, c) => [
    "Bridge a stablecoin balance onto {chain} and deposit it into {name}'s main product, keeping it there for the season.",
    "Use {name}'s own front end rather than an aggregator so the position is attributed to the protocol.",
    "Hold the position through the season's snapshot dates instead of rotating it between venues.",
    "Watch {name}'s announcements for a points programme and join it on the day it opens.",
  ],
};
const playbookFor = (cat) => CATEGORY_PLAYBOOK[cat] ?? CATEGORY_PLAYBOOK.Uncategorised;

const usd = (n) =>
  n >= 1e9 ? "$" + (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? "$" + (n / 1e6).toFixed(1) + "M" : "$" + Math.round(n).toLocaleString("en-US");

function farmPlan(p, implied, riskScore) {
  const chain = p.chains?.[0] ?? "its main chain";
  const c = costOf(chain);
  const base = playbookFor(p.category ?? "Uncategorised")(p.name, chain);
  const size = clamp(implied * 0.002, 250, 5000); // a position sized to the protocol, capped
  const steps = [
    "Set aside about " + usd(size) + " of stablecoin for this position and budget " + c.gas + " of gas plus " + c.bridge + " of bridge fees on " + chain + "; the first deposit takes about " + c.time + ".",
    ...base,
    "Total cost of the season: roughly " + usd(size * 0.03 + 25) + " in fees and opportunity cost on " + usd(size) + ", for a protocol whose implied launch value the model puts at " + usd(implied) + " at a risk score of " + riskScore + "/100.",
  ].map((s) => s.replaceAll("{name}", p.name).replaceAll("{chain}", chain));
  return steps.map((s) => (s.length > 600 ? s.slice(0, 597) + "..." : s));
}

/* ------------------------------------------------------------- 6. build */
const rows = candidates.map((p) => {
  const ageDays = AGE_DAYS(p);
  const b = benchFor(p.category ?? null);
  const M = clamp(b.shrunk, 0.02, MULT_CAP);
  const am = momentum(p);
  const as = seasoning(ageDays);
  const ab = breadth(p);
  const raw = p.tvl_usd * M * am * as * ab;
  const implied = Math.max(1, Math.min(1e14, Math.round(raw)));
  p.__benchN = b.n;
  const r = risk(p, ageDays);
  // The band is the benchmark category's own interquartile spread; a category
  // with fewer than three peers cannot give one, so it gets a stated default.
  let loR = b.n >= 3 && b.median ? b.p25 / b.median : 0.6;
  let hiR = b.n >= 3 && b.median ? b.p75 / b.median : 1.7;
  loR = clamp(loR, 0.4, 0.95);
  hiR = clamp(hiR, 1.05, 2.6);
  const lo = Math.max(1, Math.min(1e14, Math.round(raw * loR)));
  const hi = Math.max(1, Math.min(1e14, Math.round(raw * hiR)));
  return {
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains ?? [],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    age_days: ageDays,
    listed_at: p.listed_at,
    watchlist: snap.watchlist.includes(p.slug),
    on_watchlist: snap.watchlist.includes(p.slug),
    multiple: +M.toFixed(3),
    bench: { cat: b.key, asked: b.asked ?? (p.category ?? "Uncategorised"), n: b.n, median: b.median, p25: b.p25, p75: b.p75, borrowed: !!b.borrowed, global_median: +GLOBAL_MEDIAN.toFixed(4) },
    factors: { momentum: +am.toFixed(3), seasoning: +as.toFixed(3), breadth: +ab.toFixed(3) },
    implied_value_usd: implied,
    band: { low: lo, high: hi },
    risk: r,
    farm_steps: farmPlan(p, implied, r.score),
  };
});
rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
rows.forEach((r, i) => (r.rank = i + 1));

  /* --------------------------------------------- 7. benchmark + provenance */
  const tokenPeers = all
    .filter((p) => hasToken(p) && p.mcap_usd && p.tvl_usd)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, multiple: +(p.mcap_usd / p.tvl_usd).toFixed(3) }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);

  const board = {
    as_of: snap.as_of,
    rows: rows.map((r) => ({ slug: r.slug, name: r.name, rank: r.rank, implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps })),
  };

  const radar = {
    schema: "token-radar/1",
    model_version: MODEL_VERSION,
    as_of: snap.as_of,
    source: snap.source,
    snapshot_sha256: opts.snapshotSha256 ?? null,
    floor_usd: snap.floor_usd,
    counts: {
      protocols: all.length,
      records_no_token: preToken.length,
      rows_no_token: preToken.length,
      candidates: candidates.length,
      products_of_live_tokens: preToken.length - candidates.length,
      watchlist: snap.watchlist.length,
      with_token: all.length - preToken.length,
    },
    model: {
      formula: "implied = TVL x category_multiple x momentum x seasoning x breadth",
      multiple: {
        kind: "median mcap/TVL of token-bearing protocols in the category, winsorised at the snapshot's p90 and shrunk to the global median",
        shrink_k: SHRINK_K,
        winsor_hi: +WINSOR_HI.toFixed(4),
        global_median: +GLOBAL_MEDIAN.toFixed(4),
        global_p25: +GLOBAL_P25.toFixed(4),
        global_p75: +GLOBAL_P75.toFixed(4),
      },
      momentum: { weight: MOM_W, clamp: [0.7, 1.3], from: "change_7d" },
      seasoning: { floor: 0.8, span_days: 912, null_age: 0.9 },
      breadth: { per_chain: 0.03, max_chains: 6 },
      risk: "0-100, higher is riskier: unit-is-a-token 40, TVL volatility to 25, immaturity to 20, small TVL to 15, category rarely launches to 12, thin benchmark to 10",
    },
    category_bench: categoryBench,
    category_token_rate: catTokenRate,
    rows,
    token_peers: tokenPeers,
  };
  return { board, radar };
}

/** Why a board is one the gate refuses, or null when it passes the board's own rules. */
export function boardIssue(board, snapshot) {
  const rows = Array.isArray(board) ? board : board.rows;
  if (!Array.isArray(rows)) return "the board has no rows array";
  if (rows.length < 100) return `${rows.length} rows: the gate wants 100 or more`;
  if (rows.length > 4000) return `${rows.length} rows: the gate allows 4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set();
  let last = Infinity;
  for (const [i, r] of rows.entries()) {
    if (typeof r.slug !== "string" || r.slug.length < 1 || r.slug.length > 128 || /\s/.test(r.slug)) return `row ${i + 1}: slug ${JSON.stringify(r.slug)} is not a snapshot slug`;
    if (!known.has(r.slug)) return `row ${i + 1}: ${r.slug} is not a protocol the snapshot lists`;
    if (seen.has(r.slug)) return `row ${i + 1}: ${r.slug} appears twice`;
    seen.add(r.slug);
    if (typeof r.name !== "string" || r.name.trim() === "") return `row ${i + 1}: no name`;
    if (r.rank !== i + 1) return `row ${i + 1}: rank ${r.rank}, expected ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 100_000_000_000_000) return `row ${i + 1}: implied_value_usd ${r.implied_value_usd} is not a positive whole number of dollars`;
    if (r.implied_value_usd > last) return `row ${i + 1}: ${r.implied_value_usd} rises above the row before it`;
    last = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i + 1}: ${r.farm_steps?.length} farm steps, the gate wants 3 to 12`;
    for (const s of r.farm_steps) {
      if (typeof s !== "string" || s.trim().length < 20 || s.trim().length > 600) return `row ${i + 1}: a farm step is ${s?.trim?.().length} characters, the gate wants 20 to 600`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `the watchlist's ${slug} is not on the board`;
  return null;
}

/** The page's data, as the one line of JavaScript the page loads. */
export function dataScript(radar) {
  return "window.RADAR = " + JSON.stringify(radar) + ";\n";
}
