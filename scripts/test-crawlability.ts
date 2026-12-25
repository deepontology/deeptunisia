/**
 * Static crawlability and non-JS readability checks over the built site.
 *
 * Reads build/index.html, a generated event permalink and build/sitemap.xml
 * with plain file reads, no browser and no hydration. Guards the surfaces a
 * search engine or an LLM fetcher sees in the initial HTML:
 *
 *   - the homepage hero counters are non-zero and match the canonical graph
 *   - title, description, canonical, OpenGraph and JSON-LD are in the HTML
 *   - every sitemap HTML page has those head tags and a matching canonical
 *   - robots.txt allows the public page classes and points at the sitemap
 *   - sitemap covers the homepage, records, research indexes, media and papers
 *
 * Usage: `npm run test:crawlability` (after `npm run build`).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDEXING } from './records/config.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BUILD = join(ROOT, 'build');
const SITE = 'https://deeptunisia.org';

let checks = 0;
let failures = 0;
function ok(name: string, pass: boolean, detail = '') {
	checks++;
	if (!pass) failures++;
	console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
function bail(message: string): never {
	console.error(`\n  test-crawlability: ${message}\n`);
	process.exit(1);
}

if (!existsSync(BUILD)) bail('build/ does not exist. Run `npm run build` first.');
const INDEX = join(BUILD, 'index.html');
const SITEMAP = join(BUILD, 'sitemap.xml');
const ROBOTS = join(BUILD, 'robots.txt');
const DATASET = join(BUILD, 'dataset.json');
const STATS = join(ROOT, 'src', 'generated', 'stats.json');
for (const file of [INDEX, SITEMAP, ROBOTS, DATASET, STATS]) {
	if (!existsSync(file)) bail(`${file} is missing. Run \`npm run build\` first.`);
}

interface Dataset {
	people: { id: string }[];
	institutions: { id: string }[];
	events: { id: string }[];
	positions: unknown[];
	relationships: unknown[];
	sources: unknown[];
}
const dataset = JSON.parse(readFileSync(DATASET, 'utf8')) as Dataset;
const stats = JSON.parse(readFileSync(STATS, 'utf8')) as Record<string, string>;

/* ---------------------------------------------------------------------------
   Tiny HTML helpers, enough for head tags and data attributes.
   --------------------------------------------------------------------------- */
function attr(tag: string, name: string): string | null {
	const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
	const m = tag.match(re);
	return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}
function metas(html: string): { name: string; property: string; content: string }[] {
	return [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => ({
		name: (attr(m[0], 'name') ?? '').toLowerCase(),
		property: (attr(m[0], 'property') ?? '').toLowerCase(),
		content: attr(m[0], 'content') ?? ''
	}));
}
function metaContent(html: string, kind: 'name' | 'property', key: string): string | null {
	const found = metas(html).find((m) => m[kind] === key.toLowerCase());
	return found ? found.content : null;
}
function links(html: string): { rel: string; href: string }[] {
	return [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => ({
		rel: (attr(m[0], 'rel') ?? '').toLowerCase(),
		href: attr(m[0], 'href') ?? ''
	}));
}
function canonicalHrefs(html: string): string[] {
	return links(html)
		.filter((l) => l.rel.split(/\s+/).includes('canonical'))
		.map((l) => l.href);
}
function titleOf(html: string): string {
	return html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? '';
}
function hasNoindex(html: string): boolean {
	return metas(html).some((m) => m.name === 'robots' && /noindex/i.test(m.content));
}
interface LdResult {
	blocks: Record<string, unknown>[];
	errors: string[];
}
function jsonLd(html: string): LdResult {
	const blocks: Record<string, unknown>[] = [];
	const errors: string[] = [];
	const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
	for (const m of html.matchAll(re)) {
		try {
			const parsed = JSON.parse(m[1]) as unknown;
			const list = Array.isArray(parsed) ? parsed : [parsed];
			for (const item of list) {
				if (item && typeof item === 'object') blocks.push(item as Record<string, unknown>);
				else errors.push('non-object JSON-LD block');
			}
		} catch (e) {
			errors.push(e instanceof Error ? e.message : 'unparseable JSON-LD');
		}
	}
	return { blocks, errors };
}
function ldTypes(blocks: Record<string, unknown>[]): string[] {
	return blocks.map((b) => String(b['@type'] ?? ''));
}
function hasOg(html: string, key: string): boolean {
	const value = metaContent(html, 'property', key);
	return typeof value === 'string' && value.trim().length > 0;
}

/* ---------------------------------------------------------------------------
   1 · Homepage hero counters and head
   --------------------------------------------------------------------------- */
console.log('\n  ── homepage ──\n');

const indexHtml = readFileSync(INDEX, 'utf8');
const expectedCounts: Record<string, string> = {
	'1': stats.people,
	'2': stats.positions,
	'3': stats.institutions,
	'4': stats.relationships,
	'5': stats.sources,
	'6': stats.events
};
const datasetCounts: Record<string, number> = {
	people: dataset.people.length,
	positions: dataset.positions.length,
	institutions: dataset.institutions.length,
	relationships: dataset.relationships.length,
	sources: dataset.sources.length,
	events: dataset.events.length
};
ok(
	'the build stats agree with the published dataset',
	Object.entries(datasetCounts).every(([key, n]) => Number(stats[key]) === n),
	Object.entries(datasetCounts)
		.filter(([key, n]) => Number(stats[key]) !== n)
		.map(([key, n]) => `${key}: stats ${stats[key]} vs dataset ${n}`)
		.join(', ')
);

const counterRe =
	/<div\s+class="(?:fact-v|tot-v)"[^>]*\bdata-count="(\d+)"[^>]*>([^<]*)<\/div>\s*<div\s+class="(?:fact-l|tot-k)"[^>]*\bdata-i18n="ledger\.([1-6])"[^>]*>/gi;
const counters = new Map<string, { count: string; text: string }>();
const duplicateCounters: string[] = [];
for (const m of indexHtml.matchAll(counterRe)) {
	const key = m[3];
	if (counters.has(key)) duplicateCounters.push(key);
	counters.set(key, { count: m[1], text: m[2].trim() });
}
ok('the homepage hero has all six ledger counters', counters.size === 6 && duplicateCounters.length === 0, `keys ${[...counters.keys()].join(', ')}`);

const zeroCounters: string[] = [];
const wrongCounters: string[] = [];
for (const [key, { count, text }] of counters) {
	if (Number(count) <= 0 || !/^\d+$/.test(text) || Number(text) <= 0) zeroCounters.push(`ledger.${key}=${text}`);
	else if (count !== text) wrongCounters.push(`ledger.${key}: data-count ${count} vs text ${text}`);
	else if (text !== expectedCounts[key]) wrongCounters.push(`ledger.${key}: ${text} vs stats ${expectedCounts[key]}`);
}
ok('the homepage hero counters are non-zero', zeroCounters.length === 0, zeroCounters.length ? zeroCounters.join(', ') : [...counters.values()].map((c) => c.text).join(', '));
ok('the homepage hero counters match both data-count and the build stats', wrongCounters.length === 0, wrongCounters.join(', '));

const strayZeroCounts = [...indexHtml.matchAll(/\bdata-count="0"[^>]*>0</g)];
ok('no counter in build/index.html is zero', strayZeroCounts.length === 0);

ok('the homepage has a title', titleOf(indexHtml).length > 0, titleOf(indexHtml));
ok('the homepage has a meta description', (metaContent(indexHtml, 'name', 'description') ?? '').length >= 50);
const indexCanonical = canonicalHrefs(indexHtml);
ok('the homepage has one canonical link to the apex root', indexCanonical.length === 1 && indexCanonical[0] === `${SITE}/`, indexCanonical.join(', '));
const indexOgOk =
	hasOg(indexHtml, 'og:title') &&
	hasOg(indexHtml, 'og:description') &&
	hasOg(indexHtml, 'og:type') &&
	hasOg(indexHtml, 'og:site_name') &&
	hasOg(indexHtml, 'og:image') &&
	metaContent(indexHtml, 'property', 'og:url') === `${SITE}/`;
ok('the homepage carries complete OpenGraph tags', indexOgOk, metaContent(indexHtml, 'property', 'og:url') ?? 'missing');
const indexOgDesc = metaContent(indexHtml, 'property', 'og:description') ?? '';
ok(
	'the homepage og:description states the current corpus counts',
	indexOgDesc.includes(`${stats.people} people`) && indexOgDesc.includes(`${stats.sources} sources`),
	indexOgDesc.slice(0, 100)
);
const indexLd = jsonLd(indexHtml);
ok('the homepage JSON-LD parses', indexLd.errors.length === 0, indexLd.errors.join('; '));
ok(
	'the homepage carries WebSite, Dataset and Organization JSON-LD',
	['WebSite', 'Dataset', 'Organization'].every((t) => ldTypes(indexLd.blocks).includes(t)),
	ldTypes(indexLd.blocks).join(', ')
);
const homepageWebsite = indexLd.blocks.find((b) => b['@type'] === 'WebSite');
const homepageDataset = indexLd.blocks.find((b) => b['@type'] === 'Dataset');
ok(
	'the homepage JSON-LD is anchored to the canonical site and graph',
	homepageWebsite?.url === `${SITE}/` &&
		typeof homepageDataset?.name === 'string' &&
		homepageDataset?.url === `${SITE}/data` &&
		typeof homepageDataset?.license === 'string' &&
		Array.isArray(homepageDataset?.distribution) &&
		(homepageDataset.distribution as unknown[]).length > 0
);

/* ---------------------------------------------------------------------------
   2 · A generated event permalink and an entity page
   --------------------------------------------------------------------------- */
console.log('\n  ── record pages ──\n');

const eventId = dataset.events.some((e) => e.id === 'ev-afdb-tunis-bizerte-railway-loan-2026-12-11')
	? 'ev-afdb-tunis-bizerte-railway-loan-2026-12-11'
	: dataset.events[0]?.id;
if (!eventId) bail('the dataset has no events to check');
const eventFile = join(BUILD, 'e', `${eventId}.html`);
ok('a generated event permalink exists', existsSync(eventFile), `/e/${eventId}`);
if (existsSync(eventFile)) {
	const html = readFileSync(eventFile, 'utf8');
	const url = `${SITE}/e/${eventId}`;
	const title = titleOf(html);
	ok('the event page has a title with the record name', title.includes('· Event · DeepTunisia') && title.length > 20, title);
	ok('the event page has a meta description', (metaContent(html, 'name', 'description') ?? '').length >= 50);
	const canon = canonicalHrefs(html);
	ok('the event page has one canonical link to its permalink', canon.length === 1 && canon[0] === url, canon.join(', '));
	ok(
		'the event page carries complete OpenGraph tags',
		hasOg(html, 'og:title') &&
			hasOg(html, 'og:description') &&
			hasOg(html, 'og:type') &&
			hasOg(html, 'og:site_name') &&
			hasOg(html, 'og:image') &&
			metaContent(html, 'property', 'og:url') === url
	);
	const ld = jsonLd(html);
	ok('the event page JSON-LD parses', ld.errors.length === 0, ld.errors.join('; '));
	const event = ld.blocks.find((b) => b['@type'] === 'Event');
	const crumb = ld.blocks.find((b) => b['@type'] === 'BreadcrumbList');
	const items = Array.isArray(crumb?.itemListElement) ? (crumb.itemListElement as Record<string, unknown>[]) : [];
	ok(
		'the event page carries Event JSON-LD backed by the record',
		event?.identifier === eventId && event?.url === url && typeof event?.name === 'string' && event.name.length > 0
	);
	ok(
		'the event page carries a three-level BreadcrumbList ending at the permalink',
		items.length === 3 && items[2]?.item === url && items[0]?.item === `${SITE}/`
	);
	ok('the event page is a static document with a heading', /<h1[\s>]/i.test(html) && !/<script[^>]*type="module"/i.test(html));
}

const institutionId = dataset.institutions.some((i) => i.id === 'presidency') ? 'presidency' : dataset.institutions[0]?.id;
if (institutionId) {
	const file = join(BUILD, 'e', `${institutionId}.html`);
	const html = existsSync(file) ? readFileSync(file, 'utf8') : '';
	const url = `${SITE}/e/${institutionId}`;
	const ld = jsonLd(html);
	ok(
		'an entity page is a static document with canonical, description and JSON-LD',
		existsSync(file) &&
			(metaContent(html, 'name', 'description') ?? '').length > 0 &&
			canonicalHrefs(html)[0] === url &&
			ld.errors.length === 0 &&
			ldTypes(ld.blocks).includes('Thing') &&
			ldTypes(ld.blocks).includes('BreadcrumbList'),
		`/e/${institutionId}`
	);
}

/* ---------------------------------------------------------------------------
   3 · Sitemap and robots
   --------------------------------------------------------------------------- */
console.log('\n  ── sitemap and robots ──\n');

const sitemap = readFileSync(SITEMAP, 'utf8');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
ok('the sitemap is a urlset with absolute site URLs', /^<\?xml\b/.test(sitemap) && /<\/urlset>\s*$/.test(sitemap) && locs.length > 0 && locs.every((loc) => loc.startsWith(`${SITE}/`)));
const duplicateLocs = locs.filter((loc, i) => locs.indexOf(loc) !== i);
ok('the sitemap has no duplicate URLs', duplicateLocs.length === 0, duplicateLocs.slice(0, 5).join(', '));
const sitemapPaths = new Set(locs.map((loc) => new URL(loc).pathname));

function builtFileFor(loc: string): string | null {
	const pathname = decodeURIComponent(new URL(loc).pathname);
	if (pathname === '/') return existsSync(join(BUILD, 'index.html')) ? join(BUILD, 'index.html') : null;
	if (/\.[a-z0-9]+$/i.test(pathname)) {
		const direct = join(BUILD, pathname.replace(/^\/+/, ''));
		return existsSync(direct) && statSync(direct).isFile() ? direct : null;
	}
	const bare = pathname.replace(/\/+$/, '');
	for (const candidate of [`${bare}.html`, `${bare}/index.html`]) {
		const file = join(BUILD, candidate.replace(/^\/+/, ''));
		if (existsSync(file)) return file;
	}
	return null;
}

const missingTargets = locs.filter((loc) => !builtFileFor(loc));
ok('every sitemap URL resolves to a built file', missingTargets.length === 0, missingTargets.slice(0, 5).join(', '));

const forbiddenPaths = ['/agora', '/share/', '/world/', '/research/police/withdraw', '/research/democracy/withdraw', '/research/citizen-budget/participate'];
const forbiddenPresent = forbiddenPaths.filter((p) =>
	p.endsWith('/') ? [...sitemapPaths].some((path) => path.startsWith(p)) : sitemapPaths.has(p)
);
ok('the deliberate noindex routes are out of the sitemap', forbiddenPresent.length === 0, forbiddenPresent.join(', '));

const requiredPaths = [
	'/',
	'/research',
	'/research/police',
	'/research/citizen-budget',
	'/research/democracy',
	'/media',
	'/media/bot-farm',
	'/media/bot-farm/article',
	'/media/chemical-century',
	'/media/chemical-century/article',
	'/media/the-fiscal-machine',
	'/deeptunisia-release-paper-v1.0.0.pdf',
	'/deeptunisia-release-paper-v1.0.pdf',
	'/media/the-fiscal-machine/PAPER_EN.pdf',
	'/media/the-fiscal-machine/PAPER_FR.pdf',
	'/media/the-fiscal-machine/PAPER_AR.pdf',
	'/data',
	'/methodology',
	'/about',
	'/guide',
	'/evidence',
	'/events',
	'/chronicle',
	'/introduction'
];
const missingRequired = requiredPaths.filter((path) => !sitemapPaths.has(path));
ok('the sitemap exposes the homepage, research, media, key pages and papers', missingRequired.length === 0, missingRequired.join(', '));

const eventPaths = dataset.events.map((e) => `/e/${e.id}`);
const institutionPaths = dataset.institutions.map((i) => `/e/${i.id}`);
const missingEvents = eventPaths.filter((p) => !sitemapPaths.has(p));
const missingInstitutions = institutionPaths.filter((p) => !sitemapPaths.has(p));
ok('the sitemap lists every event page', missingEvents.length === 0, `${eventPaths.length - missingEvents.length}/${eventPaths.length}`);
ok('the sitemap lists every institution page', missingInstitutions.length === 0, `${institutionPaths.length - missingInstitutions.length}/${institutionPaths.length}`);
if (!INDEXING.person) {
	const personInSitemap = dataset.people.filter((p) => sitemapPaths.has(`/e/${p.id}`));
	ok('the sitemap keeps the noindex person pages out', personInSitemap.length === 0, `${personInSitemap.length} leaked`);
}

const headProblems: string[] = [];
const noindexInSitemap: string[] = [];
let htmlChecked = 0;
for (const loc of locs) {
	const file = builtFileFor(loc);
	if (!file || !file.endsWith('.html')) continue;
	htmlChecked++;
	const html = readFileSync(file, 'utf8');
	const canonical = canonicalHrefs(html);
	const problems: string[] = [];
	if (titleOf(html).length === 0) problems.push('title');
	if ((metaContent(html, 'name', 'description') ?? '').length === 0) problems.push('description');
	if (canonical.length !== 1) problems.push(`canonical count ${canonical.length}`);
	else if (canonical[0] !== loc.replace(/\/$/, '') && !(loc === `${SITE}/` && canonical[0] === `${SITE}/`)) problems.push(`canonical ${canonical[0]} != ${loc}`);
	if (!hasOg(html, 'og:title')) problems.push('og:title');
	if (!hasOg(html, 'og:description')) problems.push('og:description');
	if (!hasOg(html, 'og:type')) problems.push('og:type');
	if (!hasOg(html, 'og:site_name')) problems.push('og:site_name');
	if (!hasOg(html, 'og:image')) problems.push('og:image');
	if (metaContent(html, 'property', 'og:url') !== canonical[0]) problems.push('og:url != canonical');
	if (jsonLd(html).errors.length) problems.push('invalid JSON-LD');
	if (hasNoindex(html)) noindexInSitemap.push(new URL(loc).pathname);
	if (problems.length) headProblems.push(`${new URL(loc).pathname}: ${problems.join(', ')}`);
}
ok('every sitemap HTML page carries title, description, canonical, OpenGraph and valid JSON-LD', headProblems.length === 0, headProblems.slice(0, 5).join(' | '));
ok('no noindex page is listed in the sitemap', noindexInSitemap.length === 0, noindexInSitemap.slice(0, 5).join(', '));
ok('the sitemap head check covered the whole HTML surface', htmlChecked >= 30 + dataset.events.length + dataset.institutions.length, `${htmlChecked} pages`);

const robots = readFileSync(ROBOTS, 'utf8');
const robotsLines = robots.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const disallows = robotsLines.filter((l) => /^Disallow:\s*/i.test(l)).map((l) => l.replace(/^Disallow:\s*/i, ''));
ok('robots.txt allows the site root', robotsLines.some((l) => /^User-agent:\s*\*/i.test(l)) && robotsLines.some((l) => /^Allow:\s*\/\s*$/i.test(l)));
ok('robots.txt disallows no public page class', disallows.every((d) => d !== '/' && !['/e', '/research', '/media', '/data'].some((p) => d === p || d === `${p}/`)), disallows.join(', '));
ok('robots.txt points at the sitemap', robotsLines.some((l) => l === `Sitemap: ${SITE}/sitemap.xml`));

console.log(`\n  ${checks - failures}/${checks} crawlability checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
if (failures) process.exit(1);
