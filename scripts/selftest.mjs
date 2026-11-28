// The explainer's own tests: node scripts/selftest.mjs
//
// These pin the arithmetic the drawer shows, not the model's constants. Every case builds a small
// synthetic row, so a change to lib/explain.ts fails here before it reaches the page.

import { EXPLAIN_VERSION, explainBoard, explainRow, money, move, sensitivity } from "../lib/explain.ts";

let failures = 0;
let checks = 0;

function check(name, run) {
  checks += 1;
  try {
    run();
    process.stdout.write("ok   " + name + "\n");
  } catch (error) {
    failures += 1;
    process.stdout.write("FAIL " + name + ": " + (error && error.message ? error.message : error) + "\n");
  }
}

function equal(actual, expected, what) {
  if (actual !== expected) throw new Error((what || "value") + ": expected " + expected + ", got " + actual);
}

function near(actual, expected, tolerance, what) {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error((what || "value") + ": expected " + expected + " +/- " + tolerance + ", got " + actual);
  }
}

function row(overrides) {
  const base = {
    slug: "demo",
    name: "Demo",
    tvl_usd: 1_000_000,
    change_7d: 10,
    age_days: 400,
    chains: ["Ethereum", "Base"],
    multiple: 0.5,
    factors: { momentum: 1.06, seasoning: 0.888, breadth: 1.03 },
    implied_value_usd: null,
    bench: { n: 8, median: 0.4, cat: "Lending" },
  };
  const merged = Object.assign({}, base, overrides);
  merged.factors = Object.assign({}, base.factors, overrides && overrides.factors);
  if (merged.implied_value_usd == null) {
    merged.implied_value_usd = Math.round(
      merged.tvl_usd * merged.multiple * merged.factors.momentum * merged.factors.seasoning * merged.factors.breadth,
    );
  }
  return merged;
}

check("the steps multiply back to the implied value", () => {
  const r = row({});
  const explained = explainRow(r);
  const last = explained.steps[explained.steps.length - 1];
  near(last.running_usd, r.implied_value_usd, 1, "running total");
});

check("every dollar of the value is attributed to one step", () => {
  const r = row({});
  const explained = explainRow(r);
  const attributed = explained.steps.reduce((sum, s) => sum + (s.key === "tvl" ? r.tvl_usd : s.delta_usd), 0);
  near(attributed, r.implied_value_usd, 2, "attributed dollars");
});

check("the TVL step is the base and carries no delta", () => {
  const explained = explainRow(row({}));
  equal(explained.steps[0].key, "tvl", "first step");
  equal(explained.steps[0].delta_usd, 0, "base delta");
  equal(explained.steps[0].tone, "base", "base tone");
});

check("a factor above one reads up, below one down", () => {
  const explained = explainRow(row({ factors: { momentum: 1.2, seasoning: 0.9, breadth: 1 } }));
  const byKey = {};
  for (const step of explained.steps) byKey[step.key] = step;
  equal(byKey.momentum.tone, "up", "momentum tone");
  equal(byKey.seasoning.tone, "down", "seasoning tone");
  equal(byKey.breadth.tone, "flat", "breadth tone");
});

check("an unreported week neither adds nor removes", () => {
  const explained = explainRow(row({ change_7d: null, factors: { momentum: 1, seasoning: 0.9, breadth: 1 } }));
  const momentum = explained.steps.find((s) => s.key === "momentum");
  equal(momentum.factor, 1, "momentum factor");
  equal(momentum.delta_usd, 0, "momentum delta");
});

check("a tenth of TVL is a tenth of the value", () => {
  const r = row({});
  const dials = sensitivity(r);
  const tvlDial = dials.find((d) => d.key === "tvl");
  near(tvlDial.delta_usd, r.implied_value_usd * 0.1, 2, "10% TVL");
});

check("the board covers every slug and explains the lead", () => {
  const a = row({ slug: "a", name: "A", tvl_usd: 4_000_000 });
  const b = row({ slug: "b", name: "B", tvl_usd: 2_000_000, multiple: 0.25 });
  const board = explainBoard([a, b]);
  equal(board.version, EXPLAIN_VERSION, "version");
  equal(Object.keys(board.rows).sort().join(","), "a,b", "slugs");
  equal(board.gap.usd, a.implied_value_usd - b.implied_value_usd, "gap dollars");
  if (!/leads B by/.test(board.gap.why)) throw new Error("gap sentence does not name the pair: " + board.gap.why);
});

check("an empty board has no gap and no rows", () => {
  const board = explainBoard([]);
  equal(board.gap, null, "gap");
  equal(Object.keys(board.rows).length, 0, "rows");
});

check("money and move format what a reader reads", () => {
  equal(money(1_500_000_000), "$1.50B", "billions");
  equal(money(2_400_000), "$2.4M", "millions");
  equal(money(12_000), "$12K", "thousands");
  equal(money(-4_000_000), "-$4.0M", "negative");
  equal(money(null), "n/a", "missing");
  equal(move(4.25), "+4.3%", "positive move");
  equal(move(-1.5), "-1.5%", "negative move");
  equal(move(null), "n/a", "missing move");
});

check("a row with no peers still explains itself", () => {
  const explained = explainRow(row({ bench: { n: 0, median: null, cat: null, borrowed: false } }));
  const multiple = explained.steps.find((s) => s.key === "multiple");
  if (!/no peers/.test(multiple.detail)) throw new Error("peerless detail: " + multiple.detail);
});

process.stdout.write("\n" + (checks - failures) + "/" + checks + " checks passed\n");
if (failures > 0) process.exit(1);
