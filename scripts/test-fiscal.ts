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
 *   - the built page renders the flat 28-source appendix with live links,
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
import { format, translate } from '../src/lib/i18n.ts';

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
ok('ledger filter documented keeps 65', idsFor('documented', '').length === 65);
ok('ledger filter reported keeps 7', idsFor('reported', '').length === 7);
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
ok('empty search returns all returns of the filter', idsFor('reported', '   ').length === 7);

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
ok('page shows the evidence explainer', text(html).includes('Boxes like D01 highlight selected paragraph claims'));
const keyStart = html.indexOf('class="evidence-key');
const keyHtml = keyStart >= 0 ? html.slice(keyStart, keyStart + 5000) : '';
const keyText = text(keyHtml);
ok('evidence key names all three grades and the dispute mark', ['Grade A · documented', 'Grade B · reported', 'Grade C · unsubstantiated', '! · disputed'].every((part) => keyText.includes(part)), keyText.slice(0, 160));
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
	'built page carries visible v1.2 correction note and key Afreximbank corrections',
	['Correction v1.2 (16 December 2026)', '85563', '14.52%', 'Decree 2026-108', 'Law 2026-20', '5,150.7'].every((t) => pageText.includes(t))
);

console.log(`\n  ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
process.exit(failures > 0 ? 1 : 0);
