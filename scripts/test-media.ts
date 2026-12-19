/**
 * Assertions over the media-investigation build (scripts/build-media.ts).
 *
 * The investigations are a second build product beside the graph, with their
 * own validators: the closed grade vocabulary, interpretation referential
 * integrity ([I#] resolvable, no orphan records, real section markers), the
 * refusal of malformed ">"-prefixed blocks, and the absolutes lint. A
 * validator documented but never exercised is not a validator, so each rule
 * is pinned from both sides:
 *
 *   §1–§3  the clean bundle carries exactly the shape the rules promise;
 *   §4     injected defects actually stop the real builder (exit 1, named
 *          message), run against throwaway copies via the DT_MEDIA_* path
 *          overrides — the real source files are never touched. The fixture
 *          technique is test-pipeline.ts's, pointed at the media corpus.
 *
 * Component logic (ClaimIndicator's grade-to-tint switch) is checked at the
 * source level, the way test-ui.ts checks component logic it cannot import.
 */
import { cpSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { parse as parseYaml } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const TSR = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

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

// ── §1: the built bundle — the interpretive layer is complete ───────────────

const BUNDLE_PATH = join(ROOT, 'src', 'generated', 'media', 'chemical-century.json');
const BUNDLE = JSON.parse(readFileSync(BUNDLE_PATH, 'utf8')) as {
	slug: string;
	status?: string;
	reviewer?: string | null;
	editorial_state?: Record<string, unknown>;
	interpretations?: { interpretations?: Array<Record<string, unknown>> };
	evidence?: { claims?: Array<{ id: string; grade?: string }> };
	narrative?: Record<string, { sections?: Array<Record<string, unknown>> }>;
};

console.log('\n  ── media: the interpretive layer in the built bundle ──\n');

// House rule 1 for the interpretive layer: a reading is not a fact. Each
// record must stand on its own four legs (what, who, why, what would break
// it), because InterpretationPanel renders exactly those fields.
const interps = BUNDLE.interpretations?.interpretations ?? [];
const interpIds = interps.map((r) => String(r.id ?? '')).sort();
ok(
	'the bundle carries exactly interpretations I1–I4',
	JSON.stringify(interpIds) === JSON.stringify(['I1', 'I2', 'I3', 'I4']),
	interpIds.join(', ')
);
{
	const incomplete = interps.filter((r) => {
		const s = r.statement as Record<string, string> | undefined;
		const rs = r.reasoning as Record<string, string> | undefined;
		const f = r.falsifier as Record<string, string> | undefined;
		return (
			!(s?.en ?? '').trim() ||
			!(rs?.en ?? '').trim() ||
			!(f?.en ?? '').trim() ||
			!String(r.attributed_to ?? '').trim()
		);
	});
	ok(
		'every interpretation states, attributes, reasons and falsifies',
		incomplete.length === 0,
		incomplete.length ? `incomplete: ${incomplete.map((r) => r.id).join(', ')}` : `${interps.length} complete records`
	);
}

// The claim ledger behind the readings: C066 (the 99.998% state share) is the
// figure I4's reasoning leans on, and the closed vocabulary holds across the
// whole ledger — disputed/negative/layer are fields, never grades.
{
	const claims = BUNDLE.evidence?.claims ?? [];
	const c066 = claims.find((c) => c.id === 'C066');
	ok('claim C066 exists and is graded documented', Boolean(c066) && c066?.grade === 'documented', c066 ? `grade ${c066.grade}` : 'missing');
	const ALLOWED = new Set(['documented', 'reported', 'unsubstantiated']);
	const offVocab = claims.filter((c) => !ALLOWED.has(c.grade ?? ''));
	ok(
		'every claim grade sits in the closed vocabulary',
		offVocab.length === 0,
		offVocab.length ? offVocab.map((c) => `${c.id}=${c.grade}`).join(', ') : `${claims.length} claims`
	);
}

// ── §1b: the editorial state ships with the route (M2) ───────────────────────

/*
 * A draft investigation is a live production route in this build, so its draft
 * state has to be part of what ships rather than a fact only the source tree
 * knows. Each index entry carries the resolved status, the reviewer (including
 * its absence), and the localized wording sourced from
 * src/content/media/editorial-state.yaml; the index card, the investigation
 * page and the article header all render that. These checks pin the data half
 * and the wiring: a missing locale, a missing translation tier, a status
 * outside the vocabulary, or a surface that stops rendering the state all
 * fail here, the first three also failing the builder itself.
 */

console.log('\n  ── media: editorial state in the shipped index ──\n');

type LocaleMap = Record<string, string>;

interface StateShape {
	label?: LocaleMap;
	label_by?: LocaleMap | null;
	note?: LocaleMap | null;
	note_by?: LocaleMap | null;
	reviewer_label?: LocaleMap;
	reviewer_label_by?: LocaleMap | null;
	no_reviewer?: LocaleMap;
	no_reviewer_by?: LocaleMap | null;
}

const INDEX = JSON.parse(readFileSync(join(ROOT, 'src', 'generated', 'media', 'index.json'), 'utf8')) as Array<{
	slug: string;
	status?: string;
	reviewer?: string | null;
	editorial_state?: StateShape;
}>;
const VOCAB = parseYaml(
	readFileSync(join(ROOT, 'src', 'content', 'media', 'editorial-state.yaml'), 'utf8')
) as { statuses?: Record<string, unknown> };
const TIERS = ['machine', 'model-reviewed', 'machine-reviewed', 'human'];
const STATUS_LOCALES = ['en', 'fr', 'ar'] as const;
const TRANSLATED = ['fr', 'ar'] as const;

ok(
	'the status vocabulary is loaded from the content tree',
	Object.keys(VOCAB.statuses ?? {}).length > 0,
	Object.keys(VOCAB.statuses ?? {}).join(', ')
);
ok('the index carries every investigation', INDEX.length >= 2, `${INDEX.length} entries`);

for (const entry of INDEX) {
	const state = entry.editorial_state;
	ok(`${entry.slug}: the index entry carries a status`, Boolean(entry.status), entry.status ?? 'absent');
	ok(
		`${entry.slug}: the status exists in the vocabulary`,
		Boolean(entry.status && VOCAB.statuses?.[entry.status]),
		entry.status ?? ''
	);
	ok(`${entry.slug}: the index entry carries a reviewer field`, Object.hasOwn(entry, 'reviewer'), JSON.stringify(entry.reviewer));
	ok(`${entry.slug}: the index entry carries the rendered wording`, Boolean(state), state ? '' : 'editorial_state absent');

	for (const field of ['label', 'reviewer_label', 'no_reviewer'] as const) {
		const values = state?.[field];
		ok(
			`${entry.slug}: ${field} exists in en, fr and ar`,
			STATUS_LOCALES.every((l) => Boolean(values?.[l]?.trim())),
			STATUS_LOCALES.filter((l) => !values?.[l]?.trim()).join(', ') || 'all three'
		);
		for (const l of TRANSLATED) {
			const tier = state?.[`${field}_by`]?.[l];
			ok(`${entry.slug}: ${field}_${l} carries a translation tier`, TIERS.includes(String(tier)), String(tier));
			ok(
				`${entry.slug}: ${field}_${l} is a translation, not a copy of the English`,
				Boolean(values?.[l]) && values?.[l] !== values?.en,
				String(values?.[l] ?? '').slice(0, 30)
			);
		}
	}

	// The note is what tells a reader what the status costs them; published
	// needs none (the label is the whole statement), every other status does.
	const note = state?.note;
	if (entry.status !== 'published') {
		ok(
			`${entry.slug}: a non-published status explains itself`,
			Boolean(note?.en?.trim()),
			note?.en ?? ''
		);
		ok(
			`${entry.slug}: the note exists in en, fr and ar`,
			STATUS_LOCALES.every((l) => Boolean(note?.[l]?.trim())),
			STATUS_LOCALES.filter((l) => !note?.[l]?.trim()).join(', ') || 'all three'
		);
		for (const l of TRANSLATED) {
			const tier = state?.note_by?.[l];
			ok(`${entry.slug}: note_${l} carries a translation tier`, TIERS.includes(String(tier)), String(tier));
			ok(
				`${entry.slug}: note_${l} is a translation, not a copy of the English`,
				Boolean(note?.[l]) && note?.[l] !== note?.en,
				String(note?.[l] ?? '').slice(0, 30)
			);
		}
	}
}

// The M2 case in one line: the second investigation is a draft, it is a live
// route, and the shipped index says both.
const draftEntry = INDEX.find((i) => i.slug === 'bot-farm');
ok(
	'bot-farm ships as a draft with no reviewer recorded',
	draftEntry?.status === 'draft' && draftEntry.reviewer === null && Boolean(draftEntry.editorial_state?.note),
	`status ${draftEntry?.status}, reviewer ${JSON.stringify(draftEntry?.reviewer)}`
);
const bundleIndexEntry = INDEX.find((i) => i.slug === BUNDLE.slug);
ok(
	'the bundle status matches its index entry',
	bundleIndexEntry?.status === BUNDLE.status,
	`bundle ${BUNDLE.status} vs index ${bundleIndexEntry?.status ?? 'absent'}`
);
{
	ok(
		'the bundle state slice matches the index entry byte for byte',
		JSON.stringify(BUNDLE.editorial_state) === JSON.stringify(bundleIndexEntry?.editorial_state),
		''
	);
}

// The rendering half, checked at the source level the way the ArticleLayout
// wiring above is: a surface that stops importing the component stops stating
// the draft state, and no data assertion can see that.
for (const [file, label] of [
	[join(ROOT, 'src', 'routes', '(read)', 'media', '+page.svelte'), 'the media index route'],
	[join(ROOT, 'src', 'routes', '(read)', 'media', '[slug]', '+page.svelte'), 'the investigation route'],
	[join(ROOT, 'src', 'lib', 'components', 'media', 'ArticleLayout.svelte'), 'the article header']
] as const) {
	const src = readFileSync(file, 'utf8');
	ok(`${label} renders the editorial state`, src.includes('EditorialState'), file.split('/').slice(-1)[0]);
}

// ── §2: the narrative — interp blocks resolve, removed superlatives stay gone ──

console.log('\n  ── media: the en narrative blocks ──\n');

/** Plain text of the inline node lists: markup syntax contributes nothing. */
function inlineText(nodes: Array<Record<string, unknown>>): string {
	let s = '';
	for (const n of nodes ?? []) {
		if (Array.isArray(n.children)) {
			s += inlineText(n.children as Array<Record<string, unknown>>);
			continue;
		}
		if (typeof n.v === 'string') s += n.v;
		else if (n.t === 'link' && typeof n.label === 'string') s += n.label;
	}
	return s;
}

const en = BUNDLE.narrative?.en?.sections ?? [];
{
	const interpBlocks = en.filter((b) => b.t === 'interp').map((b) => String((b as { ref?: string }).ref));
	ok(
		'the en narrative has exactly four interp blocks referencing I1–I4',
		JSON.stringify(interpIds.slice().sort()) === JSON.stringify(interpBlocks.slice().sort()) && interpBlocks.length === 4,
		interpBlocks.join(', ')
	);
	const known = new Set(interps.map((r) => String(r.id)));
	ok('every interp block resolves to a record', interpBlocks.every((r) => known.has(r)));

	// Section markers: each record's section id must name a real marker after
	// zero-pad normalization (S4 in the source file, S04 in the narrative —
	// the same id honestly written two ways).
	const normalize = (raw: string) =>
		raw.replace(/^([A-Za-z])(\d+)$/, (_m, l: string, d: string) => `${l.toUpperCase()}${d.padStart(2, '0')}`);
	const sectionIds = new Set(en.filter((b) => b.t === 'section').map((b) => String((b as { id?: string }).id)));
	const unknownSections = interps.filter((r) => !sectionIds.has(normalize(String(r.section ?? ''))));
	ok(
		'every interpretation names a real narrative section (zero-pad normalized)',
		unknownSections.length === 0,
		unknownSections.length
			? unknownSections.map((r) => `${r.id}→${r.section}`).join(', ')
			: [...sectionIds].length + ' markers'
	);
}

// The removed superlative: S10 used to close on the editors' "largest
// externality" framing. That sentence asserted a superlative no ledger entry
// grades, so it was cut; if it ever reappears in any block — including inside
// bold/italic children — the article again asserts what the evidence table
// does not back.
{
	const rawAll = JSON.stringify(en);
	ok('the removed superlative "largest externality" appears nowhere in the en narrative', !rawAll.includes('largest externality'));
	let inS10 = false;
	let s10Paras = 0;
	let s10Superlatives = 0;
	for (const b of en) {
		if (b.t === 'section') {
			inS10 = String((b as { id?: string }).id) === 'S10';
			continue;
		}
		if (!inS10 || b.t !== 'p') continue;
		s10Paras++;
		if (/\blargest\b/i.test(inlineText((b as { v?: Array<Record<string, unknown>> }).v ?? []))) s10Superlatives++;
	}
	ok('S10 carries prose to scan (the check is not vacuous)', s10Paras >= 4, `${s10Paras} paragraphs`);
	ok('no S10 paragraph asserts a "largest" superlative', s10Superlatives === 0);
}

// The panel wiring stays connected end to end: layout branch → lookup → panel.
{
	const LAYOUT = readFileSync(join(ROOT, 'src', 'lib', 'components', 'media', 'ArticleLayout.svelte'), 'utf8');
	ok(
		'interp blocks route to InterpretationPanel through the bundle records',
		LAYOUT.includes('block.t === \'interp\'') &&
			LAYOUT.includes('InterpretationPanel') &&
			LAYOUT.includes('interpretations?.interpretations'),
		'ArticleLayout.svelte'
	);
}

// ── §3: ClaimIndicator — an unknown grade never borrows the documented colour ──

console.log('\n  ── media: the ClaimIndicator grade→tint mapping ──\n');

{
	const SRC = readFileSync(join(ROOT, 'src', 'lib', 'components', 'media', 'ClaimIndicator.svelte'), 'utf8');
	// Parse the tint switch straight out of the source so the assertion reads
	// the mapping the component actually ships, not a copy of it.
	const body = SRC.match(/switch \(grade\) \{([\s\S]*?)\n\t\t\}/)?.[1];
	const cases = new Map<string, string>();
	if (body) {
		for (const m of body.matchAll(/case\s+'([^']+)'\s*:\s*return\s+'([^']+)'/g)) cases.set(m[1], m[2]);
	}
	const fallback = body?.match(/default\s*:\s*return\s+'([^']+)'/)?.[1];

	ok(
		'the tint switch was found and parsed (update the parser if the structure changed)',
		Boolean(body) && cases.size > 0 && Boolean(fallback),
		body ? `${cases.size} graded cases` : 'switch body not found'
	);
	ok(
		'every graded case maps to its own basis colour token',
		[...cases.entries()].every(([, v]) => v.startsWith('var(--basis-')),
		[...cases.entries()].map(([k, v]) => `${k}→${v}`).join(', ')
	);
	ok(
		'an unknown grade falls to neutral ink, not any basis colour',
		fallback === 'var(--text-faint)',
		`default → ${fallback}`
	);
	// The core regression: the renderer used to default unknown grades to the
	// documented green, lending ungraded claims the strongest standing in the
	// vocabulary. Only the literal documented grade may resolve to that token.
	const documentedSources = [...cases.entries()].filter(([, v]) => v === 'var(--basis-documented)').map(([k]) => k);
	ok(
		'only grade "documented" resolves to var(--basis-documented)',
		JSON.stringify(documentedSources) === JSON.stringify(['documented']) && fallback !== 'var(--basis-documented)'
	);
}

// ── §4: the validators refuse injected defects (fixture builds, temp copies) ──

console.log('\n  ── media: mutation fixtures against the real builder ──\n');

const WORK = join(tmpdir(), 'opencode', `dt-media-fixtures-${process.pid}`);
const TREE = join(WORK, 'clean', 'chemical-century');
const BAD_TREE = join(WORK, 'bad', 'chemical-century');
const CONTENT = join(ROOT, 'src', 'content', 'media');

function buildMedia(contentDir: string, outDir: string, staticDir: string): { code: number; output: string } {
	const r = spawnSync(process.execPath, [TSR, 'scripts/build-media.ts'], {
		cwd: ROOT,
		encoding: 'utf8',
		timeout: 300_000,
		env: { ...process.env, DT_MEDIA_DIR: contentDir, DT_MEDIA_OUT_DIR: outDir, DT_MEDIA_STATIC_DIR: staticDir }
	});
	return { code: r.status ?? 1, output: ((r.stdout ?? '') + (r.stderr ?? '')).trim() };
}

/** Append a block to a CRLF-or-LF file, preserving the file's prevailing endings. */
function appendBlock(dir: string, file: string, block: string) {
	const path = join(dir, file);
	const before = readFileSync(path, 'utf8');
	const eol = before.includes('\r\n') ? '\r\n' : '\n';
	writeFileSync(path, before + (before.endsWith(eol) ? '' : eol) + block.replace(/\n/g, eol), 'utf8');
}

try {
	rmSync(WORK, { recursive: true, force: true });
	mkdirSync(join(WORK, 'clean'), { recursive: true });
	mkdirSync(join(WORK, 'bad'), { recursive: true });
	cpSync(CONTENT, join(WORK, 'clean'), { recursive: true });

	// Clean control: the throwaway copy must build, and build identically to
	// the shipped bundle — proving the fixture harness changes nothing about
	// the product, so every failure below is attributable to its injection.
	const clean = buildMedia(join(WORK, 'clean'), join(WORK, 'out-clean'), join(WORK, 'static-clean'));
	ok('fixture control: the clean copy builds', clean.code === 0, `exit ${clean.code}`);
	const cleanBundle = JSON.parse(readFileSync(join(WORK, 'out-clean', 'chemical-century.json'), 'utf8'));
	ok(
		'fixture control: the clean bundle is identical to the shipped bundle',
		JSON.stringify(cleanBundle) === JSON.stringify(BUNDLE)
	);

	// One defect tree carrying every refusal class at once — the builder
	// collects and prints all issues before exiting, so a mutation that
	// disables any check removes exactly its message from this output.
	cpSync(join(WORK, 'clean'), join(WORK, 'bad'), { recursive: true });

	// (a) Closed grade vocabulary: an off-vocabulary grade on C066.
	{
		const p = join(BAD_TREE, 'evidence.yaml');
		const text = readFileSync(p, 'utf8');
		const anchor = text.indexOf('- id: C066');
		const gradeAt = text.indexOf('grade: documented', anchor);
		if (anchor < 0 || gradeAt < 0) throw new Error('fixture: could not locate C066 grade in evidence.yaml copy');
		writeFileSync(p, text.slice(0, gradeAt) + 'grade: verified' + text.slice(gradeAt + 'grade: documented'.length), 'utf8');
	}

	// (b) An [I9] reference nothing answers to, (c) a malformed ">" block, and
	// (d) a long absolute-bearing paragraph with no claim reference. Separate
	// blank lines between the ">" blocks: adjacent quote lines merge into one.
	appendBlock(
		BAD_TREE,
		join('narrative', 'en.md'),
		[
			'',
			'The operator has never published a continuous account of what leaves its stacks, and the figures that circulate through the city instead rest on one campaign carried out decades ago by consultants the company itself hired.',
			'',
			'> [I9]',
			'',
			'> A passage kept in the shape of a pull-quote, carrying no interpretation token at all.'
		].join('\n')
	);

	// (e) An orphaned interpretation record: full fields, real section id
	//     (S1 normalizes to S01), simply never referenced by the narrative.
	appendBlock(
		BAD_TREE,
		'interpretations.yaml',
		[
			'',
			'  - id: I5',
			'    section: S1',
			'    statement:',
			'      en: "Fixture reading injected by the media suite to prove orphaned interpretation records are refused."',
			'    attributed_to: "DeepTunisia editors"',
			'    reasoning:',
			'      en: "Fixture reasoning for the orphan-record injection."',
			'    falsifier:',
			'      en: "A primary record contradicting the fixture reading."'
		].join('\n')
	);

	// (g) Figures: a marker with no record, a record placed nowhere, and a
	//     record citing a claim the ledger does not hold.
	appendBlock(BAD_TREE, join('narrative', 'en.md'), '\n[[figure:ghost]]\n');
	writeFileSync(
		join(BAD_TREE, 'figures.yaml'),
		[
			'figures:',
			'  - id: fixture-unplaced',
			'    kind: compare',
			'    title: "Fixture"',
			'    caption: "Fixture figure injected by the media suite."',
			'    columns: ["A", "B"]',
			'    rows:',
			'      - label: "Row"',
			'        cells: ["Cites a claim that does not exist [C999].", "Plain."]'
		].join('\n') + '\n',
		'utf8'
	);

	// (f) Two contradicting editorial states at once: meta.yaml still says
	//     "published" while editorial.yaml is moved to a status the vocabulary
	//     does not define. Both must be refused; neither may win silently.
	{
		const p = join(BAD_TREE, 'editorial.yaml');
		const text = readFileSync(p, 'utf8');
		if (!text.includes('status: published')) {
			throw new Error('fixture: could not locate status in editorial.yaml copy');
		}
		writeFileSync(p, text.replace('status: published', 'status: review'), 'utf8');
	}

	const bad = buildMedia(join(WORK, 'bad'), join(WORK, 'out-bad'), join(WORK, 'static-bad'));
	ok('fixtures: the injected tree fails the build', bad.code !== 0, `exit ${bad.code}`);

	const expectations: [string, string][] = [
		['unknown grade "verified"', 'an off-vocabulary claim grade is rejected'],
		['Narrative references [I9] but no such interpretation', 'an unresolvable [I#] reference is rejected'],
		['Interpretation I5 exists in interpretations.yaml but no [I5] reference', 'an unreferenced interpretation record is rejected'],
		['malformed interpretation block', 'a ">"-prefixed paragraph without [I#] is fatal'],
		['absolutes lint', 'a long absolute-bearing paragraph without a claim reference is rejected'],
		['Narrative places [[figure:ghost]] but figures.yaml has no such figure', 'a figure marker with no record is rejected'],
		['Figure fixture-unplaced exists in figures.yaml but no [[figure:fixture-unplaced]] marker', 'a figure placed nowhere is rejected'],
		['Figure fixture-unplaced cites C999 but no such claim', 'a figure citing an unknown claim is rejected'],
		['editorial state disagrees: meta.yaml says status "published"', 'a status contradicting meta.yaml is rejected'],
		['unknown editorial status "review"', 'a status outside the vocabulary is rejected']
	];
	for (const [needle, label] of expectations) {
		ok(`fixtures: ${label}`, bad.output.includes(needle), `expected "${needle.slice(0, 48)}…"`);
	}
} finally {
	rmSync(WORK, { recursive: true, force: true });
}

// ── §5: Fiscal Machine PDFs — Appendix C Primary Sources and locator notes ──

console.log('\n  ── media: Fiscal Machine PDF Appendix C ──\n');

{
	const PDF_DIR = join(ROOT, 'static', 'media', 'the-fiscal-machine');
	const SRC_DIR = join(ROOT, 'scripts', 'paper-sources', 'fiscal-machine');
	const SOURCES = parseYaml(
		readFileSync(join(ROOT, 'src', 'content', 'media', 'the-fiscal-machine', 'sources.yaml'), 'utf8')
	) as {
		sources: Array<{ id: string; citation: { en?: string; ar?: string }; url: string; tier: number; date_consulted: string }>;
	};
	const sources = SOURCES.sources;
	ok(
		'the Fiscal Machine source registry carries S01-S34 with URLs, tiers and dates',
		sources.length === 34 &&
			sources.every(
				(s, i) =>
					s.id === `S${String(i + 1).padStart(2, '0')}` &&
					/^https?:\/\//.test(s.url) &&
					typeof s.tier === 'number' &&
					/^\d{4}-\d{2}-\d{2}$/.test(s.date_consulted)
			),
		`${sources.length} sources`
	);
	const stripBidi = (s: string) => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
	const compact = (s: string) => stripBidi(s).replace(/\s+/g, '');
	const dateCounts = new Map<string, number>();
	for (const s of sources) dateCounts.set(s.date_consulted, (dateCounts.get(s.date_consulted) ?? 0) + 1);
	const tiers = new Set(sources.map((s) => s.tier));

	const editions: Array<{
		id: 'EN' | 'FR' | 'AR';
		pdfTitle: string;
		heading: string;
		appendixA: string;
		appendixB: string;
		intro: string[];
		tierWord: string;
		note: string[];
	}> = [
		{
			id: 'EN',
			pdfTitle: 'The Fiscal Machine: Empirical Policy Working Paper (English)',
			heading: 'Appendix C: Primary Sources (S01-S34)',
			appendixA: 'Appendix A: Full 20 Source Contradictions Reconciliation Table',
			appendixB: 'Appendix B: Full 13 Open Data Gaps Transparency Ledger',
			intro: [
				'Where the sources are:',
				'Appendix C of this PDF lists all 34 primary sources',
				'highlight selected paragraph claims',
				'not every claim is marked inline',
				'The Forensic Claim and Primary-Source Ledger holds all 73 graded claims',
				'the Sources appendix lists all 34 primary sources'
			],
			tierWord: 'tier',
			note: ['Where the sources are:', 'highlight selected paragraph claims', 'not every claim is marked inline', '73 graded claims', '34 primary sources']
		},
		{
			id: 'FR',
			pdfTitle: 'La Machine budgétaire : document de travail empirique (français)',
			heading: 'Annexe C : Sources primaires (S01-S34)',
			appendixA: 'Annexe A : Tableau complet de rapprochement des 20 contradictions entre sources',
			appendixB: 'Annexe B : Registre complet de transparence des 13 lacunes de données ouvertes',
			intro: [
				'Où trouver les sources',
				"L'annexe C de ce PDF dresse la liste complète des 34 sources primaires",
				"sélection d'affirmations dans les paragraphes",
				'toutes les affirmations ne sont pas marquées en ligne',
				'73 affirmations graduées',
				'34 sources primaires'
			],
			tierWord: 'niveau',
			note: ['Où trouver les sources', "sélection d'affirmations dans les paragraphes", 'toutes les affirmations ne sont pas marquées en ligne', '73 affirmations graduées', '34 sources primaires']
		},
		{
			id: 'AR',
			pdfTitle: 'الآلة المالية: ورقة عمل تجريبية في السياسات (العربية)',
			heading: 'الملحق ج: المصادر الأولية (S01-S34)',
			appendixA: 'الملحق أ',
			appendixB: 'الملحق ب',
			intro: [
				'D01',
				'deeptunisia.org/media/the-fiscal-machine',
				'73',
				'34'
			],
			tierWord: 'المستوى',
			note: [
				'أين تجد المصادر',
				'تبرز المربعات مثل D01 مجموعة مختارة من الادعاءات في الفقرات',
				'الادعاءات المصنفة الـ 73',
				'المصادر الأولية الـ 34'
			]
		}
	];

	for (const edition of editions) {
		const pdfPath = join(PDF_DIR, `PAPER_${edition.id}.pdf`);
		const mdPath = join(SRC_DIR, `PAPER_${edition.id}.md`);
		ok(`${edition.id} Fiscal Machine PDF exists`, existsSync(pdfPath), pdfPath);
		ok(`${edition.id} Fiscal Machine markdown source exists in the repo`, existsSync(mdPath), mdPath);
		if (!existsSync(pdfPath) || !existsSync(mdPath)) continue;

		const info = spawnSync('pdfinfo', [pdfPath], { encoding: 'utf8' });
		ok(
			`${edition.id} pdfinfo reads the PDF (install poppler-utils where it is missing)`,
			info.status === 0 && typeof info.stdout === 'string' && /Pages:\s+\d+/.test(info.stdout),
			info.error ? String(info.error.message) : `exit ${info.status}`
		);
		const infoText = info.stdout ?? '';
		const pageCount = Number(infoText.match(/Pages:\s+(\d+)/)?.[1] ?? 0);
		ok(`${edition.id} PDF page count is reasonable`, pageCount >= 16 && pageCount <= 32, `${pageCount} pages`);
		ok(`${edition.id} PDF page size is A4`, /Page size:\s+595(\.\d+)? x 842(\.\d+)? pts/.test(infoText), (infoText.match(/Page size:\s+[^\n]+/) ?? ['missing'])[0]);
		ok(
			`${edition.id} PDF title is a readable edition title, not a local filename`,
			/Title:\s+\S/.test(infoText) && !/slim_PAPER|file:|\/tmp\/|\/home\//.test(infoText),
			(infoText.match(/Title:\s+[^\n]+/) ?? ['missing'])[0]
		);
		const pdfField = (label: string) =>
			(infoText.match(new RegExp(`^${label}:\\s+(.*)$`, 'm'))?.[1] ?? '').trim();
		ok(`${edition.id} PDF Title is the localized paper title`, pdfField('Title') === edition.pdfTitle, pdfField('Title'));
		ok(`${edition.id} PDF Creator and Producer are DeepTunisia`, pdfField('Creator') === 'DeepTunisia' && pdfField('Producer') === 'DeepTunisia', `${pdfField('Creator')} / ${pdfField('Producer')}`);
		ok(
			`${edition.id} PDF has no generation timestamps`,
			!/^CreationDate:/m.test(infoText) && !/^ModDate:/m.test(infoText),
			(infoText.match(/^(CreationDate|ModDate):.*$/gm) ?? []).join(' | ')
		);
		ok(
			`${edition.id} PDF declares no custom metadata, metadata stream or JavaScript`,
			pdfField('Custom Metadata') === 'no' && pdfField('Metadata Stream') === 'no' && pdfField('JavaScript') === 'no'
		);
		{
			const rawPdfBefore = readFileSync(pdfPath).toString('latin1');
			const forbidden = ['slim_', 'HeadlessChrome', 'Skia/PDF', 'Chromium', 'Mozilla/5.0', 'X11; Linux', '/CreationDate', '/ModDate', '/Metadata', '/ID ['];
			const hits = forbidden.filter((needle) => rawPdfBefore.includes(needle));
			ok(`${edition.id} PDF bytes carry no browser, timestamp, XMP or ID metadata`, hits.length === 0, hits.join(', '));
			ok(`${edition.id} PDF bytes carry no generation timestamp literal`, !/D:\d{14}/.test(rawPdfBefore));
		}

		const run = spawnSync('pdftotext', ['-q', pdfPath, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
		ok(
			`${edition.id} pdftotext reads the PDF`,
			run.status === 0 && typeof run.stdout === 'string' && run.stdout.length > 30000,
			run.error ? String(run.error.message) : `exit ${run.status}, ${(run.stdout ?? '').length} chars`
		);
		const raw = run.stdout ?? '';
		const flat = stripBidi(raw).replace(/\s+/g, ' ');
		const flatNoFurniture = stripBidi(raw)
			.replace(/The Fiscal Machine · DeepTunisia\s*\d+\s*\/\s*\d+/g, ' ')
			.replace(/DeepTunisia Empirical Policy Working Paper\s*The Fiscal Machine · v1\.3 · 17 December 2026/g, ' ')
			.replace(/\s+/g, ' ');
		const comp = compact(raw);

		ok(
			`${edition.id} PDF carries no local path or temp filename`,
			!/\/home\/|\/Users\/|file:\/\/\/|slim_PAPER|\/tmp\//.test(raw)
		);

		if (edition.id === 'AR') {
			ok(
				'AR PDF carries the localized Appendix C heading',
				comp.includes(compact('الملحق ج: المصادر الأولية')) && comp.includes('S01-S34')
			);
			ok(
				'AR PDF preserves the Appendix A and B headings',
				comp.includes(compact(edition.appendixA)) && comp.includes(compact(edition.appendixB))
			);
			ok(
				'AR PDF carries the Arabic source-locator note near the top',
				edition.intro.every((part) => comp.includes(compact(part))),
				edition.intro.join(' | ')
			);
			ok('AR PDF keeps headline content and the grading vocabulary', flat.includes('UN-ESCWA') && flat.includes('Grade A') && comp.includes(compact('الملخص التنفيذي')));
		} else {
			ok(`${edition.id} PDF carries the localized Appendix C heading`, flat.includes(edition.heading));
			ok(`${edition.id} PDF preserves Appendix A`, flat.includes(edition.appendixA));
			ok(`${edition.id} PDF preserves Appendix B`, flat.includes(edition.appendixB));
			ok(
				`${edition.id} PDF carries the localized source-locator note near the top`,
				edition.intro.every((part) => flat.includes(part)),
				edition.intro.filter((part) => !flat.includes(part)).join(' | ')
			);
		}

		const md = readFileSync(mdPath, 'utf8');
		ok(
			`${edition.id} markdown source carries the localized source-locator note`,
			edition.note.every((part) => md.includes(part)),
			edition.note.filter((part) => !md.includes(part)).join(' | ')
		);
		ok(
			`${edition.id} markdown records the Reddit 216 public correction review without claiming full peer review`,
			/(a Reddit user code named "Reddit 216"|un utilisateur de Reddit sous le nom de code « Reddit 216 »|مستخدم ريديت يحمل الاسم الرمزي «Reddit 216»)/.test(md) &&
				/(public correction review|relecture publique de correction|مراجعة تصحيح علنية)/.test(md) &&
				/(not a full peer review|non comme un examen par les pairs complet|لا كمراجعة أقران كاملة)/.test(md) &&
				!/No reviewer recorded|Aucun relecteur enregistré|keanu/i.test(md),
			md.slice(md.indexOf('Verification') >= 0 ? md.indexOf('Verification') : Math.max(0, md.indexOf('Méthode') >= 0 ? md.indexOf('Méthode') : md.indexOf('منهجية')), 180)
		);
		ok(
			`${edition.id} PDF carries the corrected citations, JORT pagination, PL130200 and Reddit 216 credit`,
			raw.includes('85563') &&
				flat.includes('PL130200') &&
				!flat.includes('2962') &&
				!flat.includes('No reviewer recorded') &&
				!flat.includes('Aucun relecteur enregistré') &&
				(edition.id === 'EN'
					? flatNoFurniture.includes('With thanks to a Reddit user code named "Reddit 216"') && flatNoFurniture.includes('public correction review, 16 Dec 2026') && flat.includes('not a full peer review')
					: edition.id === 'FR'
						? flat.includes('Avec nos remerciements à un utilisateur de Reddit sous le nom de code « Reddit 216 » (relecture publique de correction, 16 déc. 2026)') && flat.includes('non comme un examen par les pairs complet')
						: comp.includes('ريديت') && comp.includes('تصحيح') && comp.includes('Reddit')),
			`${raw.length} chars`
		);
		ok(
			`${edition.id} PDF tightens the 43.4% wording to the total securities portfolio with state bonds as part`,
			edition.id === 'EN'
				? flat.includes('total securities portfolio') && flat.includes('state bonds are part of the portfolio') && !flat.includes('sovereign securities portfolio')
				: edition.id === 'FR'
					? flat.includes('portefeuille-titres total') && flat.includes("les obligations de l'État font partie du portefeuille") && !flat.includes('portefeuille de titres souverains')
					: comp.includes(compact('محفظة الأوراق المالية الكل')) && comp.includes(compact('وسندات الدولة جزء منها')),
			`${raw.length} chars`
		);

		const missingIds = sources.filter((s) => !flat.includes(s.id)).map((s) => s.id);
		ok(`${edition.id} PDF lists every source id S01-S34`, missingIds.length === 0, missingIds.join(', '));
		const compNoHyphen = comp.replace(/-/g, '');
		const missingUrls = sources
			.filter((s) => !comp.includes(compact(s.url)) && !compNoHyphen.includes(compact(s.url).replace(/-/g, '')))
			.map((s) => s.id);
		ok(`${edition.id} PDF displays all 34 source URLs`, missingUrls.length === 0, missingUrls.join(', '));
		const missingDates = [...dateCounts.entries()].filter(([date, count]) => comp.split(date).length - 1 < count);
		ok(
			`${edition.id} PDF shows the consultation date for all 34 sources`,
			missingDates.length === 0,
			missingDates.map(([d]) => d).join(', ')
		);
		if (edition.id === 'AR') {
			ok(
				'AR PDF shows a tier label for every source',
				comp.split(edition.tierWord).length - 1 >= 34 && [...tiers].every((t) => comp.includes(`·${t}`))
			);
		} else {
			const missingTiers = [...tiers].filter((t) => !flat.includes(`${edition.tierWord} ${t}`));
			ok(`${edition.id} PDF shows each source tier label`, missingTiers.length === 0, missingTiers.join(', '));
		}

		const rawPdf = readFileSync(pdfPath).toString('latin1');
		const uriTargets = new Set(
			[...rawPdf.matchAll(/\/URI\s*\(([^)]+)\)/g)].map((m) => m[1].replace(/\/$/, ''))
		);
		const expectedTargets = new Set(sources.map((s) => s.url.replace(/\/$/, '')));
		const missingLinks = [...expectedTargets].filter((url) => !uriTargets.has(url));
		ok(
			`${edition.id} PDF has clickable link annotations for all unique source URLs`,
			missingLinks.length === 0 && uriTargets.size >= expectedTargets.size,
			`${uriTargets.size}/${expectedTargets.size} targets`
		);
	}

	{
		const builder = readFileSync(join(ROOT, 'scripts', 'build-fiscal-paper-pdf.ts'), 'utf8');
		ok(
			'the tracked PDF builder reads the tracked markdown sources and the source registry',
			builder.includes('paper-sources') &&
				builder.includes("'fiscal-machine'") &&
				builder.includes("'sources.yaml'") &&
				builder.includes('appendixCHtml') &&
				builder.includes('sanitizePdfMetadata') &&
				builder.includes("Creator (DeepTunisia)")
		);
	}
}

console.log(`\n  ${checks - failures}/${checks} media checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
process.exit(failures > 0 ? 1 : 0);
