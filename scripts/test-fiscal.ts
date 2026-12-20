/**
 * Assertions over the Fiscal Machine evidence surfaces.
 *
 * The page's inline evidence chips are deliberately highlights, not a complete
 * claim-to-table mapping, so the tests pin both halves of the contract:
 *
 *   - the anchor selection attaches the enacted-law identity chip (A26) and the
 *     Afreximbank 2026 chip (D02) once each, in their own paragraph, in all
 *     three locales, and no chip lands on an italic source note;
 *   - the ledger search matches claim text and IDs plus the cited sources'
 *     IDs and citations, and the filter vocabulary is the same one shown in
 *     rows and the legend;
 *   - the built page renders the flat 34-source appendix with live links,
 *     the top/toc/ledger jump links to it, the evidence key, and the compact
 *     phone navigation and stacked ledger rules.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	CLAIM_ANCHORS,
	claimsForParagraph,
	filterClaims,
	gradeKey,
	gradeLabel,
	sourceCitation
} from '../src/lib/media/fiscal-evidence.ts';
import { FISCAL_PAPER_EN, FISCAL_PAPER_FR, FISCAL_PAPER_AR } from '../src/lib/media/fiscal-machine-paper.ts';
import { MOHAMED_EL_MASMOUDI } from '../src/lib/media/fiscal-reviews.ts';
import { format, translate } from '../src/lib/i18n.ts';
import { parse as parseYaml } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

let failures = 0;
let checks = 0;
function ok(name: string, condition: boolean, detail = '') {
	checks++;
	if (condition) console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
	}
}
function bail(message: string): never {
	console.error(`  FAIL  ${message}`);
	process.exit(1);
}

const bundlePath = join(ROOT, 'src', 'generated', 'media', 'the-fiscal-machine.json');
if (!existsSync(bundlePath)) bail('src/generated/media/the-fiscal-machine.json is missing: run `npm run data` first');
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as {
	evidence: { claims: Array<Record<string, any>> };
	sources: { sources: Array<Record<string, any>> };
};
const claims = bundle.evidence.claims;
const sources = bundle.sources.sources;
const sourceById = new Map(sources.map((s) => [String(s.id), s as any]));

const FISCAL_KEYS = [
	'media.fiscal.sources.title',
	'media.fiscal.sources.sub',
	'media.fiscal.sources.consulted',
	'media.fiscal.sources.ledgerLink',
	'media.fiscal.explainer',
	'media.fiscal.chip.title',
	'media.fiscal.key.title',
	'media.fiscal.key.documented',
	'media.fiscal.key.reported',
	'media.fiscal.key.unsubstantiated',
	'media.fiscal.key.disputed',
	'media.fiscal.grade.A',
	'media.fiscal.grade.B',
	'media.fiscal.grade.C',
	'media.fiscal.filter.all'
];

console.log('\n  ── fiscal evidence: bundle and vocabulary ──\n');

ok('the bundle carries 73 graded claims', claims.length === 73, `${claims.length} claims`);
ok('the bundle carries 34 primary sources', sources.length === 34, `${sources.length} sources`);
ok(
	'every source has a live URL and EN + AR citation',
	sources.every(
		(s) =>
			typeof s.url === 'string' &&
			/^https?:\/\//.test(s.url) &&
			String(s.citation?.en ?? '').trim().length > 0 &&
			String(s.citation?.ar ?? '').trim().length > 0
	)
);
ok(
	'every CLAIM_ANCHORS id exists in the bundle',
	CLAIM_ANCHORS.every(([, id]) => claims.some((c) => c.id === id))
);

for (const locale of ['en', 'fr', 'ar'] as const) {
	for (const key of FISCAL_KEYS) {
		const value = translate(locale, key);
		ok(`${locale} resolves ${key}`, Boolean(value) && value !== key && value.trim().length > 0, value.slice(0, 60));
	}
	const labels = ['documented', 'reported', 'unsubstantiated'].map((g) => gradeLabel(locale, g));
	ok(`${locale} grade labels are distinct and name their letter`, new Set(labels).size === 3 && /\bA\b/.test(labels[0]) && /\bB\b/.test(labels[1]) && /\bC\b/.test(labels[2]), labels.join(' / '));
	ok(
		`${locale} source title formats the count`,
		format(locale, 'media.fiscal.sources.title', { sources: 34 }).includes('34'),
		format(locale, 'media.fiscal.sources.title', { sources: 34 })
	);
}
ok('EN grade label is Documented (Grade A)', gradeLabel('en', 'documented') === 'Documented (Grade A)', gradeLabel('en', 'documented'));
ok('EN grade label is Reported (Grade B)', gradeLabel('en', 'reported') === 'Reported (Grade B)', gradeLabel('en', 'reported'));
ok('EN grade label is Unsubstantiated (Grade C)', gradeLabel('en', 'unsubstantiated') === 'Unsubstantiated (Grade C)', gradeLabel('en', 'unsubstantiated'));
ok('gradeKey maps only documented/reported/unsubstantiated', gradeKey('documented') === 'A' && gradeKey('reported') === 'B' && gradeKey('unsubstantiated') === 'C' && gradeKey('inferred') === null);
ok(
	'every source citation picks its locale and never falls empty',
	sources.every((s) => {
		const ar = sourceCitation(s as any, 'ar');
		const en = sourceCitation(s as any, 'en');
		const fr = sourceCitation(s as any, 'fr');
		return ar === s.citation.ar && en === s.citation.en && fr === s.citation.en && ar.length > 0 && en.length > 0;
	})
);

console.log('\n  ── fiscal evidence: inline chip selection, all locales ──\n');

for (const [name, paper] of [
	['EN', FISCAL_PAPER_EN],
	['FR', FISCAL_PAPER_FR],
	['AR', FISCAL_PAPER_AR]
] as const) {
	const counts: Record<string, number> = {};
	const a26: string[] = [];
	const d02: string[] = [];
	const d15: string[] = [];
	const d16: string[] = [];
	const b06: string[] = [];
	let total = 0;
	let sourceNoteChips = 0;
	let overCap = 0;
	for (const sec of paper) {
		for (const block of sec.blocks) {
			if (block.t !== 'p') continue;
			const ids = claimsForParagraph(block.text);
			const trimmed = block.text.trim();
			if (trimmed.startsWith('*') && !trimmed.startsWith('**') && ids.length > 0) sourceNoteChips++;
			if (ids.length > 3) overCap++;
			total += ids.length;
			for (const id of ids) {
				counts[id] = (counts[id] ?? 0) + 1;
				if (id === 'A26') a26.push(block.text);
				if (id === 'D02') d02.push(block.text);
				if (id === 'D15') d15.push(block.text);
				if (id === 'D16') d16.push(block.text);
				if (id === 'B06') b06.push(`${sec.id} ${block.text.slice(0, 120)}`);
			}
		}
	}
	const unique = Object.keys(counts).length;
	ok(`${name}: inline chips are selected highlights, not all 73`, total === 34 && unique === 26, `${total} chips, ${unique} unique`);
	ok(`${name}: no chip lands on an italic source note`, sourceNoteChips === 0, `${sourceNoteChips} notes`);
	ok(`${name}: no paragraph carries more than three chips`, overCap === 0);
	ok(`${name}: A26 attaches exactly once`, counts.A26 === 1 && a26.length === 1, `${counts.A26 ?? 0}`);
	ok(
		`${name}: A26 sits on the enacted-law identity paragraph`,
		a26[0]?.includes('10 December 2026') || a26[0]?.includes('10 décembre 2026') || a26[0]?.includes('10 ديسمبر 2026'),
		a26[0]?.slice(0, 70) ?? 'missing'
	);
	ok(`${name}: D02 attaches exactly once`, counts.D02 === 1 && d02.length === 1, `${counts.D02 ?? 0}`);
	ok(
		`${name}: D02 sits on the June-July 2026 Afreximbank paragraph`,
		Boolean(d02[0] && /June-July 2026|juin-juillet 2026|جوان-جويلية 2026/i.test(d02[0])),
		d02[0]?.slice(0, 70) ?? 'missing'
	);
	ok(`${name}: D15 attaches once to the 85563 Afreximbank paragraph`, counts.D15 === 1 && d15.length === 1, `${counts.D15 ?? 0}`);
	ok(`${name}: D16 attaches once to the BCT 5,010.9 stock paragraph`, counts.D16 === 1 && d16.length === 1, `${counts.D16 ?? 0}`);
	ok(`${name}: B06 attaches only to the free-products paragraph`, counts.B06 === 1 && b06.length === 1 && b06[0].includes('sec-2'), b06.join(' | ') || 'none');
	ok(`${name}: B07 attaches once and not on a source note`, counts.B07 === 1, `${counts.B07 ?? 0}`);
	ok(
		`${name}: every chip names a real claim id`,
		Object.keys(counts).every((id) => claims.some((c) => c.id === id))
	);
}

console.log('\n  ── fiscal evidence: ledger filter and source-aware search ──\n');

const idsFor = (filter: any, query: string) => filterClaims(claims as any, sourceById as any, filter, query).map((c: any) => c.id);
const textOnly = (q: string) =>
	claims
		.filter((c) => `${c.id} ${c.text?.en ?? ''} ${c.text?.ar ?? ''}`.toLowerCase().includes(q.toLowerCase()))
		.map((c) => c.id);
const citationMatches = (q: string) =>
	claims
		.filter((c) =>
			(c.sources ?? []).some((sid: string) => {
				const s = sourceById.get(sid);
				return `${s?.id ?? ''} ${s?.citation?.en ?? ''} ${s?.citation?.ar ?? ''} ${s?.url ?? ''}`.toLowerCase().includes(q.toLowerCase());
			})
		)
		.map((c) => c.id);

ok('ledger filter all keeps 73 claims', idsFor('all', '').length === 73, `${idsFor('all', '').length}`);
ok('ledger filter documented keeps 64', idsFor('documented', '').length === 64);
ok('ledger filter reported keeps 8', idsFor('reported', '').length === 8);
ok('ledger filter unsubstantiated keeps 1', idsFor('unsubstantiated', '').length === 1);
ok('ledger filter disputed keeps 10', idsFor('disputed', '').length === 10);

for (const sourceId of ['S05', 'S14', 'S28', 'S29', 'S31', 'S32']) {
	const expected = claims.filter((c) => (c.sources ?? []).includes(sourceId)).map((c) => c.id);
	const got = idsFor('all', sourceId);
	ok(
		`search "${sourceId}" finds exactly the claims citing it`,
		expected.length > 0 && JSON.stringify(got.slice().sort()) === JSON.stringify(expected.slice().sort()),
		`${got.length} claims`
	);
}
for (const term of ['BCT', 'IMF', 'Central Bank']) {
	const expected = new Set([...textOnly(term), ...citationMatches(term)]);
	const got = new Set(idsFor('all', term));
	const missing = [...expected].filter((id) => !got.has(id));
	const extra = [...got].filter((id) => !expected.has(id));
	ok(
		`search "${term}" matches claim text plus cited source citations`,
		expected.size > 0 && missing.length === 0 && extra.length === 0,
		`${got.size} results`
	);
}
ok('search "IRBE7" surfaces a citation-only match (D02)', idsFor('all', 'IRBE7').includes('D02') && !textOnly('IRBE7').includes('D02'));
ok('search "IMF" still finds claim text matches', textOnly('IMF').every((id) => idsFor('all', 'IMF').includes(id)));
ok('search "Afreximbank" still finds claim text matches', idsFor('all', 'Afreximbank').includes('D02'));
ok('search "91.38" finds a numeric text match', idsFor('all', '91.38').length > 0, `${idsFor('all', '91.38').length} results`);
ok('search combines with the grade filter', idsFor('documented', 'S05').every((id) => idsFor('documented', '').includes(id)));
ok('empty search returns all returns of the filter', idsFor('reported', '   ').length === 8);

console.log('\n  ── fiscal evidence: built page and DOM contracts ──\n');

const builtPath = join(ROOT, 'build', 'media', 'the-fiscal-machine.html');
if (!existsSync(builtPath)) bail('build/media/the-fiscal-machine.html is missing: run `npm run build` first');
const html = readFileSync(builtPath, 'utf8');
const text = (fragment: string) =>
	fragment
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/\s+/g, ' ')
		.trim();
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

ok('built page has the sources appendix target', html.includes('id="sec-sources"'));
ok('built page has the ledger target', html.includes('id="sec-ledger"'));
const sourceStart = html.lastIndexOf('<section', html.indexOf('id="sec-sources"'));
const sourceEnd = html.indexOf('</section>', html.indexOf('id="sec-sources"'));
const sourceSection = sourceStart >= 0 && sourceEnd > sourceStart ? html.slice(sourceStart, sourceEnd) : '';
const sourceText = text(sourceSection);
ok('sources appendix heading says Sources (34)', sourceText.includes('Sources (34)'), sourceText.slice(0, 80));
ok(
	'sources appendix describes all 34 sources cited by the 73 claims',
	sourceText.includes('All 34 primary sources cited by the 73 graded claims'),
	sourceText.slice(0, 160)
);
const sourceItemCount = (sourceSection.match(/class="[^"]*\bsource-item\b[^"]*"/g) ?? []).length;
ok('sources appendix renders 34 source entries', sourceItemCount === 34, `${sourceItemCount} entries`);
const sourceAnchors = [...sourceSection.matchAll(/<a\b[^>]*>/g)]
	.map((m) => m[0])
	.filter((tag) => /class="[^"]*\bsource-link\b/.test(tag));
ok('sources appendix has 34 live source links', sourceAnchors.length === 34, `${sourceAnchors.length} links`);
const hrefs = sourceAnchors.map((tag) => {
	const m = tag.match(/href="([^"]+)"/);
	return m ? decode(m[1]) : '';
});
const wantedUrls = new Set(sources.map((s) => String(s.url)));
ok('every source link href matches the bundle URL set', hrefs.length === 34 && new Set(hrefs).size === wantedUrls.size && hrefs.every((h) => wantedUrls.has(h)));
ok('every source link opens a new tab safely', sourceAnchors.every((tag) => /target="_blank"/.test(tag) && /rel="noopener"/.test(tag)));
ok('sources appendix lists every source id and consultation date', sources.every((s) => sourceSection.includes(`>${s.id}<`) && sourceText.includes('Consulted')));
ok(
	'cover actions carry a visible Sources (34) jump link',
	(() => {
		const start = html.indexOf('class="cover-actions');
		const cover = start >= 0 ? html.slice(start, html.indexOf('</header>', start)) : '';
		return /href="#sec-sources"/.test(cover) && text(cover).includes('Sources (34)');
	})()
);
ok(
	'ledger top carries a 34 sources cited jump link',
	(() => {
		const start = html.lastIndexOf('<section', html.indexOf('id="sec-ledger"'));
		const end = html.indexOf('</section>', html.indexOf('id="sec-ledger"'));
		const ledger = start >= 0 && end > start ? html.slice(start, end) : '';
		return /href="#sec-sources"/.test(ledger) && text(ledger).includes('34 sources cited');
	})()
);
ok(
	'mobile contents control exists and targets sections, ledger and sources',
	(() => {
		const m = html.match(/<details[^>]*class="[^"]*\bmobile-toc\b[^"]*"[^>]*>([\s\S]*?)<\/details>/);
		if (!m) return false;
		return /href="#sec-0"/.test(m[1]) && /href="#sec-ledger"/.test(m[1]) && /href="#sec-sources"/.test(m[1]);
	})()
);
ok('desktop toc includes the sources appendix item', /class="[^"]*\btoc-item\b[^"]*"[^>]*>\s*Sources \(34\)\s*<\/button>/.test(html));
const keyStart = html.indexOf('class="evidence-key');
const keyUlEnd = keyStart >= 0 ? html.indexOf('</ul>', keyStart) : -1;
const keyHtml = keyStart >= 0 && keyUlEnd > keyStart ? html.slice(keyStart, keyUlEnd + 5) : '';
const keyText = text(keyHtml);
ok(
	'evidence key keeps its four grade/dispute notes and includes the explainer as a fifth note',
	['Grade A · documented', 'Grade B · reported', 'Grade C · unsubstantiated', '! · disputed', 'Boxes like D01 highlight selected paragraph claims'].every((part) => keyText.includes(part)) &&
		(keyHtml.match(/class="[^"]*\bek-item\b[^"]*"/g) ?? []).length === 5,
	keyText.slice(0, 180)
);
ok(
	'evidence key is a native disclosure whose summary maps every grade letter to its word',
	html.includes('<details class="evidence-key') &&
		html.includes('<summary class="ek-summary') &&
		['Documented (Grade A)', 'Reported (Grade B)', 'Unsubstantiated (Grade C)', 'Disputed'].every((part) => keyText.includes(part))
);
ok(
	'cover offers one filled primary action, two accent links and three quiet other-format links',
	(() => {
		const start = html.indexOf('class="cover-actions');
		const cover = start >= 0 ? html.slice(start, html.indexOf('</header>', start)) : '';
		return (
			(cover.match(/class="[^"]*\bc-btn\b[^"]*\bsolid\b/g) ?? []).length === 1 &&
			(cover.match(/class="[^"]*\bc-btn\b[^"]*\baccent\b/g) ?? []).length === 2 &&
			(cover.match(/class="[^"]*\bc-btn\b[^"]*\bquiet\b/g) ?? []).length === 3
		);
	})()
);
const experienceBuildSrc = readFileSync(
	join(ROOT, 'src', 'lib', 'components', 'media', 'FiscalMachineExperience.svelte'),
	'utf8'
);
ok(
	'built page numbers all eleven sections and the contents rail numbers them with CSS counters',
	(html.match(/class="sec-num\b/g) ?? []).length === 11 &&
		experienceBuildSrc.includes('counter-reset: toc') &&
		experienceBuildSrc.includes('content: counter(toc, decimal-leading-zero)')
);
ok(
	'long ledger and prose tokens wrap instead of forcing horizontal overflow on phones',
	/\.l-t\s*\{[^}]*overflow-wrap:\s*anywhere;/.test(experienceBuildSrc) &&
		/\.sec-p\s*\{[^}]*overflow-wrap:\s*anywhere;/.test(experienceBuildSrc) &&
		/\.paper-tbl td\s*\{[^}]*overflow-wrap:\s*anywhere;/.test(experienceBuildSrc)
);
ok('separate evidence explainer box is removed from the built page', !/class="[^"]*\bevidence-explainer\b/.test(html));
ok(
	'ledger filters use the unified grade vocabulary',
	['All (73)', 'Documented (Grade A)', 'Reported (Grade B)', 'Unsubstantiated (Grade C)', 'Disputed'].every((label) =>
		new RegExp(`>\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*<`).test(html)
	)
);
ok('ledger row grade text is the unified label', text(html).includes('Documented (Grade A)') && text(html).includes('Unsubstantiated (Grade C)'));
ok(
	'built page renders 34 chips with a disclosure cue and 26 unique claim ids',
	(() => {
		const labels = [...html.matchAll(/aria-label="Evidence claim ([A-DE][0-9]{2}), grade: [^"]*"/g)].map((m) => m[1]);
		return labels.length === 34 && new Set(labels).size === 26 && (html.match(/class="[^"]*\bcue\b[^"]*"/g) ?? []).length === 34;
	})()
);
ok(
	'built page has one A26, D02, D15 and D16 chip',
	(html.match(/aria-label="Evidence claim A26,/g) ?? []).length === 1 &&
		(html.match(/aria-label="Evidence claim D02,/g) ?? []).length === 1 &&
		(html.match(/aria-label="Evidence claim D15,/g) ?? []).length === 1 &&
		(html.match(/aria-label="Evidence claim D16,/g) ?? []).length === 1
);
ok(
	'ledger rows expose aria-expanded in the built page',
	(html.match(/<button\b[^>]*class="[^"]*\bl-btn\b[^"]*"[^>]*aria-expanded="false"/g) ?? []).length === 73,
	`${(html.match(/<button\b[^>]*class="[^"]*\bl-btn\b[^"]*"[^>]*aria-expanded="false"/g) ?? []).length} rows`
);

console.log('\n  ── fiscal evidence: component wiring and phone rules ──\n');

const indicatorSrc = readFileSync(join(ROOT, 'src', 'lib', 'components', 'media', 'ClaimIndicator.svelte'), 'utf8');
const expansionSrc = readFileSync(join(ROOT, 'src', 'lib', 'components', 'media', 'ClaimExpansion.svelte'), 'utf8');
const experienceSrc = readFileSync(join(ROOT, 'src', 'lib', 'components', 'media', 'FiscalMachineExperience.svelte'), 'utf8');

ok('chip has a visible disclosure cue and keeps ARIA contracts', indicatorSrc.includes('class="cue"') && indicatorSrc.includes('aria-expanded={expanded}') && indicatorSrc.includes('aria-controls={`claim-expansion-${id}`}'));
ok('chip hit area reaches the 44px touch floor on phones and coarse pointers', /@media \(max-width: 680px\), \(pointer: coarse\)/.test(indicatorSrc) && indicatorSrc.includes('min-width: var(--touch, 44px)') && indicatorSrc.includes('min-height: var(--touch, 44px)') && indicatorSrc.includes('margin-block: -12px'));
ok('chip keeps a visible focus outline on the inner chip', indicatorSrc.includes('.indicator:focus-visible') && indicatorSrc.includes('outline: 2px solid var(--accent)'));
ok('expanded-card close control meets the 44px touch floor', /\.close\s*\{[\s\S]*?min-width:\s*var\(--touch, 44px\)[\s\S]*?min-height:\s*var\(--touch, 44px\)/.test(expansionSrc));
ok('source links in evidence cards are accent, underlined and marked external', /a\.source-cite\s*\{[\s\S]*?color:\s*var\(--accent\)[\s\S]*?text-decoration:\s*underline/.test(expansionSrc) && expansionSrc.includes("class=\"ext-mark\""));
ok('ledger row toggles expose aria-expanded', experienceSrc.includes('aria-expanded={expandedLedgerRow === claim.id}'));
ok('mobile ledger stacks id/grade above full-width claim text', /@media \(max-width: 680px\)[\s\S]*?grid-template-areas:\s*'id grade'\s*'text text'/.test(experienceSrc));
ok('evidence explainer lives as a fifth note inside the evidence key and its separate box CSS is gone', /<li class="ek-item ek-explainer"><span class="ek-info" aria-hidden="true">i<\/span><span>\{tf\('media\.fiscal\.explainer'/.test(experienceSrc) && !/evidence-explainer/.test(experienceSrc));
const correctionNoteSourceTags = experienceSrc.match(/<details class="correction-note">/g) ?? [];
ok('exactly one native collapsed-by-default correction disclosure with summary and chevron exists in source', correctionNoteSourceTags.length === 1 && !/<details class="correction-note"[^>]*\bopen\b/.test(experienceSrc) && /<summary class="cn-summary">/.test(experienceSrc) && /class="cn-chevron" aria-hidden="true"/.test(experienceSrc) && experienceSrc.includes('{#each corrections as corr'));
ok('correction disclosure styles hover, focus-visible, open chevron and RTL chevron', /\.cn-summary:hover .cn-title/.test(experienceSrc) && /\.cn-summary:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(experienceSrc) && /\.correction-note\[open\] \.cn-chevron\s*\{[^}]*transform:\s*rotate\(90deg\)/.test(experienceSrc) && /:global\(\[dir='rtl'\]\) \.cn-chevron\s*\{[^}]*transform:\s*scaleX\(-1\)/.test(experienceSrc) && /:global\(\[dir='rtl'\]\) \.correction-note\[open\] \.cn-chevron\s*\{[^}]*transform:\s*scaleX\(-1\) rotate\(90deg\)/.test(experienceSrc));
const correctionNoteBuiltTags = html.match(/<details\b[^>]*class="[^"]*\bcorrection-note\b[^"]*"/g) ?? [];
const correctionStart = html.indexOf('<details class="correction-note');
const correctionTag = correctionStart >= 0 ? (html.slice(correctionStart).match(/^<details[^>]*>/) ?? [''])[0] : '';
const correctionOpenEnd = correctionStart >= 0 ? html.indexOf('</details>', correctionStart) : -1;
const correctionHtml = correctionStart >= 0 && correctionOpenEnd > correctionStart ? html.slice(correctionStart, correctionOpenEnd + 10) : '';
const correctionSummaryEnd = correctionStart >= 0 ? html.indexOf('</summary>', correctionStart) : -1;
const correctionSummaryHtml = correctionStart >= 0 && correctionSummaryEnd > correctionStart ? html.slice(correctionStart, correctionSummaryEnd + 10) : '';
const correctionBodyHtml = correctionSummaryEnd >= 0 && correctionOpenEnd > correctionSummaryEnd ? html.slice(correctionSummaryEnd + 10, correctionOpenEnd) : '';
ok('built page has exactly one correction-note details, collapsed by default, whose summary is only the latest correction label', correctionNoteBuiltTags.length === 1 && Boolean(correctionTag) && !/\bopen\b/.test(correctionTag) && correctionSummaryHtml.includes('<summary') && correctionSummaryHtml.includes('class="cn-summary') && correctionSummaryHtml.includes('class="cn-chevron') && correctionSummaryHtml.includes('Correction v1.3 (17 December 2026)') && !correctionSummaryHtml.includes('Correction v1.2'));
ok('built correction body contains the full correction history newest first with v1.3 wording and full v1.2 public correction record', correctionBodyHtml.includes('Correction v1.3 (17 December 2026)') && correctionBodyHtml.includes('43.4%') && correctionBodyHtml.includes('total securities portfolio') && correctionBodyHtml.includes('state bonds are part') && correctionBodyHtml.includes('href="/corrections"') && correctionBodyHtml.includes('Correction v1.2 (16 December 2026)') && correctionBodyHtml.includes('With thanks to a Reddit user code named "Reddit 216" (public correction review, 16 Dec 2026)') && correctionBodyHtml.includes('This is a public correction review credit, not a full peer review.') && correctionBodyHtml.includes('73 claims, 34 sources, 10 disputed, 13 open gaps') && correctionBodyHtml.indexOf('Correction v1.3 (17 December 2026)') < correctionBodyHtml.indexOf('Correction v1.2 (16 December 2026)'));
ok('built page has no second correction disclosure', correctionNoteBuiltTags.length === 1 && html.indexOf('<details class="correction-note', correctionStart + 1) === -1);
const coverStart = html.indexOf('<header class="cover-hero');
const coverEnd = coverStart >= 0 ? html.indexOf('</header>', coverStart) : -1;
const coverSlice = coverStart >= 0 && coverEnd > coverStart ? html.slice(coverStart, coverEnd) : '';
const coverText = text(coverSlice);
ok('built cover keeps the Reddit 216 credit line at the top', coverText.includes('Reviewer: a Reddit user code named "Reddit 216" (public correction review, 16 Dec 2026)'));
const triggerTag = (coverSlice.match(/<button\b[^>]*class="[^"]*\breviewer-trigger\b[^"]*"[^>]*>/) ?? [''])[0];
ok('cover reviewer line is the accessible reviews trigger', Boolean(triggerTag) && triggerTag.includes('type="button"') && triggerTag.includes('aria-haspopup="dialog"') && triggerTag.includes('aria-expanded="false"') && triggerTag.includes('aria-controls="fiscal-reviews-dialog"') && coverText.includes('Read reviews (2)'));
const builtPageText = text(html);
ok('built page still shows 73 claims, 34 sources and 13 open data gaps', ['73 graded claims', '34 primary sources', '13 open data gaps'].every((part) => builtPageText.includes(part)));
ok('mobile contents closes before measuring target', experienceSrc.includes('function jumpFromMobileToc') && experienceSrc.includes('void tick().then(() => jumpTo(id))'));
ok('mobile contents control appears below 980px and stays in flow', /@media \(max-width: 980px\)\s*\{\s*\.mobile-toc\s*\{\s*display:\s*block;/.test(experienceSrc));
ok('source appendix links are accent and underlined at rest', /\.source-link\s*\{[\s\S]*?color:\s*var\(--accent\)[\s\S]*?text-decoration:\s*underline/.test(experienceSrc));
ok('ledger sources link is accent and underlined', /\.ledger-sources-link\s*\{[\s\S]*?color:\s*var\(--accent\)[\s\S]*?text-decoration:\s*underline/.test(experienceSrc));

console.log('\n  ── fiscal evidence: Afreximbank v1.2 corrections ──\n');

const d02Claim = claims.find((c) => c.id === 'D02');
const d15Claim = claims.find((c) => c.id === 'D15');
const d16Claim = claims.find((c) => c.id === 'D16');
ok(
	'D02 reflects four facilities totaling USD 2.20B committed and 1.70B / 5,150.7 MDT drawn',
	Boolean(
		d02Claim &&
			d02Claim.grade === 'reported' &&
			d02Claim.disputed === true &&
			['2.20B', '1.70B', '5,150.7', '85563', '14.52%', 'Decree No. 2026-108', 'Law No. 2026-20'].every((t) =>
				d02Claim.text.en.includes(t)
			)
	)
);
ok(
	'D15 is Grade A and documents the standalone 2023 MoF USD 500M loan',
	Boolean(
		d15Claim &&
			d15Claim.grade === 'documented' &&
			['Law No. 2023-1', '85563', 'SOFR + 5.25%', '10.28%'].every((t) => d15Claim.text.en.includes(t))
	)
);
ok(
	'D16 is Grade A and isolates BCT 2024 verification vs Grade B collateral/rates',
	Boolean(
		d16Claim &&
			d16Claim.grade === 'documented' &&
			['1,588.6 MDT', '5,010.9 MDT', '281.1 MDT'].every((t) => d16Claim.text.en.includes(t))
	)
);
const afrexCsv = readFileSync(join(ROOT, 'src', 'content', 'media', 'the-fiscal-machine', 'data', 'afreximbank_afdb.csv'), 'utf8');
ok(
	'afreximbank_afdb.csv carries all four Afreximbank facility rows (2022, 2023, 2024, 2026)',
	['D02_2022', 'D02_2023', 'D02_2024', 'D02_2026', 'Law 2023-1', '14.52%', '85563', 'Decree 2026-108', 'Law 2026-20'].every((t) =>
		afrexCsv.includes(t)
	)
);
ok(
	'Afreximbank deal explorer models all four deals and gates deposit display on locked > 0',
	["yr: '2022'", "yr: '2023'", "yr: '2024'", "yr: '2026'", 'selectedDeal.locked > 0', '14.52%', 'Decree 2026-108'].every((t) =>
		experienceSrc.includes(t)
	)
);
const pageText = text(html);
ok(
	'built page carries the correction history and key Afreximbank corrections',
	['Correction v1.3 (17 December 2026)', 'Correction v1.2 (16 December 2026)', '85563', '14.52%', 'Decree 2026-108', 'Law 2026-20', '5,150.7'].every((t) => pageText.includes(t))
);


console.log('\n  ── fiscal evidence: full audit-pass corrections ──\n');

{
	const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
	const evidenceYaml = parseYaml(read('src/content/media/the-fiscal-machine/evidence.yaml')) as {
		claims: Array<Record<string, any>>;
	};
	const sourcesYaml = parseYaml(read('src/content/media/the-fiscal-machine/sources.yaml')) as {
		sources: Array<Record<string, any>>;
	};
	const researchYaml = parseYaml(read('src/content/media/the-fiscal-machine/research.yaml')) as Record<string, any>;
	const timelineYaml = parseYaml(read('src/content/media/the-fiscal-machine/timeline.yaml')) as {
		events: Array<Record<string, any>>;
	};
	const componentsYaml = parseYaml(read('src/content/media/the-fiscal-machine/components.yaml')) as Record<string, any>;
	const numbers = JSON.parse(read('static/media/the-fiscal-machine/numbers.json')) as Record<string, any>;
	const evClaim = (id: string) => evidenceYaml.claims.find((c) => c.id === id);
	const srcRec = (id: string) => sourcesYaml.sources.find((s) => s.id === id);
	const numRec = (id: string) => (numbers.figures as Array<Record<string, any>>).find((f) => f.id === id);

	// Metadata counts
	ok('research.yaml counts match the register and evidence ledger', researchYaml.sources_consulted_count === 34 && researchYaml.primary_sources_count === 25 && researchYaml.claims_extracted === 73 && researchYaml.disputed_claims === 10 && researchYaml.unresolved_claims === 0 && researchYaml.documented_negatives === 13, JSON.stringify(researchYaml));
	ok('numbers.json metadata counts match the register and evidence ledger', numbers.sources_count === 34 && numbers.primary_tier1_sources === 25 && numbers.claims_count === 73 && numbers.disputed_claims === 10 && numbers.open_data_gaps === 13 && numbers.revision === '1.3' && numbers.compiled_date === '2026-12-17', JSON.stringify({ sources: numbers.sources_count, claims: numbers.claims_count, disputed: numbers.disputed_claims, gaps: numbers.open_data_gaps }));
	ok('evidence ledger carries 73 claims with 10 disputed and 0 unresolved', evidenceYaml.claims.length === 73 && evidenceYaml.claims.filter((c) => c.disputed === true).length === 10 && evidenceYaml.claims.filter((c) => c.unresolved === true).length === 0);
	ok('bundled source/claim metadata agrees with generated counts', claims.length === evidenceYaml.claims.length && sources.length === sourcesYaml.sources.length);

	// Citations / source URLs
	ok('S17 cites BCT Portal PL130200 and no longer lists Table IX-1', Boolean(srcRec('S17') && srcRec('S17').citation.en.includes('PL130200') && !/\bIX-1\b/.test(srcRec('S17').citation.en)));
	for (const [sid, needle] of [['S18', 'ilboursa.com'], ['S24', 'cfr_2026'], ['S26', 'webmanagercenter.com'], ['S28', 'JournalArabe1182026.pdf'], ['S32', 'juridoc.tn']] as const) {
		const s = srcRec(sid);
		ok(`${sid} links a specific document/article rather than a domain homepage`, Boolean(s && typeof s.url === 'string' && s.url.includes(needle) && !/^https?:\/\/[^/]+\/?$/.test(s.url)), s?.url ?? 'missing');
	}
	const debtCsv = read('src/content/media/the-fiscal-machine/data/debt_external_bct.csv');
	ok('debt_external_bct.csv cites PL130200 for gross external debt and does not cite Table IX-1 p.55', debtCsv.includes('PL130200') && !debtCsv.includes('Table IX-1 p.55') && !debtCsv.includes('Table IX-1 p. 55'));
	const plfCsv = read('src/content/media/the-fiscal-machine/data/plf2027_budget.csv');
	const communityCsv = read('src/content/media/the-fiscal-machine/data/community_companies.csv');
	ok('budget and community-company CSVs cite Arts. 21-22 at JORT p.2953, not p.2952', !plfCsv.includes('p.2952') && plfCsv.includes('p.2953') && !communityCsv.includes('p.2952') && communityCsv.includes('p.2953'));

	// Event correction
	const eventsYaml = read('data/events.yaml');
	const contribEvent = read('data/contrib/daily-2026-12-11.yaml');
	const opsDaily = read('docs/ops/daily-2026-12-11.md');
	for (const [label, text] of [['events.yaml', eventsYaml], ['daily contrib', contribEvent], ['ops daily', opsDaily]] as const) {
		ok(`${label} states Articles 54 and 66 are enacted in the promulgated law, not excluded`, !/are not part of the law/i.test(text) && text.includes('2963-2964') && text.includes('p. 2966'));
	}

	// Papers, generated TS and PDFs source text
	const checkPaperText = (label: string, paperText: string) => {
		ok(`${label} contains Reddit 216 correction credit and the BCT master-contract explanation`, paperText.includes('Reddit 216') && /public correction review|relecture publique de correction|مراجعة تصحيح علنية/i.test(paperText) && /BCT-signed master contract|contrat-cadre signé par la BCT|العقد الإطاري الموقع من البنك المركزي/i.test(paperText) && paperText.includes('85563'));
		ok(`${label} records partial public correction review without claiming full peer review or a handle`, /not a full peer review|non comme un examen par les pairs complet|لا كمراجعة أقران كاملة/.test(paperText) && !/No reviewer recorded|Aucun relecteur enregistré|keanu/i.test(paperText));
		ok(`${label} tightens 43.4% to the total securities portfolio with state bonds as part, not sovereign-only`, /total securities portfolio|portefeuille-titres total|محفظة الأوراق المالية الكل/.test(paperText) && /state bonds are part|obligations de l'État font partie|وسندات الدولة جزء منها/.test(paperText) && !/sovereign securities income|sovereign securities \(`?43\.4|state bonds \(`?43\.4|titres souverains \(`?43\.4|الأوراق المالية السيادية \(`?43\.4|الأوراق السيادية \(`?43\.4|سندات الدولة \(`?43\.4/i.test(paperText));
		ok(`${label} carries corrected JORT pagination (2950-2976; 2963-2964; 2966; 2953), not 2962`, paperText.includes('2950-2976') && paperText.includes('2963-2964') && paperText.includes('2966') && paperText.includes('2953') && !paperText.includes('2962'));
		ok(`${label} cites PL130200, USGS vs WMC, IPC-IG 2018, coupon-inclusive bonds and 25.18%/24.54%`, ['PL130200', 'IPC-IG 2018', '3,028.1', '24.54%', '25.18%'].every((t) => paperText.includes(t)) && /USGS/.test(paperText) && /(WMC|WebManager|WMC)/.test(paperText) && paperText.includes('2963-2964'));
		ok(`${label} states Article 54 separate caps without any 50% deduction claim`, /10,000 TND|10 000 TND|10,000 د/.test(paperText) && /1,000 TND|1 000 TND|1,000 د/.test(paperText) && !/50% tax deduction|50% deduction from 1 Jan/i.test(paperText));
		ok(`${label} separates Arts. 56-58, 59-60 and 61 OACA tax waiver`, /Art\. 56|art\. 56|الفصل 56/.test(paperText) && /57-58/.test(paperText) && /59-60/.test(paperText) && /61/.test(paperText) && /OACA/.test(paperText));
		ok(`${label} labels 134.9 MD and 2,589 MD splits as Grade B and headline credit as banking-system`, /134.9|134,9/.test(paperText) && /2,589|2 589/.test(paperText) && !/real private-sector credit contraction|contraction du crédit réel au secteur privé|الائتمان الحقيقي للقطاع الخاص/i.test(paperText));
		ok(`${label} uses "crossed 200" wording rather than crossing 200.381/200.4`, !/crossed 200\.381|crossed 200\.4|a franchi \*\*200\.381\*\*|عتبة \*\*200\.381\*\*|franchi 200\.381/.test(paperText) && /200.381/.test(paperText));
	};
	const paperPaths = [['EN', 'scripts/paper-sources/fiscal-machine/PAPER_EN.md'], ['FR', 'scripts/paper-sources/fiscal-machine/PAPER_FR.md'], ['AR', 'scripts/paper-sources/fiscal-machine/PAPER_AR.md']] as const;
	for (const [label, rel] of paperPaths) checkPaperText(`${label} paper`, read(rel));
	for (const [label, sections] of [['EN', FISCAL_PAPER_EN], ['FR', FISCAL_PAPER_FR], ['AR', FISCAL_PAPER_AR]] as const) {
		const tsText = sections.map((s) => `${s.title}\n${s.blocks.map((b) => ('text' in b ? b.text : 'items' in b ? b.items.join('\n') : b.headers.join(' '))).join('\n')}`).join('\n');
		ok(`${label} generated fiscal-machine-paper.ts matches the corrected paper facts`, tsText.includes('PL130200') && tsText.includes('2963-2964') && tsText.includes('2966') && !tsText.includes('2962') && tsText.includes('85563') && !/No reviewer recorded|keanu/i.test(tsText));
		ok(`${label} generated fiscal-machine-paper.ts tightens 43.4% to total securities portfolio gains with state bonds part`, /total securities portfolio|portefeuille-titres total|محفظة الأوراق المالية الكل/.test(tsText) && /state bonds|obligations de l'État|سندات الدولة/.test(tsText) && !/sovereign securities income|sovereign securities \(`?43\.4|state bonds \(`?43\.4|titres souverains \(`?43\.4|الأوراق المالية السيادية \(`?43\.4|الأوراق السيادية \(`?43\.4|سندات الدولة \(`?43\.4/i.test(tsText));
	}

	// Narratives parity
	for (const [label, rel, needles] of [
		['EN narrative', 'src/content/media/the-fiscal-machine/narrative/en.md', ['PL130200', '2963-2966', 'IPC-IG 2018', '24.54%', 'USGS Minerals Yearbook 2024', '2,013 ktep', '200 MD', '200.381', 'total securities portfolio gains', 'state bonds are part of the portfolio']],
		['FR narrative', 'src/content/media/the-fiscal-machine/narrative/fr.md', ['PL130200', '2963-2966', 'IPC-IG 2018', '24,54 %', 'USGS 2024', '2 013', '200 MD', '200,381', 'portefeuille-titres total', "les obligations de l'État font partie du portefeuille"]],
		['AR narrative', 'src/content/media/the-fiscal-machine/narrative/ar.md', ['PL130200', '2963-2966', 'IPC-IG 2018', '24.54%', 'USGS', '2,013', '200 مليون', '200.381', 'محفظة الأوراق المالية الكل', 'وسندات الدولة جزء منها']]
	] as const) {
		const txt = read(rel);
		ok(`${label} carries the corrected citations, grades and wording`, needles.every((n) => txt.includes(n)) && !txt.includes('2962') && !txt.includes('are not part of the law'));
	}

	// Evidence ledger grades and specific claims
	ok('E06 is reported (Grade B) with the unverified AfDB PDF caveat', Boolean(evClaim('E06') && evClaim('E06').grade === 'reported' && evClaim('E06').text.en.includes('unverified')));
	ok('public fiscal copy avoids internal CDN or local-access wording', !/\bCDN\b|CDN-blocked|blocked by CDN|vérifié localement|not verified locally/i.test([read('scripts/paper-sources/fiscal-machine/PAPER_EN.md'), read('scripts/paper-sources/fiscal-machine/PAPER_FR.md'), read('scripts/paper-sources/fiscal-machine/PAPER_AR.md'), read('src/content/media/the-fiscal-machine/evidence.yaml'), read('src/content/media/the-fiscal-machine/sources.yaml'), read('src/content/media/the-fiscal-machine/exclusions.yaml'), read('src/content/media/the-fiscal-machine/narrative/en.md'), read('src/content/media/the-fiscal-machine/narrative/fr.md'), read('src/content/media/the-fiscal-machine/narrative/ar.md'), read('src/content/media/the-fiscal-machine/editorial.yaml'), JSON.stringify(numbers)].join('\n')));
	ok('C02 attributes 16.4% vs 6.1% to UNICEF 2022 fn. 25 citing IPC-IG 2018, not Hodges 2019', Boolean(evClaim('C02') && evClaim('C02').text.en.includes('IPC-IG 2018') && evClaim('C02').text.en.includes('fn. 25')));
	ok('D07 documents cash balance + BCT deposits (25.18%) and deposits-only (24.54%)', Boolean(evClaim('D07') && evClaim('D07').text.en.includes('cash balance') && evClaim('D07').text.en.includes('24.54%')));
	ok('D08 separates Grade A credit data from Grade B ilBoursa NPLs', Boolean(evClaim('D08') && evClaim('D08').sources.includes('S18') && evClaim('D08').text.en.includes('Grade B')));
	ok('E01 separates USGS Grade A baseline from Grade B/C WMC commercial series', Boolean(evClaim('E01') && evClaim('E01').text.en.includes('USGS Grade A baseline') && evClaim('E01').text.en.includes('Grade B/C') && evClaim('E01').text.en.includes('3.275')));
	ok('E04 keeps printed 2,011 ktep and notes 2,013 ktep source rounding', Boolean(evClaim('E04') && evClaim('E04').text.en.includes('2,011 ktep') && evClaim('E04').text.en.includes('2,013')));
	ok('E10 separates Grade B state-land reporting from Grade A FNE/BTS figures', Boolean(evClaim('E10') && evClaim('E10').sources.includes('S26') && evClaim('E10').text.en.includes('Separate Grade B')));
	ok('D14 states all four bond TND totals include coupon interest', Boolean(evClaim('D14') && evClaim('D14').text.en.includes('All four TND totals include coupon interest')));
	ok('A10 includes 200 MD net treasury loans and the 82,202 MD spending+principal figure', Boolean(evClaim('A10') && evClaim('A10').text.en.includes('200 net treasury loans') && evClaim('A10').text.en.includes('82,202')));
	ok('A27 states separate solar and storage tax caps without a 50% claim', Boolean(evClaim('A27') && !evClaim('A27').text.en.includes('50%') && evClaim('A27').text.en.includes('10,000 TND base deduction') && evClaim('A27').text.en.includes('1,000 TND for each independent residential solar PV station')));
	ok('A17 links Grade B Assabah and Tuniscope URLs and separates the split from Art. 7 total', Boolean(evClaim('A17') && evClaim('A17').text.en.includes('assabahnews.tn') && evClaim('A17').text.en.includes('tuniscope.com') && evClaim('A17').text.en.includes('Grade B')));
	ok('B02 notes that the index crossed 200 to reach 200.381', Boolean(numRec('B02') && numRec('B02').notes.includes('crossed 200') && numRec('B02').notes.includes('200.381')));

	// numbers.json stale fields
	for (const id of ['A16', 'A17', 'A24', 'E10']) {
		const f = numRec(id);
		ok(`numbers.json ${id} is enacted/current and cites Law 2026-22 rather than a stale draft bill`, Boolean(f && f.status === 'enacted-law-2026-22' && JSON.stringify(f).includes('Law No. 2026-22') && !JSON.stringify(f).includes('2026/063')));
	}
	ok('numbers.json E10 unit names enacted Arts. 21-22, not PLF 2027', Boolean(numRec('E10') && numRec('E10').unit.includes('Law 2026-22') && !numRec('E10').unit.includes('PLF 2027')));
	ok('numbers.json A27 has no 50% claim and E01 grades USGS A vs WMC B-C', Boolean(numRec('A27') && !numRec('A27').notes.includes('50%') && numRec('E01') && numRec('E01').grade.includes('B-C')));
	ok('numbers.json D06 notes 9,800 MD as enacted, not proposed PLF 2027', Boolean(numRec('D06') && !numRec('D06').notes.includes('proposed') && !numRec('D06').notes.includes('PLF 2027')));

	// Interactive figure data and CSVs
	const cpiCsv = read('src/content/media/the-fiscal-machine/data/cpi_smig.csv');
	const cpiCsvLegacy = read('src/content/media/the-fiscal-machine/data/cpi_smig_2015_2026.csv');
	ok('both CPI/SMIG CSVs rename the 2026-only USD column and omit historical USD conversions', cpiCsv.split('\n')[0].includes('nominal_smig_usd_at_2_96_2026_only') && cpiCsvLegacy.split('\n')[0].includes('nominal_smig_usd_at_2_96_2026_only') && cpiCsv.includes('2015-2025 USD omitted') && cpiCsv.split('\n').filter((l) => /^(201[5-9]|202[0-5])/.test(l) && l.split(',')[6] !== '').length === 0 && cpiCsvLegacy.split('\n').filter((l) => /^(201[5-9]|202[0-5])/.test(l) && l.split(',')[6] !== '').length === 0);

	const budgetMatch = experienceSrc.match(/const budgetRows = \$derived\(\[([\s\S]*?)\]\);/);
	const budgetBody = budgetMatch?.[1] ?? '';
	const plfRows = new Map(plfCsv.split('\n').slice(1).filter(Boolean).map((l) => l.split(',')[0]).map((id) => [id, plfCsv.split('\n').find((l) => l.startsWith(id + ','))]));
	ok('Figure 1 LF 2026 baselines match plf2027_budget.csv', budgetBody.includes('lf26: 25267') && budgetBody.includes('lf26: 23057') && budgetBody.includes('lf26: 9772') && budgetBody.includes('lf26: 6463') && Boolean(plfRows.get('A12')?.startsWith('A12,Public wage bill')) && plfCsv.includes('A12,Public wage bill (Section 1),25267') && plfCsv.includes('A14,Total debt service (interest + principal),23057') && plfCsv.includes('A19,Total subsidies allocation,9772') && plfCsv.includes('A13,Direct capital investment (Section 4),6463'));

	const cpiBlock = experienceSrc.match(/const cpiSeries = \[([\s\S]*?)\];/)?.[1] ?? '';
	const plotted = [...cpiBlock.matchAll(/\{ yr: '([^']+)', cpi: ([\d.]+), food: ([\d.]+), smigCpi: ([\d.]+), smigFood: ([\d.]+) \}/g)].map((m) => ({ yr: m[1], cpi: Number(m[2]), food: Number(m[3]), smigCpi: Number(m[4]), smigFood: Number(m[5]) }));
	const csvRows = new Map(cpiCsv.split('\n').slice(1).filter(Boolean).map((l) => { const cols = l.split(','); return [cols[0], cols]; }));
	const yearMap: Record<string, string> = { '2015': '2015 avg', '2018': '2018 avg', '2020': '2020 avg', '2022': '2022 avg', '2024': '2024 avg', '2025': '2025 avg', '26 10M': '2026 10M avg', 'Oct 26': 'Oct 2026 level' };
	const base = Number(csvRows.get('2015 avg')?.[7] ?? 331.97);
	const cpiMismatch = plotted.filter((p) => {
		const row = csvRows.get(yearMap[p.yr]);
		if (!row) return true;
		const cpi = Number(row[1]), food = Number(row[3]);
		const realCpi = Number(row[7]) / base * 100, realFood = Number(row[9]) / base * 100;
		return Math.abs(p.cpi - cpi) > 0.06 || Math.abs(p.food - food) > 0.06 || Math.abs(p.smigCpi - realCpi) > 0.06 || Math.abs(p.smigFood - realFood) > 0.06;
	});
	ok('Figure 2 CPI/food/real-SMIG plotted points match cpi_smig.csv, including separate 10M and Oct 2026 points', plotted.length === 8 && cpiMismatch.length === 0 && plotted.some((p) => p.yr === '26 10M' && p.cpi === 195.3 && p.food === 218.7 && p.smigCpi === 85.5 && p.smigFood === 76.5) && plotted.some((p) => p.yr === 'Oct 26' && p.cpi === 200.4 && p.food === 227.1 && p.smigCpi === 83.4 && p.smigFood === 73.6), JSON.stringify(cpiMismatch));

	const decBlock = experienceSrc.match(/const deciles = \[([\s\S]*?)\];/)?.[1] ?? '';
	const decilesPlotted = [...decBlock.matchAll(/\{ d: 'D(\d+)', dinars: ([\d.]+), income: ([\d.]+) \}/g)].map((m) => ({ d: Number(m[1]), dinars: Number(m[2]), income: Number(m[3]) })).sort((a, b) => a.d - b.d);
	const expectedDinars = [5.00, 6.64, 7.45, 8.51, 9.32, 9.68, 10.79, 11.91, 13.83, 16.87];
	const expectedIncome = [16.47, 13.23, 11.22, 10.26, 9.22, 7.97, 7.30, 6.33, 5.37, 3.42];
	const decSums = (arr: number[]) => arr[arr.length - 1] + arr[arr.length - 2] + arr[arr.length - 3];
	const decIncomeSum = (arr: number[]) => arr[0] + arr[1] + arr[2];
	ok('Figure 3 deciles match exact UN-ESCWA Tables 4.8 and 4.7 values and 42.61%/19.09% concentration sums', decilesPlotted.length === 10 && decilesPlotted.every((r, i) => r.d === i + 1 && Math.abs(r.dinars - expectedDinars[i]) < 1e-9 && Math.abs(r.income - expectedIncome[i]) < 1e-9) && Math.abs(decSums(expectedDinars) - 42.61) < 1e-9 && Math.abs(decIncomeSum(expectedDinars) - 19.09) < 1e-9);
	ok('Table 4.7 source note retains the 6.50% Total Population average from UN-ESCWA', read('scripts/paper-sources/fiscal-machine/PAPER_EN.md').includes('avg `6.50%`'));
	ok('Figure 4 labels 2024 34.2%, 2025 43.4% vs 37.7% NIM and marks 2023 as estimate', experienceSrc.includes("'34.2%'") && experienceSrc.includes("'43.4%'") && experienceSrc.includes("'37.7%'") && experienceSrc.includes("'2023 (est.)'") && experienceSrc.includes("'45%'") && experienceSrc.includes("'35%'") && experienceSrc.includes("'25%'"));
	ok('Svelte correction note carries Reddit 216 credit, BCT-track explanation, not-full-peer-review wording and metadata counts in EN/FR/AR', /With thanks to a Reddit user code named "Reddit 216"/.test(experienceSrc) && /Avec nos remerciements à un utilisateur de Reddit sous le nom de code « Reddit 216 »/.test(experienceSrc) && /مع الشكر لمستخدم ريديت يحمل الاسم الرمزي «Reddit 216»/.test(experienceSrc) && /This is a public correction review credit, not a full peer review\./.test(experienceSrc) && /crédit de relecture publique de correction/.test(experienceSrc) && /اعتماد لمراجعة تصحيح علنية وليس مراجعة أقران كاملة/.test(experienceSrc) && /BCT-signed master contract/.test(experienceSrc) && /contrat-cadre signé par la BCT/.test(experienceSrc) && /العقد الإطاري الموقع من البنك المركزي/.test(experienceSrc) && /73 claims/.test(experienceSrc) && /73 affirmations/.test(experienceSrc) && !/keanu/i.test(experienceSrc));

	// Editorial reviewer record and public credit visibility
	const editorialYaml = parseYaml(read('src/content/media/the-fiscal-machine/editorial.yaml')) as Record<string, any>;
	const revisions = (editorialYaml.revisions ?? []) as Array<Record<string, any>>;
	const rev12 = revisions.find((r) => r.version === '1.2');
	const rev13 = revisions.find((r) => r.version === '1.3');
	ok('editorial.yaml reviewer carries the Reddit 216 public correction review credit', editorialYaml.reviewer === 'a Reddit user code named "Reddit 216" (public correction review, 16 Dec 2026)' && /public correction review credit \(not a full peer review/.test(String(rev12?.notes ?? '')));
	ok('editorial.yaml records the dated v1.3 wording-tightening revision without claiming full peer review', String(rev13?.date) === '2026-12-17' && /43\.4%/.test(String(rev13?.notes ?? '')) && /total securities portfolio/.test(String(rev13?.notes ?? '')) && /state bonds are part/.test(String(rev13?.notes ?? '')) && /not a full peer review/.test(String(rev13?.notes ?? '')));
	ok('built page displays the Reddit 216 reviewer credit and no stale no-reviewer text', pageText.includes('a Reddit user code named "Reddit 216" (public correction review, 16 Dec 2026)') && !pageText.includes('No reviewer recorded'));
	ok('numbers.json revision note credits Reddit 216, records v1.3 tightening and never names a handle', String(numbers.revision_note).includes('Reddit 216') && String(numbers.revision_note).includes('v1.3 (2026-12-17)') && String(numbers.revision_note).includes('43.4% is the share of the total securities portfolio in Net Banking Income, of which state bonds are part, not a sovereign-only share') && !/keanu/i.test(JSON.stringify(numbers)));

	// Reviews popup: accessibility, chronology, content and 43.4% wording closure
	const reviewsSrc = read('src/lib/components/media/FiscalMachineReviews.svelte');
	const reviewsData = read('src/lib/media/fiscal-reviews.ts');
	const editorialStateSrc = read('src/lib/components/media/EditorialState.svelte');
	const dialogStartIdx = html.indexOf('<dialog');
	const dialogEndIdx = dialogStartIdx >= 0 ? html.indexOf('</dialog>', dialogStartIdx) : -1;
	const dialogHtml = dialogStartIdx >= 0 && dialogEndIdx > dialogStartIdx ? html.slice(dialogStartIdx, dialogEndIdx + 9) : '';
	const dialogText = text(dialogHtml);
	ok('reviews dialog is a native modal dialog wired to the cover trigger', dialogHtml.includes('id="fiscal-reviews-dialog"') && dialogHtml.includes('aria-modal="true"') && dialogHtml.includes('aria-labelledby="fiscal-reviews-title"') && dialogHtml.includes('id="fiscal-reviews-title"') && experienceSrc.includes('FiscalMachineReviews') && experienceSrc.includes('reviewsOpen={reviewsOpen}') && editorialStateSrc.includes('aria-haspopup="dialog"') && editorialStateSrc.includes('aria-expanded={reviewsOpen}') && editorialStateSrc.includes('aria-controls="fiscal-reviews-dialog"') && !read('src/lib/components/media/ArticleLayout.svelte').includes('onreviews'));
	ok('reviews dialog is keyboard-operable, closes on Escape/close/backdrop, moves focus in and returns focus to the trigger', reviewsSrc.includes('showModal()') && reviewsSrc.includes('dialogEl.close()') && /Escape/.test(reviewsSrc) && /event\.key === 'Escape'/.test(reviewsSrc) && /event\.target === dialogEl/.test(reviewsSrc) && reviewsSrc.includes('closeNotified') && reviewsSrc.includes('.focus()') && experienceSrc.includes('reviewsTrigger') && experienceSrc.includes('trigger?.focus()') && experienceSrc.includes('document.activeElement'));
	ok('reviews dialog locks background scroll and is styled with semantic tokens', /class:reviews-open=\{reviewsOpen\}/.test(experienceSrc) && /\.paper-shell\.reviews-open\s*\{[^}]*overflow:\s*hidden/.test(experienceSrc) && reviewsSrc.includes('var(--surface-raised)') && reviewsSrc.includes('var(--text-primary)') && reviewsSrc.includes('var(--accent)') && /@media \(max-width: 680px\)/.test(reviewsSrc) && !/#[0-9a-fA-F]{3,8}\b/.test(reviewsSrc));
	// Regression guard: a full-viewport backdrop-filter on the dialog backdrop
	// forces re-rasterization of the whole page behind the dialog on every
	// scroll frame and made scrolling the reviews severe jank (worst on phones).
	const backdropBlock = reviewsSrc.match(/\.reviews-dialog::backdrop\s*\{[^}]*\}/)?.[0] ?? '';
	ok('reviews dialog backdrop uses a plain scrim with no backdrop-filter blur', backdropBlock.includes('background:') && !/backdrop-filter/.test(backdropBlock) && !/filter\s*:/.test(backdropBlock));
	ok('reviews dialog labels are localized in EN/FR/AR', ['Read reviews (2)', 'Lire les avis (2)', 'اقرأ المراجعات (2)', 'Reviews (2)', 'Avis (2)', 'المراجعات (2)', 'Close reviews', 'Fermer les avis', 'إغلاق المراجعات', 'Read full review', "Lire l'avis complet", 'اقرأ المراجعة كاملة', 'Author note', "Note de l'auteur", 'ملاحظة المؤلف'].every((s) => reviewsData.includes(s)));
	ok('both reviews appear in chronological DOM order, oldest first (Reddit 216 before Mohamed El Masmoudi)', dialogStartIdx >= 0 && dialogHtml.indexOf('data-review="reddit-216"') >= 0 && dialogHtml.indexOf('data-review="mohamed-el-masmoudi"') > dialogHtml.indexOf('data-review="reddit-216"'));
	ok('Reddit 216 card carries attribution, concise summary, expandable full correction record and not-full-peer-review wording', dialogHtml.includes('Reddit 216') && dialogText.includes('Reddit user · Public correction review') && dialogText.includes('16 Dec 2026') && dialogText.includes('April 2023') && dialogText.includes('85563') && dialogText.includes('four facilities') && dialogText.includes('Read full correction review') && dialogText.includes('not a full peer review') && dialogHtml.includes('href="/media/the-fiscal-machine#sec-4"') && dialogHtml.indexOf('<details') > 0 && !dialogText.includes('Reddit 216 said'));
	ok('Mohamed El Masmoudi card has header, Instagram link, role, quote, translation, tags, full review and author note', dialogHtml.includes('Mohamed El Masmoudi') && dialogHtml.includes('@mohamed_masmoudii') && dialogHtml.includes('href="https://www.instagram.com/mohamed_masmoudii/"') && dialogHtml.includes('target="_blank"') && dialogHtml.includes('rel="noopener"') && dialogText.includes('Finance & Economy Creator · Reviewed Dec 2026') && dialogHtml.includes(MOHAMED_EL_MASMOUDI.quoteAr) && dialogHtml.includes(MOHAMED_EL_MASMOUDI.quoteEn) && dialogHtml.includes('lang="ar" dir="rtl"') && ['Methodology', 'BCT Data', 'Follow-up', 'Policy pitch'].every((tag) => dialogText.includes(tag)) && dialogText.includes('Read full review') && MOHAMED_EL_MASMOUDI.fullReview.length === 9 && MOHAMED_EL_MASMOUDI.fullReview.every((p) => dialogHtml.includes(p)) && !html.includes('عسلامة فريق Deep Tunisia،') && !html.includes('تحياتي،') && dialogHtml.includes('Author note') && dialogText.includes('43.4% is the share of the total securities portfolio') && dialogHtml.includes('href="/corrections"') && dialogText.includes('changelog'));
	ok('43.4% wording no longer calls the figure sovereign-only and keeps the total securities portfolio with state bonds as part', /state bonds are part of the total securities portfolio/.test(String(evClaim('D09')?.text?.en ?? '')) && !/sovereign/i.test(String(evClaim('D09')?.text?.en ?? '')) && /total securities portfolio/i.test(String(numRec('D09')?.label ?? '')) && /state bonds are part/i.test(String(numRec('D09')?.notes ?? '')) && /total securities portfolio/i.test(experienceSrc) && /portefeuille-titres total/i.test(experienceSrc) && /محفظة الأوراق المالية الكل/.test(experienceSrc) && !/sovereign securities income|sovereign securities \(`?43\.4|state bonds \(`?43\.4|titres souverains \(`?43\.4|الأوراق المالية السيادية \(`?43\.4|الأوراق السيادية \(`?43\.4|سندات الدولة \(`?43\.4/i.test([paperPaths.map(([, rel]) => read(rel)).join('\n'), read('src/content/media/the-fiscal-machine/narrative/en.md'), read('src/content/media/the-fiscal-machine/narrative/fr.md'), read('src/content/media/the-fiscal-machine/narrative/ar.md'), read('src/content/media/the-fiscal-machine/evidence.yaml'), read('src/content/media/the-fiscal-machine/interpretations.yaml'), read('src/content/media/the-fiscal-machine/timeline.yaml'), experienceSrc, reviewsData, JSON.stringify(numbers)].join('\n')));
	ok('no Reddit username or handle appears in public paper/site/editorial bundles', !/keanu/i.test([paperPaths.map(([, rel]) => read(rel)).join('\n'), experienceSrc, reviewsSrc, reviewsData, read('src/content/media/the-fiscal-machine/editorial.yaml'), JSON.stringify(numbers)].join('\n')) && !/a Reddit user \(public correction review/.test([paperPaths.map(([, rel]) => read(rel)).join('\n'), experienceSrc, reviewsSrc, reviewsData, read('src/content/media/the-fiscal-machine/editorial.yaml'), JSON.stringify(numbers)].join('\n')));

	// Timeline and component metadata
	const evT011 = timelineYaml.events.find((e) => e.id === 'T011');
	const evT015 = timelineYaml.events.find((e) => e.id === 'T015');
	const evT015b = timelineYaml.events.find((e) => e.id === 'T015b');
	const evT015a = timelineYaml.events.find((e) => e.id === 'T015a');
	ok('timeline T011 cites S25 for Decree-Law 2025-3; T015/T015a/T015b split dates and sources', Boolean(evT011 && evT011.source === 'S25' && evT015 && evT015.source === 'S32' && evT015.date === '2026-06-08' && evT015b && evT015b.source === 'S16' && evT015b.date === '2026-07-15' && evT015a && evT015a.source === 'S32' && evT015a.date === '2026-07-29'));
	const tableTitles = ((componentsYaml.components ?? []) as Array<Record<string, any>>).flatMap((c) => c.config?.tables ?? []);
	const firstTable = tableTitles.find((t) => t.file === 'data/plf2027_budget.csv');
	ok('components.yaml FR/AR table titles name the enacted Law 2026-22, not a draft', Boolean(firstTable && /promulguée/.test(firstTable.title?.fr ?? '') && /النافذ/.test(firstTable.title?.ar ?? '') && !/Projet de Loi de Finances 2027|مشروع قانون المالية 2027/.test(`${firstTable.title?.fr} ${firstTable.title?.ar}`)), JSON.stringify(firstTable?.title));
}

console.log(`\n  ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
process.exit(failures > 0 ? 1 : 0);
