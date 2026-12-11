/**
 * The release tree builder and verifier, exercised on a synthetic dataset and
 * on the real generated one. The synthetic half proves the projection rules
 * bite: a sourceless claim, an unknown source and an unlisted dataset field
 * each fail the build. The verifier half recomputes the synthetic tree from
 * disk and must pass it, then fail it after a one-byte tamper.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { buildReleaseTree, type SourceRow } from './release-tree.ts';
import { verifyTree } from './release-verify.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let failures = 0;
let checks = 0;
function ok(name: string, condition: boolean, detail = '') {
	checks++;
	if (condition) console.log(`  ok    ${name}${detail ? ` - ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
	}
}

const sources: SourceRow[] = [
	{
		id: 'src-one',
		title: 'A primary record',
		publisher: 'Journal Officiel',
		date: '1956-03-20',
		url: 'https://example.org/one',
		tier: 1,
		lang: 'fr'
	},
	{
		id: 'src-two',
		title: 'A secondary account',
		publisher: 'Example Institute',
		url: 'https://example.org/two',
		archive_url: 'https://web.archive.org/web/20200101000000/https://example.org/two',
		tier: 2,
		lang: 'en',
		excerpt: 'What the secondary account says.'
	},
	{
		id: 'src-three',
		title: 'An encyclopedia entry',
		publisher: 'Example Encyclopedia',
		date: '2020-01-01',
		url: 'https://example.org/three',
		tier: 4,
		lang: 'en'
	}
];

const interval = {
	startEarliest: Date.UTC(1956, 2, 20),
	startLatest: Date.UTC(1956, 2, 20),
	endEarliest: Date.UTC(1956, 2, 20),
	endLatest: Date.UTC(1956, 2, 20),
	startPrecision: 'day',
	endPrecision: 'day',
	status: 'ended',
	lastObserved: Date.UTC(1956, 2, 20),
	raw: { start: '1956-03-20', end: '1956-03-20' }
};

function syntheticEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id: 'independence',
		date: '1956-03-20',
		title_en: 'Independence from France',
		title_fr: 'Independance',
		title_ar: 'الاستقلال',
		category: 'political',
		location: ['gov-tunis'],
		documents: ['Decree, with a comma', 'Note "quoted"'],
		materials: [],
		causes: [],
		consequences: ['army-founded'],
		rupture: true,
		summary: 'Tunisia becomes independent.',
		summary_fr: 'La Tunisie accede a independance.',
		summary_fr_by: 'model-reviewed',
		actors: ['bourguiba'],
		institutions: ['neo-destour'],
		confidence: 'A',
		verification: 'unflagged',
		basis: 'documented',
		interval,
		restsOnOrigins: 2,
		encyclopediaOnly: false,
		contested: [{ framing: 'Signed abroad', held_by: 'A commentator', source: 'src-three' }],
		disputes: [
			{
				claim: 'The signing happened in Paris.',
				held_by: 'An encyclopedia',
				source: 'src-three',
				assessment: 'Inferred.',
				status: 'open'
			}
		],
		sources: ['src-one', 'src-two'],
		...overrides
	};
}

function syntheticDataset(events: Record<string, unknown>[]) {
	return {
		meta: { datasetHash: 'a'.repeat(64), cutoff: Date.UTC(2026, 10, 30) },
		events,
		sources,
		verifications: []
	};
}

function build(events: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
	return buildReleaseTree({
		release: '2026.12',
		commit: '0'.repeat(40),
		dataset: syntheticDataset(events),
		corrections: null,
		codeLicense: 'MIT\n',
		dataLicense: 'CC BY 4.0\n',
		changelog: '# API changelog\n',
		...extra
	} as Parameters<typeof buildReleaseTree>[0]);
}

function writeTree(files: Map<string, Buffer>, dir: string): void {
	for (const [path, bytes] of files) {
		const target = join(dir, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, bytes);
	}
}

function parseDoc(files: Map<string, Buffer>, path: string): Record<string, unknown> {
	return JSON.parse(files.get(path)?.toString('utf8') ?? '{}') as Record<string, unknown>;
}

// --- projection rules bite ---------------------------------------------------
const good = build([syntheticEvent(), syntheticEvent({ id: 'second-event', disputes: [], contested: [], sources: ['src-two'] })]);
const record = parseDoc(good, 'events/independence.json');
const data = record.data as Record<string, unknown>;
const envelope = data.envelope as Record<string, unknown>;
ok('wrapper names the api schema', record.schema === 'deepepisteme.api/1.0');
ok('record carries its basis', envelope.basis === 'documented');
ok('support is one unchecked entry per cited source', Array.isArray(envelope.support) && envelope.support.length === 2 && (envelope.support as { state: string }[]).every((s) => s.state === 'unchecked'));
ok('derived contested sees the open dispute', (data.derived as Record<string, unknown>).contested === true);
ok('derived interval keeps the authored day', ((data.derived as Record<string, unknown>).interval as Record<string, unknown>).start_earliest === '1956-03-20');
ok('translations name the summary tier', (data.translations as Record<string, string>)['summary.fr'] === 'model-reviewed');
ok('manifest corrections is null without a register', (parseDoc(good, 'manifest.json').corrections as unknown) === null);
ok('tree carries both licence files', good.has('LICENSE') && good.has('data/LICENSE'));
ok('checksums file is present', good.has('SHA256SUMS'));

const jsonl = gunzipSync(good.get('bulk/events.jsonl.gz') as Buffer).toString('utf8');
ok('bulk jsonl has one line per event', jsonl.trim().split('\n').length === 2);
const csv = gunzipSync(good.get('bulk/events.csv.gz') as Buffer).toString('utf8');
ok('bulk csv header carries basis', csv.split('\n')[0].includes(',basis,'));
ok('bulk csv has one row per event', csv.trim().split('\n').length === 3);
ok('bulk csv quotes array cells with commas and quotes', csv.includes('"Decree, with a comma|Note ""quoted"""'));

let threw = false;
try {
	build([syntheticEvent({ sources: [] })]);
} catch {
	threw = true;
}
ok('a sourceless event fails the build', threw);

threw = false;
try {
	build([syntheticEvent({ sources: ['no-such-source'] })]);
} catch {
	threw = true;
}
ok('an unresolved source fails the build', threw);

threw = false;
try {
	build([syntheticEvent({ unpublished_note: 'must not ship' })]);
} catch {
	threw = true;
}
ok('a field outside the allowlist fails the build', threw);

// --- determinism -------------------------------------------------------------
const again = build([syntheticEvent(), syntheticEvent({ id: 'second-event', disputes: [], contested: [], sources: ['src-two'] })]);
let identical = good.size === again.size;
if (identical) {
	for (const [path, bytes] of good) {
		if (!again.get(path)?.equals(bytes)) identical = false;
	}
}
ok('two builds from the same dataset are byte-identical', identical);

// --- verifier on disk ----------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'dt-release-tree-'));
try {
	writeTree(good, dir);
	const result = verifyTree(dir);
	ok('verifier passes the synthetic tree', result.errors.length === 0, result.errors.join('; '));
	ok('verifier counts the synthetic records', result.counts.events === 2 && result.counts.sources === 3, `${result.counts.events} events ${result.counts.sources} sources`);

	const cliOut = execFileSync('npx', ['tsx', join(ROOT, 'scripts', 'release-verify.ts'), dir], {
		cwd: ROOT,
		encoding: 'utf8'
	});
	ok('verifier CLI passes the synthetic tree', cliOut.includes('PASS'));

	const victim = join(dir, 'events', 'independence.json');
	const original = readFileSync(victim, 'utf8');
	writeFileSync(victim, original.replace('documented', 'reporteX'));
	const tampered = verifyTree(dir);
	ok('verifier catches a tampered record', tampered.errors.length > 0, tampered.errors[0] ?? '');
	writeFileSync(victim, original);

	const indexPath = join(dir, 'events', 'index.json');
	const indexOriginal = readFileSync(indexPath, 'utf8');
	const indexDoc = JSON.parse(indexOriginal) as { data: { id: string }[] };
	indexDoc.data[0].id = 'no-such-event';
	writeFileSync(indexPath, JSON.stringify(indexDoc));
	ok('verifier catches a malformed index row', verifyTree(dir).errors.some((e) => e.includes('index.json row')));
	writeFileSync(indexPath, indexOriginal);

	const bulkPath = join(dir, 'bulk', 'events.jsonl.gz');
	const bulkOriginal = readFileSync(bulkPath);
	const bulkLines = gunzipSync(bulkOriginal).toString('utf8').split('\n');
	bulkLines[0] = '{not json';
	writeFileSync(bulkPath, gzipSync(Buffer.from(bulkLines.join('\n'), 'utf8')));
	ok('verifier fails cleanly on a malformed bulk line', verifyTree(dir).errors.some((e) => e.includes('does not parse')));
	writeFileSync(bulkPath, bulkOriginal);
} finally {
	rmSync(dir, { recursive: true, force: true });
}

// --- other kinds ---------------------------------------------------------------
{
	const multi = buildReleaseTree({
		release: '2026.12',
		commit: '0'.repeat(40),
		corrections: null,
		dataset: {
			meta: { datasetHash: 'b'.repeat(64), cutoff: Date.UTC(2026, 10, 30) },
			sources,
			people: [
				{
					id: 'starter-person',
					name_en: 'Starter Person',
					layers: ['political'],
					summary: 'A starter person record.',
					summary_fr_by: 'model-reviewed',
					confidence: 'B',
					verification: 'unflagged',
					reasoning: 'Reasoned from the record.',
					reasoning_fr: 'Raisonne depuis le dossier.',
					disputes: [],
					sources: ['src-one'],
					timeline: [{ year: 2020 }],
					group: 'Other'
				}
			],
			positions: [
				{
					id: 'pos-starter',
					role: 'role-starter',
					holder: 'starter-person',
					start: '2020-01-01',
					end: '2024-01-01',
					confidence: 'B',
					verification: 'unflagged',
					disputes: [],
					notes: [],
					sources: ['src-two'],
					roleTitle: 'Starter Role',
					datesInferred: false
				}
			],
			roles: [
				{
					id: 'role-starter',
					title_en: 'Starter Role',
					institution: 'inst-starter',
					authority: 5,
					sources: []
				}
			]
		} as Parameters<typeof buildReleaseTree>[0]['dataset']
	});
	const mManifest = parseDoc(multi, 'manifest.json');
	ok('multi-kind tree ships every kind with records', Array.isArray(mManifest.kinds) && (mManifest.kinds as string[]).includes('people') && (mManifest.kinds as string[]).includes('roles'), JSON.stringify(mManifest.kinds));
	const person = parseDoc(multi, 'people/starter-person.json').data as Record<string, unknown>;
	const personEnv = person.envelope as Record<string, unknown>;
	ok('person without authored basis derives it', personEnv.basis === 'reported');
	ok('envelope keeps reasoning translation', personEnv.reasoning_fr === 'Raisonne depuis le dossier.');
	ok('person claim drops derived timeline', !('timeline' in (person.claim as Record<string, unknown>)));
	const position = parseDoc(multi, 'positions/pos-starter.json').data as Record<string, unknown>;
	ok('position claim drops derived role title', !('roleTitle' in (position.claim as Record<string, unknown>)));
	const role = parseDoc(multi, 'roles/role-starter.json').data as Record<string, unknown>;
	ok('generic kind carries a null envelope', role.envelope === null && role.envelope_hash === null);
	const multiDir = mkdtempSync(join(tmpdir(), 'dt-release-multi-'));
	try {
		writeTree(multi, multiDir);
		const multiResult = verifyTree(multiDir);
		ok('verifier passes the multi-kind tree', multiResult.errors.length === 0, multiResult.errors.slice(0, 3).join('; '));
	} finally {
		rmSync(multiDir, { recursive: true, force: true });
	}
}

// --- changes against the previous release --------------------------------------
{
	const before = build([
		syntheticEvent(),
		syntheticEvent({ id: 'second-event', disputes: [], contested: [], sources: ['src-two'] })
	]);
	const beforeIndex = parseDoc(before, 'events/index.json').data as { id: string; record_hash: string }[];
	const previousHashes = new Map(beforeIndex.map((r) => [`event/${r.id}`, r.record_hash]));
	for (const sid of ['src-one', 'src-two', 'src-three']) {
		const sdoc = parseDoc(before, `sources/${sid}.json`).data as { record_hash: string };
		previousHashes.set(`source/${sid}`, sdoc.record_hash);
	}
	const after = build(
		[
			syntheticEvent({ summary: 'Tunisia becomes independent and builds a small army.' }),
			syntheticEvent({ id: 'third-event', disputes: [], contested: [], sources: ['src-three'] })
		],
		{ previousHashes, previous: '2026.11' }
	);
	const lines = (after.get('changes.jsonl')?.toString('utf8') ?? '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { id: string; change: string });
	const byId = new Map(lines.map((l) => [l.id, l.change]));
	ok('changes lists the changed event', byId.get('event/independence') === 'changed');
	ok('changes lists the removed event', byId.get('event/second-event') === 'removed');
	ok('changes lists the added event', byId.get('event/third-event') === 'added');
	ok('changes has no source lines when sources are unchanged', !lines.some((l) => l.id.startsWith('source/')));
	ok('manifest names the previous release', parseDoc(after, 'manifest.json').previous === '2026.11');
}

// --- real dataset --------------------------------------------------------------
const datasetPath = join(ROOT, 'static', 'dataset.json');
if (existsSync(datasetPath)) {
	const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as Parameters<typeof buildReleaseTree>[0]['dataset'];
	const files = buildReleaseTree({ release: '2026.12', commit: '0'.repeat(40), dataset, corrections: null });
	const eventFiles = [...files.keys()].filter((p) => p.startsWith('events/') && p.endsWith('.json') && p !== 'events/index.json');
	ok('real dataset builds one file per event', eventFiles.length === (dataset.events?.length ?? 0), `${eventFiles.length} files`);
	const realManifest = parseDoc(files, 'manifest.json');
	ok('real dataset ships every populated kind', Array.isArray(realManifest.kinds) && (realManifest.kinds as string[]).length >= 19, JSON.stringify(realManifest.kinds));
	ok('real tree ships the full source register', [...files.keys()].filter((p) => p.startsWith('sources/')).length === (dataset.sources?.length ?? 0), `${dataset.sources?.length} sources`);
	const realDir = mkdtempSync(join(tmpdir(), 'dt-release-real-'));
	try {
		writeTree(files, realDir);
		const result = verifyTree(realDir);
		ok('verifier passes the real dataset tree', result.errors.length === 0, result.errors.slice(0, 3).join('; '));
	} finally {
		rmSync(realDir, { recursive: true, force: true });
	}
} else {
	ok('real dataset tree (skipped: run npm run data first)', true);
}

console.log(`\n  ${checks - failures}/${checks} release tree checks passed\n`);
if (failures) process.exit(1);
