/**
 * Browser smoke test.
 *
 * SSR returning 200 proves nothing about whether the app actually runs: a
 * hydration crash produces a perfectly valid HTML response and a blank screen.
 * This drives a real browser, fails on ANY console error or uncaught exception,
 * and asserts that each view rendered the elements it is supposed to.
 *
 *   npx tsx scripts/smoke.ts [baseUrl]
 *
 * Screenshots land in .smoke/ for eyeballing light and dark.
 */
import { chromium, type ConsoleMessage, type Page } from 'playwright';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveClientMode } from '../src/lib/agora-gate.ts';
import { TOUR_KEY, TOUR_VERSION } from '../src/lib/shell/tour-version.ts';
import { translate } from '../src/lib/i18n.ts';
import { hasDoubleEncoding } from './encoding-guard.ts';
import { ARABIC_TITLE_EXCEPTION, arabicTitleExceptionActive } from './prose-exceptions.ts';

/**
 * A returning reader has already seen the current tour. Seeding the seen-flag
 * must use the same version the app compares against: while it wrote `1` after
 * the v2 bump, every page loaded behind the tour overlay, and the Escape that
 * dismissed it also cleared a flow pin placed by a deep link.
 */
const TOUR_SEEN_INIT = `(() => { try { localStorage.setItem(${JSON.stringify(TOUR_KEY)}, ${JSON.stringify(
	String(TOUR_VERSION)
)}); } catch {} })()`;

/*
 * Which mode the dev server was started with. `npm start` defaults both halves
 * to `beta`; the environment overrides it. The smoke process reads the same
 * variables the dev server was given, so a closed dev server is checked as
 * closed rather than failing against a banner it expected to be open.
 */
const AGORA_OPEN =
	resolveClientMode(process.env.VITE_COMMUNITY_MODE ?? process.env.COMMUNITY_MODE ?? 'beta') === 'beta';

const BASE = process.argv[2] ?? 'http://localhost:5173';
/*
 * Partial runs: `npx tsx scripts/smoke.ts <base> <filter>` runs only the
 * sections whose header contains the filter (e.g. `lane`, `connections`).
 * Empty filter runs everything, exactly as before.
 */
const FILTER = (process.argv[3] ?? '').toLowerCase();
function runSection(header: string): boolean {
	return FILTER === '' || header.toLowerCase().includes(FILTER);
}
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', '.smoke');

/**
 * The emitted dataset stats — the same build output the /data coverage section
 * renders. Written by `npm run data`; reading the expected numbers from here
 * (rather than typing 3 and 8 into the assertion) is what makes a hand-typed
 * number in the page fail while every other gate stays green. The readFileSync
 * pattern is the one test-paper.ts uses for the same file.
 */
const STATS: Record<string, string> = JSON.parse(
	readFileSync(join(HERE, '..', 'src', 'generated', 'stats.json'), 'utf8')
);

/**
 * The world view is allowed to ship without a fetched measurement snapshot.  The
 * smoke test reads the emitted bundle only to decide which optional measurement
 * witness is meaningful; it never turns a fetched number into a UI expectation.
 * In particular, a flow edge is only required when this snapshot has a current
 * flow whose other end is a graph institution.
 */
const WORLD_SNAPSHOT = JSON.parse(
	readFileSync(join(HERE, '..', 'src', 'generated', 'world.json'), 'utf8')
) as {
	flows: {
		years: number[];
		partners: Record<string, { out: (number | null)[]; in: (number | null)[] }>;
	} | null;
	debt: {
		years: number[];
		creditors: Record<string, { stock: (number | null)[] }>;
		bodies: Record<string, { stock: (number | null)[] }>;
	} | null;
};
const GRAPH_SNAPSHOT = JSON.parse(
	readFileSync(join(HERE, '..', 'src', 'generated', 'dataset.json'), 'utf8')
) as { meta: { cutoff: number }; institutions: { id: string; iso2?: string }[] };

/*
 * The application opens on the cutoff date (its most current instant), and the
 * Network mints measurement tie ids under that clock year — so a flow link
 * that pins on arrival names the cutoff year, whatever snapshot year the
 * numbers themselves come from.
 */
const NETWORK_DEFAULT_YEAR = new Date(GRAPH_SNAPSHOT.meta.cutoff).getUTCFullYear();

function snapshotSlot(years: number[], year: number): number {
	let slot = -1;
	for (let i = 0; i < years.length; i++) {
		if (years[i] <= year) slot = i;
		else break;
	}
	return slot;
}

/**
 * Return graph-backed flow endpoints the Network is supposed to synthesise at
 * its default date.  This mirrors the view's top-20 cut, but deliberately does
 * not assert a particular country or value: either snapshot may be absent or
 * revised, and a graph may know none of the snapshot's current partners.
 */
function graphBackedFlowEndpoints(year: number): string[] {
	const graphByIso = new Map(
		GRAPH_SNAPSHOT.institutions
			.map((i) => [i.iso2, i.id] as const)
			.filter(([iso, id]) => Boolean(iso && id))
	);
	const ids = new Set<string>();
	const flows = WORLD_SNAPSHOT.flows;
	if (flows) {
		const i = snapshotSlot(flows.years, year);
		if (i >= 0) {
			const trade = Object.entries(flows.partners)
				.map(([iso2, row]) => ({
					iso2,
					total: (row.out[i] ?? 0) + (row.in[i] ?? 0)
				}))
				.filter((row) => row.total > 0)
				.sort((a, b) => b.total - a.total)
				.slice(0, 20);
			for (const row of trade) {
				const id = graphByIso.get(row.iso2);
				if (id) ids.add(id);
			}
		}
	}

	const debt = WORLD_SNAPSHOT.debt;
	if (debt) {
		const i = snapshotSlot(debt.years, year);
		if (i >= 0) {
			const creditors = Object.entries(debt.creditors)
				.map(([iso2, row]) => ({ iso2, stock: row.stock[i] }))
				.filter((row) => row.stock !== null)
				.sort((a, b) => (b.stock ?? 0) - (a.stock ?? 0))
				.slice(0, 20);
			for (const row of creditors) {
				const id = graphByIso.get(row.iso2);
				if (id) ids.add(id);
			}
			// Seated bodies are addressed by their institution id, not by the
			// country hosting their seat.  They are equally valid flow endpoints.
			const bodies = Object.entries(debt.bodies)
				.map(([id, row]) => ({ id, stock: row.stock[i] }))
				.filter((row) => row.stock !== null)
				.sort((a, b) => (b.stock ?? 0) - (a.stock ?? 0))
				.slice(0, 20);
			for (const row of bodies) {
				if (GRAPH_SNAPSHOT.institutions.some((inst) => inst.id === row.id)) ids.add(row.id);
			}
		}
	}
	return [...ids];
}

interface Check {
	path: string;
	name: string;
	/**
	 * Index of the Atlas plate tab to open before asserting (01 eras, 02
	 * survival, 03 crossings, 04 turnover, in tab order). The Atlas shows one
	 * plate at a time now, so a plate's rows exist only once its tab is open.
	 */
	plate?: number;
	/** CSS selectors that must be present, with a minimum count. */
	expect: [selector: string, min: number][];
	/**
	 * Box-level paint floor: [selector, minWidth, minHeight, minCount].
	 * Existence is not paint: the survival matrix spent months at 0x1px
	 * while every computed colour was perfectly correct, because a Tooltip
	 * wrapper had swallowed the grid slot. Count-based checks cannot see
	 * that class of bug; this one fails if ANY rendered element matching
	 * the selector is smaller than the floor.
	 */
	paint?: [selector: string, minW: number, minH: number, minCount: number][];
}

const CHECKS: Check[] = [
	{
		// The atlas's home. NOT '/' — the root belongs to the landing page in
		// production, and the dev-only redirect that used to answer '/' for the
		// app made this check a lie about what a reader on the deployed site sees.
		path: '/chronicle',
		name: 'chronicle',
		expect: [
			['.menubar', 1],
			// Tier one and tier two of the navigation. Four bubbles exactly: a new
			// section here is a decision to be made deliberately, not a thing that
			// should slip in.
			['.bubbles a', 4],
			['.subnav', 1],
			['.subnav .strip a', 6],
			['.dock', 1],
			// The Chronicle draws and scrubs its own time axis, so the dock drops
			// its track here; the track is pinned on /network instead.
			['.dock.no-track', 1],
			['.axis-scrub', 1],
			['.chronicle svg', 1],
			['.bar', 20]
		],
		paint: [
			// Floor is NON-ZERO, not 'readable': a 5-month tenure is genuinely
			// ~2px wide at 4px/year, and zoom is the answer to reading it. What
			// this catches is the 0-height bar - a tenure that does not exist.
			['.bar', 1, 1, 20]
		]
	},
	{
		path: '/network',
		name: 'network',
		expect: [
			['.dock', 1],
			['.track .playhead', 1],
			['.era-band', 7],
			// Lane headers are pinned HTML over the canvas. People in post are seats
			// inside their institution's box (src/lib/network/scene.ts), each a named
			// button: asserting on .seat is what catches the map rendering boxes with
			// nobody in them. 20 is far under the ~150 seated on the default date
			// and still catches the view rendering nothing.
			['.vlane', 4],
			['.seat', 20],
			['.node', 20],
			// Ties are lines; holding office is not, so this counts claims only.
			['.edge', 10],
			// Every reachable edge needs its fat invisible twin, or connections are
			// untappable on a phone.
			['.hit', 10],
			['.viewnav button', 3]
		],
		paint: [['.node', 3, 3, 20]]
	},
	{
		path: '/world',
		name: 'world',
		expect: [
			['.worldpage', 1],
			['.totals', 1],
			['.toolbar', 1],
			['.world', 1]
		]
	},
	{
		path: '/world?view=parliament',
		name: 'world-parliament',
		expect: [
			['.parliament', 1],
			// The chamber renders as the 3D room where WebGL exists, and as
			// the flat hemicycle where it does not — the designed fallback
			// for old phones and privacy modes. Either path must actually
			// draw seats: a canvas, or the flat seats themselves.
			['.chamber canvas, .flat .seat', 1],
			['.terms', 1]
		]
	},
	{
		path: '/world?view=government',
		name: 'world-government',
		expect: [
			['.government', 1],
			['.slot', 3],
			// Every post carries the basis of the claim that fills it, and the key
			// names the vocabulary. Without this, a reported or unsubstantiated
			// holder draws exactly like a documented one.
			['.slot[data-basis]', 1],
			['.basis-key', 1]
		]
	},
	{
		path: '/world/france',
		name: 'world-dossier',
		expect: [
			['.dossier', 1],
			['.dossier .hero', 1],
			['.dossier .metrics', 1],
			['.dossier .section', 3]
		]
	},
	{
		// Plate 01 (eras) is the default-open plate; the other three plates
		// assert below on their own visits, tab opened first.
		path: '/atlas',
		name: 'atlas',
		expect: [
			['.dock', 1],
			['.plate-tabs button', 4],
			['figure svg', 7]
		]
	},
	{
		path: '/atlas',
		name: 'atlas-survival',
		plate: 1,
		expect: [['.m-row', 10]],
		paint: [
			// The survival matrix's held cells collapsed to 0x1px for months
			// (Tooltip wrapper swallowed the grid slot). This floor is its tombstone.
			['.m-cell.held', 20, 8, 30]
		]
	},
	{
		path: '/atlas',
		name: 'atlas-crossings',
		plate: 2,
		expect: [['table.cross', 1]]
	},
	{
		path: '/rankings',
		name: 'rankings',
		expect: [
			['.dock', 1],
			['tbody tr', 5],
			['.lcard', 5]
		]
	},
	{
		path: '/investigate',
		name: 'investigate',
		expect: [
			['.dock', 1],
			['.presets button', 4],
			['.modes button', 3]
		]
	},
	{
		path: '/map',
		name: 'map',
		expect: [
			// The governorate map is the world view at country scale now. This route
			// stays for old links and forwards into it, so the landing is the world
			// toolbar and stage, not a separate map shell.
			['.worldpage', 1],
			['.toolbar', 1],
			['.stage', 1]
		]
	},
	// The three currency tiers must all render. Merging them would be the page's one
	// serious failure mode — it would present unverified security posts as confirmed —
	// so assert the tier headers exist rather than only counting rows.
	{ path: '/now', name: 'now', expect: [['.holders li', 20], ['.holders', 3], ['.silent li', 5]] },
	// The disclaimer is load-bearing, not decoration: it is the difference between a
	// link to somebody else's headline and a claim this project stands behind. Assert
	// it renders, alongside the items and the entity links.
	{ path: '/feed', name: 'feed', expect: [['.items li', 20], ['.notice', 1], ['.ent', 3]] },
	{ path: '/evidence', name: 'evidence', expect: [['.tabs button', 5], ['.hyp', 6], ['.bb', 4]] },
	// Turnover rows are derived, so the count moves with the data; 8 is well under the
	// 18 offices that currently qualify and still catches the panel silently emptying.
	// Plate 04: the tab opens first, as on the survival and crossings entries.
	{ path: '/atlas', name: 'atlas-turnover', plate: 3, expect: [['.turn li', 8], ['.t-notch', 8]] },
	{ path: '/methodology', name: 'method', expect: [['.base', 4], ['table.weights tr', 20]] },
	{
		path: '/about',
		name: 'about',
		expect: [
			['.status .stat', 6],
			['table.funders', 1],
			['table.review tbody tr', 5],
			// The coverage audit: one row per president. It is the page's least
			// flattering table, which is exactly why it should fail loudly if dropped.
			['table.coverage tbody tr', 6]
		]
	},
	// Generated from version control, so the row count is whatever the history holds.
	// Asserting >=1 entry catches the real failure — git unreachable at build time,
	// which silently empties the page — without pinning the test to a commit count.
	{
		path: '/corrections',
		name: 'corrections',
		expect: [['.entries .entry', 1], ['.filters button', 4]]
	},
	{ path: '/data', name: 'data', expect: [['.dl', 4], ['table.schema tr', 6]] },
	/*
	 * Agora is gated by the AGORA_OPEN flag in $lib/agora-gate.ts. Closed (the
	 * default): the page is a coming-soon banner, rendered statically, and the
	 * community API is deliberately not called — a reader is never asked to reach
	 * a service that is not accepting them. Open: the live client renders, whose
	 * data comes from /api answered by the community worker — which may not be
	 * running in CI, so only the privacy notice (present before anyone can type)
	 * is asserted. Either way the section shell must mount.
	 */
	{
		path: '/agora',
		name: 'agora',
		expect: AGORA_OPEN
			? [
					['.agora', 1],
					['.privacy', 1],
					['.privacy p', 4]
				]
			: [
					['.agora', 1],
					['.soon', 1]
				]
	},
	/*
	 * The guide (W1) — the orientation page. Two of its parts are rendered live
	 * from the same sources the rest of the interface reads, so drift there is a
	 * real drift: the four-basis legend comes from BASIS_ORDER and the views
	 * table from src/lib/views.ts (the exact list the caption line answers).
	 * The row counts are structural — 15 views, 4 bases — and the help entry is
	 * the door from every view into this page, so it must actually point at it.
	 */
	{
		path: '/guide',
		name: 'guide',
		expect: [
			['.archive-head .archive-title', 1],
			// World and map are one view now, so the list is one row shorter.
			['table.views tbody tr', 15],
			['.bases .base', 4],
			['a.help', 1],
			['a.help[href="/guide"]', 1]
		]
	},

	/*
	 * Media surface — investigative reading.
	 * Three routes share one shell: the index, the gateway, and the article.
	 * Each must render its chrome in both themes and on phone, and in three
	 * locales (via LOCALE_ROUTES). The article's evidence markers and entity
	 * mentions are the instrument's prose-level claims: they must carry the
	 * accessibility contract (aria-expanded/controls, aria-label) and the
	 * ledger must be a real table, not a styled div.
	 */
	{
		path: '/media',
		name: 'media-index',
		expect: [
			['.page', 1],
			['.page-head h1', 1],
			['.card', 1]
		]
	},
	{
		path: '/media/chemical-century',
		name: 'media-gateway',
		expect: [
			['.page', 1],
			['.page-head h1', 1],
			['.primary-cta', 1],
			['.evidence-profile', 1],
			['.views-grid', 1]
		]
	},
	{
		path: '/media/chemical-century/article',
		name: 'media-article',
		expect: [
			['.article-layout', 1],
			['.article-col', 1],
			['.narrative', 1],
			['.sidebar', 1],
			['.ledger', 1],
			['.ledger table', 1],
			['.ledger th[scope]', 2],
			['button.indicator', 1],
			['button.mention', 1]
		]
	}
];

/** Noise we accept: browser-level requests we do not control. */
function isIgnorable(text: string) {
	/*
	 * The 3D chamber falls back to software WebGL in a headless browser, and the
	 * driver says so on the console. Those lines describe the test machine, not
	 * the page: a real GPU does not emit them, and silencing them here would be
	 * wrong for any other warning. Scoped to the three messages Chromium emits
	 * for this fallback.
	 *
	 * Where the headless browser cannot create a WebGL context at all, THREE
	 * logs the failure and the chamber takes its designed flat fallback (the
	 * same path as old phones and privacy modes, asserted via the flat seats
	 * in the theme matrix). Scoped to that one renderer-creation failure:
	 * every other THREE error still fails the run.
	 */
	if (
		text.includes('Automatic fallback to software WebGL') ||
		text.includes('GPU stall due to ReadPixels') ||
		text.includes('GroupMarkerNotSet') ||
		text.includes('THREE.WebGLRenderer: A WebGL context could not be created')
	) {
		return true;
	}
	/*
	 * Two lines that only the dev server writes. Record pages (/e/<id>) are written
	 * into build/ after the build, so the dev server has no such route and says so
	 * when a reading page forwards a link to one; and it warns that its next
	 * hot-reload will reload the page. A built site has neither.
	 */
	if (text.includes('Not found: /e/') || text.includes('The next HMR update will cause the page to reload')) {
		return true;
	}
	return text.includes('favicon') || text.includes('Download the React DevTools');
}

/**
 * Every request the page makes must stay on this origin.
 *
 * This site loaded webfonts from fonts.googleapis.com and fonts.gstatic.com until
 * July 2026, which told Google every reader's IP, User-Agent and — through the
 * Referer header — which page they were reading. Opening a named official's entry
 * disclosed that you had opened it. The fonts are now served from static/fonts/.
 *
 * This assertion, not anybody's memory, is what stops that coming back — and it
 * generalises: no analytics, no CDN, no icon service, no map tiles, ever. Both
 * Google hosts used to sit in isIgnorable() above, which is precisely how a leak
 * hides in a green test suite.
 *
 * data: and blob: URLs are inlined by definition and reach nobody.
 */
function isCrossOrigin(url: string) {
	if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return false;
	try {
		return new URL(url).origin !== new URL(BASE).origin;
	} catch {
		return false;
	}
}

/**
 * Wait for the app to actually be interactive, rather than for a guessed duration.
 *
 * The boot screen covers the shell on first visit and every context here is a fresh
 * session, so it runs every time. Tests used a flat 2600ms, which was always a race:
 * it was quietly marginal, and the first startup work that pushed past it turned a
 * scrub test into a pointerdown delivered to `div.boot`. Waiting for the overlay to
 * detach is both correct and faster than the fixed sleep it replaces.
 */
async function settle(page: Page) {
	await page.waitForSelector('.boot', { state: 'detached', timeout: 15_000 }).catch(() => {});
	// A smoke run is a returning reader, not a first visit: dismiss the guided
	// tour the way a real returning session already has. Escape both closes it
	// and writes the seen-flag, which is the exact state this context should
	// have had — the tour's click-catcher swallows every interaction by design.
	if (await page.locator('.catch').count()) {
		await page.keyboard.press('Escape');
		await page.waitForTimeout(250);
	}
	// One frame for the view underneath to lay out after the overlay goes.
	await page.waitForTimeout(250);
}

/*
 * The search index is fetched and built the first time the palette opens; on a
 * slow machine that outlasts a fixed pause. Wait for the palette to leave its
 * loading state before reading results or clicking one.
 */
async function paletteReady(page: Page) {
	await page
		.waitForFunction(
			() => {
				const items = Array.from(document.querySelectorAll('.palette li'));
				return (
					items.length > 0 &&
					!items.some((l) => (l.textContent || '').trim() === 'Loading the index…')
				);
			},
			undefined,
			{ timeout: 15_000 }
		)
		.catch(() => {});
	await page.waitForTimeout(100);
}

const failures: string[] = [];
let checksRun = 0;
/**
 * The last check that ran. A section that throws ends the run at that check, so
 * the abort line names where it stopped instead of leaving the reader to guess
 * which sections never executed.
 */
let lastCheck = '';

function ok(name: string, pass: boolean, detail = '') {
	checksRun++;
	lastCheck = name;
	if (pass) console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`);
	else {
		failures.push(name);
		console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
	}
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// SMOKE_CHROMIUM: use a system browser instead of Playwright's bundled one
// (e.g. SMOKE_CHROMIUM=/usr/bin/chromium) — for machines where the ~174MB
// bundled download stalls. Unset = default bundled browser, unchanged.
const browser = await chromium.launch(
	process.env.SMOKE_CHROMIUM
		? { executablePath: process.env.SMOKE_CHROMIUM }
		: undefined,
);

/*
 * Everything after the browser launch runs inside one guard. A thrown timeout
 * used to kill the process before the summary, so the checks after the throw
 * never ran and nothing said so: a run could end at the chronicle section and
 * still look like a short list of unrelated failures. Now the abort is recorded
 * as a failure, the summary still prints, and the last check names the place.
 */
try {

if (runSection('theme matrix')) for (const themeName of ['dark', 'light'] as const) {
	console.log(`\n  ── ${themeName} ──`);
	const context = await browser.newContext({
		viewport: { width: 1600, height: 1000 },
		colorScheme: themeName,
		reducedMotion: 'no-preference'
	});

	for (const check of CHECKS) {
		const page = await context.newPage();
		const problems: string[] = [];
		const offsite: string[] = [];

		page.on('request', (r) => {
			if (isCrossOrigin(r.url())) offsite.push(r.url());
		});
		page.on('console', (m: ConsoleMessage) => {
			if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
				problems.push(`[${m.type()}] ${m.text()}`);
			}
		});
		page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
		page.on('requestfailed', (r) => {
			// A request the page itself cancelled is not a missing file. The /map
			// route forwards into the world view on mount, and the router drops the
			// imports it had started; the reader only ever sees the world view.
			if (r.failure()?.errorText === 'net::ERR_ABORTED') return;
			if (!isIgnorable(r.url())) problems.push(`[404] ${r.url()}`);
		});

		try {
			await page.goto(BASE + check.path, { waitUntil: 'networkidle', timeout: 30_000 });
			// The boot screen runs on first visit; wait it out so we measure the app.
			await settle(page);

			// An Atlas plate entry opens its tab first: only one plate is in
			// the DOM at a time, and asserting a closed plate's rows would
			// measure the switcher, not the plate.
			if (check.plate !== undefined) {
				await page.locator('.plate-tabs button').nth(check.plate).click();
				await page.waitForTimeout(400);
			}

			// Did anything actually paint? A hydration crash leaves a blank body.
			const painted = await page.evaluate(() => {
				const el = document.querySelector('.os');
				if (!el) return { ok: false, why: 'no .os shell' };
				const r = el.getBoundingClientRect();
				const text = (document.body.innerText || '').trim().length;
				return { ok: r.height > 200 && text > 40, why: `h=${Math.round(r.height)} text=${text}` };
			});
			ok(`${themeName}/${check.name} rendered`, painted.ok, painted.why);

			for (const [selector, min] of check.expect) {
				const n = await page.locator(selector).count();
				ok(`${themeName}/${check.name} ${selector} >= ${min}`, n >= min, `found ${n}`);
			}

			for (const [selector, minW, minH, minCount] of check.paint ?? []) {
				const audit = await page.evaluate(
					([sel, w, h]) => {
						const els = [...document.querySelectorAll(sel)];
						let degenerate = 0;
						let first = '';
						for (const el of els) {
							const r = el.getBoundingClientRect();
							if (r.width < w || r.height < h) {
								degenerate += 1;
								if (!first)
									first = `${el.tagName.toLowerCase()}.${(el.getAttribute('class') || '').split(' ')[0]} ${Math.round(r.width)}x${Math.round(r.height)}`;
							}
						}
						return { total: els.length, degenerate, first };
					},
					[selector, minW, minH]
				);
				const pass = audit.total >= minCount && audit.degenerate === 0;
				ok(
					`${themeName}/${check.name} paint ${selector} >= ${minCount} @ ${minW}x${minH}`,
					pass,
										pass ? `${audit.total} ok` : `found ${audit.total}, degenerate ${audit.degenerate}${audit.first ? ` — first: ${audit.first}` : ''}`
				);
			}

			// Theme must actually be applied, and surfaces must differ between themes.
			const applied = await page.evaluate(() => ({
				attr: document.documentElement.dataset.theme,
				bg: getComputedStyle(document.body).backgroundColor
			}));
			ok(
				`${themeName}/${check.name} theme applied`,
				applied.attr === themeName,
				`data-theme=${applied.attr} bg=${applied.bg}`
			);

			ok(`${themeName}/${check.name} console clean`, problems.length === 0, problems.slice(0, 4).join(' | '));

			ok(
				`${themeName}/${check.name} no offsite requests`,
				offsite.length === 0,
				offsite.length ? offsite.slice(0, 3).join(' | ') : 'same-origin only'
			);

			await page.screenshot({ path: join(OUT, `${themeName}-${check.name}.png`), fullPage: false });
		} catch (e) {
			ok(`${themeName}/${check.name} loaded`, false, (e as Error).message.split('\n')[0]);
		}
		await page.close();
	}
	await context.close();
}

// --- World projections -------------------------------------------------------
/*
 * W0/W1/W2: the globe, ledger and dossier are one state with different
 * projections. The route sweep above proves the two route shells paint in both
 * themes; this block pins the URL-driven projection switch and the degradation
 * contract that matters on a fresh clone. A missing flows snapshot may remove
 * measurement rows, but it must not remove the totals strip, the real table, or
 * the agreement/empty-state explanation around it.
 */
if (runSection('world projections')) {
console.log('\n  ── world projections ──');
	for (const themeName of ['dark', 'light'] as const) {
		const context = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			colorScheme: themeName
		});
		const problems: string[] = [];
		context.on('page', (p) => {
			p.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
			p.on('console', (m) => {
				if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
					problems.push(`[${m.type()}] ${m.text()}`);
				}
			});
		});

		{
			const page = await context.newPage();
			await page.goto(BASE + '/world?view=ledger', { waitUntil: 'networkidle', timeout: 30_000 });
			await settle(page);
			await page.waitForTimeout(300);
			const ledger = (await page.evaluate(`(() => ({
				url: location.search,
				ledger: document.querySelectorAll('.ledger').length,
				globe: document.querySelectorAll('.world').length,
				totals: document.querySelectorAll('.totals').length,
				table: document.querySelectorAll('.ledger table').length,
				totalsrow: document.querySelectorAll('.ledger .totalsrow').length,
				agreementOrEmpty: document.querySelectorAll('.ledger tbody tr.sectionhead, .ledger tbody tr.emptyrow').length,
				provenance: document.querySelectorAll('.ledger .prov').length
			}))()`)) as {
				url: string;
				ledger: number;
				globe: number;
				totals: number;
				table: number;
				totalsrow: number;
				agreementOrEmpty: number;
				provenance: number;
			};

			ok(
				`${themeName}/world?view=ledger consumes the query parameter`,
				ledger.url.includes('view=ledger') && ledger.ledger === 1 && ledger.globe === 0,
				JSON.stringify(ledger)
			);
			ok(`${themeName}/world ledger totals strip remains present`, ledger.totals === 1);
			ok(
				`${themeName}/world ledger is a real table with a totals row`,
				ledger.table === 1 && ledger.totalsrow === 1,
				`tables=${ledger.table}, totals rows=${ledger.totalsrow}`
			);
			ok(
				`${themeName}/world ledger keeps agreement/empty-state chrome`,
				ledger.agreementOrEmpty >= 1 && ledger.provenance === 1,
				`agreement/empty=${ledger.agreementOrEmpty}, provenance=${ledger.provenance}`
			);
			await page.close();
		}

		{
			const page = await context.newPage();
			await page.goto(BASE + '/world?view=globe', { waitUntil: 'networkidle', timeout: 30_000 });
			await settle(page);
			await page.waitForTimeout(300);
			const globe = (await page.evaluate(`(() => ({
				url: location.search,
				globe: document.querySelectorAll('.world').length,
				ledger: document.querySelectorAll('.ledger').length,
				totals: document.querySelectorAll('.totals').length
			}))()`)) as { url: string; globe: number; ledger: number; totals: number };
			ok(
				`${themeName}/world?view=globe returns the globe surface`,
				globe.url.includes('view=globe') && globe.globe === 1 && globe.ledger === 0,
				JSON.stringify(globe)
			);
			ok(`${themeName}/world globe keeps the totals strip`, globe.totals === 1);
			await page.close();
		}

		ok(`${themeName}/world projection console clean`, problems.length === 0, problems.slice(0, 3).join(' | '));
		await context.close();
	}

	/*
	 * Measure the shell, not document.scrollWidth. The app shell is fixed and
	 * overflow-hidden by design, so the document metric can never see a ledger
	 * that has stretched the viewport. The ledger's own .scroll container may be
	 * wider than the phone — that is the reachable table alternative, not shell
	 * overflow — while .os itself must remain exactly viewport width and unpanned.
	 */
	{
		const context = await browser.newContext({
			viewport: { width: 390, height: 844 },
			isMobile: true,
			hasTouch: true,
			colorScheme: 'dark'
		});
		const page = await context.newPage();
		await page.goto(BASE + '/world?view=ledger', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		const shell = (await page.evaluate(`(() => {
			const os = document.querySelector('.os');
			if (!os) return null;
			return {
				client: os.clientWidth,
				scroll: os.scrollWidth,
				scrollLeft: os.scrollLeft,
				ledger: document.querySelectorAll('.ledger').length,
				table: document.querySelectorAll('.ledger table').length
			};
		})()`)) as {
			client: number;
			scroll: number;
			scrollLeft: number;
			ledger: number;
			table: number;
		} | null;
		ok(
			'phone /world?view=ledger reads the ledger projection',
			Boolean(shell && shell.ledger === 1 && shell.table === 1),
			shell ? `${shell.ledger} ledger, ${shell.table} table` : 'no shell'
		);
		ok(
			'phone /world?view=ledger has no horizontal shell overflow',
			Boolean(shell && shell.scroll <= shell.client + 1),
			shell ? `${shell.scroll}px scroll width / ${shell.client}px client width` : 'no shell'
		);
		ok(
			'phone /world?view=ledger leaves the shell unpanned',
			Boolean(shell && shell.scrollLeft === 0),
			shell ? `scrollLeft=${shell.scrollLeft}` : 'no shell'
		);
		await page.close();
		await context.close();
	}
}

// --- Interaction: the things that make it an app rather than a page ---------

if (runSection('interaction')) {
console.log('\n  ── interaction ──');
	const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error' && !isIgnorable(m.text())) problems.push(m.text());
	});

	// Scrub the dock's track and confirm the readout changed. On a view that has
	// the track: /chronicle scrubs its own axis instead (chronicle navigation).
	await page.goto(BASE + '/network', { waitUntil: 'networkidle' });
	await settle(page);
	const before = await page.locator('.readout .date').innerText();
	const box = await page.locator('.track').boundingBox();
	if (box) {
		await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 8 });
		await page.mouse.up();
	}
	await page.waitForTimeout(400);
	const after = await page.locator('.readout .date').innerText();
	ok('scrubbing the dock changes the date', before !== after, `${before} -> ${after}`);

	await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await settle(page);

	// Evidence threshold must actually change what is drawn.
	const barsBefore = await page.locator('.bar').count();
	await page.locator('.dial .steps button, .filters .seg button').first().click();
	await page.waitForTimeout(400);
	const barsAfter = await page.locator('.bar').count();
	ok(
		'raising the evidence threshold removes claims',
		barsAfter < barsBefore,
		`${barsBefore} -> ${barsAfter} bars`
	);

	// Selecting a person opens the inspector.
	await page.locator('.bar').first().click();
	await page.waitForTimeout(500);
	const inspector = await page.locator('.inspector').count();
	ok('clicking a tenure opens the inspector', inspector === 1);

	// The life ribbon: renders, caption carries the coverage counts, a mark
	// click opens the detail line, and the list alternative exists. The panel
	// body is scrolled by setting its own scrollTop - never scrollIntoView,
	// which pans the whole fixed shell (AGENTS.md trap).
	ok('entity timeline ribbon renders', (await page.locator('.etl .ribbon').count()) === 1);
	ok(
		'timeline caption carries kind counts',
		(await page.locator('.etl .caption .kc').count()) >= 1
	);
	await page.evaluate(() => {
		const etl = document.querySelector('.etl');
		const scroller = etl && etl.closest('.body');
		if (etl && scroller) {
			const dr = etl.getBoundingClientRect();
			const sr = scroller.getBoundingClientRect();
			scroller.scrollTop += dr.top - sr.top - 60;
		}
	});
	await page.waitForTimeout(200);
	await page.locator('.etl .hit').last().click();
	await page.waitForTimeout(200);
	ok('timeline mark click opens the detail line', (await page.locator('.etl .detail').count()) === 1);
	ok('timeline list alternative present', (await page.locator('.etl details.list').count()) === 1);
	// Paint floor for the ribbon's marks: existence is not paint. A mark at
	// under 3px in either axis is the 0x1px class of bug that kept the
	// survival matrix dark for months.
	const markPaint = await page.evaluate(() => {
		const marks = [...document.querySelectorAll('.etl .mark')];
		let degenerate = 0;
		for (const m of marks) {
			const r = m.getBoundingClientRect();
			if (r.width < 3 || r.height < 3) degenerate += 1;
		}
		return { total: marks.length, degenerate };
	});
	ok(
		'timeline marks have real boxes',
		markPaint.total >= 1 && markPaint.degenerate === 0,
		`${markPaint.total} marks, ${markPaint.degenerate} degenerate`
	);

	// Settings: themes and the accent both live behind the gear. A theme is one
	// complete look — mode and character together — so switching asserts BOTH
	// attributes move as a pair.
	await page.locator('.gear').click();
	await page.waitForTimeout(200);
	ok('gear opens settings', (await page.locator('.settings').count()) === 1);

	const LAYER_KEYS = ['--layer-security', '--layer-political', '--layer-economic', '--layer-media', '--layer-judicial', '--layer-civil', '--layer-foreign'];
	const pair = () =>
		page.evaluate(
			`(() => { const d = document.documentElement.dataset;
				return d.theme + '/' + (d.palette || 'none'); })()`
		);
	const readVals = () =>
		page.evaluate((keys) => {
			const rs = keys.map((k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim());
			rs.push(getComputedStyle(document.documentElement).getPropertyValue('--bridge').trim());
			return rs;
		}, LAYER_KEYS);
	const surface = () =>
		page.evaluate(
			"getComputedStyle(document.documentElement).getPropertyValue('--surface-base').trim()"
		);

	const start = await pair();
	const startSurface = await surface();

	/*
	 * The analytical-colour invariant, stated once and used twice: no palette may
	 * retune what a claim IS (--layer-*) or what it RESTS ON (--basis-*, guarded
	 * by the same L/C pair) or move --bridge. It can only be asserted BETWEEN two
	 * palettes of the SAME mode — crossing modes changes those colours BY DESIGN
	 * (light carries darker, more chromatic analytical tones than dark), so a
	 * cross-mode comparison would fail against correct behaviour.
	 */
	const layersOnPaper = await readVals();

	await page.locator('.settings .theme', { hasText: 'Porcelain' }).click();
	await page.waitForTimeout(300);
	const porcelainPair = await pair();
	ok(
		'theme picker applies mode + palette together (Porcelain)',
		porcelainPair === 'light/porcelain',
		`${start} -> ${porcelainPair}`
	);
	const porcelainSurface = await surface();
	ok(
		'theme switch retints surfaces',
		porcelainSurface !== startSurface,
		`${startSurface} -> ${porcelainSurface}`
	);
	const layersOnPorcelain = await readVals();
	ok(
		'palettes of one mode leave every --layer-* and --bridge untouched',
		layersOnPaper.every((v, i) => v === layersOnPorcelain[i]),
		layersOnPaper.join(' | ')
	);

	// Crossing the mode boundary: both attributes flip as one pair. No layer
	// assertion here — light and dark analytical tones are meant to differ.
	await page.locator('.settings .theme', { hasText: 'Midnight' }).click();
	await page.waitForTimeout(300);
	const midnightPair = await pair();
	ok(
		'theme picker crosses to dark (Midnight)',
		midnightPair === 'dark/midnight',
		`${porcelainPair} -> ${midnightPair}`
	);

	// System resolves to what the emulated OS prefers. This context declares no
	// colorScheme, and Playwright's default is light, so system must mean Paper —
	// the exact look we started on, surfaces included.
	await page.locator('.settings .theme.system').click();
	await page.waitForTimeout(300);
	const systemPair = await pair();
	ok('system resolves to the OS preference (light here)', systemPair === 'light/paper', systemPair);
	ok(
		'system restores the resolved theme exactly',
		(await surface()) === startSurface,
		startSurface
	);

	/*
	 * The accent is the one colour the reader owns, so assert it actually moves —
	 * and, more importantly, that nothing else does. A regression that wired the
	 * picker to the layer hues would recolour the evidence encoding, which is the
	 * failure this feature was designed around. Captured and compared within one
	 * stable theme for the same reason the palette invariant above is.
	 */
	const beforeVals = await readVals();

		// Slider is the sole accent control (swatch presets removed).
	await page.locator('.settings input[type="range"]').evaluate((el) => {
			el.value = '205';
			el.dispatchEvent(new Event('input', { bubbles: true }));
			el.dispatchEvent(new Event('change', { bubbles: true }));
		});
	await page.waitForTimeout(300);
	const hue = await page.evaluate(
		"getComputedStyle(document.documentElement).getPropertyValue('--accent-hue').trim()"
	);
	ok('accent slider changes the accent hue', hue === '205', `--accent-hue=${hue}`);
	const afterVals = await readVals();
	ok('accent does not touch the layer hues', beforeVals[0] === afterVals[0], `${beforeVals[0]} -> ${afterVals[0]}`);
	ok(
		'accent does not touch --bridge (pinned to ochre)',
		beforeVals[beforeVals.length - 1] === afterVals[afterVals.length - 1],
		`${beforeVals[beforeVals.length - 1]} -> ${afterVals[afterVals.length - 1]}`
	);
	// All layers untouched, not just security.
	const allLayersUntouched = beforeVals.slice(0, -1).every((v, i) => v === afterVals[i]);
	ok(
		'accent leaves every --layer-* untouched',
		allLayersUntouched,
		beforeVals.slice(0, -1).join(' | ')
	);

	// Eclipse, the strongest contrast statement, still flips both attributes as a
	// pair — then back to system so the rest of the suite runs on its natural theme.
	await page.locator('.settings .theme', { hasText: 'Eclipse' }).click();
	await page.waitForTimeout(300);
	const eclipsePair = await pair();
	ok('eclipse applies dark/eclipse', eclipsePair === 'dark/eclipse', eclipsePair);

	await page.locator('.settings .theme.system').click();
	await page.waitForTimeout(300);

	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);

	// Tier-one navigation: crossing to Agora and back is one click each way.
	await page.locator('.bubbles a', { hasText: 'Agora' }).click();
	await page.waitForTimeout(500);
	ok('bubble navigates to Agora', page.url().includes('/agora'), page.url());
	const agoraNav = await page
		.locator('.subnav .strip a')
		.evaluateAll((els) => els.map((e) => e.getAttribute('href')));
	// Agora carries three tabs — discussion, proposals, reported. The feed moved
	// to Media, so this is no longer the four-link strip it once was. The
	// assertion is about replacement, so it checks the hrefs, not only the count.
	ok(
		'Agora sub-nav replaces the Graph one',
		agoraNav.length === 3 && agoraNav.every((h) => h?.startsWith('/agora?tab=')),
		agoraNav.join(', ')
	);

	// Search palette.
	await page.keyboard.press('/');
	await page.waitForTimeout(300);
	ok('slash opens search', (await page.locator('.palette input').count()) === 1);
	await page.keyboard.type('Akrout');
	await paletteReady(page);
	ok('search finds a person', (await page.locator('.palette li button').count()) > 0);
	await page.keyboard.press('Escape');

	ok('interaction console clean', problems.length === 0, problems.slice(0, 3).join(' | '));

	await page.screenshot({ path: join(OUT, 'interaction.png') });
	await context.close();
}

// --- Record text -------------------------------------------------------------
/*
 * The long English text of a record (a person's tagline and summary, a connection's
 * description) is not in the graph the page loads: it is `/prose-en.json`, fetched
 * once. These runs hold the two places a reader meets that: a record's panel, and
 * the palette, whose index is built from that text and so is not ready until it has
 * arrived. Expected strings are read from the generated dataset, not typed here.
 */
if (runSection('record text')) {
console.log('\n  ── record text ──');
	const datasetText = readFileSync(join(HERE, '..', 'src', 'generated', 'dataset.json'), 'utf8');
	const people = (
		JSON.parse(datasetText) as {
			people: { id: string; name_en: string; tagline?: string; summary?: string }[];
		}
	).people;
	/*
	 * A word that is in few records' text anywhere in the dataset, taken from one person's
	 * tagline, so that a search for it must find that person through the fetched prose and
	 * through nothing else.
	 */
	const occurrences = (w: string) => datasetText.toLowerCase().split(w.toLowerCase()).length - 1;
	let subject = people[0];
	let word = '';
	for (const p of people) {
		if (!p.tagline || !p.summary) continue;
		const w = p.tagline.split(/[^A-Za-z]+/).find((x) => x.length >= 8 && occurrences(x) <= 3 && !p.name_en.includes(x));
		if (w) {
			subject = p;
			word = w;
			break;
		}
	}
	ok('the record text test has a subject and a distinctive word', !!word, `${subject.id}, "${word}" in ${word ? occurrences(word) : 0} places`);

	const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
	await context.addInitScript(TOUR_SEEN_INIT);
	const problems: string[] = [];

	// 1. A record's panel shows its tagline and summary from the fetched file.
	{
		const page = await context.newPage();
		page.on('pageerror', (e) => problems.push(e.message));
		const fetchedProse: string[] = [];
		page.on('response', (r) => {
			if (r.url().includes('/prose-en.json')) fetchedProse.push(`${r.status()} ${r.url().split('/').pop()}`);
		});
		await page.goto(BASE + '/chronicle?id=' + encodeURIComponent(subject.id), { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		const want = subject.tagline!.slice(0, 40);
		await page.waitForFunction(
			(w) => Array.from(document.querySelectorAll('.tagline')).some((e) => (e.textContent ?? '').includes(w)),
			want,
			{ timeout: 10_000 }
		).catch(() => {});
		const tagline = await page.locator('.tagline').first().innerText().catch(() => '');
		ok("a record's panel shows its tagline", tagline.includes(want), tagline.slice(0, 60));
		const summaryText = await page.locator('.summary').first().innerText().catch(() => '');
		ok("a record's panel shows its summary", summaryText.includes(subject.summary!.slice(0, 40)), summaryText.slice(0, 60));
		ok('the prose file is requested once with the build hash', fetchedProse.length === 1 && /prose-en\.json\?v=/.test(await page.evaluate(`performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('prose-en.json')) ?? ''`) as string), fetchedProse.join(', '));
		await page.close();
	}

	// 2. The palette says "still building" until the prose is in, then finds a person by it.
	{
		const page = await context.newPage();
		page.on('pageerror', (e) => problems.push(e.message));
		await page.route(/prose-en\.json/, async (route) => {
			await new Promise((res) => setTimeout(res, 3000));
			await route.continue();
		});
		await page.goto(BASE + '/chronicle', { waitUntil: 'load', timeout: 30_000 });
		await settle(page);
		await page.keyboard.press('/');
		await page.waitForSelector('.palette input', { timeout: 5_000 });
		await page.keyboard.type(word);
		const building = await page.locator('.palette li.empty').innerText().catch(() => '');
		ok('the palette says the index is still loading while the prose is on its way', building.trim() === 'Loading the index…', building.trim());
		await page.waitForFunction(
			(n) => Array.from(document.querySelectorAll('.palette li .name')).some((e) => (e.textContent ?? '') === n),
			subject.name_en,
			{ timeout: 15_000 }
		).catch(() => {});
		const names = await page.locator('.palette li .name').allInnerTexts();
		ok('once the prose has arrived the palette finds a person by a word of their tagline', names.includes(subject.name_en), `${word} → ${names.slice(0, 4).join(', ')}`);
		await page.keyboard.press('Escape');
		await page.close();
	}

	// 3. Offline for the prose: the panel still names the record and says nothing it does not have.
	{
		const page = await context.newPage();
		page.on('pageerror', (e) => problems.push(e.message));
		await page.route(/prose-en\.json/, (route) => route.abort());
		await page.goto(BASE + '/chronicle?id=' + encodeURIComponent(subject.id), { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		const heading = await page.locator('h2, h1').allInnerTexts();
		ok('without the prose the panel still names the record', heading.some((h) => h.includes(subject.name_en)), heading.slice(0, 3).join(' | '));
		ok('without the prose the panel shows no tagline and no error', (await page.locator('.tagline').count()) === 0 && problems.length === 0, problems.slice(0, 2).join(' | '));
		await page.close();
	}
	ok('record text console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
	await context.close();
}

// --- The timeline -----------------------------------------------------------
/*
 * The dock is the app's primary control and its labels are the easiest thing to
 * break, because they are positioned by percentage against a track whose width
 * depends on everything else in the shell.
 */
if (runSection('timeline')) {
console.log('\n  ── timeline ──');
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	// The dock's track, on a view that shows it (the Chronicle drops it).
	await page.goto(BASE + '/network', { waitUntil: 'networkidle' });
	await settle(page);

	/*
	 * No era name may extend past its own band. They were `nowrap` inside an
	 * `overflow: hidden` parent, which cut them at whatever character landed on the
	 * edge — "Presidential re-ce" — and that reads as a rendering fault rather than an
	 * abbreviation. Measuring the boxes is the only way to catch it; the text content
	 * is correct either way.
	 */
	const spill = (await page.evaluate(`(() => {
		const out = [];
		for (const el of document.querySelectorAll('.era-band')) {
			const name = el.querySelector('.era-name');
			if (!name) continue;
			const a = name.getBoundingClientRect();
			const b = el.getBoundingClientRect();
			if (a.right > b.right + 1 || a.left < b.left - 1) {
				out.push((name.textContent || '').trim().slice(0, 24));
			}
		}
		return out;
	})()`)) as string[];
	ok('era names stay inside their bands', spill.length === 0, spill.join(' | '));

	// Hovering the track answers "what is here" without going there.
	const box = (await page.locator('.track').boundingBox())!;
	await page.mouse.move(box.x + box.width * 0.35, box.y + box.height / 2);
	await page.waitForTimeout(250);
	ok('hovering the track previews that date', (await page.locator('.preview').count()) === 1);
	const before = await page.evaluate('window.__t = document.querySelector(".head-year").textContent');
	ok('previewing does not move the playhead', typeof before === 'string' && before.length === 4, String(before));

	// Ruptures are the most useful points on the track; they must name themselves.
	await page.locator('.rupture').first().hover();
	await page.waitForTimeout(250);
	ok('a rupture names itself on hover', (await page.locator('.rupture-name').count()) === 1);

	// And clicking one goes there.
	await page.locator('.rupture').first().click();
	await page.waitForTimeout(400);
	const after = await page.locator('.head-year').textContent();
	ok('clicking a rupture jumps the playhead', after !== before, `${before} -> ${after}`);

	// The curve is the honesty signal — thin before 1987 because the archive is thin.
	// The marker is what attaches it to a number, so it has to actually track.
	const high = await page.evaluate(
		"parseFloat(getComputedStyle(document.querySelector('.coverage')).bottom)"
	);
	// The band surface is deliberately pointer-events:none — it tiles the whole track
	// and would swallow every scrub — so the label is the target. See AGENTS.md.
	await page.locator('.era-name').first().click();
	await page.waitForTimeout(500);
	const low = await page.evaluate(
		"parseFloat(getComputedStyle(document.querySelector('.coverage')).bottom)"
	);
	ok(
		'the coverage marker rides the density curve',
		Number.isFinite(high) && Number.isFinite(low) && high !== low,
		`${high}px -> ${low}px`
	);

	await page.screenshot({ path: join(OUT, 'timeline.png') });
	await context.close();
}

// --- Chronicle navigation ---------------------------------------------------
/*
 * The Chronicle was the last major view driving its own gestures, which is how it
 * ended up with no pinch support, no inertia, and a pan surface that had been dead
 * for some time — the rect carrying the pointer handlers also carried
 * `pointer-events: none`, so dragging the chart did nothing at all and nothing
 * caught it. It now shares the axis camera; these assert the verbs work.
 */
if (runSection('chronicle navigation')) {
console.log('\n  ── chronicle navigation ──');
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	await context.addInitScript(TOUR_SEEN_INIT);
	const page = await context.newPage();
	await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await settle(page);

	const firstTick = () => page.locator('.plot .tick-label').first().textContent();
	const box = (await page.locator('.plot').boundingBox())!;
	const y = box.y + 120;

	/*
	 * Zoom before panning. At full range the domain already spans the entire record,
	 * so every pan is correctly clamped straight back — testing the drag first
	 * measures the clamp, not the gesture.
	 */
	await page.mouse.move(box.x + box.width / 2, y);
	// A plain vertical wheel scrolls the page; ctrl (or cmd) with the wheel zooms the chart.
	await page.keyboard.down('Control');
	await page.mouse.wheel(0, -600);
	await page.keyboard.up('Control');
	await page.waitForTimeout(500);
	const zoomed = await page.getByRole('button', { name: /full range|toute la période|المدى/i }).count();
	ok('wheel-zoom narrows the window', zoomed >= 1);

	/*
	 * Selecting a person marks the tenures of everyone they are documented as
	 * connected to. This is the Chronicle's answer to the project's actual question —
	 * whether a relationship is genuinely continuous or reconstructed after a rupture —
	 * and it is only answerable on a view that shows when things overlapped.
	 *
	 * Bourguiba is the right subject, and picking it took two tries worth recording.
	 * Only person-to-person ties can mark anything, because institutions never hold a
	 * post and so never own a bar. Ben Ali's documented ties are all family who held
	 * no office, so he correctly marks nothing; Bourguiba's son was his foreign
	 * minister, which is exactly the overlap this view exists to show.
	 */
	await page.keyboard.press('/');
	await page.waitForTimeout(300);
	await page.keyboard.type('Habib Bourguiba');
	await paletteReady(page);
	await page.locator('.palette li button').first().click();
	await page.waitForTimeout(700);
	const tied = await page.locator('.bar.tied').count();
	ok('selecting a person marks their documented connections', tied > 0, `${tied} tenures marked`);
	ok(
		'and those are distinct from the selection',
		(await page.locator('.bar.focus').count()) > 0 &&
			(await page.locator('.bar.tied.focus').count()) === 0
	);
	await page.keyboard.press('Escape');
	await page.waitForSelector('.inspector', { state: 'detached', timeout: 2500 }).catch(() => {});
	await page.waitForTimeout(120);

	/*
	 * Re-measured here, not reused from before the selection test above: opening the
	 * inspector takes 400px off the viewport, so a box captured earlier describes a
	 * plot that has since moved. Dragging against stale coordinates silently misses.
	 */
	const drag = (await page.locator('.plot').boundingBox())!;
	const dy = drag.y + 120;
	const before = await firstTick();
	await page.mouse.move(drag.x + drag.width * 0.7, dy);
	await page.mouse.down();
	await page.mouse.move(drag.x + drag.width * 0.35, dy, { steps: 12 });
	await page.mouse.up();
	await page.waitForTimeout(600);
	const after = await firstTick();
	ok('dragging the chronicle pans time', after !== before, `${before} -> ${after}`);

	// The axis is a scrub surface, and its ticks adapt to the zoom.
	const plotBox = (await page.locator('.plot').boundingBox())!;
	await page.mouse.move(plotBox.x + plotBox.width * 0.5, plotBox.y + 200);
	await page.keyboard.down('Control');
	for (let i = 0; i < 10; i++) {
		await page.mouse.wheel(0, -600);
		await page.waitForTimeout(100);
	}
	await page.keyboard.up('Control');
	const tickLabels = await page.locator('.plot .tick-label').allTextContents();
	ok(
		'axis ticks adapt to months when zoomed in',
		tickLabels.some((l) => !/^\d{4}$/.test(l.trim())),
		tickLabels.slice(0, 4).join(', ')
	);
	// Put the cursor inside the window first: the deep zoom above may have left
	// the scrubbed date outside it, and the chip is hidden when it is.
	await page.mouse.click(plotBox.x + plotBox.width * 0.5, plotBox.y + 10);
	await page.waitForTimeout(200);
	const tagBefore = await page.locator('.axis-tag').first().textContent();
	const domainBefore = (await page.locator('.plot .tick-label').allTextContents()).join('|');
	await page.mouse.move(plotBox.x + plotBox.width * 0.7, plotBox.y + 10);
	await page.mouse.down();
	await page.mouse.move(plotBox.x + plotBox.width * 0.35, plotBox.y + 10, { steps: 8 });
	await page.mouse.up();
	await page.waitForTimeout(250);
	const tagAfter = await page.locator('.axis-tag').first().textContent();
	const domainAfter = (await page.locator('.plot .tick-label').allTextContents()).join('|');
	ok('dragging the top axis scrubs the date', tagBefore !== tagAfter, `${tagBefore} -> ${tagAfter}`);
	ok('axis scrub does not pan the camera', domainBefore === domainAfter, `${domainBefore} -> ${domainAfter}`);

	await context.close();
}

// --- Chronicle events lane ---------------------------------------------------
/*
 * Spec docs/plans/chronicle-events-lane.md §6 (browser): every event gets a
 * mark on the shared axis; clicking one selects it like any other record;
 * zoom is what makes labels appear. The lane respects the evidence dial, so
 * the mark count is asserted against the events table (the same eventPasses
 * predicate) rather than a hard-coded number.
 */
if (runSection('chronicle events lane')) {
console.log('\n  ── chronicle events lane ──');
	const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
	await context.addInitScript(TOUR_SEEN_INIT);
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
	page.on('console', (m: ConsoleMessage) => {
		if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
			problems.push(`[${m.type()}] ${m.text()}`);
		}
	});

	await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await settle(page);

	// v2: dense anchors aggregate into counted clusters, so the lane draws fewer
	// marks than events, while the accessible table still lists every event.
	// Reconstruction: individual marks + the counts of all cluster badges must
	// equal the table's row count.
	const marks = await page.locator('.ev-mark').count();
	ok('events lane renders marks', marks > 0, `${marks} marks`);
	// The tables are the chart's text alternative and are drawn only while the section is open.
	await page.locator('.a11y summary').click();
	await page.waitForSelector('.a11y table');
	const tables = await page.locator('.a11y table').count();
	ok('events table present beside the tenures table', tables >= 2, `${tables} tables`);
	const evRows = await page.locator('.a11y table').nth(1).locator('tbody tr').count();
	// Close it again: an open section sits over the chart and takes the clicks aimed at it.
	await page.locator('.a11y summary').click();
	await page.waitForSelector('.a11y table', { state: 'detached' });
	const recon = (await page.evaluate(`(() => {
		const marks = Array.from(document.querySelectorAll('.chronicle .ev-mark'));
		const clusters = marks.filter((m) => m.querySelector('.ev-cluster'));
		const singles = marks.length - clusters.length;
		let counted = 0;
		for (const c of document.querySelectorAll('.ev-cluster-count')) counted += Number(c.textContent) || 0;
		return { singles: singles, clusters: clusters.length, counted: counted, represented: singles + counted };
	})()`)) as { singles: number; clusters: number; counted: number; represented: number };
	ok('dense periods aggregate into clusters at full range', recon.clusters > 0, `${recon.clusters} clusters`);
	/*
	 * The lane draws the events inside the visible domain; the accessible table
	 * lists every event above the evidence floor, including the ones outside it.
	 * So the reconstruction is checked against the lane's own advertised count,
	 * not the table's: marks + cluster counts must account for every event the
	 * lane says it draws, exactly once. Comparing to the table conflated "drawn"
	 * with "listed" and failed by exactly the out-of-domain count.
	 */
	const laneCount = Number(((await page.locator('.lane-head-count').first().textContent()) ?? '').trim());
	ok('the lane advertises how many events it draws', laneCount > 0, `${laneCount} drawn of ${evRows} listed`);
	ok(
		'every drawn event is represented exactly once (marks + cluster counts)',
		laneCount > 0 && recon.represented === laneCount,
		`${recon.represented} represented of ${laneCount} drawn (${evRows} listed; the rest fall outside the visible domain)`
	);

	/*
	 * Clicking a rupture diamond must select exactly that event. The click goes
	 * to an isolated diamond: at full range neighbours sit sub-pixel apart, so
	 * the first diamond in the DOM may lie under another mark. A real pointer
	 * click is what proves the 1px indicator strokes do not swallow it.
	 */
	const target = (await page.evaluate(`(() => {
		const shapes = Array.from(document.querySelectorAll('.ev-diamond, .ev-dot, .ev-pill, .ev-contested'));
		const pts = shapes.map(function (s) {
			const r = s.getBoundingClientRect();
			return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		});
		const dias = Array.from(document.querySelectorAll('.chronicle .ev-diamond'));
		for (const d of dias) {
			const r = d.getBoundingClientRect();
			const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
			if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;
			const clear = pts.every(function (p) {
				return (p.x === cx && p.y === cy) || Math.hypot(p.x - cx, p.y - cy) > 10;
			});
			if (!clear) continue;
			const mark = d.closest('.ev-mark');
			if (!mark) continue;
			const title = mark.querySelector('title');
			return {
				x: cx, y: cy,
				label: mark.getAttribute('aria-label') || '',
				tip: title ? title.textContent || '' : ''
			};
		}
		return null;
	})()`)) as { x: number; y: number; label: string; tip: string } | null;
	ok(
		'an isolated rupture diamond is clickable',
		Boolean(target),
		target ? target.label.slice(0, 60) : 'every diamond crowded'
	);
	if (target) {
		// The aria-label is "title, date" and the native title is "date — title":
		// the date is the join, so stripping it leaves the exact title.
		const date = target.tip.split(' — ')[0];
		const title = target.label.endsWith(', ' + date)
			? target.label.slice(0, -(date.length + 2))
			: target.label;
		await page.mouse.click(target.x, target.y);
		await page.waitForTimeout(700);
		const insp = await page.locator('.inspector').count();
		const inspText = insp ? await page.locator('.inspector').innerText() : '';
		ok('clicking a lane diamond opens the inspector', insp === 1);
		ok('the inspector shows that event', Boolean(title) && inspText.includes(title), title.slice(0, 70));
		await page.keyboard.press('Escape');
		await page.waitForSelector('.inspector', { state: 'detached', timeout: 2500 }).catch(() => {});
		await page.waitForTimeout(120);
		ok('Escape clears the event selection', (await page.locator('.inspector').count()) === 0);
	}

	/*
	 * The regression this rework exists for: a long-duration bar must not
	 * swallow a click on a point that lies over it. Marks are pointer-events
	 * none and the picker scores by distance, so a dot on the point track wins
	 * even where the 2011–2021 phosphate bar runs underneath. Clicking the bar
	 * itself (on its own thin track) still selects the span.
	 */
	await page.keyboard.press('Escape');
	await page.waitForSelector('.inspector', { state: 'detached', timeout: 2500 }).catch(() => {});
	await page.waitForTimeout(120);
	const overSpan = (await page.evaluate(`(() => {
		const sb = document.querySelector('.ev-spanbar');
		if (!sb) return null;
		const b = sb.getBoundingClientRect();
		for (const d of document.querySelectorAll('.chronicle .ev-dot, .chronicle .ev-pill')) {
			const r = d.getBoundingClientRect();
			const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
			if (cx > b.left + 12 && cx < b.right - 12) {
				const g = d.closest('.ev-mark');
				return { x: cx, y: cy, label: g.getAttribute('aria-label') || '' };
			}
		}
		return null;
	})()`)) as { x: number; y: number; label: string } | null;
	ok('a point lies over the long span to test with', Boolean(overSpan), overSpan ? overSpan.label.slice(0, 50) : 'none');
	if (overSpan) {
		await page.mouse.click(overSpan.x, overSpan.y);
		await page.waitForTimeout(600);
		const inspTitle = (await page.locator('.inspector h2').count()) ? await page.locator('.inspector h2').innerText() : '';
		const want = overSpan.label.split(',')[0];
		ok(
			'clicking a point over a long span selects the point, not the span',
			inspTitle.includes(want),
			`got "${inspTitle.slice(0, 40)}", wanted "${want}"`
		);
		await page.keyboard.press('Escape');
		await page.waitForSelector('.inspector', { state: 'detached', timeout: 2500 }).catch(() => {});
		await page.waitForTimeout(120);
	}

	/*
	 * Clusters: clicking a badge opens its list; "Zoom in" fits the camera and
	 * splits the cluster, which is the progressive-disclosure path from the
	 * overview to individual events. Check every badge, not only the last one:
	 * a badge's drawn centre can sit within a pixel of another mark's anchor or
	 * at the plot edge, where an anchor-distance picker used to select the wrong
	 * item or miss the badge entirely.
	 */
	const clusterBadges = (await page.evaluate(`(() => {
		return Array.from(document.querySelectorAll('.chronicle .ev-mark'))
			.map((g) => {
				const rect = g.querySelector('.ev-cluster');
				if (!rect) return null;
				const r = rect.getBoundingClientRect();
				return {
					x: r.left + r.width / 2,
					y: r.top + r.height / 2,
					count: Number(g.querySelector('.ev-cluster-count')?.textContent ?? 0)
				};
			})
			.filter(Boolean);
	})()`)) as { x: number; y: number; count: number }[];
	for (const badge of clusterBadges) {
		await page.mouse.click(badge.x, badge.y);
		await page.waitForTimeout(400);
		const rows = await page.locator('.ev-pop-row').count();
		ok(
			`clicking the ${badge.count}-event cluster opens its event list`,
			rows === badge.count,
			`${rows} rows of ${badge.count}`
		);
		if (rows > 0) {
			await page.locator('.ev-pop-x').click();
			await page.waitForTimeout(150);
		}
	}
	const zoomBadge = clusterBadges[clusterBadges.length - 1];
	if (zoomBadge) {
		await page.mouse.click(zoomBadge.x, zoomBadge.y);
		await page.waitForTimeout(400);
		const clustersBefore = await page.locator('.ev-cluster').count();
		await page.getByRole('button', { name: 'Zoom in' }).click();
		await page.waitForTimeout(700);
		const clustersZoomed = await page.locator('.ev-cluster').count();
		ok(
			'zoom-to-drill splits the cluster',
			clustersZoomed !== clustersBefore,
			`${clustersBefore} -> ${clustersZoomed} clusters`
		);
		await page.getByRole('button', { name: /full range|toute la période|المدى/i }).click();
		await page.waitForTimeout(500);
	}

	// Zooming to an era span must change what the lane shows: out-of-span marks
	// leave, and the tier grant moves, so either count may move.
	const labelsBefore = await page.locator('.ev-label').count();
	await page.locator('.era-jump button').first().click();
	await page.waitForTimeout(600);
	const marksAfter = await page.locator('.ev-mark').count();
	const labelsAfter = await page.locator('.ev-label').count();
	ok(
		'era-chip zoom changes the labeled count or mark count',
		marksAfter !== marks || labelsAfter !== labelsBefore,
		`marks ${marks} -> ${marksAfter}, labels ${labelsBefore} -> ${labelsAfter}`
	);
	await page.getByRole('button', { name: /full range|toute la période|المدى/i }).click();
	await page.waitForTimeout(500);

	/*
	 * Events are URL-addressable (validEntity accepts event ids): arrival with
	 * ?id= selects the event — the lane mark highlights and the Inspector
	 * opens with its title — and the URL keeps the parameter. Selecting a
	 * lane mark writes ?id= back (read page.url, not the DOM).
	 */
	await page.goto(BASE + '/chronicle?id=revolution-2011', { waitUntil: 'networkidle' });
	await settle(page);
	await page.waitForTimeout(800);
	const deepCount = await page.locator('.inspector').count();
	const deepText = deepCount ? await page.locator('.inspector').innerText() : '';
	ok(
		'arrival with ?id=revolution-2011 opens the inspector with that event',
		deepCount === 1 && deepText.includes('Ben Ali leaves the country'),
		deepText.slice(0, 70) || 'no inspector'
	);
	ok(
		'arrival keeps ?id=revolution-2011 in the URL',
		page.url().includes('id=revolution-2011'),
		page.url().replace(BASE, '')
	);
	await page.keyboard.press('Escape');
	await page.waitForSelector('.inspector', { state: 'detached', timeout: 2500 }).catch(() => {});
	await page.waitForTimeout(120);
	/*
	 * Target a mark well inside the plot, not the first in the DOM. The earliest
	 * event sits a few pixels into a 70-year domain, so its box straddles the
	 * gutter mask and a centre click lands on the clipped edge rather than the
	 * mark. This pin is about the URL round trip, not edge picking, so any mark
	 * past the gutter will do — and a near miss still selects by nearest-in-time.
	 */
	const insideMark = (await page.evaluate(`(() => {
		const marks = Array.from(document.querySelectorAll('.chronicle .ev-mark'));
		for (const m of marks) {
			const r = m.getBoundingClientRect();
			const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
			if (cx > 320 && cx < window.innerWidth - 60 && cy > 150 && cy < window.innerHeight - 180) {
				return { x: cx, y: cy, label: m.getAttribute('aria-label') || '' };
			}
		}
		return null;
	})()`)) as { x: number; y: number; label: string } | null;
	ok('a lane mark is present to select', Boolean(insideMark), insideMark ? insideMark.label.slice(0, 60) : 'no marks');
	if (insideMark) {
		await page.mouse.click(insideMark.x, insideMark.y);
		await page.waitForTimeout(700);
	}
	ok(
		'selecting a lane mark writes ?id= back to the URL',
		/\/chronicle\?id=/.test(page.url()),
		page.url().replace(BASE, '')
	);

	ok('events lane console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
	await context.close();
}

// --- Events timeline ---------------------------------------------------------
/*
 * The investigative view: events stacked into labelled rows with their own
 * filters. It fixes what the single inline lane cannot — simultaneous events
 * are separable and individually clickable, and a lens preset lands on a
 * readable window instead of the full-range smudge.
 *
 * This used to be an in-place expansion of the Chronicle lane. The full
 * events view is a page of its own now (/events, timeline face), reached
 * from the lane header on the Chronicle, so the same assertions run there
 * against that page's equivalent controls — filter chips, gutter labels,
 * cluster popover, mark clicks — rather than the retired expanded mode.
 */
if (runSection('events timeline')) {
	console.log('\n  ── events timeline ──');
	const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
	await context.addInitScript(TOUR_SEEN_INIT);
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
	page.on('console', (m: ConsoleMessage) => {
		if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
			problems.push(`[${m.type()}] ${m.text()}`);
		}
	});

	await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await settle(page);
	// The lane header is the door: it links to the events page, whose
	// timeline face is the expanded view this section asserts.
	await page.locator('a.lane-head[href="/events"]').first().click();
	await page.waitForTimeout(800);
	ok('the lane header lands on the events page', /\/events/.test(page.url()) && (await page.locator('.events').count()) === 1, page.url().replace(BASE, ''));
	await page.getByRole('radio', { name: 'Timeline' }).click();
	await page.waitForTimeout(800);
	ok('the timeline face opens', (await page.locator('.timeline-shell').count()) === 1);

	const rows = await page.locator('.row-line').count();
	const marks = await page.locator('.mark').count();
	const labels = await page.locator('.gl').count();
	ok('the events filter bar appears', (await page.locator('.events .filters').count()) === 1 && (await page.locator('.zoom-bar').count()) === 1);
	ok('the timeline stacks events into rows', rows >= 4 && marks > 0, `${rows} rows / ${marks} marks`);
	ok('the gutter names every timeline row', labels > 0 && labels === rows, `${labels} labels / ${rows} rows`);

	const clusterBadge = page.locator('.mark').filter({ has: page.locator('.cluster') }).first();
	ok('dense timeline events aggregate into cluster badges', (await clusterBadge.count()) > 0);
	if (await clusterBadge.count()) {
		await clusterBadge.click();
		await page.waitForTimeout(400);
		ok(
			'clicking a timeline cluster opens its event list',
			(await page.locator('.pop-row').count()) > 1,
			`${await page.locator('.pop-row').count()} rows`
		);
		await page.locator('.pop-x').click().catch(() => {});
		await page.waitForTimeout(300);
	}

	// A lens preset must fit a readable window, not the whole record:
	// otherwise the first ticks would be 1960/1970 on the full range.
	await page.locator('.filters .chip', { hasText: 'Since 2011' }).first().click();
	await page.waitForTimeout(600);
	const firstTick = await page.locator('.plot .tick-label').first().textContent();
	ok('a lens preset lands on a readable window', Number(firstTick) > 1980, `first tick ${firstTick}`);
	await page.locator('.filters .chip', { hasText: 'All years' }).first().click();
	await page.waitForTimeout(600);

	// Row labels live in the gutter and must never sit on top of a mark.
	const overlaps = await page.evaluate(`(() => {
		const labels = Array.from(document.querySelectorAll('.gl text')).map((l) => l.getBoundingClientRect());
		// A span that began before the window is clipped at the gutter's edge, but its box is not:
		// only the part right of the gutter is on screen, so that is the part that can overlap.
		const clip = document.querySelector('#ev-plot-clip rect');
		const plotLeft = document.querySelector('.plot').getBoundingClientRect().left;
		const visibleFrom = plotLeft + (clip ? Number(clip.getAttribute('x')) : 0);
		const marks = Array.from(document.querySelectorAll('.mark .dot, .mark .pill, .mark .diamond, .mark .spanbar')).map((el) => {
			const r = el.getBoundingClientRect();
			return { left: Math.max(r.left, visibleFrom), right: r.right, top: r.top, bottom: r.bottom };
		});
		const hit = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
		let n = 0;
		for (const l of labels) if (marks.some((m) => hit(l, m))) n++;
		return n;
	})()`) as number;
	ok('no gutter label overlaps a mark', overlaps === 0, `${overlaps} overlaps`);

	// Clicking a mark opens the record.
	// A mark whose span began before the window is centred under the gutter; click one that is on screen.
	const onScreen = (await page.evaluate(`(() => {
		const clip = document.querySelector('#ev-plot-clip rect');
		const from = document.querySelector('.plot').getBoundingClientRect().left + (clip ? Number(clip.getAttribute('x')) : 0);
		for (const el of document.querySelectorAll('.mark .dot, .mark .pill, .mark .diamond')) {
			const r = el.getBoundingClientRect();
			const x = r.left + r.width / 2, y = r.top + r.height / 2;
			if (x > from + 10 && x < window.innerWidth - 10 && y > 0 && y < window.innerHeight) return { x, y };
		}
		return null;
	})()`)) as { x: number; y: number } | null;
	if (onScreen) await page.mouse.click(onScreen.x, onScreen.y);
	await page.waitForTimeout(600);
	ok('clicking a timeline mark opens the inspector', (await page.locator('.inspector').count()) === 1);
	await page.keyboard.press('Escape');
	await page.waitForSelector('.inspector', { state: 'detached', timeout: 2500 }).catch(() => {});
	ok('Escape clears the event selection', (await page.locator('.inspector').count()) === 0);
	await page.waitForTimeout(120);

	// Filters: switching a category off must reduce the visible events.
	const before = await page.locator('.mark').count();
	const legal = page.locator('.filters .chip', { hasText: 'Legal' }).first();
	await legal.click();
	await page.waitForTimeout(500);
	const after = await page.locator('.mark').count();
	ok('a category filter reduces the events shown', after < before, `${before} -> ${after}`);
	await legal.click();
	await page.waitForTimeout(400);
	await page.locator('.filters .chip.rupture').click();
	await page.waitForTimeout(500);
	const rupt = await page.locator('.mark').count();
	ok('the rupture filter narrows to the ruptures', rupt > 0 && rupt < before, `${rupt} ruptures`);
	await page.locator('.filters .chip.rupture').click();
	await page.waitForTimeout(300);

	// The faces switch back, and the inline lane the section started from
	// still carries its clusters on the Chronicle.
	await page.getByRole('radio', { name: 'Rings' }).click();
	await page.waitForTimeout(600);
	ok('switching faces returns to the rings overview', (await page.locator('.rings').count()) === 1 && (await page.locator('.timeline-shell').count()) === 0);
	await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await settle(page);
	await page.waitForTimeout(400);
	ok('the inline chronicle lane still carries its clusters', (await page.locator('.ev-cluster').count()) > 0);

	ok('events timeline console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
	await context.close();
}

// --- Chronicle on a phone ------------------------------------------------------
/*
 * Below the compact breakpoint the Chronicle turns on its side: time runs down a
 * sticky spine and each post is a column under a sticky header. The failure this
 * guards is labels scrolling out of reach, so the headers are measured after a
 * long scroll rather than at rest.
 */
if (runSection('chronicle phone')) {
	console.log('\n  ── chronicle phone ──');
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
		colorScheme: 'dark'
	});
	await context.addInitScript(TOUR_SEEN_INIT);
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
	page.on('console', (m: ConsoleMessage) => {
		if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
			problems.push(`[${m.type()}] ${m.text()}`);
		}
	});

	await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await settle(page);

	ok('the phone chronicle is the vertical layout', (await page.locator('.cv-strip').count()) === 1);
	const overflow = (await page.evaluate(
		`document.documentElement.scrollWidth - window.innerWidth`
	)) as number;
	ok('the phone chronicle does not overflow the page', overflow <= 0, `${overflow}px`);

	const painted = (await page.evaluate(`(() => {
		let n = 0;
		for (const r of document.querySelectorAll('.cv .tb-svg rect')) {
			const b = r.getBoundingClientRect();
			if (b.width > 0 && b.height > 0) n++;
		}
		return n;
	})()`)) as number;
	ok('at least one tenure block is painted', painted > 0, `${painted} blocks`);

	// Scroll the strip a long way down; every header must still sit at its top.
	const heads = (await page.evaluate(`(async () => {
		const strip = document.querySelector('.cv-strip');
		strip.scrollTop = 1500;
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const top = strip.getBoundingClientRect().top;
		const hs = Array.from(document.querySelectorAll('.cv-col-head'));
		const off = hs.map((h) => Math.round(h.getBoundingClientRect().top - top));
		return { scrolled: strip.scrollTop, n: hs.length, worst: Math.max(...off.map(Math.abs)) };
	})()`)) as { scrolled: number; n: number; worst: number };
	ok(
		'column headers stay pinned after a long scroll',
		heads.scrolled >= 1500 && heads.n > 0 && heads.worst <= 1,
		`scrolled ${heads.scrolled}px, ${heads.n} headers, worst offset ${heads.worst}px`
	);

	// Tapping an event on the spine opens its record.
	const picked = (await page.evaluate(`(() => {
		const strip = document.querySelector('.cv-strip').getBoundingClientRect();
		const marks = Array.from(document.querySelectorAll('.cv-mark[aria-label]:not([aria-haspopup])'));
		const vis = marks.find((m) => {
			const v = m.querySelector('.cv-mark-vis').getBoundingClientRect();
			return v.top > strip.top + 80 && v.bottom < strip.bottom - 40;
		});
		if (!vis) return false;
		vis.setAttribute('data-smoke', 'pick');
		return true;
	})()`)) as boolean;
	ok('an event dot is in view on the spine', picked);
	if (picked) {
		await page.locator('[data-smoke=pick] .cv-mark-vis').tap();
		await page.waitForTimeout(600);
		ok('tapping an event dot opens the inspector', (await page.locator('.inspector').count()) === 1);
	}

	ok('phone chronicle console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
	await context.close();
}

/*
 * The phone review: what a reader on a 390px screen must never meet again.
 * Labels over the columns, a record sheet that will not step aside, a tour
 * that blocks the page, a shared link that opens nothing, a reading line that
 * cannot reach the ends, a modal that lets focus escape.
 */
if (runSection('phone review')) {
	console.log('\n  ── phone review ──');
	const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
	const ds = GRAPH_SNAPSHOT as unknown as {
		meta: { cutoff: number };
		eras: { interval: { startEarliest: number } }[];
		events: { id: string; rupture?: boolean; basis: string; interval: { startEarliest: number } }[];
	};
	const firstYear = new Date(Math.min(...ds.eras.map((e) => e.interval.startEarliest))).getUTCFullYear();
	const lastYear = new Date(ds.meta.cutoff).getUTCFullYear();
	const rupture = ds.events
		.filter((e) => e.rupture && (e.basis === 'documented' || e.basis === 'reported'))
		.sort((a, b) => b.interval.startEarliest - a.interval.startEarliest)[0];

	const context = await browser.newContext(phone);
	await context.addInitScript(TOUR_SEEN_INIT);
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));

	// A shared event link opens its record and focuses it.
	await page.goto(BASE + '/chronicle?id=' + rupture.id, { waitUntil: 'networkidle' });
	await settle(page);
	await page.waitForTimeout(600);
	ok('a shared event link opens its record on a phone', (await page.locator('.inspector').count()) === 1, rupture.id);
	ok('a shared event link focuses the event on the canvas', (await page.locator('.cv-focus').count()) === 1);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);

	// Following a cause or consequence moves the record, and the highlight moves with it.
	const chained = (ds.events as { id: string; basis: string; causes?: string[]; consequences?: string[] }[]).find(
		(e) =>
			(e.basis === 'documented' || e.basis === 'reported') &&
			[...(e.causes ?? []), ...(e.consequences ?? [])].some((id) =>
				ds.events.some((x) => x.id === id && (x.basis === 'documented' || x.basis === 'reported'))
			)
	);
	ok('the dataset has an event with a linked event', chained !== undefined);
	if (chained) {
		await page.goto(BASE + '/chronicle?id=' + chained.id, { waitUntil: 'networkidle' });
		await settle(page);
		await page.waitForTimeout(600);
		await page.locator('.inspector .refs button.ref').first().click();
		await page.waitForTimeout(600);
		ok('following a linked event keeps the event highlighted', (await page.locator('.cv-focus').count()) === 1, chained.id);
		await page.keyboard.press('Escape');
		await page.waitForTimeout(500);
	}

	// Nothing is labelled over the columns; rupture lines cross every column.
	ok('no rupture label sits over the columns', (await page.locator('.cv-rupture-chip').count()) === 0);
	const widths = (await page.evaluate(`(() => {
		const strip = document.querySelector('.cv-strip');
		const rule = document.querySelector('.cv-rupture');
		return { track: strip.scrollWidth, rule: rule ? Math.round(rule.getBoundingClientRect().width) : 0 };
	})()`)) as { track: number; rule: number };
	ok('a rupture line spans every column', widths.rule >= widths.track - 1, `${widths.rule}px of ${widths.track}px`);

	// The reading line reaches both ends of the record.
	const year = async (top: 'start' | 'end') => {
		await page.evaluate(`(() => { const s = document.querySelector('.cv-strip'); s.scrollTop = ${top === 'start' ? 0 : 's.scrollHeight'}; })()`);
		await page.waitForTimeout(500);
		const text = (await page.locator('.readout-btn').first().innerText()) || '';
		return Number((text.match(/\d{4}/) || ['0'])[0]);
	};
	const atStart = await year('start');
	const atEnd = await year('end');
	ok('the reading line reaches the first year', atStart === firstYear, `${atStart} vs ${firstYear}`);
	ok('the reading line reaches the last year', atEnd === lastYear, `${atEnd} vs ${lastYear}`);
	await page.waitForTimeout(1900);
	ok('the date chip fades once the canvas stops', (await page.locator('.cv-rl-chip.on').count()) === 0);

	// The record sheet steps aside when the reader goes back to the canvas.
	await page.evaluate(`(() => { const s = document.querySelector('.cv-strip'); s.scrollTop = s.scrollHeight / 2; })()`);
	await page.waitForTimeout(400);
	const block = (await page.evaluate(`(() => {
		const strip = document.querySelector('.cv-strip').getBoundingClientRect();
		const b = Array.from(document.querySelectorAll('.cv .tb')).find((el) => {
			const r = el.getBoundingClientRect();
			const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 20);
			return r.width > 0 && y > strip.top + 70 && y < strip.top + 300 && document.elementFromPoint(x, y)?.closest('.tb') === el;
		});
		if (!b) return false;
		b.setAttribute('data-smoke', 'tb');
		return true;
	})()`)) as boolean;
	ok('a tenure block is tappable in view', block);
	if (block) {
		const r = await page.locator('[data-smoke=tb]').boundingBox();
		await page.touchscreen.tap(r!.x + r!.width / 2, r!.y + Math.min(r!.height / 2, 20));
		await page.waitForTimeout(700);
		ok('tapping a post opens its record', (await page.locator('.inspector:not(.tucked)').count()) === 1);
		/*
		 * Touch the canvas clear of blocks, spine marks and chrome: a tap that
		 * lands on a spine event selects that event instead, and a new
		 * selection legitimately brings the sheet back at peek height rather
		 * than tucking it. The point is found, not fixed, for the same reason
		 * the block above is found.
		 */
		const clear = (await page.evaluate(`(() => {
			const strip = document.querySelector('.cv-strip').getBoundingClientRect();
			for (let y = strip.top + 90; y < strip.top + 320; y += 18) {
				for (let x = strip.left + 90; x < strip.right - 30; x += 24) {
					const el = document.elementFromPoint(x, y);
					if (el && !el.closest('.tb, .cv-mark, .cv-spine-inner, .inspector, .dock, .menubar, .cv-col-head, button, a')) return { x, y };
				}
			}
			return null;
		})()`)) as { x: number; y: number } | null;
		ok('a clear canvas point is in view to touch', clear !== null);
		if (clear) await page.touchscreen.tap(clear.x, clear.y);
		await page.waitForTimeout(700);
		const tucked = (await page.evaluate(`(() => {
			const el = document.querySelector('.inspector.tucked');
			return el ? Math.round(el.getBoundingClientRect().height) : 0;
		})()`)) as number;
		ok('touching the canvas tucks the record to its title bar', tucked > 0 && tucked <= 120, `${tucked}px`);
		await page.locator('.inspector').tap();
		await page.waitForTimeout(600);
		ok('tapping the tucked record brings it back', (await page.locator('.inspector:not(.tucked)').count()) === 1);
		await page.keyboard.press('Escape');
		await page.waitForTimeout(500);
	}

	// One standing row, and its options behind one button.
	await page.locator('.cv-opts').tap();
	await page.waitForTimeout(500);
	ok('the view options hold the scale and the list', (await page.locator('.cv-sheet .cv-zoom').count()) === 1 && (await page.locator('.cv-sheet .cv-toggle').count()) === 1);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);

	// The Views sheet keeps focus and gives it back.
	await page.locator('.viewbtn').tap();
	await page.waitForTimeout(500);
	let escaped = 0;
	for (let i = 0; i < 40; i++) {
		await page.keyboard.press('Tab');
		if (!(await page.evaluate(`!!document.activeElement?.closest('.vs')`))) escaped++;
	}
	ok('focus stays inside the open Views sheet', escaped === 0, `${escaped} of 40 tabs escaped`);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(400);
	ok('closing the Views sheet returns focus to its button', (await page.evaluate(`!!document.activeElement?.classList.contains('viewbtn')`)) as boolean);

	ok('phone review console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
	await context.close();

	// A first visit on a phone is invited to the tour, never blocked by it.
	const fresh = await browser.newContext(phone);
	await fresh.addInitScript(`(() => { try { sessionStorage.setItem('deeptunisia:booted', '1'); } catch {} })()`);
	const first = await fresh.newPage();
	await first.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await first.waitForTimeout(1500);
	ok('a first phone visit shows the tour invitation', (await first.locator('.tour-invite').count()) === 1);
	ok('a first phone visit is not blocked by the tour', (await first.locator('.catch').count()) === 0);
	await first.touchscreen.tap(200, 400);
	await first.waitForTimeout(400);
	ok('using the page retires the invitation', (await first.locator('.tour-invite').count()) === 0);
	await fresh.close();
}

// --- Connections are records ------------------------------------------------
/*
 * A relationship used to be a hover tooltip in the corner of the canvas: the only
 * object in the project you could see but not address. Since almost every contested
 * claim in this dataset is an edge rather than a node, that mattered — so the card,
 * and specifically its route into the Agora, is asserted rather than assumed.
 */
if (runSection('connections')) {
console.log('\n  ── connections ──');
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
	page.on('console', (m: ConsoleMessage) => {
		/*
		 * Older builds wrote the lens through raw history.replaceState, so SvelteKit's
		 * dev-mode advisory fires on the lens writes this section performs. It
		 * is dev-only noise, pinned by the deep-link section's own assertions,
		 * not an error in the flows under test.
		 */
		if (m.text().includes('Avoid using `history.pushState')) return;
		if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
			problems.push(`[${m.type()}] ${m.text()}`);
		}
	});

	/*
	 * The `all` lens, not the default reading.
	 *
	 * Measurement edges (`flow-*`) are drawn only when the trade and debt
	 * family is on, and the older `?mode=all` link still turns every family on
	 * (NetworkView reads it beside `?ties=`). This section is about connections
	 * as records, so it asks for the lens that holds every edge. That is also
	 * what makes the `.edge.measurement` count below meaningful: under the
	 * default lens it is legitimately 0.
	 */
	await page.goto(BASE + '/network?mode=all', { waitUntil: 'networkidle' });
	await settle(page);

	/*
	 * The camera must have measured itself.
	 *
	 * Its viewBox IS cam.vw/vh, so a 1×1 viewBox on a 1400px canvas means the camera
	 * never initialised — nodes still draw, but every lane header and label is culled
	 * as off-screen and the zoom readout is computed against a one-pixel viewport. It
	 * happened in a real browser and produced no error of any kind. Playwright's
	 * ResizeObserver fires reliably, so this assertion is unlikely to fail here; it is
	 * the written-down invariant, and it will catch a regression that stops fit()
	 * running at all.
	 */
	const cam = (await page.evaluate(`(() => {
		const svg = document.querySelector('.canvas svg');
		const box = document.querySelector('.canvas');
		if (!svg || !box) return null;
		const vb = (svg.getAttribute('viewBox') || '').split(/\\s+/).map(Number);
		return { vbW: vb[2] || 0, boxW: Math.round(box.getBoundingClientRect().width) };
	})()`)) as { vbW: number; boxW: number } | null;
	ok(
		'the camera measured its viewport',
		Boolean(cam && cam.boxW > 100 && Math.abs(cam.vbW - cam.boxW) <= 2),
		cam ? `viewBox ${Math.round(cam.vbW)} vs canvas ${cam.boxW}` : 'no canvas'
	);

	/*
	 * Measurements are derived at runtime, never authored in
	 * data/relationships.yaml.  Require the witness only when the committed
	 * snapshot has a positive top-20 flow and the same ISO2 already resolves to a
	 * graph institution.  A fresh clone, an old snapshot, or a snapshot whose
	 * partners have no graph record therefore degrades to a passing no-witness
	 * branch rather than forcing a machine-generated relationship into canonical
	 * data.  `.edge.measurement` is the DOM encoding of `id.startsWith('flow-')`
	 * (NetworkView's `isMeasurementEdge`), so this does not depend on a fabricated
	 * relationship id being added to the graph.
	 */
	/*
	 * Measurement edges render only with the trade and debt family on; the
	 * default lens leaves them out by design (a flow deep link turns that family
	 * on for exactly that reason). The page above asked for every family by URL;
	 * this counts the witness there, then opens a clean page to prove the
	 * default lens withholds them.
	 */
	const flowEndpoints = graphBackedFlowEndpoints(NETWORK_DEFAULT_YEAR);
	const measurementEdges = await page.locator('.edge.measurement').count();
	ok(
		'network renders a flow- edge only for a snapshot-backed graph endpoint',
		flowEndpoints.length === 0 || measurementEdges > 0,
		flowEndpoints.length
			? `${measurementEdges} measurement edges in All for ${flowEndpoints.slice(0, 3).join(', ')}`
			: 'no committed snapshot endpoint requires a flow edge'
	);
	{
		const plain = await context.newPage();
		await plain.goto(BASE + '/network', { waitUntil: 'networkidle' });
		await settle(plain);
		const defaultLens = await plain.locator('.edge.measurement').count();
		ok(
			'the default lens withholds measurement edges',
			flowEndpoints.length === 0 || defaultLens === 0,
			`${defaultLens} measurement edges in the default lens`
		);
		await plain.close();
	}

	/*
	 * Clicking a node on the canvas.
	 *
	 * Untested until now, and that gap hid a real defect: the gesture layer took
	 * pointer capture on pointerdown, and an active capture makes the browser retarget
	 * the compatibility `click` event to the capturing element — so every tap on a node
	 * was delivered to the container and the node itself never saw it. Capture is now
	 * deferred until the pointer has actually moved.
	 *
	 * The target cannot be `.first()`. The lane-header band is HTML over the canvas
	 * and overlays the first row of nodes in every lane — the four service
	 * institutions sit directly under the "Security" header, so the topmost node is
	 * unreachable by any pointer (Playwright's actionability check refuses, and a
	 * human click would hit the header too). Scan for the first node whose centre is
	 * clear of the header buttons and click its exact centre — the gesture layer
	 * measures from the real pointer position, so this exercises the same path as a
	 * tap on a reachable node.
	 */
	const nodeTarget = (await page.evaluate(`(() => {
		const nodes = Array.from(document.querySelectorAll('.node'));
		const lanes = Array.from(document.querySelectorAll('.vlane')).map(function (b) {
			const r = b.getBoundingClientRect();
			return { l: r.left, t: r.top, r: r.right, b: r.bottom };
		});
		const hit = function (x, y) {
			return lanes.some(function (l) { return x >= l.l && x <= l.r && y >= l.t && y <= l.b; });
		};
		for (const n of nodes) {
			const r = n.getBoundingClientRect();
			if (r.width === 0 || r.height === 0) continue;
			const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
			if (!hit(cx, cy)) return { x: cx, y: cy };
		}
		return null;
	})()`)) as { x: number; y: number } | null;
	ok(
		'a canvas node is reachable by the pointer',
		Boolean(nodeTarget),
		nodeTarget ? `x=${Math.round(nodeTarget.x)} y=${Math.round(nodeTarget.y)}` : 'every node sits under a lane header'
	);
	if (nodeTarget) {
		await page.mouse.click(nodeTarget.x, nodeTarget.y);
		await page.waitForTimeout(700);
		ok('clicking a node on the canvas selects it', (await page.locator('.inspector').count()) === 1);
	}
	await page.keyboard.press('Escape');
	await page.waitForSelector('.inspector', { state: 'detached', timeout: 2500 }).catch(() => {});
	await page.waitForTimeout(120);

	// Driven from the table row rather than by hunting for a curve's pixels: that
	// button is also the keyboard route, so testing it covers both.
	await page.locator('.a11y summary').click();
	await page.waitForTimeout(200);
	await page.locator('.rowopen').first().click();
	await page.waitForTimeout(700);

	ok('a connection opens a card', (await page.locator('.edgecard .card').count()) === 1);
	ok('the card names both ends', (await page.locator('.edgecard .end').count()) === 2);
	ok('the pinned edge is marked on the map', (await page.locator('.edge.pinned').count()) >= 1);

	/*
	 * The card's community doors, gated like the rest of the Agora.
	 *
	 * Closed: the discuss/propose doors must be present, marked coming soon, and
	 * NOT navigate — an anchor with a working href would be a live door onto a
	 * room that does not exist yet. Open: they are the real links into /agora,
	 * and the relationship target must be in the discuss href.
	 */
	if (AGORA_OPEN) {
		const href = await page.locator('.edgecard a.cbtn').first().getAttribute('href');
		ok(
			'the card can be discussed as a relationship',
			Boolean(href && href.includes('target_type=relationship')),
			String(href)
		);
	} else {
		ok(
			'the card keeps both community doors, marked coming soon',
			(await page.locator('.edgecard .cbtn.soon').count()) >= 2,
			`${await page.locator('.edgecard .cbtn.soon').count()} doors`
		);
		ok(
			'the discuss door still names its record',
			(await page.locator('.edgecard [data-target="relationship"]').count()) >= 1,
			'the relationship target is carried on the door'
		);
		ok(
			'the closed doors do not navigate',
			(await page.locator('.edgecard a.cbtn').count()) === 0,
			'no live discuss/propose anchors'
		);
	}

	// Clicking an endpoint has to leave the card and select the person, or the card is
	// a dead end in a graph of three hundred nodes.
	await page.locator('.edgecard .end').first().click();
	await page.waitForTimeout(600);
	ok('an endpoint selects that entity', (await page.locator('.inspector').count()) === 1);
	ok('choosing an endpoint closes the card', (await page.locator('.edgecard').count()) === 0);

	/*
	 * A connection has to be citable, which means it has to have a URL. This is the
	 * round trip: the entity panel offers a link, and the Network honours it by
	 * opening that exact edge. Asserted rather than assumed, because a deep link that
	 * silently lands on the overview looks like it worked.
	 */
	const relLink = await page.locator('.r-act a').first().getAttribute('href');
	ok(
		'the entity panel links a relationship to the map',
		Boolean(relLink && relLink.startsWith('/network?rel=')),
		String(relLink)
	);

	/*
	 * The entity panel emits a plain `/network?rel=<id>`; carry the older `all`
	 * lens beside it. A bare `?rel=` would also land, because a deep link turns
	 * on the family its tie belongs to, but `?mode=` is still part of the
	 * deep-link contract (NetworkView reads it beside `?ties=`), and links
	 * shared before the families existed carry it, so this round trip exercises
	 * that older parameter.
	 */
	const relUrl = new URL(relLink!, BASE);
	relUrl.searchParams.set('mode', 'all');
	await page.goto(relUrl.toString(), { waitUntil: 'networkidle' });
	await page.waitForTimeout(2000);
	/*
	 * The card renders as soon as the pin lands; the drawn edge follows the
	 * entrance animation, so wait for the mark too before counting. Both
	 * assertions still fail when either never arrives.
	 */
	await page.locator('.edgecard .card').first().waitFor({ state: 'attached', timeout: 10_000 }).catch(() => {});
	await page.locator('.edge.pinned').first().waitFor({ state: 'attached', timeout: 10_000 }).catch(() => {});
	ok('that link opens the connection', (await page.locator('.edgecard .card').count()) === 1);
	ok('and marks it on the map', (await page.locator('.edge.pinned').count()) >= 1);

	/*
	 * Connections must be findable, not only clickable. They are the records people
	 * argue about, and until they were indexed the only way to reach one was to know
	 * where on the map it was drawn.
	 */
	await page.keyboard.press('/');
	await page.waitForTimeout(300);
	await page.keyboard.type('Trabelsi');
	await paletteReady(page);
	const kinds = await page.evaluate(
		"Array.from(document.querySelectorAll('.palette li')).map(function (l) { return l.textContent || ''; }).join('|')"
	);
	ok('search finds connections', String(kinds).includes('→'), String(kinds).slice(0, 90));
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);

	ok('connection console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
	await page.screenshot({ path: join(OUT, 'connection.png') });
	await context.close();
}

// --- The network's readings and its legend -----------------------------------
/*
 * The view and the lens live in the URL, and a selection must not drop them.
 * SvelteKit's replaceState is shallow routing and leaves page.url at the last
 * navigation, so NetworkView and the layout's ?id= write both build on
 * location.href. The legend's open state is the reader's: a pan does not undo
 * it, and a reload remembers it.
 */
if (runSection('network readings')) {
	console.log('\n  ── network readings ──');
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
	await page.goto(BASE + '/network', { waitUntil: 'networkidle' });
	await settle(page);

	await page.getByRole('radio', { name: 'Dots' }).click();
	await page.waitForTimeout(300);
	ok('choosing Dots puts it in the URL', new URL(page.url()).searchParams.get('view') === 'dots', page.url());

	await page.locator('button.fam').last().click();
	await page.waitForTimeout(200);
	const afterLens = new URL(page.url()).searchParams;
	ok('a lens change keeps the view', afterLens.get('view') === 'dots' && afterLens.has('ties'), page.url());

	const picked = (await page.evaluate(`(() => {
		const b = document.querySelector('.dp');
		if (!b) return null;
		b.click();
		return b.getAttribute('data-id');
	})()`)) as string | null;
	await page.waitForTimeout(400);
	const afterPick = new URL(page.url()).searchParams;
	ok(
		'a selection keeps the view and the lens',
		!!picked && afterPick.get('id') === picked && afterPick.get('view') === 'dots' && afterPick.has('ties'),
		page.url()
	);

	await page.reload({ waitUntil: 'networkidle' });
	await settle(page);
	ok('a reload opens the same reading', (await page.getByRole('radio', { name: 'Dots' }).getAttribute('aria-checked')) === 'true');

	await page.locator('.legend > summary').click();
	await page.waitForTimeout(150);
	const box = await page.locator('.canvas').boundingBox();
	if (box) {
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2 - 160, box.y + box.height / 2 - 60, { steps: 6 });
		await page.mouse.up();
		await page.mouse.wheel(0, -300);
		await page.waitForTimeout(300);
	}
	const legendOpen = () => page.evaluate(`document.querySelector('.legend')?.open === true`) as Promise<boolean>;
	ok('the legend stays open through a pan and a zoom', await legendOpen());
	await page.reload({ waitUntil: 'networkidle' });
	await settle(page);
	ok('the legend remembers the reader', await legendOpen());

	/*
	 * A link to a chamber member's party tie, with no lens named: it turns the
	 * party family on and opens the chamber's bundle, whose party it selects.
	 * The selection is written during the page's first effects, before the
	 * router is ready, which used to throw and leave ?id= unwritten.
	 *
	 * The fixture is a member of the chamber sitting at the default date: a
	 * past term's tie is not drawn in a bundle at the cutoff, so its link
	 * lands on the fallback person selection instead, by design.
	 */
	await page.goto(BASE + '/network?rel=rel-abderrazak-aouidet-arp23-ligne-nationale-souveraine', { waitUntil: 'networkidle' });
	await settle(page);
	await page.waitForTimeout(400);
	const bundled = new URL(page.url()).searchParams;
	ok(
		'a bundled party-tie link turns the family on and selects the party',
		(bundled.get('ties') ?? '').includes('party') && bundled.get('id') === 'arp23-ligne-nationale-souveraine',
		page.url()
	);

	/*
	 * A drag that starts on a name pans; it never selects text. And moving from
	 * seat to seat keeps the map dimmed across the gaps between them, rather
	 * than lighting everything and dimming it again on each gap.
	 */
	await page.goto(BASE + '/network', { waitUntil: 'networkidle' });
	await settle(page);
	const nm = await page.locator('.seat .nm').nth(3).boundingBox();
	if (nm) {
		await page.mouse.move(nm.x + 4, nm.y + 4);
		await page.mouse.down();
		await page.mouse.move(nm.x + 300, nm.y + 160, { steps: 10 });
		await page.mouse.up();
	}
	ok('a drag across names selects no text', (await page.evaluate('String(getSelection())')) === '');
	// A fresh page: the drag above leaves the map gliding under a still pointer.
	await page.reload({ waitUntil: 'networkidle' });
	await settle(page);
	const seatsAt = (await page.evaluate(`(() => Array.from(document.querySelectorAll('.seat')).map((el) => [el, el.getBoundingClientRect()]).filter(([el, r]) => r.width > 20 && r.top > 120 && r.bottom < innerHeight - 40 && r.left > 0 && r.right < innerWidth && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.seat') === el).slice(0, 12).map(([, r]) => [r.left + r.width / 2, r.top + r.height / 2]))()`)) as [number, number][];
	if (seatsAt.length) await page.mouse.move(seatsAt[0][0], seatsAt[0][1]);
	await page.waitForTimeout(60);
	// Every frame of the sweep: a frame with nothing dimmed is the flicker.
	await page.evaluate(`(() => { window.__lit = 0; window.__watch = true; const f = () => { if (!document.querySelector('.seat.dim')) window.__lit++; if (window.__watch) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
	for (const [x, y] of seatsAt.slice(1)) await page.mouse.move(x, y, { steps: 6 });
	const lit = (await page.evaluate('(() => { window.__watch = false; return window.__lit; })()')) as number;
	ok('moving between seats keeps the map dimmed', seatsAt.length > 4 && lit === 0, `${lit} frames lit the whole map across ${Math.max(0, seatsAt.length - 1)} moves`);
	await page.mouse.move(2, 2);

	// A chamber's rank and file hold a seat but are counted on its bar: the
	// notice says so instead of "no post held". The fixture sits in the
	// chamber at the default date, for the reason the bundled tie above does.
	await page.goto(BASE + '/network?id=abderrazak-aouidet', { waitUntil: 'networkidle' });
	await settle(page);
	const memberNote = (await page.locator('.offmap').innerText().catch(() => '')).trim();
	ok('a chamber member off the map is said to be counted in its seats', /sits in/.test(memberNote) && !/no post held/.test(memberNote), memberNote.slice(0, 90));

	ok('network readings console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
	await context.close();
}

// --- The Agora record rail --------------------------------------------------
/*
 * The landing page's headline promise made physical: the record an argument is
 * anchored to stays beside it. An anchored Agora URL renders EntityPanel /
 * RecordPanel inline in `.rail` (embedded mode: the panels drop their close
 * button and the rail gets the propose door only), and on phones the rail
 * starts collapsed behind a `.rail-toggle` button.
 *
 * The section branches on AGORA_OPEN because the same URL under a closed gate
 * must still render the coming-soon banner and must not grow a rail or a
 * toggle. The desktop labels (panel.discuss / agora.rail.show) are asserted in
 * English: the default context carries no locale, and this is about which
 * doors exist, not about translation.
 */
if (runSection('agora rail')) {
	console.log('\n  ── agora rail ──');
	const AGORA_RAIL = '/agora?target_type=person&target_id=bourguiba&label=Habib%20Bourguiba';

	if (!AGORA_OPEN) {
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await page.goto(BASE + AGORA_RAIL, { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		ok('closed/agora anchored URL still renders the coming-soon banner', (await page.locator('.soon').count()) === 1);
		ok('closed/agora renders no record rail', (await page.locator('.rail').count()) === 0);
		ok('closed/agora renders no rail toggle', (await page.locator('.rail-toggle').count()) === 0);
		await page.close();
		await context.close();
	} else {
		// Wide screen: both columns, no toggle.
		{
			const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: 'dark' });
			// A returning reader: the tour's click-catcher otherwise swallows taps while
			// it is up, and this section is about the rail, not the first-visit tour.
			// The value must match TOUR_VERSION in $lib/shell/tour.svelte.ts.
			await context.addInitScript(`(() => { try { localStorage.setItem('deeptunisia:tour', '2'); } catch {} })()`);
			const page = await context.newPage();
			const problems: string[] = [];
			page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
			page.on('console', (m) => {
				if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
					problems.push(`[${m.type()}] ${m.text()}`);
				}
			});

			await page.goto(BASE + AGORA_RAIL, { waitUntil: 'networkidle', timeout: 30_000 });
			await settle(page);

			ok(
				'open/agora client renders the privacy notice',
				(await page.locator('.agora').count()) === 1 && (await page.locator('.privacy').count()) === 1
			);
			ok(
				'wide/agora rail is visible without a toggle',
				(await page.locator('.rail').isVisible()) && (await page.locator('.rail-toggle').isHidden())
			);
			ok(
				'wide/agora rail names the anchored record',
				((await page.locator('.rail').innerText()) || '').includes('Bourguiba')
			);
			ok(
				'wide/agora rail body carries the record',
				((await page.locator('.rail-body').innerText()) || '').length > 40
			);
			// Embedded panels are inline viewers: their close button belongs to the
			// shell Inspector, where closing means clearing the global selection.
			ok(
				'wide/agora rail panels hide their close button',
				(await page.locator('.rail .close').count()) === 0,
				`${await page.locator('.rail .close').count()} close buttons`
			);

			// The rail is a viewer, not a second Agora: the doors it carries are
			// propose doors, never Discuss — a Discuss door beside an open discussion
			// would navigate away from the thread the reader is already in.
			const railDoors = page.locator('.rail a.cbtn');
			const proposeDoors = page.locator('.rail a.cbtn', { hasText: translate('en', 'panel.propose') });
			const discussDoors = page.locator('.rail a.cbtn', { hasText: translate('en', 'panel.discuss') });
			const doorCount = await railDoors.count();
			const proposeCount = await proposeDoors.count();
			const discussCount = await discussDoors.count();
			ok(
				'wide/agora rail doors are propose doors',
				doorCount >= 1 && proposeCount === doorCount,
				`${proposeCount}/${doorCount} propose`
			);
			ok('wide/agora rail has no Discuss link', discussCount === 0, `${discussCount} Discuss doors`);

			/*
			 * The collapse fix. The rail-bar control hides the rail, and at desktop
			 * width the context-bar toggle that reopens it used to be hidden too, which
			 * left no way back. Collapse through the rail bar, then reopen through the
			 * context bar, and assert both states.
			 */
			const collapse = page.locator('.rail-bar .rail-collapse');
			ok(
				'wide/agora rail-bar carries a collapse control',
				(await collapse.count()) === 1 && (await collapse.isVisible()),
				`${await collapse.count()} control(s)`
			);
			await collapse.click();
			await page.waitForTimeout(250);
			ok('wide/agora collapsed rail is hidden', !(await page.locator('.rail').isVisible()));
			const reopen = page.locator('.context .rail-toggle');
			ok(
				'wide/agora collapsed rail leaves a visible toggle in the context bar',
				await reopen.isVisible(),
				`${await reopen.count()} toggle(s)`
			);
			ok(
				'wide/agora reopen toggle says what it does',
				((await reopen.innerText()) || '').trim() === translate('en', 'agora.rail.show'),
				await reopen.innerText()
			);
			await reopen.click();
			await page.waitForTimeout(250);
			ok('wide/agora toggle reopens the rail', await page.locator('.rail').isVisible());

			ok('wide/agora rail console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
			await page.screenshot({ path: join(OUT, 'agora-rail.png') });
			await page.close();
			await context.close();
		}

		// Phone: the thread comes first; the toggle is the way to the record.
		{
			const context = await browser.newContext({
				viewport: { width: 390, height: 844 },
				isMobile: true,
				hasTouch: true,
				colorScheme: 'dark'
			});
			// Same returning-reader state as the wide pass: the toggle has to be
			// tappable, and the tour catcher is not what this section is testing.
			// The value must match TOUR_VERSION in $lib/shell/tour.svelte.ts.
			await context.addInitScript(`(() => { try { localStorage.setItem('deeptunisia:tour', '2'); } catch {} })()`);
			const page = await context.newPage();
			const problems: string[] = [];
			page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
			page.on('console', (m) => {
				if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
					problems.push(`[${m.type()}] ${m.text()}`);
				}
			});

			await page.goto(BASE + AGORA_RAIL, { waitUntil: 'networkidle', timeout: 30_000 });
			await settle(page);

			ok('phone/agora rail starts hidden', !(await page.locator('.rail').isVisible()));
			const toggle = page.locator('.rail-toggle');
			ok('phone/agora rail toggle is visible', await toggle.isVisible());
			ok(
				'phone/agora rail toggle says what it does',
				((await toggle.innerText()) || '').trim() === translate('en', 'agora.rail.show'),
				await toggle.innerText()
			);

			await toggle.click();
			await page.waitForTimeout(300);
			ok('phone/agora toggle reveals the rail', await page.locator('.rail').isVisible());
			ok(
				'phone/agora revealed rail names the anchored record',
				((await page.locator('.rail').innerText()) || '').includes('Bourguiba')
			);
			ok(
				'phone/agora rail toggle flips to hide',
				((await toggle.innerText()) || '').trim() === translate('en', 'agora.rail.hide'),
				await toggle.innerText()
			);
			ok(
				'phone/agora rail has no Discuss link',
				(await page.locator('.rail a.cbtn', { hasText: translate('en', 'panel.discuss') }).count()) === 0,
				`${await page.locator('.rail a.cbtn', { hasText: translate('en', 'panel.discuss') }).count()} Discuss doors`
			);
			ok('phone/agora rail console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
			await page.screenshot({ path: join(OUT, 'phone-agora-rail.png') });
			await page.close();
			await context.close();
		}
	}
}

// --- Anonymous Agora: the doors are locked, not hidden ----------------------
/*
 * A browser with no identity (a fresh context, no stored key) must be told what
 * an identity would unlock rather than handed a form it can fill in and never
 * submit. The addition form shows the locked notice and no submit button; the
 * proposals tab shows both propose doors disabled. The labels are asserted in
 * English: the default context carries no locale, and this is about which doors
 * are closed, not about translation.
 */
if (runSection('agora anonymous')) {
	console.log('\n  ── agora anonymous ──');
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	// A returning reader: the tour's click-catcher otherwise swallows taps while
	// it is up, and this section is about the identity gate.
	await context.addInitScript(`(() => { try { localStorage.setItem('deeptunisia:tour', '1'); } catch {} })()`);
	const page = await context.newPage();
	const problems: string[] = [];
	page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
	page.on('console', (m) => {
		if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
			problems.push(`[${m.type()}] ${m.text()}`);
		}
	});

	// The addition form asks for an identity instead of rendering the form.
	await page.goto(BASE + '/agora?add=1', { waitUntil: 'networkidle', timeout: 30_000 });
	await settle(page);
	await page.locator('.locked').first().waitFor({ state: 'attached', timeout: 5_000 }).catch(() => {});
	ok('anon/agora?add=1 renders the locked notice', (await page.locator('.locked').count()) === 1);
	const lockedTitle = ((await page.locator('.locked-title').first().innerText().catch(() => '')) || '').trim();
	ok(
		'anon/agora?add=1 locked notice names the identity requirement',
		lockedTitle === translate('en', 'agora.locked.title'),
		lockedTitle
	);
	const submit = page.locator('button', { hasText: translate('en', 'agora.add.file') });
	ok('anon/agora?add=1 renders no Submit button', (await submit.count()) === 0, `${await submit.count()} submit buttons`);

	// Both doors on the proposals tab are visible and disabled.
	await page.goto(BASE + '/agora?tab=proposals', { waitUntil: 'networkidle', timeout: 30_000 });
	await settle(page);
	await page.locator('.bar button').first().waitFor({ state: 'attached', timeout: 5_000 }).catch(() => {});
	const addDoor = page.locator('.bar button', { hasText: translate('en', 'agora.add.button') });
	const changeDoor = page.locator('.bar button', { hasText: translate('en', 'agora.propose') });
	ok('anon/agora proposals shows the addition door', (await addDoor.count()) === 1, `${await addDoor.count()} door(s)`);
	ok('anon/agora proposals addition door is disabled', await addDoor.isDisabled());
	ok('anon/agora proposals shows the change door', (await changeDoor.count()) === 1, `${await changeDoor.count()} door(s)`);
	ok('anon/agora proposals change door is disabled', await changeDoor.isDisabled());
	ok('anon/agora console clean', problems.length === 0, problems.slice(0, 3).join(' | '));

	await page.screenshot({ path: join(OUT, 'agora-anonymous.png') });
	await page.close();
	await context.close();
}

// --- One thread page: header, report dialog, identity chip ------------------
/*
 * The rail section never opens a thread, so the other half of the Agora chrome
 * went unsmoked: the copy-link control in the thread header, the report dialog's
 * details field and role="status" confirmation, and the tier chip, which is a fact
 * about the stored identity and must not render for a reader who has none.
 *
 * The thread under test comes from the public list: reads need no identity, and
 * smoke must not write to the development database. The report and whoami are
 * answered by route fulfilment for the same reason — this section asserts what
 * the interface renders, not what the server stores; test-api.ts drives the
 * server against a real database.
 *
 * When no API answers /api/threads there is no thread to open, and the section
 * says so rather than failing on a server the atlas does not own.
 */
if (runSection('agora thread')) {
	console.log('\n  ── agora thread ──');
	const listed = await fetch(`${BASE}/api/threads`, { headers: { accept: 'application/json' } })
		.then((r) => (r.ok ? r.json() : null))
		.catch(() => null);
	const threadId: string | null = listed?.items?.[0]?.id ?? null;
	/*
	 * The thread page is reached through the single-thread permalink. A deployment
	 * older than that endpoint answers 404, and there is nothing to assert against;
	 * say so rather than fail on a server the atlas does not own. It answers 200 on
	 * any build carrying the permalink, which is the one that must pass this.
	 */
	const permalink = threadId
		? await fetch(`${BASE}/api/thread?id=${encodeURIComponent(threadId)}`)
				.then((r) => r.status)
				.catch(() => 0)
		: 0;

	if (!threadId || permalink !== 200) {
		console.log(
			`  skip  no thread page to open — GET /api/thread answered ${permalink || 'nothing'}` +
				(threadId ? ' (the running API predates the thread permalink)' : ' (no threads)')
		);
	} else {
		const context = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			colorScheme: 'dark',
			permissions: ['clipboard-read', 'clipboard-write']
		});
		// A returning reader: the tour's click-catcher otherwise swallows taps.
		await context.addInitScript(`(() => { try { localStorage.setItem('deeptunisia:tour', '2'); } catch {} })()`);
		const page = await context.newPage();
		const problems: string[] = [];
		page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
		page.on('console', (m) => {
			if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
				problems.push(`[${m.type()}] ${m.text()}`);
			}
		});

		await page.goto(`${BASE}/agora?thread=${threadId}`, { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.locator('.thread').waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});

		ok('thread/agora opens the thread as its own page', await page.locator('.thread').isVisible());

		// Copy link: the permalink is a citation a reader can paste elsewhere.
		const copy = page.locator('.thread header button').first();
		ok(
			'thread/agora header renders the copy-link button',
			((await copy.textContent()) ?? '').trim() === translate('en', 'agora.copylink'),
			((await copy.textContent()) ?? '').trim()
		);
		// A clipboard write needs a focused document; a headless page that has never
		// been brought forward refuses it, which is an artefact of the harness.
		await page.bringToFront();
		await copy.click();
		const confirmed = await page
			.locator('.thread header button', { hasText: translate('en', 'agora.copied') })
			.waitFor({ state: 'visible', timeout: 2_000 })
			.then(() => true)
			.catch(() => false);
		ok(
			'thread/agora copy-link confirms the copy',
			confirmed,
			((await copy.textContent()) ?? '').trim()
		);

		// The tier chip is a fact about this browser's stored identity. A reader
		// without one is not "This browser".
		const tier = page.locator('.agora .tier');
		ok(
			'thread/agora tier chip is absent without an identity',
			(await tier.count()) === 0,
			`${await tier.count()} chip(s)`
		);

		// Report: a reason alone queues it, the details field is where the reporter
		// says what they checked, and the confirmation is announced, not just painted.
		await page
			.locator('.thread article.post button', { hasText: translate('en', 'agora.report') })
			.first()
			.click();
		const dialog = page.locator('.reasons');
		await dialog.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
		ok('thread/agora report dialog opens', await dialog.isVisible());
		ok(
			'thread/agora report dialog offers a details field',
			(await page.locator('.reasons textarea').count()) === 1,
			`${await page.locator('.reasons textarea').count()} field(s)`
		);
		ok(
			'thread/agora report dialog labels the details field',
			((await page.locator('.reasons .details span').textContent()) ?? '').trim() ===
				translate('en', 'agora.reportdetails'),
			((await page.locator('.reasons .details span').textContent()) ?? '').trim()
		);

		// One write answered locally: the interface's confirmation is what is under
		// test, and this keeps the development database read-only.
		await page.route('**/api/report', (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({ ok: true, queued: true })
			})
		);
		const status = page.locator('.reasons [role="status"]');
		await page.locator('.reasons button.reason').first().click();
		await status.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
		ok(
			'thread/agora report confirmation carries role="status"',
			(await status.count()) === 1,
			`${await status.count()} live region(s)`
		);
		ok(
			'thread/agora report confirmation says it was sent',
			((await status.innerText().catch(() => '')) || '').trim() === translate('en', 'agora.reportsent'),
			await status.innerText().catch(() => '')
		);

		// The chip's positive half. The report above minted a browser identity, so a
		// reload with whoami answered locally must render the chip.
		await page.route('**/api/whoami', (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					handle: 'anon-smoketest',
					name: null,
					note: null,
					trust_level: 0,
					can: {}
				})
			})
		);
		await page.reload({ waitUntil: 'networkidle' });
		await settle(page);
		ok(
			'thread/agora tier chip renders once an identity exists',
			(await tier.count()) === 1,
			`${await tier.count()} chip(s)`
		);

		ok('thread/agora console clean', problems.length === 0, problems.slice(0, 3).join(' | '));
		await page.screenshot({ path: join(OUT, 'agora-thread.png') });
		await page.close();
		await context.close();
	}
}

// --- Deep-link round trips -------------------------------------------------
/*
 * W2: every selection is a URL. The five entity views consume `?id=` on
 * arrival (the Inspector opens because app.selected is global), and the layout
 * keeps the URL in step with the selection; the Map carries its own `?region=`.
 * The house pattern for a deep link is cold-goto, wait, then assert the thing
 * actually happened — a link that silently lands on the overview looks
 * identical to one that worked, and so does one that renders but drops the
 * parameter from the URL.
 *
 * The guided tour is pre-dismissed for the whole context. On a first visit its
 * dismiss-key Escape also reaches the layout's keydown handler, which clears
 * app.selected — so a cold goto made while the tour is running races the deep
 * link, and the first page in a fresh context loses the selection. A returning
 * reader (tour seen) is the state every one of these pages should be in, which
 * is exactly what marking the flag sets up — the same trick the locale sweep
 * uses to pin the reader's language.
 */
if (runSection('deep-link')) {
console.log('\n  ── deep-link round trips ──');
	const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
	// The app itself treats storage-disabled contexts as "tour seen" (tour.svelte.ts);
	// the init script must tolerate the same — on about:blank (opaque origin)
	// localStorage access throws, and a pageerror on the blank document would be
	// caught by this section's console listener as if the app had crashed.
	await context.addInitScript(TOUR_SEEN_INIT);
	const problems: string[] = [];
	context.on('page', (page) => {
		page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
		page.on('console', (m) => {
			/*
			 * The W2 write hook calls the raw history.replaceState instead of
			 * $app/navigation's, so SvelteKit's dev-mode advisory fires whenever a
			 * selection is written — this section's own assertions pin that defect
			 * (the map URL and first-load-write failures), and the connections
			 * section's console-clean is the canonical witness. It is DEV-only
			 * noise here, not an error in the flows under test.
			 */
			if (m.text().includes('Avoid using `history.pushState') ) return;
			if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
				problems.push(`[${m.type()}] ${m.text()}`);
			}
		});
	});

	// bourguiba is a real person id in data/people.yaml; each entity view must
	// open the Inspector on arrival and must not let the write hook strip the
	// parameter — a view that fails to consume ?id= leaves app.selected null,
	// which the write hook would delete from the URL. Network already consumed
	// ?id= before W2; the other four are the new consumers, kept as one loop so
	// a regression in the shared module fails on every route at once.
	for (const path of ['/chronicle', '/now', '/atlas', '/rankings', '/network']) {
		const page = await context.newPage();
		await page.goto(BASE + path + '?id=bourguiba', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.waitForTimeout(1500);
		ok(
			`deep-link ${path}?id=bourguiba opens the inspector`,
			(await page.locator('.inspector').count()) === 1
		);
		ok(
			`deep-link ${path}?id=bourguiba keeps the selection in the URL`,
			page.url().includes('id=bourguiba'),
			page.url().replace(BASE, '')
		);
		await page.close();
	}

	/*
	 * The governorate map is the world view at country scale now, so this route
	 * forwards instead of rendering its own shell. The contract is that an old
	 * link still lands on the unified view; the region parameter is asserted
	 * separately in the world section, where the URL contract is pinned.
	 */
	{
		const page = await context.newPage();
		await page.goto(BASE + '/map?region=gov-tunis', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.waitForTimeout(2000);
		ok(
			'deep-link /map forwards into the world view',
			/\/world/.test(page.url()) && (await page.locator('.worldpage').count()) === 1,
			page.url().replace(BASE, '')
		);
		ok(
			'deep-link /map keeps the toolbar',
			(await page.locator('.toolbar').count()) === 1
		);
		ok(
			'deep-link /map keeps the region in the URL',
			page.url().includes('region=gov-tunis'),
			page.url().replace(BASE, '')
		);
		ok(
			'deep-link /map names the governorate in the trail',
			(await page.locator('.trail').innerText()).includes('Tunis')
		);
		await page.close();
	}

	/*
	 * The globe's own routes in and out: a pill straight into the government, and
	 * a step-back that climbs one scale at a time until the world is whole.
	 */
	{
		const page = await context.newPage();
		await page.goto(BASE + '/world', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.waitForTimeout(1500);
		await page.locator('.dives .dive').nth(2).click();
		await page.waitForTimeout(1800);
		ok('the globe offers a government pill and it opens the lens', (await page.locator('.government').count()) === 1);
		await page.locator('.step-back').click();
		await page.waitForTimeout(1400);
		ok(
			'the step-back returns to the country map',
			(await page.locator('.toolbar.inside').count()) === 1 && (await page.locator('.government').count()) === 0
		);
		await page.locator('.step-back').click();
		await page.waitForTimeout(1600);
		ok(
			'and again to the world, where the pills return',
			(await page.locator('.toolbar.inside').count()) === 0 && (await page.locator('.dives').count()) === 1
		);
		await page.close();
	}

	/*
	 * The lens switch is a click path, not a URL load. The read-back effect once
	 * subscribed to the view it was writing, so every click on Parliament or
	 * Government was overwritten with the globe a moment later. Load the map,
	 * click through, and assert that the lens and the URL both moved.
	 */
	{
		const page = await context.newPage();
		await page.goto(BASE + '/world?at=tunisia', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.waitForTimeout(1500);
		await page.getByRole('radio', { name: /parliament/i }).first().click();
		await page.waitForTimeout(1800);
		ok('a lens click opens the parliament', (await page.locator('.parliament').count()) === 1);
		ok('a lens click writes the lens to the URL', page.url().includes('view=parliament'), page.url().replace(BASE, ''));
		await page.getByRole('radio', { name: /government/i }).first().click();
		await page.waitForTimeout(1800);
		ok('a second lens click opens the government', (await page.locator('.government').count()) === 1);
		await page.close();
	}

	/*
	 * A dated civic link has to open on that date, and a claim the record itself
	 * grades unsubstantiated has to sit below the default floor rather than draw
	 * as a holder. 15 February 2011 has one: the interior minister of the time.
	 */
	{
		const page = await context.newPage();
		await page.goto(BASE + '/world?view=government&t=2011-02-15', {
			waitUntil: 'networkidle',
			timeout: 30_000
		});
		await settle(page);
		await page.waitForTimeout(1500);
		const dateLine = (await page.locator('.head .mono').first().innerText()) || '';
		ok('a dated government link opens on its date', dateLine.includes('2011'), dateLine.replace(/\n/g, ' '));
		ok(
			'an unsubstantiated post waits below the default floor',
			(await page.locator('.slot.below').count()) >= 1
		);
		ok(
			'and the tree names the floor on it',
			((await page.locator('.slot.below .dash').first().innerText()) || '').length > 0,
			await page.locator('.slot.below .dash').first().innerText()
		);
		await page.close();
	}

	/*
	 * The trap guard. /data does not consume entity links, so a deep link to it
	 * must not grow a selection: no Inspector, and the URL must be left exactly
	 * as the reader provided it. If the write hook ever ran on routes that do
	 * not consume ?id=, it would strip the parameter (nothing is selected on
	 * /data) — the URL assertion is what catches that.
	 */
	{
		const page = await context.newPage();
		const seen = problems.length;
		await page.goto(BASE + '/data?id=bourguiba', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.waitForTimeout(1000);
		ok(
			'deep-link /data?id=bourguiba does not open the inspector',
			(await page.locator('.inspector').count()) === 0
		);
		// /data is a reading page with no panel to open a record in, so a link that names one
		// goes to the record's own page, replacing the entry rather than adding one.
		ok(
			'deep-link /data?id=bourguiba goes to the record page',
			new URL(page.url()).pathname === '/e/bourguiba' && !page.url().includes('region='),
			page.url().replace(BASE, '')
		);
		// The dev server has no /e/ route, so the forwarded request is a 404 it reports as a
		// resource error; that one line is the dev server's, not the page's.
		for (let i = problems.length - 1; i >= seen; i--) {
			if (problems[i].includes('status of 404')) problems.splice(i, 1);
		}
		await page.close();
	}

	/*
	 * The write half of the contract, driven through the palette on the very
	 * first page load: selecting a person must put ?id= into the URL, and it
	 * must do so with replaceState — the back button must never start walking
	 * through selection states. history.length is the direct witness: a
	 * replaceState leaves it untouched, a pushState grows it by one.
	 */
	{
		const page = await context.newPage();
		await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		const h0 = await page.evaluate('window.history.length');
		await page.keyboard.press('/');
		await page.waitForTimeout(300);
		await page.keyboard.type('Habib Bourguiba');
		await paletteReady(page);
		await page.locator('.palette li button').first().click();
		await page.waitForTimeout(800);
		const h1 = await page.evaluate('window.history.length');
		ok(
			'selecting on the first-loaded page does not grow history (replaceState, not pushState)',
			h1 === h0,
			`${h0} -> ${h1}`
		);
		ok(
			'selecting on the first-loaded page writes ?id= into the URL',
			page.url().includes('id=bourguiba'),
			page.url().replace(BASE, '')
		);
		await page.close();
	}

	/*
	 * And once across a client-side navigation, where the write hook provably
	 * re-runs: the URL must track the new selection, still without growing
	 * history. This is the meaningful replaceState witness — on the very first
	 * page load the write hook is dormant (W2 defect, reported separately), so
	 * history.length there would stay flat for the wrong reason.
	 */
	{
		const page = await context.newPage();
		await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.locator('.subnav .strip a[href="/network"]').click();
		await page.waitForTimeout(1200);
		const h0 = await page.evaluate('window.history.length');
		await page.keyboard.press('/');
		await page.waitForTimeout(300);
		await page.keyboard.type('Habib Bourguiba');
		await paletteReady(page);
		await page.locator('.palette li button').first().click();
		await page.waitForTimeout(800);
		const h1 = await page.evaluate('window.history.length');
		ok(
			'a selection made after a client-side navigation writes ?id= into the URL',
			page.url().includes('id=bourguiba'),
			page.url().replace(BASE, '')
		);
		ok(
			'and does not grow history (replaceState, not pushState)',
			h1 === h0,
			`${h0} -> ${h1}`
		);
		await page.close();
	}

	/*
	 * A sheet's share link followed to its end. `?flow=` pins a measurement edge
	 * on the map; `?agreement=` names no edge, so the Network hands the reader
	 * to the World ledger, where the FlowCard owns the record. Arriving at the
	 * right route with nothing rendered is the failure these measure, and both
	 * pages go through the console listener above.
	 */
	{
		const page = await context.newPage();
		const at = problems.length;
		/*
		 * Measurement tie ids are minted under the clock year on the dial, and
		 * the app opens on the cutoff date, so the France trade tie that pins
		 * on arrival carries the cutoff year — a link naming any other year
		 * legitimately hands off to the World globe, whose card is asserted
		 * by the energy case below.
		 */
		await page.goto(BASE + `/network?flow=trade:${NETWORK_DEFAULT_YEAR}:FR`, { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		/*
		 * The pin is placed after the layout measures, and the graph has grown
		 * enough that a fixed wait raced it. Wait for the card itself; the count
		 * below still fails when it never arrives.
		 */
		await page.locator('.edgecard').first().waitFor({ state: 'attached', timeout: 10_000 }).catch(() => {});
		const edgeCards = await page.locator('.edgecard').count();
		ok(
			`deep-link /network?flow=trade:${NETWORK_DEFAULT_YEAR}:FR pins the France measurement edge`,
			edgeCards === 1,
			`${edgeCards} edge cards at ${page.url().replace(BASE, '')}`
		);
		ok('deep-link flow sheet is console-free', problems.length === at, problems.slice(at).join(' | ') || 'clean');
		await page.close();
	}

	{
		/*
		 * Energy is the measurement family the Network cannot draw, so its share
		 * link has to arrive on the globe with the card open. Trade and debt pin
		 * an edge; energy redirects, and the redirect is what this measures.
		 */
		const page = await context.newPage();
		const at = problems.length;
		await page.goto(BASE + '/network?flow=energy:2024:DZ', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.locator('.flowcard .card').first().waitFor({ state: 'attached', timeout: 10_000 }).catch(() => {});
		ok(
			'deep-link /network?flow=energy:... hands the energy flow to the World ledger',
			page.url().includes('/world?flow=energy') || page.url().includes('/world?flow=energy%3A'),
			page.url().replace(BASE, '')
		);
		const energyCards = await page.locator('.flowcard .card').count();
		ok(
			'deep-link /world?flow=energy:... opens the energy flow card',
			energyCards === 1,
			`${energyCards} flow cards`
		);
		ok('deep-link energy sheet is console-free', problems.length === at, problems.slice(at).join(' | ') || 'clean');
		await page.close();
	}

	{
		const page = await context.newPage();
		const at = problems.length;
		await page.goto(BASE + '/network?agreement=efta-free-trade-agreement', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.locator('.flowcard .card').first().waitFor({ state: 'attached', timeout: 10_000 }).catch(() => {});
		ok(
			'deep-link /network?agreement=... hands the agreement to the World ledger',
			page.url().includes('/world?agreement=efta-free-trade-agreement'),
			page.url().replace(BASE, '')
		);
		const flowCards = await page.locator('.flowcard .card').count();
		ok(
			'deep-link /world?agreement=... opens the agreement flow card',
			flowCards === 1,
			`${flowCards} flow cards`
		);
		ok('deep-link agreement sheet is console-free', problems.length === at, problems.slice(at).join(' | ') || 'clean');
		await page.close();
	}

	ok('deep-link section console clean', problems.length === 0, problems.slice(0, 4).join(' | '));
	await context.close();
}

// --- Captions ---------------------------------------------------------------
/*
 * Every route in the views table answers one sentence, from the same
 * guide.<key>.answer keys the /guide table displays in full. It lives in "About
 * this view": inside the view's toolbar where it has one (/rankings), otherwise
 * as Viewport's own row (/map). Open on a wide screen, so the answer is on
 * screen. A route outside the table — /guide is the nearest non-view route that
 * shares the shell chrome — has no About at all.
 */
if (runSection('captions')) {
console.log('\n  ── captions ──');
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	await context.addInitScript(TOUR_SEEN_INIT);
	// /map forwards to /world, and the world view has its About while it shows the globe.
	for (const path of ['/rankings', '/world']) {
		const page = await context.newPage();
		await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		const n = await page.locator('.about').count();
		const answer = page.locator('.about .answer');
		/*
		 * The About is a popover now, closed on arrival so the canvas gets
		 * the height: its toggle opens the panel the answer lives in. One
		 * About, opened by its own toggle, with the answer visible inside.
		 */
		await page.locator('.about-toggle').first().click();
		await page.waitForTimeout(300);
		const text = (await answer.count()) ? (await answer.innerText()).trim() : '';
		ok(
			`one About on ${path}, opens to its answer`,
			n === 1 && (await answer.isVisible()) && text.length > 0,
			JSON.stringify(text.slice(0, 60))
		);
		await page.close();
	}
	{
		const page = await context.newPage();
		await page.goto(BASE + '/guide', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		ok(
			'no About on /guide (outside the views table)',
			(await page.locator('.about').count()) === 0
		);
		await page.close();
	}
	await context.close();
}

// --- Phone chrome budget -----------------------------------------------------
/*
 * On a 390x844 phone the standing chrome is the 48px top bar and the 44px time
 * pill, nothing else: the section bubbles and the tab strip live in the Views
 * sheet, the track and filters in the pill's sheet. Measured, because a row
 * that creeps back in costs every view its height and no other check notices.
 */
if (runSection('phone budget')) {
console.log('\n  ── phone budget ──');
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true
	});
	await context.addInitScript(TOUR_SEEN_INIT);
	for (const path of ['/now', '/network', '/chronicle']) {
		const page = await context.newPage();
		await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		const m = (await page.evaluate(`(() => {
			const h = (sel) => {
				const el = document.querySelector(sel);
				return el ? Math.round(el.getBoundingClientRect().height) : -1;
			};
			return { bar: h('.menubar'), dock: h('.dock'), subnav: h('.subnav') };
		})()`)) as { bar: number; dock: number; subnav: number };
		ok(
			`${path}: phone top bar is 48px or less`,
			m.bar > 0 && m.bar <= 48,
			`${m.bar}px`
		);
		ok(
			`${path}: phone dock at rest is 44px or less`,
			m.dock > 0 && m.dock <= 44,
			`${m.dock}px`
		);
		ok(`${path}: no tab strip at rest on a phone`, m.subnav <= 0, `${m.subnav}px`);
		await page.close();
	}

	// Every view is two taps away: the view button, then the view.
	{
		const page = await context.newPage();
		await page.goto(BASE + '/now', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.locator('.viewbtn').tap();
		await page.waitForTimeout(400);
		const rows = await page.locator('.vs-row').count();
		ok('the view button opens the Views sheet', rows >= 10, `${rows} views listed`);
		await page.locator('.vs-row[href="/network"]').tap();
		await page.waitForURL('**/network', { timeout: 10_000 }).catch(() => {});
		await page.waitForSelector('.vs', { state: 'detached', timeout: 2_000 }).catch(() => {});
		ok(
			'a view in the sheet is the second tap',
			page.url().endsWith('/network') && (await page.locator('.vs').count()) === 0,
			page.url().replace(BASE, '')
		);
		await page.close();
	}
	await context.close();
}

/*
 * Arabic, and motion turned off.
 *
 * DESIGN.md has required RTL parity and reduced-motion support from the start, and
 * neither was ever asserted — the suite pinned `reducedMotion: 'no-preference'` and
 * never set a locale. A sprint that added a camera, momentum, sheets, floating
 * readouts and a screen-space label layer is exactly the wrong time for that to
 * still be true.
 *
 * RTL is the sharper of the two. Screen-space geometry must use physical properties,
 * because `inset-inline-start` flips in Arabic while `translate()` does not, so
 * mixing them inverts an element against its own anchor and throws it off the map.
 * That mistake was present in the label layer and in three of the dock's own
 * overrides; these runs are how it stops coming back.
 */
const MODES = [
	{ id: 'ltr', locale: null, motion: 'no-preference' as const },
	{ id: 'rtl', locale: 'ar', motion: 'no-preference' as const },
	{ id: 'still', locale: null, motion: 'reduce' as const }
] as const;

// --- Arabic, and motion turned off -----------------------------------------
if (runSection('rtl')) console.log('\n  ── rtl + reduced motion ──');
if (runSection('rtl')) for (const mode of MODES.filter((m) => m.id !== 'ltr')) {
	const context = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		colorScheme: 'dark',
		reducedMotion: mode.motion,
		locale: mode.locale === 'ar' ? 'ar' : 'en'
	});
	if (mode.locale) {
		await context.addInitScript(
			`localStorage.setItem('deeptunisia:locale', '${mode.locale}')`
		);
	}

	for (const path of ['/chronicle', '/network', '/investigate', '/atlas', '/evidence']) {
		const page = await context.newPage();
		const problems: string[] = [];
		page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
		page.on('console', (m: ConsoleMessage) => {
			if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
				problems.push(`[${m.type()}] ${m.text()}`);
			}
		});

		await page.goto(BASE + path, { waitUntil: 'networkidle' });
		await settle(page);
		const where = `${mode.id}${path}`;

		if (mode.locale === 'ar') {
			ok(`${where} document is rtl`, (await page.evaluate('document.documentElement.dir')) === 'rtl');
		}

		/*
		 * Nothing positioned in screen space may leave the window. This is the check
		 * that catches a logical property fighting a transform: in Arabic those
		 * elements do not merely shift, they land hundreds of pixels off the side.
		 */
		const escaped = (await page.evaluate(`(() => {
			const w = window.innerWidth, h = window.innerHeight;
			const out = [];
			for (const el of document.querySelectorAll('.vlabel, .vlane, .preview, .rupture-name, .head-year, .coverage, .edgecard, .playhead')) {
				const r = el.getBoundingClientRect();
				if (r.width === 0 && r.height === 0) continue;
				if (r.right < -4 || r.left > w + 4 || r.bottom < -4 || r.top > h + 4) {
					out.push(
						el.tagName.toLowerCase() +
						'.' + String(el.getAttribute('class') || '').split(/\\s+/).filter(function (c) {
							return c && c.indexOf('svelte-') !== 0;
						}).join('.') +
						'@' + Math.round(r.left) + ',' + Math.round(r.top)
					);
				}
			}
			return out.slice(0, 6);
		})()`)) as string[];
		ok(`${where} screen-space elements stay on screen`, escaped.length === 0, escaped.join(' | '));

		if (path === '/network') {
			// The seat layer is the thing most likely to be thrown off by direction
			// (its coordinates are physical, the page is not), so assert it is
			// populated rather than merely not escaping.
			const n = await page.locator('.seat').count();
			ok(`${where} seats still render`, n >= 20, `${n} seats`);
		}

		/*
		 * The Segmented control's sliding indicator follows text flow, so its anchor
		 * is logical and the segment index travels the opposite direction in RTL. A
		 * physical `left` anchor with a mirrored transform used to throw the thumb
		 * out of the control in Arabic — it aligned with no segment. This asserts
		 * alignment on every route that carries the dock's zoom control. Routes
		 * without the control pass trivially (the dock is instrument-only).
		 */
		const seg = (await page.evaluate(`(() => {
			const s = document.querySelector('.seg');
			const ind = s && s.querySelector('.indicator');
			const sel = s && s.querySelector('button.selected');
			if (!ind || !sel) return null;
			const a = ind.getBoundingClientRect(), b = sel.getBoundingClientRect();
			const overlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
			return { overlap: Math.round(overlap), w: Math.round(b.width), sel: (sel.textContent || '').trim() };
		})()`)) as { overlap: number; w: number; sel: string } | null;
		ok(
			`${where} segmented indicator aligned with selection`,
			!seg || seg.overlap >= seg.w * 0.75,
			seg ? `overlap ${seg.overlap}/${seg.w} (${seg.sel})` : 'no segmented control'
		);

		ok(`${where} console clean`, problems.length === 0, problems.slice(0, 3).join(' | '));
		if (path === '/network') {
			await page.screenshot({ path: join(OUT, `${mode.id}-network.png`) });
		}
		await page.close();
	}
	await context.close();
}

/*
 * Every route, in every language.
 *
 * The suite has driven Arabic since the RTL sprint — but only `/` and `/network`, and
 * only to check that nothing flew off the side of the window. Meanwhile `/now` in
 * Arabic rendered `dir="rtl"` around a hundred and sixty-seven words of English and
 * had done for months, because a dictionary audit reports 244/244 while that is on
 * screen and the layout checks pass on prose in any language.
 *
 * So this sweep asks the one question neither of those could: is the page actually in
 * the language the reader chose?
 *
 * The Latin-sentence heuristic is deliberately crude and deliberately allowlisted.
 * Arabic pages legitimately contain Latin script — people's names in the dataset are
 * trilingual but institutions are often cited by their French acronym, decree numbers
 * are Latin digits, outlet names are brands. What is NOT legitimate is a run of
 * ordinary English function words, which is what prose looks like and what a name
 * never does.
 */
const PROSE_MARKERS =
	'\\b(the|and|with|that|which|these|those|from|their|there|where|when|what|this|have|has|been|were|are|not|but|for|into|than|then|would|could|should|about|between|through|after|before|every|each|other|more|most|some|only|also|because|while|during|under|over|against|without|within|whether|rather)\\b';

/*
 * Generated dataset content is not interface chrome, and the ratchet must not
 * grow with the dataset. /corrections renders the changelog, whose commit
 * subjects are English by design; measured 2026-09-27, all 69 English function
 * words on the French page came from that list and the chrome contributed zero.
 * The entries are excluded from the count; the ceiling then measures what the
 * assertion claims it measures — whether the page's own copy is translated.
 */
const PROSE_EXCLUDE: Record<string, string> = { '/corrections': '.entries' };

/* One page per route; duplicates in CHECKS visit the same path twice. */
const LOCALE_ROUTES = [...new Set(CHECKS.map((c) => c.path))];

if (runSection('every language')) console.log('\n  ── every route, in every language ──');
if (runSection('every language')) for (const locale of ['ar', 'fr'] as const) {
	const context = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		colorScheme: 'dark',
		locale
	});
	await context.addInitScript(`localStorage.setItem('deeptunisia:locale', '${locale}')`);
	let localeProse = 0;

	for (const path of LOCALE_ROUTES) {
		const page = await context.newPage();
		const problems: string[] = [];
		page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
		page.on('console', (m: ConsoleMessage) => {
			if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
				problems.push(`[${m.type()}] ${m.text()}`);
			}
		});

		await page.goto(BASE + path, { waitUntil: 'networkidle' });

		/*
		 * The boot screen is visible now, before settle() lets it detach — the
		 * only moment it exists. Its subtitle is a localized dictionary entry
		 * (boot.sub) and must render as itself, not as the double-encoded residue
		 * it shipped with for months (review-response sprint F2/F3). Asserted once
		 * per locale on the first route, since the boot runs once per session.
		 */
		if (path === LOCALE_ROUTES[0]) {
			const sub = (await page.evaluate(`(() => {
				const el = document.querySelector('.wordmark .sub');
				return el ? el.textContent : null;
			})()`)) as string | null;
			const expected = locale === 'ar' ? '١٩٥٦' : '1956–2026';
			ok(
				`${locale}/boot subtitle localized and uncorrupted`,
				sub !== null && sub.includes(expected) && !hasDoubleEncoding(sub).found,
				sub ? JSON.stringify(sub) : 'boot screen not present'
			);
		}

		await settle(page);
		const where = `${locale}${path}`;

		// A hydration crash serves a valid 200 and a blank screen; SSR proves nothing.
		ok(`${where} shell painted`, (await page.locator('.os').count()) === 1);
		ok(`${where} console clean`, problems.length === 0, problems.slice(0, 2).join(' | '));

		/*
		 * CHECKS supplies the theme sweep's structural expectations.  The locale
		 * sweep has its own question: did the route produce a substantive world
		 * surface in Arabic/French, rather than merely mounting the shared shell?
		 * Keep this selector- and length-based so the assertion is language-neutral;
		 * the prose ceiling below remains responsible for translation regressions.
		 */
		if (path === '/world' || path === '/world/france') {
			const worldSurface = (await page.evaluate(`(() => {
				const main = document.querySelector('main');
				const text = (main ? main.innerText : document.body.innerText || '').trim();
				return {
					page: document.querySelectorAll('.worldpage').length,
					dossier: document.querySelectorAll('.dossier').length,
					totals: document.querySelectorAll('.totals').length,
					sections: document.querySelectorAll('.dossier .section').length,
					text: text.length
				};
			})()`)) as {
				page: number;
				dossier: number;
				totals: number;
				sections: number;
				text: number;
			};
			const substantive =
				path === '/world'
					? worldSurface.page === 1 && worldSurface.totals === 1 && worldSurface.text > 40
					: worldSurface.dossier === 1 && worldSurface.sections >= 3 && worldSurface.text > 40;
			ok(`${where} substantive world surface`, substantive, JSON.stringify(worldSurface));
		}

		if (locale === 'ar') {
			ok(`${where} document is rtl`, (await page.evaluate('document.documentElement.dir')) === 'rtl');
		}

		/*
		 * The rendered-text mojibake sweep (review-response sprint W6). The
		 * source-level gate (test-encoding.ts) proves no file carries double-encoded
		 * residue; this proves no ROUTE RENDERS it — the boot subtitle shipped
		 * corrupted for months precisely because it was hard-coded markup, which the
		 * dictionary sweep cannot see and svelte-check does not read. A run of
		 * suspect characters in visible text is corruption, not typography.
		 */
		{
			const rendered = (await page.evaluate(`(() => {
				const main = document.querySelector('main');
				return (main ? main.innerText : document.body.innerText) || '';
			})()`)) as string;
			const r = hasDoubleEncoding(rendered);
			ok(`${where} no double-encoded residue on screen`, !r.found, r.detail ?? 'clean');
		}

		// A string expression, not an arrow with named inner functions — under tsx those
		// throw `__name is not defined` in the page. See the trap in AGENTS.md.
		const englishProse = (await page.evaluate(`(() => {
			const main = document.querySelector('main');
			if (!main) return 0;
			const re = new RegExp(${JSON.stringify(PROSE_MARKERS)}, 'gi');
			const count = (s) => { const m = (s || '').match(re); return m ? m.length : 0; };
			const exclude = ${JSON.stringify(PROSE_EXCLUDE[path] ?? '')};
			if (!exclude) return count(main.innerText);
			const excluded = [...main.querySelectorAll(exclude)].reduce((n, el) => n + count(el.innerText), 0);
			return count(main.innerText) - excluded;
		})()`)) as number;

		/*
		 * A per-route RATCHET (UI pass W1), not a global target. Each route has
		 * its own ceiling: the measured worst of ar/fr at the last ratchet pass,
		 * plus a little headroom for legitimate Latin (names, decree numbers,
		 * outlet names). When a route's prose is translated, its ceiling is
		 * lowered in the same commit — a regression fails on the route that
		 * regressed, and progress is one number per route in this table.
		 * Routes absent from the table fall back to the backstop.
		 *
		 * /about landed 2026-08-13 (325 -> 15; residual = names and links).
		 * The rest are the 2026-08-13 measured worsts + 5, awaiting their
		 * landings. The old global ceiling (470) named /methodology (455) as the
		 * worst route — methodology has since been converted (54); this table
		 * replaces that stale story.
		 */
		const PROSE_CEILINGS: Record<string, number> = {
			// Ratcheted 2026-08-13 after landings 1-3 (about 325->0, data 109->3,
			// index descs: methodology 80->32, rankings 59->25).
			'/about': 10,
			'/now': 65,
			'/data': 10,
			'/atlas': 75,
			'/evidence': 75,
			// 2026-08-26: 50 -> 55. The three outbox merge passes added English-
			// titled records to the review queue this page renders (contracts,
			// board seats, chain extensions); measured 51. Reviewer-facing
			// worklist titles stay English by design - they name record ids -
			// so the residue is structural, not a missing translation.
			// 2026-09-11: 55 -> 65. The evidence import and its review commits
			// add English subjects to the generated changelog this page renders;
			// the page is a record of data changes, so its residue grows with
			// the dataset. Measured 60.
			// 2026-09-27: the changelog list is excluded from the count
			// (PROSE_EXCLUDE): measured chrome is 0, and the 65 ceiling was
			// entirely commit subjects. The ceiling now measures the page copy.
			'/corrections': 10,
			'/rankings': 30,
			// Residue is third-party headline text (legitimate — the feed shows
			// what other outlets published; a few are English-language).
			'/feed': 30,
			// Residue is role-title title_en fallbacks in result rows.
			'/investigate': 27,
			'/chronicle': 29,
			// Residue is dataset content, not UI prose: role names whose title_ar
			// is not yet in the data (methodology), entity names and era formulas
			// (atlas), git commit subjects (corrections), hypothesis prose from
			// records lacking fr/ar (evidence). Ceilings fall as DATA translation
			// lands; the UI-chrome part of each landing is done.
			// The ceiling stays 37. The Arabic page stood above it only under the
			// dated exception in scripts/prose-exceptions.ts while roles lacked
			// `title_ar`; every role now has one and the exception sits at zero,
			// so the build fails if titles go missing again.
			'/methodology': 37,
			'/map': 5,
			'/network': 5,
			// The guide is translated prose (guide.*.md + guide.* keys, same
			// landing as /about). Measured 0/0 in fr/ar on 2026-08-13; the
			// headroom is for the Latin brand mark and dataset names.
			'/guide': 5,
			// Media routes: index and gateway are largely chrome (5-15); the
			// article's narrative is currently English-only prose, so its
			// ceiling is the measured English function words in ar/fr plus
			// headroom for names/entities, awaiting translation of narrative.
			// 2026-08-26: 650 -> 725. Measured 718. Delta +94 is the four
			// interpretation panels (interpretations.yaml I1-I4), authored in
			// English like the rest of the narrative; labels around them are
			// localized. Ceiling falls in the same commit that lands human
			// AR/FR translations of the interpretations (research roadmap).
			'/media': 10,
			'/media/chemical-century': 15,
			'/media/chemical-century/article': 725,
			/*
			 * Agora, OPEN state: the ratchet counts what a reader sees, and an
			 * open discussion layer shows community-written thread titles in
			 * the language each author chose. That is content, not UI chrome —
			 * the same legitimate residue the feed's 30 accounts for. Closed
			 * state: the coming-soon banner is fully localized (~0). The
			 * ceiling is set for the OPEN state (the 2026-08-13 measured 7
			 * function words from test-authored English threads, plus
			 * headroom) and must not be lowered below the honest residue of
			 * community prose.
			 */
			'/agora': 20
		};
		const PROSE_BACKSTOP = 200;
		let proseCeiling = PROSE_CEILINGS[path] ?? PROSE_BACKSTOP;
		if (
			locale === ARABIC_TITLE_EXCEPTION.locale &&
			path === ARABIC_TITLE_EXCEPTION.route &&
			arabicTitleExceptionActive()
		) {
			proseCeiling = ARABIC_TITLE_EXCEPTION.ceiling;
		}
		ok(
			`${where} English prose within ceiling`,
			englishProse <= proseCeiling,
			`${englishProse} English function words (ceiling ${proseCeiling})`
		);
		localeProse += englishProse;

		await page.close();
	}
	console.log(
		`     ${locale}: ${localeProse} English function words still on screen across ${LOCALE_ROUTES.length} routes`
	);
	await context.close();
}

// --- /data coverage section ------------------------------------------------
/*
 * W1.3 — the "what the map does not contain" section.
 *
 * Until sprint W1.2 the /data page called t() zero times: every string on it
 * was hard-coded English, and a dictionary audit reports 244/244 while the
 * screen is English, because hard-coded markup is invisible to a key count.
 * So the heading is asserted to be the exact localized sentence — a check that
 * merely counts headings would pass on the English string — and the whole
 * section is swept with the same function-word regex as the route sweep above.
 *
 * The kin cells are the build's own audit. stats.json is rewritten by
 * `npm run data` from the same principalCoverage object the page renders, so
 * asserting the rendered cell equals the emitted stat pins the product to its
 * build: a hand-typed number in the markup fails here while every other gate
 * stays green. That is exactly the drift the paper's §8.2 correction exists to
 * close.
 */
if (runSection('data coverage')) {
	const KIN_SAIED = Number(STATS['kin-kais-saied']);
	const KIN_BEN_ALI = Number(STATS['kin-ben-ali']);
	ok(
		'stats.json carries the kin keys the check depends on',
		Number.isFinite(KIN_SAIED) && Number.isFinite(KIN_BEN_ALI),
		`kin-kais-saied=${KIN_SAIED}, kin-ben-ali=${KIN_BEN_ALI}`
	);

	// EN: the section renders, and the two rows everyone cites carry the emitted numbers.
	{
		const context = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			colorScheme: 'dark'
		});
		const page = await context.newPage();
		await page.goto(BASE + '/data', { waitUntil: 'networkidle' });
		await settle(page);

		const cov = (await page.evaluate(`(() => {
			const title = ${JSON.stringify(translate('en', 'coverage.title'))};
			const hs = Array.from(document.querySelectorAll('h2'));
			const h = hs.find(function (el) { return (el.textContent || '').trim() === title; });
			if (!h) return { heading: false, h2: hs.map(function (el) { return (el.textContent || '').trim(); }) };
			let t = null;
			let s = h.nextElementSibling;
			while (s && s.tagName !== 'H2') {
				if (s.tagName === 'TABLE') { t = s; break; }
				const inner = s.querySelector ? s.querySelector('table') : null;
				if (inner) { t = inner; break; }
				s = s.nextElementSibling;
			}
			if (!t) return { heading: true, table: false };
			const rows = Array.from(t.querySelectorAll('tbody tr'));
			const kin = function (name) {
				const r = rows.find(function (row) {
					return (row.cells[0] ? row.cells[0].textContent || '' : '').trim() === name;
				});
				return r ? Number((r.cells[2] ? r.cells[2].textContent || '' : '').trim()) : null;
			};
			return {
				heading: true,
				table: true,
				rows: rows.length,
				saied: kin('Kais Saied'),
				benAli: kin('Zine El Abidine Ben Ali')
			};
		})()`)) as {
			heading?: boolean;
			table?: boolean;
			rows?: number;
			saied?: number | null;
			benAli?: number | null;
			h2?: string[];
		};

		ok('en//data coverage heading localized', cov.heading === true, cov.heading ? 'heading present' : `h2s: ${(cov.h2 || []).join(' | ')}`);
		ok(
			'en//data coverage table renders',
			cov.table === true && (cov.rows ?? 0) >= 6,
			cov.table ? `${cov.rows} principal rows` : 'no table after the heading'
		);
		ok(
			'en//data incumbent kin matches the emitted stat',
			cov.saied === KIN_SAIED,
			`rendered ${cov.saied}, stats ${KIN_SAIED}`
		);
		ok(
			'en//data ben ali kin matches the emitted stat',
			cov.benAli === KIN_BEN_ALI,
			`rendered ${cov.benAli}, stats ${KIN_BEN_ALI}`
		);
		await context.close();
	}

	/*
	 * FR + AR: the heading must be the localized sentence, and the section must not
	 * be English prose. The four section headings bound the sweep: the walk from the
	 * coverage title stops at the first h2 that is not one of them, so the English
	 * prose that follows ("Rebuilding it yourself") is out of scope by design while a
	 * reverted or untranslated heading anywhere inside the section ends the walk and
	 * fails the count.
	 */
	for (const locale of ['fr', 'ar'] as const) {
		const context = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			colorScheme: 'dark',
			locale
		});
		await context.addInitScript(`localStorage.setItem('deeptunisia:locale', '${locale}')`);
		const page = await context.newPage();
		const problems: string[] = [];
		page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
		page.on('console', (m) => {
			if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
				problems.push(`[${m.type()}] ${m.text()}`);
			}
		});

		await page.goto(BASE + '/data', { waitUntil: 'networkidle' });
		await settle(page);

		const heads = [
			translate(locale, 'coverage.title'),
			translate(locale, 'coverage.cards'),
			translate(locale, 'coverage.queue'),
			translate(locale, 'coverage.byKind'),
			translate(locale, 'coverage.flags')
		];

		const section = (await page.evaluate(`(() => {
			const heads = ${JSON.stringify(heads)};
			const hs = Array.from(document.querySelectorAll('h2'));
			const h = hs.find(function (el) { return (el.textContent || '').trim() === heads[0]; });
			if (!h) return { found: false, h2: hs.map(function (el) { return (el.textContent || '').trim(); }) };
			let n = h;
			let text = '';
			const seen = [];
			while (n) {
				if (n.tagName === 'H2') {
					const t = (n.textContent || '').trim();
					if (heads.indexOf(t) === -1) break; // past the section
					seen.push(t);
				}
				text += ' ' + (n.textContent || '');
				n = n.nextElementSibling;
			}
			const m = text.match(new RegExp(${JSON.stringify(PROSE_MARKERS)}, 'gi'));
			return { found: true, seen: seen, markers: m ? m.length : 0 };
		})()`)) as { found?: boolean; seen?: string[]; markers?: number; h2?: string[] };

		ok(
			`${locale}//data coverage heading localized`,
			section.found === true,
			section.found ? 'exact match' : `h2s: ${(section.h2 || []).join(' | ')}`
		);
		ok(
			`${locale}//data all coverage headings localized`,
			section.found === true && (section.seen || []).length === 5,
			`${(section.seen || []).length}/5 of: ${(section.seen || []).join(' | ')}`
		);
		ok(
			`${locale}//data coverage section has no English prose`,
			section.markers === 0,
			section.markers ? `${section.markers} function words` : 'clean'
		);
		ok(`${locale}//data console clean`, problems.length === 0, problems.slice(0, 3).join(' | '));

		await page.screenshot({ path: join(OUT, `${locale}-data-coverage.png`) });
		await context.close();
	}
}

// --- Phone chrome ----------------------------------------------------------
/*
 * The shell's dimensions are tokens so that the dock, the inspector sheet and any
 * view reserving space can never disagree about them. On a phone that guarantee is
 * load-bearing and easy to break: the dock used to wrap to whatever height its
 * contents needed while --dock-h still claimed 56px, so the inspector sheet — which
 * positions itself above the dock using that token — sat partly underneath it.
 *
 * Nothing about that failure is visible in a screenshot of a page with no record
 * selected, and no contrast or overflow check catches it. So it is measured.
 */
if (runSection('phone chrome')) {
console.log('\n  ── phone chrome ──');
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
		colorScheme: 'dark'
	});
	const page = await context.newPage();
	await page.goto(BASE + '/chronicle', { waitUntil: 'networkidle' });
	await settle(page);

	const dock = await page.evaluate(`(() => {
		const el = document.querySelector('.dock');
		const token = getComputedStyle(document.documentElement).getPropertyValue('--dock-h').trim();
		return { h: el ? Math.round(el.getBoundingClientRect().height) : -1, token: token };
	})()`) as { h: number; token: string };
	ok(
		'phone dock height matches --dock-h',
		dock.h === parseInt(dock.token, 10),
		`measured ${dock.h}px, token ${dock.token}`
	);

	// The layer palette lives behind a button here. All seven have to be reachable —
	// letting them overflow the dock hid four of them off the screen edge, which the
	// document-level overflow check cannot see because the document did not overflow.
	await page.locator('.filter-btn').click();
	await page.waitForTimeout(300);
	const chips = await page.locator('.filter-sheet .lchip').count();
	ok('phone filter sheet holds every layer', chips === 7, `${chips} chips`);
	// The sheet used to carry the desktop centreing transform into its bottom-sheet
	// form, which hung it half its width off the left edge — present in the DOM and
	// fully "reachable" by selectors, but half off-screen for a thumb. Pin it inside
	// the viewport instead.
	const sheetBox = (await page.evaluate(`(() => {
		const p = document.querySelector('.pop');
		if (!p) return null;
		const r = p.getBoundingClientRect();
		return {
			x: Math.round(r.x),
			right: Math.round(r.right),
			bottom: Math.round(r.bottom),
			vw: window.innerWidth,
			vh: window.innerHeight
		};
	})()`)) as { x: number; right: number; bottom: number; vw: number; vh: number } | null;
	ok(
		'phone filter sheet sits inside the viewport',
		Boolean(
			sheetBox &&
				sheetBox.x <= 1 &&
				sheetBox.right >= sheetBox.vw - 1 &&
				sheetBox.bottom <= sheetBox.vh + 1
		),
		sheetBox
			? `x=${sheetBox.x} right=${sheetBox.right}/${sheetBox.vw} bottom=${sheetBox.bottom}/${sheetBox.vh}`
			: 'no sheet'
	);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);

	// Selecting a record opens the sheet, and the timeline must stay usable beneath
	// it: keeping selection and time-travel simultaneous is the premise of the app.
	// On a phone the Chronicle is vertical: tap a tenure block already in view
	// (letting the test scroll one into view would itself pan the shell). The
	// filter sheet's scrim must be gone first, or it is what every point hits.
	await page.waitForSelector('.pop', { state: 'detached', timeout: 2_000 }).catch(() => {});
	await page.evaluate(`(() => {
		const strip = document.querySelector('.cv-strip').getBoundingClientRect();
		// In view, and its centre lands on the block itself, not on a rupture
		// chip or a header drawn over it.
		const tb = Array.from(document.querySelectorAll('.cv .tb')).find((b) => {
			const r = b.getBoundingClientRect();
			if (!(r.height > 20 && r.top > strip.top + 60 && r.bottom < strip.bottom && r.left >= 0 && r.right <= window.innerWidth)) return false;
			const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return Boolean(hit && b.contains(hit));
		});
		if (tb) tb.setAttribute('data-smoke', 'tb');
	})()`);
	await page.locator('[data-smoke=tb]').tap();
	await page.waitForTimeout(600);
	const sheet = await page.evaluate(`(() => {
		const s = document.querySelector('.inspector');
		const d = document.querySelector('.dock');
		if (!s || !d) return null;
		const a = s.getBoundingClientRect();
		const b = d.getBoundingClientRect();
		return { overlap: Math.round(a.bottom - b.top), handle: !!s.querySelector('.handle') };
	})()`) as { overlap: number; handle: boolean } | null;

	/*
	 * The shell must never be scrolled sideways.
	 *
	 * `overflow: hidden` stops a user scrolling an element but leaves it scriptable, so
	 * anything calling scrollIntoView inside the shell can pan the entire fixed window
	 * — menu bar, viewport and all — with no scrollbar to hint at what happened. The
	 * sub-navigation did exactly this while revealing its active tab. The overflow
	 * check above cannot catch it, because scrollWidth is unchanged.
	 */
	const panned = (await page.evaluate(`(() => {
		const out = [];
		const all = document.querySelectorAll('*');
		for (const el of all) {
			if (el.scrollLeft !== 0) {
				out.push(
					el.tagName.toLowerCase() +
					'.' + String(el.getAttribute('class') || '').split(/\\s+/).filter(function (c) {
						return c && c.indexOf('svelte-') !== 0;
					}).join('.') +
					'=' + Math.round(el.scrollLeft) + 'px'
				);
			}
		}
		return out;
	})()`)) as string[];
	// Only chrome is asserted: a view with genuinely wide content is allowed, and
	// expected, to scroll its own scroll container.
	const chromePanned = panned.filter(
		(p) => /^(html|body)/.test(p) || p.includes('.os') || p.includes('.menubar') || p.includes('.viewport')
	);
	ok(
		'phone shell is not scrolled sideways',
		chromePanned.length === 0,
		panned.join(' | ') || 'nothing scrolled'
	);

	ok('phone inspector opens as a sheet', Boolean(sheet?.handle));
	ok(
		'phone inspector does not cover the dock',
		Boolean(sheet && sheet.overlap <= 1),
		sheet ? `${sheet.overlap}px into the dock` : 'no sheet'
	);

	await page.screenshot({ path: join(OUT, 'phone-inspector.png') });

	/*
	 * The sheet pass. One shared drag action (src/lib/ui/sheet-drag.ts) now
	 * drives every bottom sheet, the entity card is the sheet's only scroller,
	 * and the z-scale keeps the dock above the companion sheet. Each of these
	 * replaced a defect a static screenshot cannot see: a nested scroller inside
	 * a 46dvh card, controls buried under a card taller than its box, and grab
	 * rails that looked draggable but were decoration.
	 *
	 * A fresh navigation and a fresh listener, so this block counts only its own
	 * console noise, not anything the earlier chronicle flow produced.
	 */
	const sheetProblems: string[] = [];
	page.on('console', (m: ConsoleMessage) => {
		if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) {
			sheetProblems.push(`[${m.type()}] ${m.text()}`);
		}
	});
	page.on('pageerror', (e) => sheetProblems.push(`[pageerror] ${e.message}`));

	await page.goto(BASE + '/atlas?id=bourguiba', { waitUntil: 'networkidle', timeout: 30_000 });
	await settle(page);
	await page.waitForSelector('.inspector', { timeout: 10_000 });
	await page.waitForTimeout(500);

	// 8. The viewport opts into the safe area, and the chrome token carries the
	// top inset with it. Without both, a notched phone puts the menubar under
	// the status bar and every view reserving --chrome-h is short.
	const viewportOptIn = (await page.evaluate(`(() => {
		const meta = document.querySelector('meta[name=viewport]');
		return { content: meta ? meta.getAttribute('content') : '' };
	})()`)) as { content: string };
	ok(
		'phone viewport opts into the safe area (viewport-fit=cover)',
		viewportOptIn.content.includes('viewport-fit=cover'),
		viewportOptIn.content || 'no meta viewport'
	);

	// 1. The dock stays usable with a card open at peek.
	//
	// elementFromPoint is the honest question: whatever the thumb lands on is
	// the answer. Each control's centre must resolve to the control (or its own
	// descendants) inside .dock, and never to a node inside .inspector.
	const dockHits = (await page.evaluate(`(() => {
		const out = [];
		for (const sel of ['.filter-btn', '.transport button', '.readout-btn']) {
			const el = document.querySelector(sel);
			if (!el) { out.push({ sel, missing: true }); continue; }
			const r = el.getBoundingClientRect();
			const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			const chain = [];
			for (let n = hit; n && chain.length < 10; n = n.parentElement) {
				chain.push(n.tagName.toLowerCase() + (n.getAttribute('class') ? '.' + n.getAttribute('class').split(/\\s+/).filter(function (c) { return c && c.indexOf('svelte-') !== 0; }).slice(0, 2).join('.') : ''));
			}
			out.push({
				sel,
				own: Boolean(hit && (hit === el || el.contains(hit))),
				inDock: Boolean(hit && hit.closest('.dock')),
				inSheet: Boolean(hit && hit.closest('.inspector')),
				chain: chain.join(' > ')
			});
		}
		return out;
	})()`)) as { sel: string; own: boolean; inDock: boolean; inSheet: boolean; chain: string; missing?: boolean }[];
	for (const hit of dockHits) {
		ok(
			`phone dock control ${hit.sel} is tappable with a card open`,
			Boolean(hit.own && hit.inDock && !hit.inSheet),
			hit.missing ? 'control missing' : hit.chain
		);
	}

	// 2. The sheet clips its content.
	//
	// The inspector is the clip box, .inner is the one scroller global CSS gives
	// it, and for this entity the content genuinely overflows, so the
	// scrollHeight witness proves the two rules are doing work. The direct
	// children check is the paint-level witness: nothing the sheet itself draws
	// can hang below the dock top. Descendants inside .inner are clipped by its
	// own scroll, so their untrimmed rects are not evidence.
	const clip = (await page.evaluate(`(() => {
		const s = document.querySelector('.inspector');
		const inner = document.querySelector('.inspector .inner');
		const dock = document.querySelector('.dock');
		if (!s || !inner || !dock) return null;
		const direct = [];
		for (const child of s.children) {
			const r = child.getBoundingClientRect();
			if (r.bottom > dock.getBoundingClientRect().top + 1) {
				direct.push(child.tagName.toLowerCase() + '.' + String(child.getAttribute('class') || '').split(/\\s+/)[0] + ' bottom=' + Math.round(r.bottom));
			}
		}
		return {
			overflow: getComputedStyle(s).overflow,
			innerOverflowY: getComputedStyle(inner).overflowY,
			scrollHeight: inner.scrollHeight,
			clientHeight: inner.clientHeight,
			advisories: s.querySelectorAll('.weakchain').length,
			direct: direct
		};
	})()`)) as { overflow: string; innerOverflowY: string; scrollHeight: number; clientHeight: number; advisories: number; direct: string[] } | null;
	ok(
		'phone inspector clips its content (overflow hidden)',
		clip?.overflow === 'hidden',
		clip ? `overflow=${clip.overflow}` : 'no sheet'
	);
	ok(
		'phone inspector scrolls as one surface (.inner is the scroller)',
		Boolean(clip && (clip.innerOverflowY === 'auto' || clip.innerOverflowY === 'scroll')),
		clip ? `overflow-y=${clip.innerOverflowY}` : 'no sheet'
	);
	ok(
		'phone inspector content actually overflows (the clip is doing work)',
		Boolean(clip && clip.scrollHeight > clip.clientHeight),
		clip ? `${clip.scrollHeight} > ${clip.clientHeight}, ${clip.advisories} advisories` : 'no sheet'
	);
	ok(
		'no direct child of the phone inspector overhangs the dock',
		Boolean(clip && clip.direct.length === 0),
		clip ? clip.direct.join(' | ') || 'none' : 'no sheet'
	);

	// 3. One scroll surface: the card's own body stops scrolling on a phone and
	// the card header sticks to the top of the sheet, so advisories scroll away
	// with the record instead of staying pinned while a second pane moves.
	// Scrolling past the header's natural offset is what makes sticky hold it;
	// reading position alone would pass on a static header.
	const cardBox = (await page.evaluate(`(() => {
		const body = document.querySelector('.inspector .panel .body');
		const header = document.querySelector('.inspector .panel header');
		const inner = document.querySelector('.inspector .inner');
		if (!body || !header || !inner) return null;
		const bodyOverflowY = getComputedStyle(body).overflowY;
		const headerPosition = getComputedStyle(header).position;
		inner.scrollTop = 600;
		return {
			bodyOverflowY,
			headerPosition,
			scrollTop: inner.scrollTop,
			headerTop: Math.round(header.getBoundingClientRect().top),
			innerTop: Math.round(inner.getBoundingClientRect().top)
		};
	})()`)) as { bodyOverflowY: string; headerPosition: string; scrollTop: number; headerTop: number; innerTop: number } | null;
	ok(
		'phone card body does not run a nested scroller',
		cardBox?.bodyOverflowY === 'visible',
		cardBox ? `overflow-y=${cardBox.bodyOverflowY}` : 'no card'
	);
	ok(
		'phone card header sticks inside the sheet',
		Boolean(
			cardBox &&
				cardBox.headerPosition === 'sticky' &&
				cardBox.scrollTop > 0 &&
				Math.abs(cardBox.headerTop - cardBox.innerTop) <= 1
		),
		cardBox
			? `position=${cardBox.headerPosition} top=${cardBox.headerTop} vs sheet ${cardBox.innerTop} after ${cardBox.scrollTop}px`
			: 'no card'
	);

	// 4. Swipe-up expands the sheet.
	//
	// A real pointer drag with move steps (the action has a 6px threshold before
	// a gesture counts as a drag). The dock top is the invariant: the sheet grows
	// upward from the same resting bottom edge.
	const beforeExpand = (await page.evaluate(`(() => {
		const s = document.querySelector('.inspector');
		const d = document.querySelector('.dock');
		if (!s || !d) return null;
		return {
			h: Math.round(s.getBoundingClientRect().height),
			bottom: Math.round(s.getBoundingClientRect().bottom),
			dockTop: Math.round(d.getBoundingClientRect().top)
		};
	})()`)) as { h: number; bottom: number; dockTop: number } | null;
	const upHandle = await page.locator('.inspector .handle').boundingBox();
	if (upHandle) {
		const ux = upHandle.x + upHandle.width / 2;
		const uy = upHandle.y + upHandle.height / 2;
		await page.mouse.move(ux, uy);
		await page.mouse.down();
		for (let step = 1; step <= 10; step++) {
			await page.mouse.move(ux, uy - step * 20);
			await page.waitForTimeout(16);
		}
		await page.mouse.up();
		await page.waitForTimeout(400);
	}
	const expanded = (await page.evaluate(`(() => {
		const s = document.querySelector('.inspector');
		const d = document.querySelector('.dock');
		if (!s || !d) return null;
		return {
			full: s.classList.contains('d-full'),
			h: Math.round(s.getBoundingClientRect().height),
			bottom: Math.round(s.getBoundingClientRect().bottom),
			dockTop: Math.round(d.getBoundingClientRect().top)
		};
	})()`)) as { full: boolean; h: number; bottom: number; dockTop: number } | null;
	ok(
		'phone swipe-up expands the sheet',
		Boolean(expanded?.full && beforeExpand && expanded.h - beforeExpand.h > 100),
		expanded && beforeExpand ? `d-full=${expanded.full} ${beforeExpand.h}px -> ${expanded.h}px` : 'no sheet'
	);
	ok(
		'phone expanded sheet still stops at the dock',
		Boolean(expanded && beforeExpand && expanded.dockTop === beforeExpand.dockTop && expanded.bottom <= expanded.dockTop + 1),
		expanded ? `bottom=${expanded.bottom} dockTop=${expanded.dockTop}` : 'no sheet'
	);

	// 7. The layering invariant: the dock is above the companion sheet, so a
	// dismissal tucks the card under the chrome rather than climbing it. The
	// numbers come from the z-scale tokens; this asserts their relationship,
	// not the particular values.
	const layers = (await page.evaluate(`(() => {
		const s = document.querySelector('.inspector');
		const d = document.querySelector('.dock');
		if (!s || !d) return null;
		return { sheet: parseInt(getComputedStyle(s).zIndex, 10), dock: parseInt(getComputedStyle(d).zIndex, 10) };
	})()`)) as { sheet: number; dock: number } | null;
	ok(
		'phone dock layer is above the inspector sheet',
		Boolean(layers && Number.isFinite(layers.dock) && Number.isFinite(layers.sheet) && layers.dock > layers.sheet),
		layers ? `dock z=${layers.dock} > sheet z=${layers.sheet}` : 'no sheet'
	);

	// 5. Drag-down dismisses through an exit.
	//
	// Reopened on a fresh navigation so the sheet is back at peek. A
	// MutationObserver records the closing class the moment it is applied, so
	// the assertion does not race the 280ms removal timer: a sheet that only
	// vanishes leaves nothing for the reader to see.
	await page.goto(BASE + '/atlas?id=bourguiba', { waitUntil: 'networkidle', timeout: 30_000 });
	await settle(page);
	await page.waitForSelector('.inspector', { timeout: 10_000 });
	await page.waitForTimeout(300);
	await page.evaluate(`(() => {
		window.__sheetClosing = false;
		window.__sheetClosingTransform = '';
		const obs = new MutationObserver(() => {
			const el = document.querySelector('.inspector');
			if (el && el.classList.contains('closing')) {
				window.__sheetClosing = true;
				window.__sheetClosingTransform = getComputedStyle(el).transform;
			}
		});
		obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
		window.__sheetObserver = obs;
	})()`);
	const downHandle = await page.locator('.inspector .handle').boundingBox();
	if (downHandle) {
		const dx = downHandle.x + downHandle.width / 2;
		const dy = downHandle.y + downHandle.height / 2;
		await page.mouse.move(dx, dy);
		await page.mouse.down();
		for (let step = 1; step <= 10; step++) {
			await page.mouse.move(dx, dy + step * 22);
			await page.waitForTimeout(16);
		}
		await page.mouse.up();
	}
	const exitSeen = await page
		.waitForFunction('window.__sheetClosing === true || !document.querySelector(".inspector")', null, { timeout: 600 })
		.then(() => page.evaluate('window.__sheetClosing'))
		.catch(() => false);
	const exitTransform = exitSeen ? ((await page.evaluate('window.__sheetClosingTransform')) as string) : '';
	const sheetGone = await page
		.waitForSelector('.inspector', { state: 'detached', timeout: 600 })
		.then(() => true)
		.catch(() => false);
	ok(
		'phone drag-down dismisses the sheet',
		sheetGone,
		sheetGone ? 'detached within 600ms' : 'still mounted after 600ms'
	);
	ok(
		'phone drag-down plays an exit before removal',
		Boolean(exitSeen),
		exitSeen ? `closing class applied, transform ${exitTransform}` : 'closing class never observed'
	);
	await page.evaluate('window.__sheetObserver && window.__sheetObserver.disconnect()');

	// 6. The dock's filter sheet is a real sheet: its body scrolls and the
	// grabber dismisses it through the shared action. The drag raises no
	// console error.
	const popProblemsAt = sheetProblems.length;
	await page.locator('.filter-btn').click();
	await page.waitForSelector('.pop', { timeout: 5_000 });
	await page.waitForTimeout(300);
	const popBody = (await page.evaluate(`(() => {
		const b = document.querySelector('.pop-body');
		return b ? getComputedStyle(b).overflowY : null;
	})()`)) as string | null;
	ok(
		'phone filter sheet body scrolls',
		popBody === 'auto' || popBody === 'scroll',
		popBody ? `overflow-y=${popBody}` : 'no sheet'
	);
	const popGrabber = await page.locator('.pop .grabber').boundingBox();
	if (popGrabber) {
		const gx = popGrabber.x + popGrabber.width / 2;
		const gy = popGrabber.y + popGrabber.height / 2;
		await page.mouse.move(gx, gy);
		await page.mouse.down();
		for (let step = 1; step <= 8; step++) {
			await page.mouse.move(gx, gy + step * 20);
			await page.waitForTimeout(16);
		}
		await page.mouse.up();
	}
	const popGone = await page
		.waitForSelector('.pop', { state: 'detached', timeout: 600 })
		.then(() => true)
		.catch(() => false);
	ok(
		'phone filter sheet drag-down dismisses it',
		popGone,
		popGone ? 'detached within 600ms' : 'still mounted after 600ms'
	);
	ok(
		'phone filter sheet drag raises no console error',
		sheetProblems.length === popProblemsAt,
		sheetProblems.slice(popProblemsAt).join(' | ') || 'clean'
	);

	// 9. A record card scrolls instead of overflowing.
	//
	// bread-riots-1984 is an event, so it renders through RecordPanel, the other
	// card. Its footer sits below the fold at peek; scrolling the one surface
	// must bring it inside the sheet rather than over the dock.
	await page.goto(BASE + '/atlas?id=bread-riots-1984', { waitUntil: 'networkidle', timeout: 30_000 });
	await settle(page);
	await page.waitForSelector('.inspector .rpanel', { timeout: 10_000 });
	await page.waitForTimeout(500);
	const recordScroll = (await page.evaluate(`(() => {
		const s = document.querySelector('.inspector');
		const inner = document.querySelector('.inspector .inner');
		const footer = document.querySelector('.inspector .rpanel footer');
		if (!s || !inner || !footer) return null;
		const before = footer.getBoundingClientRect().bottom;
		const sheetBottom = s.getBoundingClientRect().bottom;
		inner.scrollTop = inner.scrollHeight;
		const after = footer.getBoundingClientRect().bottom;
		return {
			overflows: inner.scrollHeight > inner.clientHeight,
			before: Math.round(before),
			after: Math.round(after),
			sheetBottom: Math.round(sheetBottom),
			scrollTop: inner.scrollTop
		};
	})()`)) as { overflows: boolean; before: number; after: number; sheetBottom: number; scrollTop: number } | null;
	ok(
		'phone record card scrolls instead of overflowing',
		Boolean(recordScroll && recordScroll.overflows && recordScroll.after < recordScroll.before),
		recordScroll
			? `${recordScroll.scrollTop}px scrolled, footer ${recordScroll.before}px -> ${recordScroll.after}px`
			: 'no record card'
	);
	ok(
		'phone record card footer stays inside the sheet after scrolling',
		Boolean(recordScroll && recordScroll.after <= recordScroll.sheetBottom + 1),
		recordScroll ? `footer bottom=${recordScroll.after}, sheet bottom=${recordScroll.sheetBottom}` : 'no record card'
	);

	ok(
		'phone sheet interactions console clean',
		sheetProblems.length === 0,
		sheetProblems.slice(0, 4).join(' | ') || 'clean'
	);

	await context.close();
}

// --- Media ---------------------------------------------------------------
// The new investigative surface must be as accessible as the graph itself.
// ClaimIndicator is a button with aria-expanded + aria-controls (controls the
// ClaimExpansion region); EntityMention is a button with aria-label; the
// evidence ledger is a real <table> with <th scope>. This block pins those
// contracts in both themes and on phone, plus RTL for the article.
if (runSection('media')) {
console.log('\n  ── media ──');
	for (const themeName of ['dark', 'light'] as const) {
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: themeName });
		const page = await context.newPage();
		const problems: string[] = [];
		page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
		page.on('console', (m: ConsoleMessage) => {
			if ((m.type() === 'error' || m.type() === 'warning') && !isIgnorable(m.text())) problems.push(`[${m.type()}] ${m.text()}`);
		});
		await page.goto(BASE + '/media/chemical-century/article', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		await page.waitForTimeout(400);

		const media = (await page.evaluate(`(() => {
			const indicators = Array.from(document.querySelectorAll('button.indicator'));
			const mentions = Array.from(document.querySelectorAll('button.mention'));
			const ledger = document.querySelector('.ledger table');
			const ledgerRows = ledger ? ledger.querySelectorAll('tbody tr').length : 0;
			const ledgerHeadScope = ledger ? ledger.querySelectorAll('th[scope]').length : 0;
			const ledgerIsTable = !!ledger && ledger.tagName === 'TABLE';
			return {
				indicatorCount: indicators.length,
				indicatorExpanded: indicators.map(function (b) { return b.getAttribute('aria-expanded'); }),
				indicatorControls: indicators.map(function (b) { return b.getAttribute('aria-controls'); }),
				mentionCount: mentions.length,
				mentionLabels: mentions.map(function (b) { return b.getAttribute('aria-label'); }),
				ledger: !!ledger,
				ledgerRows: ledgerRows,
				ledgerHeadScope: ledgerHeadScope,
				ledgerIsTable: ledgerIsTable
			};
		})()`)) as {
			indicatorCount: number;
			indicatorExpanded: (string | null)[];
			indicatorControls: (string | null)[];
			mentionCount: number;
			mentionLabels: (string | null)[];
			ledger: boolean;
			ledgerRows: number;
			ledgerHeadScope: number;
			ledgerIsTable: boolean;
		};

		ok(`${themeName}/media-article has ClaimIndicators`, media.indicatorCount >= 1, `${media.indicatorCount} indicators`);
		ok(
			`${themeName}/media-article ClaimIndicator has aria-expanded`,
			media.indicatorExpanded.every(function (v) { return v !== null; }),
			String(media.indicatorExpanded.slice(0, 3).join(', '))
		);
		ok(
			`${themeName}/media-article ClaimIndicator has aria-controls`,
			media.indicatorControls.every(function (v) { return typeof v === 'string' && v.length > 0; }),
			String(media.indicatorControls.slice(0, 3).join(', '))
		);
		ok(
			`${themeName}/media-article EntityMention has aria-label`,
			media.mentionCount === 0 || media.mentionLabels.every(function (v) { return typeof v === 'string' && v.length > 0; }),
			media.mentionCount + ' mentions'
		);
		ok(
			`${themeName}/media-article ledger is a real table`,
			media.ledger && media.ledgerIsTable && media.ledgerHeadScope >= 2,
			'ledger ' + media.ledger + ', table ' + media.ledgerIsTable + ', th[scope]=' + media.ledgerHeadScope
		);
		ok(`${themeName}/media-article ledger has rows`, media.ledgerRows >= 5, media.ledgerRows + ' rows');

		if (media.indicatorCount > 0) {
			await page.evaluate(() => {
				const btn = document.querySelector('button.indicator') as HTMLElement | null;
				if (btn) {
					btn.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
					btn.click();
				}
			});
			await page.waitForTimeout(600);
			const after = (await page.evaluate(`(() => {
				const btn = document.querySelector('button.indicator');
				const id = btn ? btn.getAttribute('aria-controls') : null;
				const target = id ? document.getElementById(id) : null;
				return { expanded: btn ? btn.getAttribute('aria-expanded') : null, target: !!target, targetId: id };
			})()`)) as { expanded: string | null; target: boolean; targetId: string | null };
			ok(`${themeName}/media-article ClaimIndicator toggles aria-expanded`, after.expanded === 'true', 'expanded ' + after.expanded);
			ok(
				`${themeName}/media-article ClaimIndicator controls target exists when expanded`,
				after.target,
				'controls ' + after.targetId
			);
		}

		ok(`${themeName}/media-article console clean`, problems.length === 0, problems.slice(0, 3).join(' | '));
		await page.close();
		await context.close();
	}

	// Phone: ledger must remain reachable via its own scroll container
	{
		const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
		const page = await context.newPage();
		await page.goto(BASE + '/media/chemical-century/article', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		const phone = (await page.evaluate(`(() => {
			const ledger = document.querySelector('.ledger table');
			const scroll = document.querySelector('.ledger-scroll');
			return {
				ledger: !!ledger,
				scrollWidth: scroll ? scroll.scrollWidth : 0,
				clientWidth: scroll ? scroll.clientWidth : 0
			};
		})()`)) as { ledger: boolean; scrollWidth: number; clientWidth: number };
		ok('phone/media-article ledger is present', phone.ledger);
		// Wide ledger must be scrollable, not clipped — .ledger-scroll handles it
		ok('phone/media-article ledger is reachable via scroll', phone.scrollWidth >= phone.clientWidth, 'scroll ' + phone.scrollWidth + ' client ' + phone.clientWidth);
		await page.close();
		await context.close();
	}

	// RTL: article still renders indicators, still rtl
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', locale: 'ar' });
		await context.addInitScript(`localStorage.setItem('deeptunisia:locale', 'ar')`);
		const page = await context.newPage();
		await page.goto(BASE + '/media/chemical-century/article', { waitUntil: 'networkidle', timeout: 30_000 });
		await settle(page);
		ok('ar/media-article document is rtl', (await page.evaluate('document.documentElement.dir')) === 'rtl');
		ok('ar/media-article ClaimIndicators still render', (await page.locator('button.indicator').count()) >= 1);
		ok('ar/media-article ledger still a table', (await page.locator('.ledger table').count()) === 1);
		await page.close();
		await context.close();
	}
}

// --- Layout audit ----------------------------------------------------------
// Catches the two things that break silently while restyling: content escaping
// the window horizontally, and text left unreadable against its own background.
//
// Run at two widths. The phone pass is not a nicety: horizontal overflow is the
// single most common way a dense instrument view breaks on a small screen, it is
// invisible at 1440px, and nobody discovers it by resizing a desktop browser
// because the interesting failures need a real touch context to reproduce.

const VIEWPORTS = [
	{ id: 'desktop', width: 1440, height: 900, touch: false },
	{ id: 'phone', width: 390, height: 844, touch: true }
] as const;


if (runSection('layout')) console.log('\n  ── layout ──');
if (runSection('layout')) for (const vp of VIEWPORTS) {
	const context = await browser.newContext({
		viewport: { width: vp.width, height: vp.height },
		isMobile: vp.touch,
		hasTouch: vp.touch
	});
	for (const themeName of ['dark', 'light'] as const) {
		for (const check of CHECKS) {
			const page = await context.newPage();
			await page.emulateMedia({ colorScheme: themeName });
			await page.goto(BASE + check.path, { waitUntil: 'networkidle' });
			await settle(page);

			/*
			 * Passed as a string, not a function. tsx compiles named inner functions
			 * with an esbuild `__name` helper that does not exist in the page context,
			 * so a normal `page.evaluate(() => …)` containing helper functions throws
			 * `__name is not defined`. A string expression is evaluated verbatim.
			 */
			const audit = (await page.evaluate(`(() => {
				const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;

				/*
				 * Overflow INSIDE the shell.
				 *
				 * The document can never overflow here — .os is position:fixed with
				 * overflow:hidden — so the check above always passes and proves less than
				 * it looks. Content wider than the window still stretches the shell's own
				 * scroll width, and because overflow:hidden only stops a *user* from
				 * scrolling, anything that calls scrollIntoView or focuses an off-screen
				 * control then pans the entire application window sideways, menu bar and
				 * all, with no scrollbar to explain it.
				 *
				 * A view with genuinely wide content is supposed to put it in its own
				 * scroll container. This measures whether it did.
				 */
				const os = document.querySelector('.os');
				const shell = os ? os.scrollWidth - os.clientWidth : 0;

				const name = function (el) {
					return (
						el.tagName.toLowerCase() +
						'.' + String(el.getAttribute('class') || '').split(/\\s+/).filter(function (c) {
							return c && c.indexOf('svelte-') !== 0;
						}).join('.')
					);
				};

				// Name the widest offender, or the failure is a number with no lead.
				let worst = '';
				if (os && shell > 1) {
					let max = 0;
					for (const el of os.querySelectorAll('*')) {
						const r = el.getBoundingClientRect();
						if (r.width > max && r.right > os.clientWidth + 1) {
							max = r.width;
							worst = name(el) + ' (' + Math.round(r.width) + 'px)';
						}
					}
				}

				/*
				 * Wide content must be REACHABLE, not merely contained.
				 *
				 * The check above is satisfied either by a view that scrolls its wide
				 * content or by one that clips it out of existence, and those are opposite
				 * outcomes. So for every element wider than the window, walk up looking for
				 * an ancestor that actually scrolls horizontally. If there is none, that
				 * content cannot be got to on a phone by any means — which is worse than
				 * the overflow it replaced, and completely invisible in a screenshot.
				 *
				 * SVG canvases are exempt: the camera moves those, not a scrollbar.
				 */
				const stranded = [];
				if (os) {
					for (const el of os.querySelectorAll('table, thead, tbody, tr, ul, ol, div, p, h1, h2, h3')) {
						const r = el.getBoundingClientRect();
						if (r.width <= os.clientWidth + 2) continue;

						let n = el.parentElement;
						let ok = false;
						while (n && n !== document.body) {
							const cs = getComputedStyle(n);
							if (
								(cs.overflowX === 'auto' || cs.overflowX === 'scroll') &&
								n.scrollWidth > n.clientWidth + 1
							) { ok = true; break; }
							// Inside a pannable canvas the camera is the scroll mechanism.
							if (n.classList.contains('canvas') || n.classList.contains('plot')) { ok = true; break; }
							/*
							 * Inside a collapsed <details> nothing is on screen, so nothing is
							 * stranded. Worth stating why this exemption is needed rather than
							 * suspicious: Chromium still hands descendants of closed details a
							 * layout box, while the details' own scrollWidth excludes them — so
							 * the table alternatives looked simultaneously too wide AND
							 * unscrollable. They become scrollable when opened, which is the
							 * only moment a reader can see them.
							 */
							if (n.tagName === 'DETAILS' && !n.open) { ok = true; break; }
							n = n.parentElement;
						}
						if (!ok) stranded.push(name(el) + ' (' + Math.round(r.width) + 'px)');
					}
				}

				/*
				 * Resolve any CSS colour to sRGB through a canvas. getComputedStyle here
				 * returns oklch() verbatim rather than rgb(), so parsing the numbers as
				 * RGB channels silently produces nonsense — it reported every element as
				 * 1:1 contrast. The canvas does the colour-space conversion properly and
				 * works for any syntax the browser accepts.
				 */
				const cv = document.createElement('canvas');
				cv.width = 1;
				cv.height = 1;
				const ctx = cv.getContext('2d');

				const lum = function (c) {
					if (!c) return null;
					ctx.clearRect(0, 0, 1, 1);
					ctx.fillStyle = '#000000';
					ctx.fillStyle = c;
					ctx.fillRect(0, 0, 1, 1);
					const d = ctx.getImageData(0, 0, 1, 1).data;
					const p = [d[0], d[1], d[2]].map(function (v) {
						const s = v / 255;
						return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
					});
					return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
				};

				/*
				 * Effective background, compositing every semi-transparent layer up the
				 * ancestor chain. Tinted chips here use color-mix(... , transparent), so
				 * taking the first non-transparent background and stopping reports the
				 * chip's own 13%-alpha wash as if it were opaque, which is meaningless.
				 */
				const toRgba = function (c) {
					ctx.clearRect(0, 0, 1, 1);
					ctx.fillStyle = '#000000';
					ctx.fillStyle = c;
					const parsed = ctx.fillStyle;
					ctx.fillRect(0, 0, 1, 1);
					const d = ctx.getImageData(0, 0, 1, 1).data;
					// getImageData premultiplies against transparent black, so recover
					// alpha separately and un-premultiply.
					const a = d[3] / 255;
					if (a === 0) return [0, 0, 0, 0];
					return [d[0] / a, d[1] / a, d[2] / a, a];
				};

				/*
				 * Effective background — but only when it can be measured HONESTLY.
				 *
				 * Tinted chips here use color-mix(…, transparent) and the sliding segmented
				 * indicator paints from a sibling. Reconstructing either from computed
				 * styles produced confident nonsense, so instead of guessing, this returns
				 * null for anything involving alpha and those elements are counted as
				 * unmeasured rather than failed. An audit that cries wolf gets ignored,
				 * which is worse than an audit with a known blind spot.
				 */
				const bgOf = function (el) {
					let n = el;
					while (n) {
						const c = toRgba(getComputedStyle(n).backgroundColor);
						if (c[3] >= 0.999) {
							return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')';
						}
						if (c[3] > 0.001) return null; // translucent layer: not measurable
						n = n.parentElement;
					}
					return getComputedStyle(document.body).backgroundColor;
				};

				let unreadable = 0;
				let unmeasured = 0;
				const offenders = [];
				const nodes = Array.prototype.slice.call(
					document.querySelectorAll('p, span, td, th, li, a, h1, h2, h3, button'), 0, 700
				);
				for (const el of nodes) {
					const text = (el.textContent || '').trim();
					if (!text || text.length > 200 || el.children.length) continue;
					const cs = getComputedStyle(el);
					if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.3) continue;
					const bg = bgOf(el);
					if (bg === null) { unmeasured++; continue; }
					const lf = lum(cs.color);
					const lb = lum(bg);
					if (lf === null || lb === null) { unmeasured++; continue; }
					const ratio = (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
					if (ratio < 2.4) {
						unreadable++;
						offenders.push({
							ratio: Number(ratio.toFixed(2)),
							text: text.slice(0, 28),
							sel: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string'
								? '.' + el.className.split(/\\s+/).filter(function (c) { return c && c.indexOf('svelte-') !== 0; }).join('.')
								: ''),
							fg: cs.color,
							bg: bg
						});
					}
				}
				offenders.sort(function (a, b) { return a.ratio - b.ratio; });
				return {
					overflow: overflow,
					shell: shell,
					worst: worst,
					stranded: stranded.slice(0, 5),
					unreadable: unreadable,
					unmeasured: unmeasured,
					offenders: offenders.slice(0, 6)
				};
			})()`)) as {
				overflow: number;
				shell: number;
				worst: string;
				stranded: string[];
				unreadable: number;
				unmeasured: number;
				offenders: { ratio: number; text: string; sel: string; fg: string; bg: string }[];
			};

			const where = `${vp.id}/${themeName}/${check.name}`;
			/*
			 * Assert the SHELL number, not the document one. The document can never
			 * overflow under the fixed shell, so the old doc-level check read 0px on
			 * every route forever while the menubar quietly overflowed .os by 36px at
			 * 390px — visible only because the world-projections block measured .os
			 * honestly. One tolerance for every viewport: an overflow is an overflow.
			 */
			ok(`${where} no h-overflow`, audit.shell <= 1, `${audit.shell}px shell / ${audit.overflow}px doc`);
			ok(
				`${where} nothing escapes the shell`,
				audit.shell <= (vp.id === 'phone' ? 40 : 1),
				audit.shell > (vp.id === 'phone' ? 40 : 1) ? `${audit.shell}px, widest: ${audit.worst}` : ''
			);
			ok(
				`${where} wide content is reachable`,
				audit.stranded.length === 0,
				audit.stranded.join(' | ')
			);
			ok(
				`${where} text readable`,
				audit.unreadable === 0,
				audit.unreadable ? `${audit.unreadable} low-contrast` : ''
			);
			if (audit.unreadable) {
				for (const o of audit.offenders) {
					console.error(`          ${o.ratio}:1  ${o.sel}  "${o.text}"  fg=${o.fg} bg=${o.bg}`);
				}
			}

			// One set of phone screenshots to eyeball, in the theme most readers see.
			if (vp.id === 'phone' && themeName === 'dark') {
				await page.screenshot({ path: join(OUT, `phone-${check.name}.png`) });
			}

			await page.close();
		}
	}
	await context.close();
}

if (runSection('now rows')) {
console.log('\n  ── now rows ──');
/*
 * The Now page prints six cells per row (name, office, what the claim rests on,
 * time in office, the comparison with the usual term, last confirmed). The cells
 * sat in fixed columns sized for a one-letter basis code, so the basis chip and
 * its "rests on N origins" note drew through the elapsed text and out of the
 * row at every width above the phone layout. Measured the way a reader sees it:
 * the boxes of the printed parts, per row, must not intersect each other and
 * must stay inside the row.
 */
for (const width of [390, 800, 1100, 1440, 1920]) {
	const context = await browser.newContext({ viewport: { width, height: 1000 } });
	const page = await context.newPage();
	await page.addInitScript(TOUR_SEEN_INIT);
	await page.goto(`${BASE}/now`, { waitUntil: 'networkidle', timeout: 30_000 });
	await settle(page);
	await page.waitForSelector('.holders li');
	await page.evaluate(() => document.fonts.ready);
	const result = await page.evaluate(() => {
		const parts = ['.who', '.office', '.basis-line', '.elapsed', '.vs', '.stale'];
		const rows = [...document.querySelectorAll('.holders li')];
		let bad = 0;
		let example = '';
		for (const row of rows) {
			const bounds = row.getBoundingClientRect();
			const boxes = parts
				.map((selector) => [selector, row.querySelector(selector)] as const)
				.filter((entry): entry is readonly [string, Element] => entry[1] !== null)
				.map(([selector, el]) => [selector, el.getBoundingClientRect()] as const)
				.filter(([, box]) => box.width > 0 && box.height > 0);
			let problem = '';
			for (let i = 0; i < boxes.length && !problem; i++) {
				const [a, boxA] = boxes[i];
				if (boxA.left < bounds.left - 0.5 || boxA.right > bounds.right + 0.5) problem = `${a} leaves the row`;
				for (let j = i + 1; j < boxes.length && !problem; j++) {
					const boxB = boxes[j][1];
					const crossing =
						boxA.left < boxB.right - 0.5 &&
						boxB.left < boxA.right - 0.5 &&
						boxA.top < boxB.bottom - 0.5 &&
						boxB.top < boxA.bottom - 0.5;
					if (crossing) problem = `${a} meets ${boxes[j][0]}`;
				}
			}
			if (problem) {
				bad++;
				example ||= problem;
			}
		}
		return { rows: rows.length, bad, example, layout: getComputedStyle(rows[0]).display };
	});
	ok(
		`now rows at ${width}px: no printed part meets another or leaves its row`,
		result.rows > 20 && result.bad === 0,
		result.bad ? `${result.bad} of ${result.rows} rows, e.g. ${result.example}` : `${result.rows} rows, ${result.layout} layout`
	);
	await context.close();
}
}

if (runSection('study page')) {
console.log('\n  ── study page ──');
/*
 * The study page. Its share control is the same ShareMenu the cards use, but
 * the link must be the study's own address: a reader who arrived through a
 * campaign link must not hand that code to everyone they share with.
 */
{
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	await page.goto(`${BASE}/research/police?src=smoke-share`, { waitUntil: 'networkidle', timeout: 30_000 });
	const meta = await page.evaluate(() => ({
		image: document.querySelector('meta[property="og:image"]')?.getAttribute('content') ?? '',
		canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? ''
	}));
	ok(
		'the study page carries a preview card',
		meta.image === 'https://deeptunisia.org/og/police.png',
		meta.image
	);
	ok(
		'the study page canonical drops the campaign code',
		meta.canonical === 'https://deeptunisia.org/research/police',
		meta.canonical
	);
	const bar = await page.evaluate(() => {
		const s = document.querySelector('.secbar') as HTMLElement;
		const t = document.querySelector('.secbar .trigger') as HTMLElement;
		const sr = s.getBoundingClientRect();
		const tr = t.getBoundingClientRect();
		return { top: tr.top - sr.top, bottom: sr.bottom - tr.bottom };
	});
	ok(
		'the share control sits inside the section bar',
		bar.top >= 1 && bar.bottom >= 1,
		`${bar.top.toFixed(2)}px top / ${bar.bottom.toFixed(2)}px bottom`
	);
	const triggers = page.locator('.secbar button[aria-haspopup="dialog"], .closing-share button[aria-haspopup="dialog"]');
	ok('the study page offers share before and after reading', (await triggers.count()) === 2);
	await triggers.first().click();
	await page.locator('.pop').waitFor({ state: 'visible' });
	const link = await page.locator('.pop input').first().inputValue();
	ok(
		'the shared link is the study page, not the campaign URL',
		link === 'https://deeptunisia.org/research/police',
		link
	);
	await context.close();
}

{
	const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
	const page = await context.newPage();
	await page.goto(`${BASE}/research/police`, { waitUntil: 'networkidle', timeout: 30_000 });
	await page.locator('.secbar button[aria-haspopup="dialog"]').click();
	await page.locator('.pop').waitFor({ state: 'visible' });
	const box = await page.locator('.pop').boundingBox();
	ok(
		'the share panel becomes a bottom sheet on a phone',
		Boolean(box && box.y > 300),
		box ? `${Math.round(box.y)}px from the top` : 'no panel'
	);
	await context.close();
}
}

} catch (err) {
	const message = err instanceof Error ? err.message.split('\n')[0] : String(err);
	failures.push(`[aborted] ${message}`);
	console.error(`\n  ABORTED after ${checksRun} checks, at: ${lastCheck || 'startup'}`);
	console.error(`  ${message}`);
	console.error('  Every check after that point did not run.\n');
} finally {
	await browser.close();
}

console.log(
	`\n  ${checksRun - failures.length}/${checksRun} checks passed${failures.length ? `, ${failures.length} FAILED` : ''}`
);
console.log(`  stopped after: ${lastCheck || 'startup'}`);
console.log(`  screenshots: .smoke/\n`);
process.exit(failures.length ? 1 : 0);
