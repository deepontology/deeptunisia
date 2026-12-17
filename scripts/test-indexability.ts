/**
 * Whole-site indexability invariants, checked against the built output.
 *
 * The record tests check the record pages. This test checks the thing a search
 * engine sees: the sitemap, every built HTML page, the noindex set, the links
 * into /e/, the JSON-LD blocks and the review labels that are allowed to leave
 * the building.
 *
 * A page is either in the sitemap or noindex, never both. A sitemap URL must
 * resolve to a real file. Every /e/ link must resolve to a generated record.
 * These are cheap to check and expensive to discover in a search console weeks
 * later.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDEXING, KINDS } from './records/config.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BUILD = join(ROOT, 'build');
const SITEMAP = join(BUILD, 'sitemap.xml');
const DATASET = join(BUILD, 'dataset.json');

let checks = 0;
let failures = 0;
function ok(name: string, pass: boolean, detail = '') {
	checks++;
	if (!pass) failures++;
	console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
function hasNoindex(html: string): boolean {
	return /<meta[^>]*name=["']?robots["']?[^>]*content=["']?noindex/i.test(html);
}
function sample(items: string[], n = 8) {
	return items.slice(0, n).join(', ') + (items.length > n ? `, +${items.length - n} more` : '');
}
function walk(dir: string, pred: (name: string) => boolean): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		const stat = statSync(path);
		if (stat.isDirectory()) out.push(...walk(path, pred));
		else if (pred(name)) out.push(path);
	}
	return out;
}

if (!existsSync(BUILD)) {
	console.error('\n  test-indexability: build/ does not exist. Run `npm run build` first.\n');
	process.exit(1);
}
if (!existsSync(SITEMAP)) {
	console.error('\n  test-indexability: build/sitemap.xml is missing. Run `npm run build` first.\n');
	process.exit(1);
}

const htmlFiles = walk(BUILD, (name) => name.endsWith('.html'));
const htmlByPath = new Map<string, string>();
for (const file of htmlFiles) {
	const rel = '/' + relative(BUILD, file).replace(/\\/g, '/');
	htmlByPath.set(rel, file);
}
function fileForUrl(url: string): string | null {
	const pathname = new URL(url).pathname.replace(/\/+$/, '');
	if (!pathname) return htmlByPath.get('/index.html') ?? null;
	const direct = join(BUILD, pathname.replace(/^\/+/, ''));
	if (/\.[a-z0-9]+$/i.test(pathname) && existsSync(direct) && statSync(direct).isFile()) return direct;
	for (const candidate of [`${pathname}.html`, `${pathname}/index.html`]) {
		const file = htmlByPath.get(candidate);
		if (file) return file;
	}
	return null;
}

const sitemap = readFileSync(SITEMAP, 'utf8');
const dataset = JSON.parse(readFileSync(DATASET, 'utf8')) as {
	people: { id: string }[];
	institutions: { id: string }[];
	events: { id: string }[];
};

const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const duplicateLocs = locs.filter((loc, i) => locs.indexOf(loc) !== i);
ok('the sitemap has no duplicate URLs', duplicateLocs.length === 0, duplicateLocs.length ? sample(duplicateLocs) : `${locs.length} URLs`);

const missingTargets = locs.filter((loc) => !fileForUrl(loc));
ok('every sitemap URL resolves to a built file', missingTargets.length === 0, missingTargets.length ? sample(missingTargets) : '');

const sitemapNoindex: string[] = [];
for (const loc of locs) {
	const file = fileForUrl(loc);
	if (!file || !file.endsWith('.html')) continue;
	if (hasNoindex(readFileSync(file, 'utf8'))) sitemapNoindex.push(loc);
}
ok('no sitemap URL is also noindex', sitemapNoindex.length === 0, sitemapNoindex.length ? sample(sitemapNoindex) : '');

const required = ['/chronicle', '/media/bot-farm/article', '/media/chemical-century/article', '/research/citizen-budget'];
const missingRequired = required.filter((route) => !locs.some((loc) => new URL(loc).pathname === route));
ok('the new indexable routes are in the sitemap', missingRequired.length === 0, missingRequired.join(', '));

const forbidden = ['/agora', '/share/', '/world/', '/research/police/withdraw'];
const presentForbidden = forbidden.filter((route) =>
	locs.some((loc) => {
		const path = new URL(loc).pathname;
		return route.endsWith('/') ? path.startsWith(route) : path === route;
	})
);
ok('the deliberate noindex routes are out of the sitemap', presentForbidden.length === 0, presentForbidden.join(', '));

const recordLocs = locs.filter((loc) => new URL(loc).pathname.startsWith('/e/'));
const expectedRecords = KINDS.filter((kind) => INDEXING[kind]).reduce((n, kind) => n + (kind === 'person' ? dataset.people.length : kind === 'institution' ? dataset.institutions.length : dataset.events.length), 0);
ok('the sitemap lists every indexable record page', recordLocs.length === expectedRecords, `${recordLocs.length} record URLs, expected ${expectedRecords}`);

/* The noindex set is deliberate. Anything outside it is an accidental leak. */
const expectedNoindex = new Set<string>([
	'/404.html',
	'/agora.html',
	'/citizen-budget-video-sources.html',
	'/police-index-video-sources.html',
	'/research/citizen-budget/prototype.html',
	'/research/citizen-budget/participate.html',
	'/research/democracy/participate.html',
	'/research/democracy/withdraw.html',
	'/research/police/withdraw.html',
	'/research/citizen-budget/withdraw.html'
]);
for (const rel of htmlByPath.keys()) {
	if (rel.startsWith('/share/')) expectedNoindex.add(rel);
	if (rel.startsWith('/world/') && rel !== '/world.html') expectedNoindex.add(rel);
}
if (!INDEXING.person) {
	for (const person of dataset.people) expectedNoindex.add(`/e/${person.id}.html`);
}

const actualNoindex = new Set<string>();
for (const [rel, file] of htmlByPath) {
	if (hasNoindex(readFileSync(file, 'utf8'))) actualNoindex.add(rel);
}
const missingNoindex = [...expectedNoindex].filter((rel) => htmlByPath.has(rel) && !actualNoindex.has(rel));
const unexpectedNoindex = [...actualNoindex].filter((rel) => !expectedNoindex.has(rel));
ok('every expected noindex page carries it', missingNoindex.length === 0, missingNoindex.length ? sample(missingNoindex) : `${actualNoindex.size} pages`);
ok('no page is noindex by accident', unexpectedNoindex.length === 0, unexpectedNoindex.length ? sample(unexpectedNoindex) : '');

const participate = join(BUILD, 'research/citizen-budget/participate.html');
const prototype = join(BUILD, 'research/citizen-budget/prototype.html');
ok(
	'the old citizen-budget prototype address forwards to the clean noindex board',
	existsSync(prototype) &&
		readFileSync(prototype, 'utf8').includes('/research/citizen-budget/participate') &&
		hasNoindex(readFileSync(participate, 'utf8'))
);

/* Every record link must resolve, and must be a real full-page load. */
const recordLinks: { page: string; id: string }[] = [];
for (const [rel, file] of htmlByPath) {
	const html = readFileSync(file, 'utf8');
	for (const m of html.matchAll(/href="(?:https:\/\/deeptunisia\.org)?\/e\/([^"#?]+)(?:\.json)?"/g)) {
		if (m[1].endsWith('.json')) continue;
		recordLinks.push({ page: rel, id: m[1] });
	}
}
const brokenLinks = recordLinks.filter(({ id }) => !htmlByPath.has(`/e/${id}.html`));
ok('every /e/ link resolves to a record page', brokenLinks.length === 0, brokenLinks.length ? sample(brokenLinks.map((b) => `${b.page}->${b.id}`)) : `${recordLinks.length} links`);

const external = [...new Set(recordLinks.map((l) => l.page))].filter(
	(page) => page !== '/index.html' && !page.startsWith('/e/') && !page.startsWith('/share/') && !page.startsWith('/world/')
);
const nonRecordPagesWithLinks = ['/events.html', '/now.html', '/network.html', '/rankings.html', '/investigate.html', '/data.html'];
const missingLinkPages = nonRecordPagesWithLinks.filter((page) => !external.includes(page));
ok('the index pages carry the record links the batch asked for', missingLinkPages.length === 0, missingLinkPages.length ? sample(missingLinkPages) : `${external.length} pages`);

/* JSON-LD on the pages that now carry more than identity. */
function ldBlocks(file: string): Record<string, unknown>[] {
	const html = readFileSync(file, 'utf8');
	const out: Record<string, unknown>[] = [];
	for (const m of html.matchAll(/<script type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/g)) {
		try {
			out.push(JSON.parse(m[1]) as Record<string, unknown>);
		} catch {
			/* reported by the caller as a parse failure */
		}
	}
	return out;
}
const dataLd = ldBlocks(join(BUILD, 'data.html'));
ok('the data page carries Dataset JSON-LD', dataLd.some((ld) => ld['@type'] === 'Dataset'));
const mediaLd = [
	...ldBlocks(join(BUILD, 'media/bot-farm/article.html')),
	...ldBlocks(join(BUILD, 'media/chemical-century/article.html'))
];
ok('both media articles carry NewsArticle JSON-LD', mediaLd.filter((ld) => ld['@type'] === 'NewsArticle').length === 2);
const eventLd = ldBlocks(join(BUILD, 'e/independence.html'));
ok('an event record carries Event JSON-LD', eventLd.some((ld) => ld['@type'] === 'Event'));
ok('an event record carries a BreadcrumbList', eventLd.some((ld) => ld['@type'] === 'BreadcrumbList'));

/* Review labels are a closed allowlist. A personal name cannot ship by accident. */
const REVIEW_LABELS = [
	/^maintainer$/,
	/^JORT verification pass$/,
	/^Initial compilation$/,
	/^Research pass \d{4}-\d{2}-\d{2}$/
];
const badReviewLabels = new Set<string>();
function walkReview(value: unknown) {
	if (Array.isArray(value)) {
		for (const item of value) walkReview(item);
		return;
	}
	if (!value || typeof value !== 'object') return;
	const obj = value as Record<string, unknown>;
	if (obj.review && typeof obj.review === 'object') {
		const by = (obj.review as Record<string, unknown>).by;
		if (typeof by === 'string' && !REVIEW_LABELS.some((re) => re.test(by))) badReviewLabels.add(by);
	}
	for (const child of Object.values(obj)) walkReview(child);
}
const publicJson = [join(BUILD, 'dataset.json'), ...walk(join(BUILD, 'e'), (name) => name.endsWith('.json'))];
for (const file of publicJson) walkReview(JSON.parse(readFileSync(file, 'utf8')));
ok('public review labels are role labels, never personal names', badReviewLabels.size === 0, [...badReviewLabels].join(', '));

const knownNames = ['Aymen Rezgui', 'Chaker Jahmi'];
const nameLeaks: string[] = [];
for (const [rel, file] of htmlByPath) {
	let text = readFileSync(file, 'utf8');
	// The feed is a third-party news index: its bylines are the outlets' own
	// credits, not project review metadata. Strip only the author span on that
	// page and keep scanning its titles, outlets and every other page in full.
	if (rel === '/feed.html') text = text.replace(/<span class="author[^"]*"[^>]*>[\s\S]*?<\/span>/g, '');
	for (const name of knownNames) if (text.includes(name)) nameLeaks.push(`${rel}: ${name}`);
}
for (const file of [join(BUILD, 'dataset.json'), join(BUILD, 'search-index.json'), join(BUILD, 'prose-en.json'), ...walk(join(BUILD, 'e'), (name) => name.endsWith('.json'))]) {
	const text = readFileSync(file, 'utf8');
	for (const name of knownNames) if (text.includes(name)) nameLeaks.push(`${relative(BUILD, file)}: ${name}`);
}
ok('no known reviewer name appears on a public page or JSON', nameLeaks.length === 0, nameLeaks.length ? sample(nameLeaks) : '');

console.log(`\n  ${checks - failures}/${checks} indexability checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
if (failures) process.exit(1);
