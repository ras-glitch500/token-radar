// The token radar's explainer: one board row back into the arithmetic that produced it.
//
// lib/model.ts multiplies five figures together and rounds the product. This module replays that
// product step by step in dollars, so a reader can see which part of a launch value came from the
// protocol's own TVL and which part came from the market the model borrowed its multiple from.
// Nothing here scores anything: every number is read off the row the model wrote, and the same
// function explains every row, so no protocol is special-cased by name.
//
// The radar page loads these objects from data.js; scripts/selftest.mjs pins the arithmetic.

export const EXPLAIN_VERSION = "explain-1";

/** Dollars, short enough for a table cell. Pure formatting, never a score. */
export function money(n) {
  if (n == null || !Number.isFinite(n)) return "n/a";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e9) return sign + "$" + (abs / 1e9).toFixed(abs >= 1e10 ? 1 : 2) + "B";
  if (abs >= 1e6) return sign + "$" + (abs / 1e6).toFixed(abs >= 1e8 ? 0 : 1) + "M";
  if (abs >= 1e3) return sign + "$" + (abs / 1e3).toFixed(0) + "K";
  return sign + "$" + Math.round(abs);
}

/** The seven-day move as a signed percentage, or n/a. */
export function move(v) {
  if (v == null || !Number.isFinite(v)) return "n/a";
  return (v > 0 ? "+" : "") + v.toFixed(1) + "%";
}

/**
 * Replay one row: the TVL, then each multiplier in the order lib/model.ts applies it, each with the
 * dollars it added or removed at that point. A factor above 1 adds, below 1 removes.
 */
export function explainRow(row) {
  const f = row.factors || {};
  const bench = row.bench || {};
  const tvl = row.tvl_usd;
  const steps = [];
  let running = tvl;
  steps.push({
    key: "tvl",
    label: "TVL in the snapshot",
    factor: 1,
    detail: money(tvl) + " of deposits count as the protocol's own",
    running_usd: Math.round(running),
    delta_usd: 0,
    tone: "base",
  });

  const parts = [
    {
      key: "multiple",
      factor: row.multiple,
      label: "the category's market multiple",
      detail:
        row.multiple.toFixed(2) +
        "x what the market pays a protocol of this kind" +
        (bench.n ? " (" + bench.n + " token-bearing peers, median " + Number(bench.median).toFixed(2) + "x, " + (bench.borrowed ? "borrowed from " + bench.cat : "own category") + ")" : " (no peers: the model's floor)"),
    },
    {
      key: "momentum",
      factor: f.momentum,
      label: "the week's direction",
      detail: (row.change_7d == null ? "no 7-day figure, so neither added nor removed" : "a " + move(row.change_7d) + " week pulls the value " + (f.momentum >= 1 ? "up" : "down")),
    },
    {
      key: "seasoning",
      factor: f.seasoning,
      label: "how long it has held TVL without a token",
      detail: row.age_days == null ? "no listing date, so the model's" : row.age_days + " days without a token",
    },
    {
      key: "breadth",
      factor: f.breadth,
      label: "how many chains it runs on",
      detail: (row.chains || []).length + " chains",
    },
  ];

  for (const part of parts) {
    const factor = Number.isFinite(part.factor) ? part.factor : 1;
    const before = running;
    running = running * factor;
    steps.push({
      key: part.key,
      label: part.label,
      factor: factor,
      detail: part.detail,
      running_usd: Math.round(running),
      delta_usd: Math.round(running - before),
      tone: factor > 1.0005 ? "up" : factor < 0.9995 ? "down" : "flat",
    });
  }

  const implied = row.implied_value_usd;
  const share = tvl > 0 ? implied / tvl : null;
  return {
    slug: row.slug,
    version: EXPLAIN_VERSION,
    implied_usd: implied,
    steps: steps,
    headline:
      implied + " at launch is " + money(implied) + (share == null ? "" : ", " + share.toFixed(2) + "x its " + money(tvl) + " of TVL"),
    reading:
      "Two thirds of a launch value like this is the market's multiple, not the protocol's size: the same TVL priced at half the multiple is " +
      money(implied / 2) +
      ".",
  };
}

/**
 * What moves a row by a tenth: a 10% TVL move, a tenth of a turn on the multiple, ten points on the
 * week. Each is applied alone, so a reader sees the size of one dial at a time.
 */
export function sensitivity(row) {
  const implied = row.implied_value_usd;
  const tvl10 = row.tvl_usd * 0.10 * row.multiple * row.factors.momentum * row.factors.seasoning * row.factors.breadth;
  const mult10 = row.tvl_usd * 0.10 * row.factors.momentum * row.factors.seasoning * row.factors.breadth;
  const week10 = implied * 0.10 * (0.6 / (1 + 0.6 * ((row.change_7d || 0) / 100)));
  return [
    { key: "tvl", label: "+10% TVL", delta_usd: Math.round(tvl10) },
    { key: "multiple", label: "+0.10x on the multiple", delta_usd: Math.round(mult10) },
    { key: "week", label: "+10 points on the 7-day move", delta_usd: Math.round(Math.abs(week10)) },
  ];
}

/**
 * The board's own explanation objects, keyed by slug, plus the lines that compare the top row with
 * the next one. The page reads this instead of recomputing anything in the browser.
 */
export function explainBoard(rows) {
  const out = {};
  const list = Array.isArray(rows) ? rows : [];
  for (const row of list) {
    const explained = explainRow(row);
    explained.sensitivity = sensitivity(row);
    out[row.slug] = explained;
  }
  const top = list[0];
  const next = list[1];
  const gap =
    top && next
      ? {
          usd: top.implied_value_usd - next.implied_value_usd,
          ratio: next.implied_value_usd > 0 ? top.implied_value_usd / next.implied_value_usd : null,
          why:
            top.name +
            " leads " +
            next.name +
            " by " +
            money(top.implied_value_usd - next.implied_value_usd) +
            (top.multiple !== next.multiple
              ? ", mostly because its category's multiple is " + top.multiple.toFixed(2) + "x against " + next.multiple.toFixed(2) + "x"
              : ", mostly because its TVL is the larger one at the same multiple"),
        }
      : null;
  return { version: EXPLAIN_VERSION, gap: gap, rows: out };
}
