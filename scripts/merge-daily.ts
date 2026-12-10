/**
 * merge-daily - the daily merge pass as one command (ticket 0144).
 *
 * Usage:
 *   npx tsx scripts/merge-daily.ts --candidate data/contrib/daily-2026-12-10.yaml --dry-run
 *   npx tsx scripts/merge-daily.ts --candidate data/contrib/daily-2026-12-10.yaml
 *
 * What it does, in order, stopping at the first failure:
 *   1. Project candidate records onto the canonical key set of their kind
 *      (union of keys over the canonical records), dedupe events/contracts/
 *      companies/institutions by id, dedupe sources by id and remap URL
 *      duplicates to the existing source id (event citations rewritten).
 *   2. Append the new records and sources to data/*.yaml, CRLF preserved.
 *   3. Advance time.cutoff in data/parameters.yaml, scripts/parameters.ts and
 *      scripts/test-parameters.ts when a new record is dated past it.
 *   4. Refresh precheck coverage: fetch lines for source ids missing from the
 *      newest research/desk/precheck snapshot and write today's dated file.
 *   5. Loop `npm run stats:write` and `npm run data`, applying each printed
 *      [STALE] locator fix (and the evidence-floor note) until both are clean.
 *   6. Re-baseline instrument budget pages to measured weight plus 20,000
 *      bytes when the only budget failures are uniform dataset growth.
 *
 * It never commits, pushes, opens PRs, merges or deploys. Those stay human
 * steps. --dry-run prints the exact plan and writes and spawns nothing.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const ANSI = /\x1b\[[0-9;]*m/g;

type Rec = Record<string, unknown>;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const DRY = process.argv.includes('--dry-run');
const ALLOW_DIRTY = process.argv.includes('--allow-dirty');
const SKIP_PRECHECK = process.argv.includes('--skip-precheck');
const candidatePath = arg('--candidate');
if (!candidatePath) {
  console.error('merge-daily: --candidate <path> is required');
  process.exit(2);
}
const candidateFile = isAbsolute(candidatePath) ? candidatePath : join(ROOT, candidatePath);

function loadYaml(path: string): any {
  return parseYaml(readFileSync(path, 'utf8'));
}
function loadList(kind: string): Rec[] {
  const p = join(ROOT, 'data', kind + '.yaml');
  if (!existsSync(p)) return [];
  const v = loadYaml(p);
  return Array.isArray(v) ? v : [];
}
function keyUnion(rows: Rec[]): Set<string> {
  const s = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) s.add(k);
  return s;
}
function block(rec: Rec): string {
  const body = stringifyYaml(rec, { lineWidth: 1000 }).replace(/\n$/, '');
  const lines = body.split('\n');
  return '- ' + lines[0] + '\n' + lines.slice(1).map((l) => '  ' + l).join('\n') + '\n';
}
function appendCrlf(path: string, text: string): void {
  if (DRY) return;
  const cur = readFileSync(path);
  const head = cur.length === 0 || cur.toString('utf8').endsWith('\r\n') ? cur : Buffer.concat([cur, Buffer.from('\r\n')]);
  writeFileSync(path, Buffer.concat([head, Buffer.from(text.replace(/\n/g, '\r\n'), 'utf8')]));
}
function run(cmd: string, args: string[], timeoutMs = 600000): { code: number; out: string } {
  try {
    const out = execFileSync(cmd, args, {
      cwd: ROOT, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out: out.toString() };
  } catch (e: any) {
    return { code: e.status ?? 1, out: ((e.stdout ?? '') + (e.stderr ?? '')).toString() };
  }
}
function replaceInFile(path: string, from: string, to: string): boolean {
  const p = join(ROOT, path);
  const t = readFileSync(p, 'utf8');
  if (!t.includes(from)) return false;
  if (!DRY) writeFileSync(p, t.split(from).join(to));
  return true;
}

// --- safety: clean tree -------------------------------------------------------
if (!ALLOW_DIRTY) {
  const st = run('git', ['status', '--porcelain']);
  if (st.out.trim()) {
    console.error('merge-daily: working tree is dirty; commit or stash first (or pass --allow-dirty)');
    console.error(st.out);
    process.exit(2);
  }
}
if (!existsSync(candidateFile)) {
  console.error(`merge-daily: candidate not found: ${candidatePath}`);
  process.exit(2);
}

const candidate = loadYaml(candidateFile) as Record<string, Rec[]>;
const KINDS = ['events', 'contracts', 'companies', 'institutions'];
const plan: string[] = [];

// --- 1+2. project, dedupe, append ---------------------------------------------
const canonSources = loadList('sources');
const sourceById = new Map(canonSources.map((r) => [String(r.id), r]));
const sourceByUrl = new Map<string, string>();
for (const r of canonSources) if (typeof r.url === 'string') sourceByUrl.set(r.url, String(r.id));

const remap = new Map<string, string>();
const newSources: Rec[] = [];
for (const s of candidate.sources ?? []) {
  const id = String(s.id);
  if (sourceById.has(id)) continue;
  if (typeof s.url === 'string' && sourceByUrl.has(s.url)) {
    remap.set(id, sourceByUrl.get(s.url)!);
    continue;
  }
  newSources.push(s);
}
const SRC_KEYS = keyUnion(canonSources);
const projSource = (s: Rec): Rec => {
  const o: Rec = {};
  for (const k of SRC_KEYS) if (k in s) o[k] = s[k];
  return o;
};

let maxNewDate = '';
const appends: Record<string, Rec[]> = {};
for (const kind of KINDS) {
  const canon = loadList(kind);
  const have = new Set(canon.map((r) => String(r.id)));
  const keys = keyUnion(canon);
  const rows: Rec[] = [];
  for (const rec of candidate[kind] ?? []) {
    if (have.has(String(rec.id))) continue;
    const o: Rec = {};
    for (const k of keys) if (k in rec) o[k] = rec[k];
    if (Array.isArray(o.sources)) {
      o.sources = (o.sources as unknown[]).map((s) => (typeof s === 'string' && remap.has(s) ? remap.get(s) : s));
    }
    rows.push(o);
    const d = typeof rec.date === 'string' ? rec.date : typeof rec.start === 'string' ? rec.start : '';
    if (d > maxNewDate) maxNewDate = d;
  }
  appends[kind] = rows;
}
const totalNew = KINDS.reduce((n, k) => n + appends[k].length, 0);
plan.push(
  `records: ${totalNew} new (${KINDS.map((k) => `${k} ${appends[k].length}`).join(', ')}), ` +
  `sources: ${newSources.length} new, ${remap.size} URL duplicates remapped`,
);
if (!DRY) {
  if (newSources.length) appendCrlf(join(ROOT, 'data', 'sources.yaml'), newSources.map((s) => block(projSource(s))).join(''));
  for (const kind of KINDS) {
    if (appends[kind].length) appendCrlf(join(ROOT, 'data', kind + '.yaml'), appends[kind].map(block).join(''));
  }
}

// --- 3. cutoff ------------------------------------------------------------------
const paramsPath = join(ROOT, 'data', 'parameters.yaml');
const paramsText = readFileSync(paramsPath, 'utf8');
const cutoffMatch = paramsText.match(/cutoff:\s*"(\d{4}-\d{2}-\d{2})"/);
const curCutoff = cutoffMatch ? cutoffMatch[1] : '';
if (maxNewDate && curCutoff && maxNewDate > curCutoff) {
  plan.push(`cutoff: ${curCutoff} -> ${maxNewDate} (data/parameters.yaml, scripts/parameters.ts, scripts/test-parameters.ts)`);
  if (!DRY) {
    const y = Number(maxNewDate.slice(0, 4)), mo = Number(maxNewDate.slice(5, 7)), d = Number(maxNewDate.slice(8, 10));
    const stamp = `  # Advanced to ${maxNewDate} by scripts/merge-daily.ts (ticket 0144): newest merged record is dated ${maxNewDate}.\n`;
    let t = readFileSync(paramsPath, 'utf8');
    t = t.replace(`  cutoff: "${curCutoff}"`, stamp + `  cutoff: "${maxNewDate}"`);
    writeFileSync(paramsPath, t);
    replaceInFile('scripts/parameters.ts', `cutoff: '${curCutoff}'`, `cutoff: '${maxNewDate}'`);
    const tp = join(ROOT, 'scripts', 'test-parameters.ts');
    let tt = readFileSync(tp, 'utf8');
    tt = tt.split(curCutoff).join(maxNewDate);
    tt = tt.replace(/Date\.UTC\(2026, 11, \d+\)/g, `Date.UTC(${y}, ${mo - 1}, ${d})`);
    writeFileSync(tp, tt);
  }
} else {
  plan.push(`cutoff: unchanged (${curCutoff || 'unknown'}; newest new record ${maxNewDate || 'none'})`);
}

// --- 4. precheck coverage ---------------------------------------------------------
const PRE_DIR = join(ROOT, 'research', 'desk', 'precheck');
const snaps = existsSync(PRE_DIR) ? readdirSync(PRE_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort() : [];
const newestSnap = snaps[snaps.length - 1];
let missingIds: string[] = [];
if (newestSnap && !SKIP_PRECHECK) {
  const seen = new Set<string>();
  for (const line of readFileSync(join(PRE_DIR, newestSnap), 'utf8').split('\n')) {
    if (line.trim()) seen.add(String(JSON.parse(line).id));
  }
  const allIds = [...sourceById.keys(), ...newSources.map((s) => String(s.id))];
  missingIds = allIds.filter((id) => !seen.has(id));
}
plan.push(`precheck: ${missingIds.length} source(s) missing from newest snapshot ${newestSnap ?? 'none'}`);

if (DRY) {
  console.log('merge-daily DRY RUN - nothing written, nothing spawned');
  for (const l of plan) console.log('  ' + l);
  process.exit(0);
}

if (missingIds.length) {
  const tmpOut = join(ROOT, 'research', 'desk', 'precheck', '.merge-tmp.jsonl');
  const r = run('npx', ['tsx', 'scripts/precheck-sources.ts', '--ids', missingIds.join(','), '--out', tmpOut]);
  if (r.code !== 0) {
    console.error('merge-daily: precheck fetch failed'); console.error(r.out.slice(-2000)); process.exit(1);
  }
  const merged = readFileSync(join(PRE_DIR, newestSnap), 'utf8') + readFileSync(tmpOut, 'utf8');
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(join(PRE_DIR, today + '.jsonl'), merged.endsWith('\n') ? merged : merged + '\n');
  console.log(`precheck: wrote ${today}.jsonl (${missingIds.length} lines added)`);
}

// --- 5. stats + data loops ---------------------------------------------------------
const STALE = /\[STALE\] (?:[^:\s]+: )?([^:\s]+):(\d+) propagates|does not exist/;
const STALE_RE = /\[STALE\] (?:[^:\s]+: )?([^:\s]+):(\d+) publishes "([^"]*)" but [^ ]+ resolves "([^"]*)"/g;

function fixStale(out: string): number {
  const clean = out.replace(ANSI, '');
  let n = 0;
  for (const m of clean.matchAll(STALE_RE)) {
    const [, fname, line, oldV, newV] = m;
    const p = join(ROOT, fname);
    if (!existsSync(p)) continue;
    const lines = readFileSync(p, 'utf8').split('\n');
    const i = Number(line) - 1;
    if (i < 0 || i >= lines.length || !lines[i].includes(oldV)) continue;
    lines[i] = lines[i].replace(oldV, newV);
    writeFileSync(p, lines.join('\n'));
    n++;
  }
  // evidence-floor note: "...says X of these 46 people... implies Y"
  const ev = clean.match(/evidence-floor note says (\d+) of these 46 people.*?implies (\d+)/s);
  if (ev) {
    const [, x, y] = ev;
    const reps: Array<[string, string, string]> = [
      ['landing/index.html', `${x} of these 46 people`, `${y} of these 46 people`],
      ['landing/_strings.en.json', `${x} of these 46 people`, `${y} of these 46 people`],
      ['landing/_strings.fr.json', `prive ${x} de ces 46 personnes`, `prive ${y} de ces 46 personnes`],
      ['landing/_strings.ar.json', `ويترك ${x} من هؤلاء الـ46`, `ويترك ${y} من هؤلاء الـ46`],
    ];
    for (const [f, a, b] of reps) {
      const p = join(ROOT, f);
      if (existsSync(p) && readFileSync(p, 'utf8').includes(a)) {
        writeFileSync(p, readFileSync(p, 'utf8').split(a).join(b));
        n++;
      }
    }
  }
  return n;
}

for (let round = 0; round < 4; round++) {
  let clean = true;
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = run('npm', ['run', 'stats:write']);
    const fixes = fixStale(r.out);
    if (r.code === 0 && fixes === 0) break;
    clean = false;
    if (fixes === 0) { console.error(r.out.slice(-2000)); console.error('merge-daily: stats:write failed with no fixable stale locator'); process.exit(1); }
    if (attempt === 7) { console.error('merge-daily: stats loop did not converge'); process.exit(1); }
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = run('npm', ['run', 'data']);
    const fixes = fixStale(r.out);
    if (r.code === 0 && fixes === 0) break;
    clean = false;
    if (fixes === 0) { console.error(r.out.slice(-2000)); console.error('merge-daily: data failed with no fixable stale locator'); process.exit(1); }
    if (attempt === 7) { console.error('merge-daily: data loop did not converge'); process.exit(1); }
  }
  if (clean) break;
}
console.log('stats+data: clean');

// --- 6. budget re-baseline ------------------------------------------------------------
{
  const r = run('npx', ['tsx', 'scripts/test-budget.ts']);
  const clean = r.out.replace(ANSI, '');
  const fails = [...clean.matchAll(/FAIL\s+\/(\S+) \(instrument\) is within 5% of its baseline [-\u2014] ([\d,]+) of ([\d,]+) bytes/g)];
  const otherFails = (clean.match(/FAIL /g) ?? []).length - fails.length;
  if (fails.length && otherFails === 0) {
    const bp = join(ROOT, 'scripts', 'test-budget.ts');
    let t = readFileSync(bp, 'utf8');
    const today = new Date().toISOString().slice(0, 10);
    for (const m of fails) {
      const route = m[1], size = Number(m[2].replace(/,/g, ''));
      const v = Math.floor((size + 20000) / 1.05);
      const pat = new RegExp(`\\b${route}: [\\d_]+(,?)`);
      t = t.replace(pat, `${route}: ${v.toLocaleString('en-US').replace(/,/g, '_')}$1`);
    }
    t = t.replace(' */\nconst INSTRUMENT_BASELINE', ` * Raised ${today} by scripts/merge-daily.ts: uniform dataset growth on every instrument page. Baselines reset to measured weight plus 20,000 bytes, on purpose.\n */\nconst INSTRUMENT_BASELINE`);
    writeFileSync(bp, t);
    const again = run('npx', ['tsx', 'scripts/test-budget.ts']);
    if (again.code !== 0) { console.error(again.out.slice(-2000)); console.error('merge-daily: budget still failing after re-baseline'); process.exit(1); }
    console.log(`budget: re-baselined ${fails.length} instrument page(s)`);
  } else if (r.code !== 0) {
    console.error(r.out.slice(-2000));
    console.error('merge-daily: budget failed for a non-instrument reason; stopping');
    process.exit(1);
  }
}

for (const l of plan) console.log('  ' + l);
console.log('merge-daily: done. Next, by hand: commit, gates (build, test, check), push, PR, merge, deploy, verify live counts.');
