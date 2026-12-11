/**
 * Recomputes every promise a release tree makes, from the tree alone: record
 * and envelope hashes, the records root, SHA256SUMS, the manifest file list,
 * source resolution, the bulk files, and the basis on every record. No
 * network, no dataset, no engine import for the hashing itself (the canonical
 * sort below is a second implementation on purpose). Exit 0 only when the
 * tree verifies clean.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
	API_SCHEMA,
	ENVELOPE_FIELDS,
	EVENT_CLAIM_FIELDS,
	EVENT_CSV_COLUMNS,
	SUPPORT_STATES
} from './release-tree.ts';

const BASES = new Set(['documented', 'reported', 'inferred', 'unsubstantiated']);
const DISPUTE_STATUSES = new Set(['open', 'adopted', 'rejected']);

/** Deep key sort, arrays in order. Mirrors the kernel canonical projection. */
function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		const record = value as Record<string, unknown>;
		for (const key of Object.keys(record).sort()) out[key] = sortKeys(record[key]);
		return out;
	}
	return value;
}

function canonicalJson(value: unknown): string {
	return JSON.stringify(sortKeys(value), null, 2) + '\n';
}

function sha256Hex(data: string | Buffer): string {
	return createHash('sha256').update(data).digest('hex');
}

function walk(dir: string, base: string, out: string[]): void {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) walk(full, base, out);
		else if (entry.isFile()) out.push(relative(base, full).split(sep).join('/'));
	}
}

function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let inQuotes = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i++;
				} else inQuotes = false;
			} else cell += ch;
		} else if (ch === '"') {
			inQuotes = true;
		} else if (ch === ',') {
			row.push(cell);
			cell = '';
		} else if (ch === '\n') {
			row.push(cell);
			cell = '';
			rows.push(row);
			row = [];
		} else if (ch !== '\r') {
			cell += ch;
		}
	}
	if (cell !== '' || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

interface Parsed {
	errors: string[];
	events: number;
	sources: number;
}

export function verifyTree(dir: string): Parsed {
	const errors: string[] = [];
	const fail = (m: string) => errors.push(m);
	const root = resolve(dir);
	if (!existsSync(root)) return { errors: [`tree not found: ${dir}`], events: 0, sources: 0 };

	const allFiles: string[] = [];
	walk(root, root, allFiles);
	allFiles.sort();
	const read = (rel: string): Buffer => readFileSync(join(root, rel));
	const exists = (rel: string): boolean => allFiles.includes(rel);
	const readJson = (rel: string): Record<string, unknown> => JSON.parse(read(rel).toString('utf8')) as Record<string, unknown>;

	if (!exists('manifest.json')) fail('manifest.json is missing');
	if (!exists('SHA256SUMS')) fail('SHA256SUMS is missing');
	if (errors.length) return { errors, events: 0, sources: 0 };

	let manifest: Record<string, unknown>;
	try {
		manifest = readJson('manifest.json');
	} catch (e) {
		fail(`manifest.json does not parse: ${(e as Error).message}`);
		return { errors, events: 0, sources: 0 };
	}
	if (manifest.schema !== API_SCHEMA) fail(`manifest schema is ${JSON.stringify(manifest.schema)}, expected ${API_SCHEMA}`);
	const datasetHash = typeof manifest.dataset_hash === 'string' ? manifest.dataset_hash : '';
	if (!/^sha256:[0-9a-f]{64}$/.test(datasetHash)) fail('manifest dataset_hash is not a sha256: value');

	// SHA256SUMS covers every file except itself; manifest.files covers every
	// file except manifest.json and SHA256SUMS (a file cannot list its own hash).
	const sumsText = read('SHA256SUMS').toString('utf8');
	const listedSums = new Map<string, string>();
	for (const line of sumsText.split('\n').filter((l) => l.trim() !== '')) {
		const m = line.match(/^([0-9a-f]{64})  (.+)$/);
		if (!m) fail(`SHA256SUMS line is malformed: ${line.slice(0, 80)}`);
		else listedSums.set(m[2], m[1]);
	}
	for (const rel of allFiles) {
		if (rel === 'SHA256SUMS') continue;
		const listed = listedSums.get(rel);
		if (!listed) fail(`SHA256SUMS does not list ${rel}`);
		else if (listed !== sha256Hex(read(rel))) fail(`SHA256SUMS hash mismatch for ${rel}`);
	}
	for (const rel of listedSums.keys()) {
		if (!allFiles.includes(rel)) fail(`SHA256SUMS lists ${rel}, which is not in the tree`);
	}

	const manifestEntries = Array.isArray(manifest.files) ? manifest.files : [];
	if (!Array.isArray(manifest.files)) fail('manifest files list is missing or not an array');
	const manifestFileList: { path: string; bytes: number; sha256: string }[] = [];
	manifestEntries.forEach((entry, i) => {
		if (
			!isObject(entry) ||
			typeof entry.path !== 'string' ||
			typeof entry.bytes !== 'number' ||
			typeof entry.sha256 !== 'string'
		) {
			fail(`manifest files[${i}] is malformed`);
		} else {
			manifestFileList.push(entry as { path: string; bytes: number; sha256: string });
		}
	});
	const listedInManifest = new Set(manifestFileList.map((f) => f.path));
	for (const rel of allFiles) {
		if (rel === 'manifest.json' || rel === 'SHA256SUMS') continue;
		if (!listedInManifest.has(rel)) fail(`manifest.json files list does not include ${rel}`);
	}
	for (const entry of manifestFileList) {
		if (!exists(entry.path)) fail(`manifest lists ${entry.path}, which is not in the tree`);
		else {
			const bytes = read(entry.path);
			if (bytes.length !== entry.bytes) fail(`manifest byte count mismatch for ${entry.path}`);
			if (sha256Hex(bytes) !== entry.sha256) fail(`manifest sha256 mismatch for ${entry.path}`);
		}
	}

	const checkWrapper = (rel: string, doc: Record<string, unknown>) => {
		if (doc.schema !== API_SCHEMA) fail(`${rel}: schema is ${JSON.stringify(doc.schema)}, expected ${API_SCHEMA}`);
		const lic = doc.license as Record<string, unknown> | undefined;
		if (lic?.id !== 'CC-BY-4.0') fail(`${rel}: licence block missing or not CC-BY-4.0`);
		const relBlock = doc.release as Record<string, unknown> | undefined;
		if (relBlock?.id !== manifest.release) fail(`${rel}: release id disagrees with the manifest`);
	};

	const eventFiles = allFiles.filter((f) => f.startsWith('events/') && f.endsWith('.json') && f !== 'events/index.json');
	const sourceFiles = allFiles.filter((f) => f.startsWith('sources/') && f.endsWith('.json'));
	const eventIds = new Set(eventFiles.map((f) => f.slice('events/'.length, -'.json'.length)));
	const sourceIds = new Set(sourceFiles.map((f) => f.slice('sources/'.length, -'.json'.length)));

	const basisCounts: Record<string, number> = { documented: 0, reported: 0, inferred: 0, unsubstantiated: 0 };
	const recordLines: string[] = [];
	const eventHashById = new Map<string, string>();

	for (const rel of eventFiles) {
		let doc: Record<string, unknown>;
		try {
			doc = readJson(rel);
		} catch (e) {
			fail(`${rel}: does not parse: ${(e as Error).message}`);
			continue;
		}
		checkWrapper(rel, doc);
		const data = doc.data as Record<string, unknown> | undefined;
		if (!data) {
			fail(`${rel}: no data block`);
			continue;
		}
		const id = String(data.id ?? '');
		if (rel !== `events/${id}.json`) fail(`${rel}: record id "${id}" does not match its file name`);
		if (data.kind !== 'event') fail(`${rel}: kind is ${JSON.stringify(data.kind)}, expected "event"`);
		const claim = data.claim as Record<string, unknown> | undefined;
		const env = data.envelope as Record<string, unknown> | undefined;
		if (!claim || !env) {
			fail(`${rel}: claim or envelope block missing`);
			continue;
		}
		const expectHash = `sha256:${sha256Hex(canonicalJson({ kind: data.kind, id: data.id, claim, envelope: env }))}`;
		if (data.record_hash !== expectHash) fail(`${rel}: record_hash does not recompute`);
		const expectEnvHash = `sha256:${sha256Hex(canonicalJson(env))}`;
		if (data.envelope_hash !== expectEnvHash) fail(`${rel}: envelope_hash does not recompute`);
		eventHashById.set(id, String(data.record_hash));
		recordLines.push(`event/${id} ${data.record_hash}`);

		for (const key of Object.keys(claim)) {
			if (!(EVENT_CLAIM_FIELDS as readonly string[]).includes(key)) fail(`${rel}: claim carries non-allowlisted field "${key}"`);
		}
		const envKeys = Object.keys(env).sort();
		const expectEnvKeys = [...ENVELOPE_FIELDS].sort();
		if (JSON.stringify(envKeys) !== JSON.stringify(expectEnvKeys)) {
			fail(`${rel}: envelope fields are [${envKeys.join(',')}], expected [${expectEnvKeys.join(',')}]`);
		}
		if (!BASES.has(String(env.basis))) fail(`${rel}: basis ${JSON.stringify(env.basis)} is not in the closed enum`);
		else basisCounts[String(env.basis)]++;

		const cited = Array.isArray(env.sources) ? (env.sources as string[]) : [];
		if (cited.length === 0) fail(`${rel}: cites no source`);
		for (const sid of cited) {
			if (!sourceIds.has(sid)) fail(`${rel}: cited source "${sid}" has no sources/${sid}.json in this release`);
		}
		const support = Array.isArray(env.support) ? (env.support as Record<string, unknown>[]) : [];
		if (support.length !== cited.length) fail(`${rel}: support has ${support.length} entries for ${cited.length} cited sources`);
		support.forEach((s, i) => {
			if (s.source !== cited[i]) fail(`${rel}: support[${i}] names ${JSON.stringify(s.source)}, expected "${cited[i]}"`);
			if (!(SUPPORT_STATES as readonly string[]).includes(String(s.state))) fail(`${rel}: support[${i}] state ${JSON.stringify(s.state)} is not a known state`);
			if (s.method !== null) fail(`${rel}: support[${i}] method must be null in an unchecked entry`);
		});
		const disputes = Array.isArray(env.disputes) ? (env.disputes as Record<string, unknown>[]) : [];
		let contested = false;
		for (const d of disputes) {
			if (d.status !== undefined && !DISPUTE_STATUSES.has(String(d.status))) fail(`${rel}: dispute status ${JSON.stringify(d.status)} is invalid`);
			if (d.status === undefined || d.status === 'open') contested = true;
			if (typeof d.source === 'string' && !sourceIds.has(d.source)) fail(`${rel}: dispute source "${d.source}" has no source file`);
		}
		const derived = data.derived as Record<string, unknown> | undefined;
		if (derived?.contested !== contested) fail(`${rel}: derived.contested is ${JSON.stringify(derived?.contested)}, recomputed ${contested}`);
	}

	for (const rel of sourceFiles) {
		let doc: Record<string, unknown>;
		try {
			doc = readJson(rel);
		} catch (e) {
			fail(`${rel}: does not parse: ${(e as Error).message}`);
			continue;
		}
		checkWrapper(rel, doc);
		const data = doc.data as Record<string, unknown> | undefined;
		if (!data) {
			fail(`${rel}: no data block`);
			continue;
		}
		const id = String(data.id ?? '');
		if (rel !== `sources/${id}.json`) fail(`${rel}: source id "${id}" does not match its file name`);
		const expectHash = `sha256:${sha256Hex(canonicalJson({ kind: 'source', id: data.id, source: data.source }))}`;
		if (data.record_hash !== expectHash) fail(`${rel}: record_hash does not recompute`);
		recordLines.push(`source/${id} ${data.record_hash}`);
		const citedBy = data.cited_by as { count?: number; ids?: string[] } | undefined;
		if (!citedBy || citedBy.count !== citedBy.ids?.length) fail(`${rel}: cited_by count disagrees with its ids`);
		for (const ref of citedBy?.ids ?? []) {
			const m = ref.match(/^event\/(.+)$/);
			if (!m || !eventIds.has(m[1])) fail(`${rel}: cited_by names "${ref}", which is not an event in this release`);
		}
	}

	recordLines.sort();
	const recordsRoot = `sha256:${sha256Hex(recordLines.map((l) => `${l}\n`).join(''))}`;
	if (manifest.records_root !== recordsRoot) fail('manifest records_root does not recompute from the record files');

	const counts = (manifest.counts ?? {}) as Record<string, number>;
	if (counts.events !== eventFiles.length) fail(`manifest counts.events is ${counts.events}, tree holds ${eventFiles.length} event files`);
	if (counts.sources !== sourceFiles.length) fail(`manifest counts.sources is ${counts.sources}, tree holds ${sourceFiles.length} source files`);
	const manifestBasis = (manifest.basis_counts ?? {}) as Record<string, number>;
	for (const b of Object.keys(basisCounts)) {
		if (manifestBasis[b] !== basisCounts[b]) fail(`manifest basis_counts.${b} is ${manifestBasis[b]}, recomputed ${basisCounts[b]}`);
	}

	// Index rows pin the same hashes.
	if (exists('events/index.json')) {
		let indexDoc: Record<string, unknown> | undefined;
		try {
			indexDoc = readJson('events/index.json');
		} catch (e) {
			fail(`events/index.json does not parse: ${(e as Error).message}`);
		}
		if (indexDoc) {
			checkWrapper('events/index.json', indexDoc);
			const rows = Array.isArray(indexDoc.data) ? (indexDoc.data as Record<string, unknown>[]) : [];
			if (rows.length !== eventFiles.length) fail(`events/index.json has ${rows.length} rows for ${eventFiles.length} events`);
			for (const row of rows) {
				const id = typeof row.id === 'string' ? row.id : '';
				if (!id || !eventHashById.has(id) || eventHashById.get(id) !== row.record_hash) {
					fail(`events/index.json row "${row.id}" hash disagrees with its record file`);
				}
			}
		}
	} else {
		fail('events/index.json is missing');
	}

	// Bulk files carry the same objects and the same flattening.
	if (exists('bulk/events.jsonl.gz')) {
		const text = gunzipSync(read('bulk/events.jsonl.gz')).toString('utf8');
		const lines = text.split('\n').filter((l) => l.trim() !== '');
		if (lines.length !== eventFiles.length) fail(`bulk/events.jsonl.gz has ${lines.length} lines for ${eventFiles.length} events`);
		let prev = '';
		for (const line of lines) {
			let doc: Record<string, unknown>;
			try {
				doc = JSON.parse(line) as Record<string, unknown>;
			} catch {
				fail('bulk/events.jsonl.gz has a line that does not parse as JSON');
				continue;
			}
			const data = doc.data as Record<string, unknown> | undefined;
			const id = typeof data?.id === 'string' ? data.id : '';
			if (!id) fail('bulk/events.jsonl.gz has a record with no id');
			if (id < prev) fail('bulk/events.jsonl.gz is not sorted by id');
			prev = id;
			if (!id || !eventHashById.has(id) || eventHashById.get(id) !== data?.record_hash) {
				fail(`bulk/events.jsonl.gz record "${data?.id}" hash disagrees with its file`);
			}
		}
	} else fail('bulk/events.jsonl.gz is missing');

	if (exists('bulk/events.csv.gz')) {
		const text = gunzipSync(read('bulk/events.csv.gz')).toString('utf8');
		const rows = parseCsv(text);
		if (rows.length === 0 || rows[0].join(',') !== EVENT_CSV_COLUMNS.join(',')) fail('bulk/events.csv.gz header does not match the declared columns');
		if (rows.length - 1 !== eventFiles.length) fail(`bulk/events.csv.gz has ${rows.length - 1} data rows for ${eventFiles.length} events`);
		for (const row of rows.slice(1)) {
			const id = row[1] ?? '';
			if (row.length !== EVENT_CSV_COLUMNS.length) {
				fail(`bulk/events.csv.gz row "${id}" has ${row.length} cells, expected ${EVENT_CSV_COLUMNS.length}`);
				continue;
			}
			if (!id || !eventHashById.has(id) || row[2] !== eventHashById.get(id)) fail(`bulk/events.csv.gz row "${id}" record_hash disagrees with its file`);
			if (!BASES.has(row[EVENT_CSV_COLUMNS.indexOf('basis')])) fail(`bulk/events.csv.gz row "${id}" carries no valid basis`);
		}
	} else fail('bulk/events.csv.gz is missing');

	if (manifest.corrections === null) {
		if (exists('corrections.jsonl')) fail('corrections.jsonl is in the tree but the manifest corrections block is null');
	} else if (!isObject(manifest.corrections)) {
		fail(`manifest corrections block is ${JSON.stringify(manifest.corrections)}, expected null or an object`);
	} else if (isObject(manifest.corrections)) {
		if (!exists('corrections.jsonl')) fail('manifest corrections block present but corrections.jsonl is missing');
		else {
			const c = manifest.corrections as Record<string, unknown>;
			const bytes = read('corrections.jsonl');
			if (`sha256:${sha256Hex(bytes)}` !== c.sha256) fail('corrections.jsonl sha256 disagrees with the manifest');
			const lines = bytes.toString('utf8').split('\n').filter((l) => l.trim() !== '').length;
			if (lines !== c.lines) fail(`corrections.jsonl has ${lines} lines, manifest says ${c.lines}`);
		}
	}

	// No local path belongs in a published tree. The pattern matches a home
	// path at the start of a token, the same rule the tree hygiene test uses,
	// so a URL path segment like /home/ inside a link is not a finding.
	const homePath = /(^|[\s'"`=(\[,;])\/(home|Users)\/[A-Za-z][\w.-]*\//m;
	const home = process.env.HOME;
	for (const rel of allFiles) {
		let text: string;
		if (rel.endsWith('.gz')) {
			try {
				text = gunzipSync(read(rel)).toString('utf8');
			} catch {
				fail(`${rel}: does not gunzip`);
				continue;
			}
		} else {
			text = read(rel).toString('utf8');
		}
		if (homePath.test(text)) fail(`${rel}: contains a home-directory path`);
		if (home && text.includes(home)) fail(`${rel}: contains the local home path`);
	}

	return { errors, events: eventFiles.length, sources: sourceFiles.length };
}

function isObject(v: unknown): boolean {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function main(argv: string[]): void {
	const dir = argv[0];
	if (!dir) {
		console.error('release-verify: usage: tsx scripts/release-verify.ts <release-tree-dir>');
		process.exit(2);
	}
	const result = verifyTree(dir);
	if (result.errors.length) {
		console.error(`release-verify: FAIL (${result.errors.length} problem${result.errors.length === 1 ? '' : 's'})`);
		for (const e of result.errors.slice(0, 40)) console.error(`  - ${e}`);
		if (result.errors.length > 40) console.error(`  - ... and ${result.errors.length - 40} more`);
		process.exit(1);
	}
	console.log(`release-verify: PASS (${result.events} events, ${result.sources} sources, hashes and checksums recompute)`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	main(process.argv.slice(2));
}
