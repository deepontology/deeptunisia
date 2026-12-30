/**
 * Put the landing page at the site root.
 *
 * WHY THE LANDING PAGE IS NOT A SVELTEKIT ROUTE
 *
 * It is one self-contained file with its own type scale, its own three-language
 * dictionary and its own canvas. Porting it into the app would give it the app's
 * design tokens — which are deliberately tight, "an instrument panel, not a
 * landing page", in the words of tokens.css — and would put a marketing surface
 * inside the bundle every reader of the atlas downloads. Keeping it a file means
 * it can be edited, translated and redesigned without touching the instrument,
 * and it costs one copy at build time.
 *
 * WHAT THIS ENFORCES
 *
 * Everything the landing page claims about itself, checked against the build
 * rather than trusted:
 *
 *   - every asset it references exists in build/
 *   - it makes no cross-origin request of any kind, which is the same rule
 *     docs/anonymity-audit.md imposes on the atlas and the reason the fonts are
 *     self-hosted at all
 *   - it does not silently overwrite a prerendered route
 *   - the DENSITY / NODES / EDGES visuals are regenerated from
 *     src/generated/dataset.json at every build, because the page claims
 *     "Nothing is illustrative" — the arrays are never hand-edited
 *
 * Any of those failing is a hard exit. A landing page that 404s its own fonts
 * looks broken to precisely the audience it exists for.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { certainlyActive } from '../src/lib/model';
import { renderIndexes } from './landing/indexes.ts';
import { loadPublicClaims, loadClaimContext, validateClaims } from './public-claims.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BUILD = join(ROOT, 'build');
const SRC = join(ROOT, 'landing', 'index.html');
const OUT = join(BUILD, 'index.html');

function fail(message: string): never {
	console.error(`\n  build-landing: ${message}\n`);
	process.exit(1);
}

/*
 * Two modes. `npm run build` fills the page and writes build/index.html only:
 * the tracked source is a person's file and the build never writes it.
 * `--write-source` (run by `npm run stats:write`) refreshes the tracked source
 * itself: the generated dictionary block, the DENSITY/NODES/EDGES arrays, the
 * dataset-hash marker and the index cards.
 */
const WRITE_SOURCE = process.argv.includes('--write-source');

if (!existsSync(SRC)) fail('landing/index.html is missing');
if (!WRITE_SOURCE && !existsSync(BUILD)) fail('build/ does not exist — run `vite build` first');

/*
 * adapter-static prerenders the dev-fallback root route (src/routes/(read)/+page.svelte,
 * an empty page that redirects to /chronicle) to build/index.html. That stub is
 * exactly what the landing page replaces, so it is allowed to exist — but it
 * must be recognisable as itself. The page carries a marker comment; any other
 * content at the root is a regression: the route move has been undone and
 * Chronicle — or worse, a pitch — has taken the root. Overwriting that would
 * hide it, and the first anyone would know is a reader following a link to the
 * atlas and landing on the wrong thing.
 */
const ROOT_TITLE = '<title>DeepTunisia</title>';
if (!WRITE_SOURCE && existsSync(OUT)) {
	const existing = readFileSync(OUT, 'utf8');
	if (!existing.includes(ROOT_TITLE)) {
		fail(
			'build/index.html exists but is not the dev-fallback root stub — a route is\n' +
				'  prerendering to `/`. The site root belongs to the landing page;\n' +
				'  Chronicle lives at /chronicle. Check src/routes/(read)/+page.svelte.'
		);
	}
}

const original = readFileSync(SRC, 'utf8');
let html = original;

/* ---------------------------------------------------------------------------
   THE DICTIONARIES ARE GENERATED. The inline French and Arabic dictionaries
   are one writable copy too many: the page can be opened off disk, so they
   must live inside it, but the file people edit is landing/_strings.{fr,ar}.json.
   Regenerating the block here from those files removes the drift path that
   produced two different translatable-string counts in one page. The claim
   registry then checks the JSON values, and the generated copy follows.
   --------------------------------------------------------------------------- */
const DICT_BEGIN = '  /* ---- BEGIN GENERATED DICTIONARIES — edit the JSON, not this ---- */';
const DICT_END = '  /* ---- END GENERATED DICTIONARIES ---- */';

function withFreshDictionaries(html: string): string {
	const dicts: Record<string, Record<string, string>> = {};
	for (const lang of ['fr', 'ar'] as const) {
		dicts[lang] = JSON.parse(readFileSync(join(ROOT, 'landing', `_strings.${lang}.json`), 'utf8'));
	}
	const a = html.indexOf(DICT_BEGIN);
	const b = html.indexOf(DICT_END);
	if (a === -1 || b === -1) {
		fail('landing/index.html is missing the generated-dictionary markers — run landing/_i18n-inline.cjs');
	}
	const eol = html.includes('\r\n') ? '\r\n' : '\n';
	const body = JSON.stringify(dicts, null, 1).split('\n').join(eol);
	const block = `${DICT_BEGIN}${eol}  var DICT = ${body};${eol}${DICT_END}`;
	return html.slice(0, a) + block + html.slice(b + DICT_END.length);
}

html = withFreshDictionaries(html);

/* ---------------------------------------------------------------------------
   THE VISUALS ARE THE GRAPH. The DENSITY ribbon and the evidence-dial demo are
   baked snapshots, and the page claims "Nothing is illustrative" — so the three
   arrays are recomputed here from the built graph with the site's own interval
   predicate (certainlyActive, imported from src/lib/model.ts). A build fills the
   arrays in memory only; `npm run stats:write` writes them back to the source,
   and `scripts/test-paper.ts` fails when the source has gone stale.
   --------------------------------------------------------------------------- */
const GRAPH = join(ROOT, 'src', 'generated', 'dataset.json');

function computeVisuals() {
	if (!existsSync(GRAPH)) fail('src/generated/dataset.json is missing — run `npm run data` first');
	const d = JSON.parse(readFileSync(GRAPH, 'utf8')) as {
		positions?: { interval?: { startEarliest: number; startLatest: number; endEarliest: number | null; endLatest: number | null } }[];
		relationships?: { from: string; to: string; basis?: string }[];
		people?: { id: string; name_en?: string; layers?: string[] }[];
	};

	/* DENSITY: positions certainly active per calendar year, 1956–2026,
	   sampled mid-year (1 July) — the same predicate the Chronicle draws its
	   solid core with. */
	const years: number[] = [];
	for (let y = 1956; y <= 2026; y++) years.push(y);
	const DENSITY = years.map((y) =>
		(d.positions || []).filter((p) => p.interval && certainlyActive(p.interval, Date.UTC(y, 6, 1))).length
	);

	/* The 46 most-connected people by global relationship degree, with their
	   real primary layer and real degree — what the demo's lane layout eats. */
	const deg = new Map<string, number>();
	for (const r of d.relationships || []) {
		if (!r.from || !r.to) continue;
		deg.set(r.from, (deg.get(r.from) || 0) + 1);
		deg.set(r.to, (deg.get(r.to) || 0) + 1);
	}
	const people = new Map((d.people || []).map((p) => [p.id, p]));
	const top = [...deg.entries()]
		.filter(([id]) => people.has(id))
		.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
		.slice(0, 46);
	const inTop = new Set(top.map(([id]) => id));
	const NODES = top.map(([id, dg]) => {
		const p = people.get(id)!;
		return [id, p.name_en || id, (p.layers && p.layers[0]) || 'political', dg];
	});
	const EDGES = (d.relationships || [])
		.filter((r) => r.from && r.to && inTop.has(r.from) && inTop.has(r.to))
		.map((r) => [r.from, r.to, r.basis || 'reported']);

	return { DENSITY, NODES, EDGES };
}

type Visuals = ReturnType<typeof computeVisuals>;

const VISUAL_PREFIXES: [keyof Visuals, string][] = [
	['DENSITY', 'var DENSITY = '],
	['NODES', 'var NODES = '],
	['EDGES', 'var EDGES = ']
];

function withFreshVisuals(html: string, v: Visuals): string {
	let out = html;
	for (const [key, prefix] of VISUAL_PREFIXES) {
		const re = new RegExp('(^\\s*)' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\[.*?\\];\\s*$', 'm');
		const m = out.match(re);
		if (!m) {
			fail(`could not locate \`${prefix}[…]\` in landing/index.html — has the array syntax changed?`);
		}
		out = out.replace(re, m![1] + prefix + JSON.stringify(v[key]) + ';');
	}
	return out;
}

function withFreshHash(html: string, hash: string): string {
	const marker = `/* dataset-hash: ${hash} */`;
	const re = /\/\* dataset-hash: [0-9a-f]* \*\//;
	if (re.test(html)) return html.replace(re, marker);
	/*
	 * Place the marker AFTER the header comment block closes, never inside it.
	 * Writing it inside the block above would close that comment early and turn
	 * the trailing delimiter line into live code — which is exactly what broke
	 * the 2026-08 deploy with "expected expression, got '==='".
	 */
	const headerBlock =
		/\/\*\s*=+\s*\n\s*REAL DATA — see the header comment\. Regenerate after `npm run data`\.\s*\n\s*=+\s*\*\//;
	if (headerBlock.test(html)) return html.replace(headerBlock, (m) => `${m}\n   ${marker}`);
	return html.replace('var DENSITY =', `${marker}\n   var DENSITY =`);
}

function checkDatasetHash(html: string, hash: string): void {
	const m = html.match(/\/\* dataset-hash: ([0-9a-f]+) \*\//);
	if (!m) fail('landing/index.html missing dataset-hash comment — run `npm run build`');
	else if (m[1] !== hash) {
		fail(
			`landing dataset-hash ${m[1]} does not match dataset.json hash ${hash.slice(0, 8)}… — run \`npm run build\` (stale DENSITY/NODES/EDGES)`
		);
	}
}

/* The demo's caption states how many of the 46 are stranded at the
   documented-only floor — a number the arrays imply. If the copy drifts from
   the computed value, the page is quietly wrong about its own demo, and the
   build refuses to ship that. */
function checkFloorNote(html: string, v: Visuals): void {
	const documentedEndpoints = new Set<string>();
	for (const e of v.EDGES) {
		if (e[2] === 'documented') {
			documentedEndpoints.add(e[0]);
			documentedEndpoints.add(e[1]);
		}
	}
	const stranded = v.NODES.length - documentedEndpoints.size;
	const m = html.match(/strands (\d+) of these 46 people/);
	if (!m) fail('could not find the evidence-floor note ("strands N of these 46 people") in landing/index.html');
	if (+m[1] !== stranded) {
		fail(
			`the evidence-floor note says ${m[1]} of these 46 people are stranded at the documented floor, ` +
				`but the current graph implies ${stranded}. Update evidence.38 in landing/index.html and in ` +
				`landing/_strings.{fr,ar}.json, then rebuild.`
		);
	}
}

/* The landing page's mutable figures are checked against the public-claim
   registry (data/public-claims.yaml), not against a second set of hand-written
   expectations. Every declared landing surface must match the value its typed
   resolver produces, so a stale number on the front page is a hard failure
   naming the claim and the file. */
function checkClaims(): void {
	const file = loadPublicClaims(join(ROOT, 'data', 'public-claims.yaml'));
	const ctx = loadClaimContext(ROOT);
	const { issues } = validateClaims(file, ROOT, ctx);
	const landing = issues.filter((i) => i.detail.includes('landing/'));
	if (landing.length) {
		fail(
			'landing claims are stale or unresolved:\n    ' +
				landing.map((i) => `[${i.code}] ${i.detail}`).join('\n    ')
		);
	}
}
/* ---------------------------------------------------------------------------
   DT RESEARCH. One card per study in src/generated/studies.json, rendered by
   scripts/landing/indexes.ts between the landing:indexes markers and written
   into the source as well as the build, like the arrays above. The registry is
   optional: without it the region is empty and the page has no such section.
   --------------------------------------------------------------------------- */
function loadStudies(): unknown | null {
	const file = join(ROOT, 'src', 'generated', 'studies.json');
	return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function withRegion(html: string, name: string, body: string): string {
	const open = `<!--landing:${name}-->`;
	const close = `<!--/landing:${name}-->`;
	const a = html.indexOf(open);
	const b = html.indexOf(close);
	if (a === -1 || b === -1 || b < a) fail(`landing/index.html is missing the ${open} … ${close} markers`);
	const eol = html.includes('\r\n') ? '\r\n' : '\n';
	const inner = body ? eol + body.split('\n').join(eol) + eol : eol;
	return html.slice(0, a + open.length) + inner + html.slice(b);
}

/* ---------------------------------------------------------------------------
   HERO COUNTERS AND STRUCTURED DATA. The six ledger totals are derived from
   the built stats (src/generated/stats.json) at every build, never typed into
   the HTML. They are written into both the data-count attribute and the
   element text, so a reader or crawler without JavaScript sees the real
   counts in the initial HTML. `npm run stats:write` also refreshes the source
   copy so the checked-in file does not drift.
   --------------------------------------------------------------------------- */
const STATS = join(ROOT, 'src', 'generated', 'stats.json');
const LEDGER_COUNTERS = [
	{ cls: 'fact-v', labelCls: 'fact-l', key: 'ledger.1', stat: 'people' },
	{ cls: 'fact-v', labelCls: 'fact-l', key: 'ledger.2', stat: 'positions' },
	{ cls: 'tot-v', labelCls: 'tot-k', key: 'ledger.3', stat: 'institutions' },
	{ cls: 'tot-v', labelCls: 'tot-k', key: 'ledger.4', stat: 'relationships' },
	{ cls: 'fact-v', labelCls: 'fact-l', key: 'ledger.5', stat: 'sources' },
	{ cls: 'tot-v', labelCls: 'tot-k', key: 'ledger.6', stat: 'events' }
] as const;

function loadStats(): Record<string, string> {
	if (!existsSync(STATS)) fail('src/generated/stats.json is missing — run `npm run data` first');
	const stats = JSON.parse(readFileSync(STATS, 'utf8')) as Record<string, string>;
	for (const { stat } of LEDGER_COUNTERS) {
		const value = Number(stats[stat]);
		if (!Number.isInteger(value) || value <= 0) fail(`stats.json ${stat} is not a positive integer ("${stats[stat]}")`);
	}
	return stats;
}

function withFreshCounts(html: string, stats: Record<string, string>): string {
	let out = html;
	for (const { cls, labelCls, key, stat } of LEDGER_COUNTERS) {
		const re = new RegExp(
			`(<div class="${cls}" data-count=")\\d+(">)\\d+(<\\/div><div class="${labelCls}" data-i18n="${key.replace('.', '\\.')}">)`,
			'g'
		);
		let seen = 0;
		out = out.replace(re, (_match, before: string, mid: string, after: string) => {
			seen++;
			return `${before}${stats[stat]}${mid}${stats[stat]}${after}`;
		});
		if (seen !== 1) fail(`expected one ${key} counter in landing/index.html, found ${seen}`);
	}
	const og = /(<meta property="og:description" content=")\d+ people\. \d+ offices held\. \d+ relationships, each graded\. \d+ sources\./;
	if (!og.test(out)) fail('landing/index.html og:description does not start with the four ledger totals');
	out = out.replace(
		og,
		`$1${stats.people} people. ${stats.positions} offices held. ${stats.relationships} relationships, each graded. ${stats.sources} sources.`
	);
	return out;
}

function withStructuredData(html: string): string {
	const SITE = 'https://deeptunisia.org';
	const blocks = [
		{
			'@context': 'https://schema.org',
			'@type': 'WebSite',
			name: 'DeepTunisia',
			alternateName: 'Deep Tunisia',
			url: `${SITE}/`,
			description:
				'An open, source-backed public record of the people, institutions and networks that shape Tunisia, 1956 to 2026.',
			inLanguage: ['en', 'fr', 'ar'],
			publisher: { '@type': 'Organization', name: 'DeepTunisia', url: `${SITE}/` }
		},
		{
			'@context': 'https://schema.org',
			'@type': 'Dataset',
			name: 'DeepTunisia knowledge graph',
			description:
				'An open, source-backed graph of political, military, security and economic power in Tunisia, 1956 to 2026, with an epistemic basis on every claim.',
			url: `${SITE}/data`,
			license: 'https://creativecommons.org/licenses/by/4.0/',
			creator: { '@type': 'Organization', name: 'DeepTunisia' },
			temporalCoverage: '1956/2026',
			spatialCoverage: { '@type': 'Place', name: 'Tunisia' },
			isAccessibleForFree: true,
			distribution: [
				'dataset.json',
				'positions.csv',
				'relationships.csv',
				'sources.csv',
				'events.json',
				'institutions.json',
				'records-index.json'
			].map((name) => ({
				'@type': 'DataDownload',
				name,
				contentUrl: `${SITE}/${name}`,
				encodingFormat: name.endsWith('.csv') ? 'text/csv' : 'application/json'
			}))
		},
		{
			'@context': 'https://schema.org',
			'@type': 'Organization',
			name: 'DeepTunisia',
			url: `${SITE}/`,
			description:
				'An open, source-backed atlas of political, military, security and economic power in Tunisia, 1956 to 2026.'
		}
	];
	const json = JSON.stringify(blocks).replace(/</g, '\\u003c');
	if (html.includes('application/ld+json')) fail('landing/index.html already contains JSON-LD; expected build-landing.ts to own it');
	const close = html.indexOf('</head>');
	if (close === -1) fail('landing/index.html has no </head>');
	return `${html.slice(0, close)}<script type="application/ld+json">${json}</script>\n${html.slice(close)}`;
}

const stats = loadStats();
const visuals = computeVisuals();
// Stable hash tied to the visuals themselves (derived from dataset.json), not the
// file's timestamp — otherwise every `npm run data` would invalidate the landing
// even when the graph is unchanged, which would make `npm run data && npm run test`
// spuriously fail. The arrays are the contract; the hash is the manifest tie.
// This marker is NOT the graph identity (dataset.json meta.datasetHash is): it ties
// the committed DENSITY/NODES/EDGES arrays to the dataset they were computed from.
const datasetHash = createHash('sha256').update(JSON.stringify(visuals)).digest('hex').slice(0, 16);
let fresh = withFreshVisuals(html, visuals);
fresh = withFreshHash(fresh, datasetHash);
fresh = withFreshCounts(fresh, stats);
/* The index card's plate is gated on the file being there. static/ is the
   source of every served asset, so the answer is the same before and after a
   build: the source and the built page cannot disagree. */
fresh = withRegion(fresh, 'indexes', renderIndexes(loadStudies(), 'en', (p) => existsSync(join(ROOT, 'static', p))));

if (WRITE_SOURCE) {
	writeFileSync(SRC, fresh, 'utf8');
	// Check what was just written, not what was there before: the point of this
	// mode is to make a stale page current, so a stale page must not block it.
	checkFloorNote(fresh, visuals);
	checkDatasetHash(fresh, datasetHash);
	checkClaims();
	console.log(`\n  landing source  ${fresh === original ? 'already current' : 'refreshed'} → landing/index.html\n`);
	process.exit(0);
}

/* The build fills the page in memory and writes build/index.html only. The
   tracked source is refreshed by `npm run stats:write`, never by a build. */
html = fresh;
checkFloorNote(html, visuals);
checkDatasetHash(html, datasetHash);
checkClaims();
html = withStructuredData(html);

/*
 * The page is authored to be opened straight off disk, so it reaches its fonts
 * with a relative path out of landing/. In the build, static/ has been flattened
 * onto the root, so the same file is one absolute path away.
 */
const RELATIVE_FONTS = '../static/fonts/fonts.css';
if (!html.includes(RELATIVE_FONTS)) {
	fail(`expected ${RELATIVE_FONTS} in landing/index.html — has the stylesheet link changed?`);
}
html = html.replaceAll(RELATIVE_FONTS, '/fonts/fonts.css');

// Keep the standalone edition on the same spacing, touch and motion scales.
const tokenLink = '<link rel="stylesheet" href="../src/lib/design/tokens.css">';
if (!html.includes(tokenLink)) fail('missing landing design tokens');
const tokens = readFileSync(join(ROOT, 'src/lib/design/tokens.css'), 'utf8');
html = html.replace(tokenLink, () => `<style>${tokens}</style>`);

/* ---------------------------------------------------------------------------
   No cross-origin requests. Not a preference: the site was once found handing
   every reader's IP, User-Agent and current page to Google through a webfont,
   and this page is the one most likely to acquire a tracking pixel because it
   is the one somebody will eventually want conversion numbers for.
   --------------------------------------------------------------------------- */
const EXTERNAL = /(?:src|href)\s*=\s*["'](https?:)?\/\/([^"']+)["']/gi;
const offenders = [...html.matchAll(EXTERNAL)]
	.map((m) => m[0])
	// Links a reader clicks are fine; it is loaded subresources that leak.
	.filter((tag) => !/^href/i.test(tag) || /rel\s*=\s*["']?stylesheet/i.test(tag));
if (offenders.length) {
	fail(`the landing page loads something from another origin:\n    ${offenders.join('\n    ')}`);
}

/* Every local asset it points at has to be in the build. */
const LOCAL = /(?:src|href)\s*=\s*["'](\/[^"'#?]+)["']/gi;
const missing = [...html.matchAll(LOCAL)]
	.map((m) => m[1])
	// Routes, not files — those are prerendered directories.
	.filter((p) => /\.\w{2,5}$/.test(p))
	.filter((p) => !existsSync(join(BUILD, p)));
if (missing.length) fail(`referenced by the landing page but not in build/:\n    ${missing.join('\n    ')}`);

/* The CTA has to land somewhere. adapter-static emits `chronicle.html` for the
   route `/chronicle` under the default `trailingSlash: 'never'`, and
   `chronicle/index.html` under `'always'` — accept either, so flipping that
   setting does not silently turn the only button on the page into a 404. */
const CTA = /<a class="enter" href="([^"]+)"/;
const cta = html.match(CTA)?.[1];
if (!cta) fail('no CTA found — has the `a.enter` class changed?');
if (cta.startsWith('/')) {
	const asFile = join(BUILD, `${cta}.html`);
	const asDir = join(BUILD, cta, 'index.html');
	if (!existsSync(asFile) && !existsSync(asDir)) {
		fail(`the CTA points at ${cta}, which is not in the build`);
	}
}

writeFileSync(OUT, html, 'utf8');

const kb = (n: number) => `${Math.round(n / 1024)}KB`;
const fonts = readdirSync(join(BUILD, 'fonts')).filter((f) => f.endsWith('.woff2')).length;
console.log(
	`\n  landing     ${kb(html.length)} at /  ·  CTA → ${cta}  ·  ${fonts} self-hosted fonts  ·  0 external requests`
);
