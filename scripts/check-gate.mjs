// The gate, run locally: the seven rows the scorer checks, on an output directory.
//
//   node scripts/check-gate.mjs <out-dir> [snapshot.json]
//
// Exit 0 when every row passes. This is the entrant's own reading of RULES.txt, not the scorer.
import { readFileSync, readdirSync, statSync, lstatSync } from 'node:fs';
import { join, extname } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const dir = process.argv[2] ?? 'out';
const snapPath = process.argv[3] ?? '../token-radar-01-kit/input/snapshot.json';
const snap = JSON.parse(readFileSync(snapPath, 'utf8'));

const results = [];
const row = (name, ok, detail) => results.push({ name, ok, detail });

const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const walk = (root, base = '') => {
  const out = [];
  for (const name of readdirSync(join(root, base))) {
    const rel = base ? base + '/' + name : name;
    const st = lstatSync(join(root, rel));
    if (st.isDirectory()) out.push(...walk(root, rel));
    else out.push({ rel, size: st.size, file: st.isFile() });
  }
  return out;
};

/* dashboard_files */
{
  const root = join(dir, 'dashboard');
  const files = walk(root);
  const problems = [];
  if (!files.some((f) => f.rel === 'index.html')) problems.push('no index.html');
  if (!files.some((f) => extname(f.rel) === '.css')) problems.push('no .css file');
  if (!files.some((f) => extname(f.rel) === '.js')) problems.push('no .js file');
  if (files.length > 400) problems.push(files.length + ' files, over 400');
  const bytes = files.reduce((a, f) => a + f.size, 0);
  if (bytes > 4_194_304) problems.push(bytes + ' bytes, over 4 MiB');
  for (const f of files) {
    if (!f.file) problems.push(f.rel + ' is not a regular file');
    const leaf = f.rel.split('/').pop();
    if (!PLAIN.test(leaf)) problems.push(f.rel + ': name is not plain');
    const ext = extname(f.rel);
    if (['.html', '.css', '.js', '.mjs'].includes(ext)) {
      const text = readFileSync(join(root, f.rel), 'utf8');
      const hit = text.match(/https?:\/\//);
      if (hit) problems.push(f.rel + ' names ' + hit[0]);
    }
  }
  row('dashboard_files', problems.length === 0, problems.join('; ') || files.length + ' files, ' + bytes + ' bytes, no network address');
}

/* board_file + sorted_by_value + coverage + farm_steps */
let boardRows = [];
{
  const raw = readFileSync(join(dir, 'board.json'), 'utf8');
  const parsed = JSON.parse(raw);
  boardRows = Array.isArray(parsed) ? parsed : parsed.rows;
  const problems = [];
  if (!Array.isArray(boardRows)) problems.push('no rows array');
  else {
    if (boardRows.length < 100) problems.push(boardRows.length + ' rows, under 100');
    if (boardRows.length > 4000) problems.push(boardRows.length + ' rows, over 4000');
    if (Buffer.byteLength(raw) > 8 * 1024 * 1024) problems.push('board.json is over 8 MiB');
    const known = new Set(snap.protocols.map((p) => p.slug));
    for (const [i, r] of boardRows.entries()) {
      if (typeof r.slug !== 'string' || r.slug.length < 1 || r.slug.length > 128 || /\s/.test(r.slug) || !known.has(r.slug)) { problems.push('row ' + (i + 1) + ': slug ' + JSON.stringify(r.slug)); break; }
      if (typeof r.name !== 'string' || !r.name.trim()) { problems.push('row ' + (i + 1) + ': no name'); break; }
      if (!Number.isInteger(r.rank) || r.rank < 1) { problems.push('row ' + (i + 1) + ': rank ' + r.rank); break; }
      if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) { problems.push('row ' + (i + 1) + ': implied_value_usd ' + r.implied_value_usd); break; }
    }
    if (new Set(boardRows.map((r) => r.implied_value_usd)).size === 1) problems.push('every implied value is the same');
  }
  row('board_file', problems.length === 0, problems.join('; ') || boardRows.length + ' rows, ' + Buffer.byteLength(raw) + ' bytes');
}
{
  const problems = [];
  let last = Infinity;
  for (const [i, r] of boardRows.entries()) {
    if (r.rank !== i + 1) { problems.push('row ' + (i + 1) + ' has rank ' + r.rank); break; }
    if (r.implied_value_usd > last) { problems.push('row ' + (i + 1) + ' rises above the row before it'); break; }
    last = r.implied_value_usd;
  }
  if (new Set(boardRows.map((r) => r.implied_value_usd)).size === 1) problems.push('every implied value is the same');
  row('sorted_by_value', problems.length === 0, problems.join('; ') || 'ranks 1..' + boardRows.length + ', never rising');
}
{
  const seen = new Set(boardRows.map((r) => r.slug));
  const missing = snap.watchlist.filter((s) => !seen.has(s));
  row('coverage', missing.length === 0, missing.length ? missing.length + ' watchlist slugs missing: ' + missing.slice(0, 5).join(', ') : 'all ' + snap.watchlist.length + ' watchlist slugs on the board');
}
{
  const problems = [];
  for (const [i, r] of boardRows.entries()) {
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) { problems.push('row ' + (i + 1) + ': ' + (r.farm_steps?.length ?? 'no') + ' steps'); break; }
    const bad = r.farm_steps.find((s) => typeof s !== 'string' || s.trim().length < 20 || s.trim().length > 600);
    if (bad !== undefined) { problems.push('row ' + (i + 1) + ': a step is ' + String(bad).trim().length + ' characters'); break; }
  }
  row('farm_steps', problems.length === 0, problems.join('; ') || 'every row carries 3 to 12 steps of 20 to 600 characters');
}

/* screenshots */
{
  const root = join(dir, 'screenshots');
  const files = readdirSync(root).filter((n) => !n.startsWith('.'));
  const problems = [];
  if (files.length < 3 || files.length > 4) problems.push(files.length + ' images, the gate wants 3 to 4');
  for (const name of files) {
    const path = join(root, name);
    const st = lstatSync(path);
    if (!st.isFile()) problems.push(name + ' is not a regular file');
    if (!PLAIN.test(name)) problems.push(name + ': name is not plain');
    if (st.size > 524_288) problems.push(name + ': ' + st.size + ' bytes, over 512 KiB');
    const b = readFileSync(path);
    const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (!png && !jpeg) { problems.push(name + ': not a whole PNG or JPEG'); continue; }
    if (png) {
      const w = b.readUInt32BE(16);
      const h = b.readUInt32BE(20);
      const long = Math.max(w, h);
      const short = Math.min(w, h);
      if (long > 1440) problems.push(name + ': long side ' + long + ', over 1440');
      if (short < 800) problems.push(name + ': short side ' + short + ', under 800');
    }
  }
  row('screenshots', problems.length === 0, problems.join('; ') || files.length + ' images within their caps');
}

/* dossier_matches */
{
  const written = readFileSync(join(dir, 'dossier.json'));
  const rebuilt = buildDossier(dir, { text_max_bytes: 65_536 });
  const same = Buffer.compare(written, Buffer.from(rebuilt)) === 0;
  row('dossier_matches', same && written.length <= 1.5 * 1024 * 1024, same ? written.length + ' bytes, byte for byte what buildDossier writes' : 'dossier.json is not what buildDossier writes from this dashboard/ and screenshots/');
}

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  process.stdout.write((r.ok ? 'PASS ' : 'FAIL ') + r.name.padEnd(16) + ' ' + r.detail + '\n');
}
process.stdout.write(failed === 0 ? 'the gate passes on ' + dir + '\n' : failed + ' row(s) fail on ' + dir + '\n');
process.exit(failed === 0 ? 0 : 1);
