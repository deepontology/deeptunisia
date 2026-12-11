/**
 * Recomputes every promise a release tree makes, from the tree alone: record
 * and envelope hashes, the records root, SHA256SUMS, the manifest file list,
 * source resolution and cited_by sets, the index and bulk files, changes
 * against the previous release, and the basis on every claim record and CSV
 * row. No network, no dataset, no engine import for the hashing itself (the
 * canonical sort below is a second implementation on purpose). Exit 0 only
 * when the tree verifies clean.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
	API_SCHEMA,
	ENVELOPE_FIELDS,
	ENVELOPE_OPTIONAL_FIELDS,
	EVENT_CLAIM_OUTPUT_FIELDS,
	EVENT_CSV_COLUMNS,
	SEGMENT_BY_KIND,
	SPEC_BY_SEGMENT,
	STANDARD_ENVELOPE_CSV_COLUMNS,
	SUPPORT_STATES
} from './release-tree.ts';

const BASES = new Set(['documented', 'reported', 'inferred', 'unsubstantiated']);
const DISPUTE_STATUSES = new Set(['open', 'adopted', 'rejected']);
const ENVELOPE_FIELD_SET = new Set<string>(ENVELOPE_FIELDS);
const DERIVED_KEYS = new Set(['interval', 'restsOnOrigins', 'encyclopediaOnly', 'origins']);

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

function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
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
		const ch = text[i] as string;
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
	counts: Record<string, number>;
}

export function verifyTree(dir: string): Parsed {
	const errors: string[] = [];
	const fail = (m: string) => errors.push(m);
	const root = resolve(dir);
	if (!existsSync(root) || !statSync(root).isDirectory()) return { errors: [`tree not found: ${dir}`], counts: {} };

	const allFiles: string[] = [];
	walk(root, root, allFiles);
	allFiles.sort();
	const read = (rel: string): Buffer => readFileSync(join(root, rel));
	const exists = (rel: string): boolean => allFiles.includes(rel);
	const readJson = (rel: string): Record<string, unknown> => JSON.parse(read(rel).toString('utf8')) as Record<string, unknown>;

	if (!exists('manifest.json')) fail('manifest.json is missing');
	if (!exists('SHA256SUMS')) fail('SHA256SUMS is missing');
	if (errors.length) return { errors, counts: {} };

	let manifest: Record<string, unknown>;
	try {
		manifest = readJson('manifest.json');
	} catch (e) {
		fail(`manifest.json does not parse: ${(e as Error).message}`);
		return { errors, counts: {} };
	}
	if (manifest.schema !== API_SCHEMA) fail(`manifest schema is ${JSON.stringify(manifest.schema)}, expected ${API_SCHEMA}`);
	const datasetHash = typeof manifest.dataset_hash === 'string' ? manifest.dataset_hash : '';
	if (!/^sha256:[0-9a-f]{64}$/.test(datasetHash)) fail('manifest dataset_hash is not a sha256: value');

	// SHA256SUMS covers every file except itself; manifest.files covers every
	// file except manifest.json and SHA256SUMS (a file cannot list its own hash).
	const listedSums = new Map<string, string>();
	for (const line of read('SHA256SUMS').toString('utf8').split('\n').filter((l) => l.trim() !== '')) {
		const m = line.match(/^([0-9a-f]{64})  (.+)$/);
		if (!m) fail(`SHA256SUMS line is malformed: ${line.slice(0, 80)}`);
		else listedSums.set(m[2] as string, m[1] as string);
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

	if (!Array.isArray(manifest.files)) fail('manifest files list is missing or not an array');
	const manifestEntries = Array.isArray(manifest.files) ? manifest.files : [];
	const manifestFileList: { path: string; bytes: number; sha256: string }[] = [];
	manifestEntries.forEach((entry, i) => {
		if (!isObject(entry) || typeof entry.path !== 'string' || typeof entry.bytes !== 'number' || typeof entry.sha256 !== 'string') {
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
		const lic = isObject(doc.license) ? doc.license : undefined;
		if (!lic || lic.id !== 'CC-BY-4.0') fail(`${rel}: licence block missing or not CC-BY-4.0`);
		const relBlock = isObject(doc.release) ? doc.release : undefined;
		if (relBlock?.id !== manifest.release) fail(`${rel}: release id disagrees with the manifest`);
	};

	const segments = Array.isArray(manifest.kinds)
		? manifest.kinds.filter((k): k is string => typeof k === 'string')
		: [];
	if (segments.length === 0) fail('manifest kinds list is missing or empty');

	const sourceFiles = allFiles.filter((f) => f.startsWith('sources/') && f.endsWith('.json'));
	const sourceIds = new Set(sourceFiles.map((f) => f.slice('sources/'.length, -'.json'.length)));

	const counts: Record<string, number> = {};
	const basisCounts: Record<string, number> = { documented: 0, reported: 0, inferred: 0, unsubstantiated: 0 };
	const recordLines: string[] = [];
	const hashByKindId = new Map<string, string>();
	const expectedCitedBy = new Map<string, string[]>();
	const noteExpected = (sid: string, ref: string) => {
		expectedCitedBy.set(sid, [...(expectedCitedBy.get(sid) ?? []), ref]);
	};

	for (const segment of segments) {
		const spec = SPEC_BY_SEGMENT.get(segment);
		if (!spec) {
			fail(`manifest kinds names unknown segment "${segment}"`);
			continue;
		}
		const recordFiles = allFiles.filter(
			(f) => f.startsWith(`${segment}/`) && f.endsWith('.json') && f !== `${segment}/index.json`
		);
		counts[segment] = recordFiles.length;
		const hashById = new Map<string, string>();
		const presentClaimKeys = new Set<string>();

		for (const rel of recordFiles) {
			let doc: Record<string, unknown>;
			try {
				doc = readJson(rel);
			} catch (e) {
				fail(`${rel}: does not parse: ${(e as Error).message}`);
				continue;
			}
			checkWrapper(rel, doc);
			const data = isObject(doc.data) ? doc.data : undefined;
			if (!data) {
				fail(`${rel}: no data block`);
				continue;
			}
			const id = typeof data.id === 'string' ? data.id : '';
			if (rel !== `${segment}/${id}.json`) fail(`${rel}: record id "${id}" does not match its file name`);
			if (data.kind !== spec.kind) fail(`${rel}: kind is ${JSON.stringify(data.kind)}, expected "${spec.kind}"`);
			const claim = isObject(data.claim) ? data.claim : undefined;
			if (!claim) {
				fail(`${rel}: claim block missing`);
				continue;
			}
			const envelopeRaw = data.envelope === undefined ? null : data.envelope;
			const expectHash = `sha256:${sha256Hex(canonicalJson({ kind: data.kind, id: data.id, claim, envelope: envelopeRaw }))}`;
			if (data.record_hash !== expectHash) fail(`${rel}: record_hash does not recompute`);
			hashById.set(id, String(data.record_hash));
			hashByKindId.set(`${spec.kind}/${id}`, String(data.record_hash));
			recordLines.push(`${spec.kind}/${id} ${data.record_hash}`);

			const allowedClaimKeys = new Set<string>(
				spec.kind === 'event' ? EVENT_CLAIM_OUTPUT_FIELDS : spec.claimFields
			);
			for (const key of Object.keys(claim)) {
				presentClaimKeys.add(key);
				const isEnvelopeName =
					ENVELOPE_FIELD_SET.has(key) || (ENVELOPE_OPTIONAL_FIELDS as readonly string[]).includes(key);
				const envelopeMismatch = envelopeRaw !== null && envelopeRaw !== undefined && isEnvelopeName;
				if (key === 'id' || envelopeMismatch || DERIVED_KEYS.has(key) || /_(?:fr|ar)_by$/.test(key)) {
					fail(`${rel}: claim carries non-claim field "${key}"`);
				} else if (!allowedClaimKeys.has(key)) {
					fail(`${rel}: claim carries field "${key}" outside the ${spec.segment} allowlist`);
				}
			}

			if (envelopeRaw !== null && envelopeRaw !== undefined) {
				if (!isObject(envelopeRaw)) {
					fail(`${rel}: envelope is not an object`);
					continue;
				}
				const env = envelopeRaw;
				const expectEnvHash = `sha256:${sha256Hex(canonicalJson(env))}`;
				if (data.envelope_hash !== expectEnvHash) fail(`${rel}: envelope_hash does not recompute`);
				const envKeys = Object.keys(env);
				const allowedEnvKeys = new Set<string>([...ENVELOPE_FIELDS, ...ENVELOPE_OPTIONAL_FIELDS]);
				for (const required of ENVELOPE_FIELDS) {
					if (!(required in env)) fail(`${rel}: envelope is missing field "${required}"`);
				}
				for (const key of envKeys) {
					if (!allowedEnvKeys.has(key)) fail(`${rel}: envelope carries non-allowlisted field "${key}"`);
				}
				if (!BASES.has(String(env.basis))) fail(`${rel}: basis ${JSON.stringify(env.basis)} is not in the closed enum`);
				else basisCounts[String(env.basis)] = (basisCounts[String(env.basis)] ?? 0) + 1;

				const cited = Array.isArray(env.sources) ? (env.sources as string[]) : [];
				if (cited.length === 0 && env.source_exception === null) fail(`${rel}: cites no source`);
				for (const sid of cited) {
					if (!sourceIds.has(sid)) fail(`${rel}: cited source "${sid}" has no sources/${sid}.json in this release`);
					noteExpected(sid, `${spec.kind}/${id}`);
				}
				const support = Array.isArray(env.support) ? (env.support as Record<string, unknown>[]) : [];
				if (support.length !== cited.length) fail(`${rel}: support has ${support.length} entries for ${cited.length} cited sources`);
				support.forEach((s, i) => {
					if (s.source !== cited[i]) fail(`${rel}: support[${i}] names ${JSON.stringify(s.source)}, expected "${cited[i]}"`);
					if (!(SUPPORT_STATES as readonly string[]).includes(String(s.state))) fail(`${rel}: support[${i}] state ${JSON.stringify(s.state)} is not a known state`);
					if (s.state === 'unchecked' && (s.method !== null || s.actor !== null || s.checked_at !== null)) {
						fail(`${rel}: support[${i}] unchecked entry must carry null method, actor and checked_at`);
					}
				});
				const disputes = Array.isArray(env.disputes) ? (env.disputes as Record<string, unknown>[]) : [];
				let contested = false;
				for (const d of disputes) {
					if (!isObject(d)) continue;
					if (d.status !== undefined && !DISPUTE_STATUSES.has(String(d.status))) fail(`${rel}: dispute status ${JSON.stringify(d.status)} is invalid`);
					if (d.status === undefined || d.status === 'open') contested = true;
					if (typeof d.source === 'string' && !sourceIds.has(d.source)) fail(`${rel}: dispute source "${d.source}" has no source file`);
				}
				const derived = isObject(data.derived) ? data.derived : undefined;
				if (derived?.contested !== contested) fail(`${rel}: derived.contested is ${JSON.stringify(derived?.contested)}, recomputed ${contested}`);
			} else {
				if (data.envelope_hash !== null && data.envelope_hash !== undefined) fail(`${rel}: envelope_hash present but envelope is null`);
				for (const sid of (Array.isArray(claim.sources) ? (claim.sources as unknown[]) : [])) {
					if (typeof sid !== 'string') continue;
					if (!sourceIds.has(sid)) fail(`${rel}: cited source "${sid}" has no sources/${sid}.json in this release`);
					noteExpected(sid, `${spec.kind}/${id}`);
				}
			}
		}

		// Index rows pin the same hashes.
		const indexRel = `${segment}/index.json`;
		if (exists(indexRel)) {
			let indexDoc: Record<string, unknown> | undefined;
			try {
				indexDoc = readJson(indexRel);
			} catch (e) {
				fail(`${indexRel} does not parse: ${(e as Error).message}`);
			}
			if (indexDoc) {
				checkWrapper(indexRel, indexDoc);
				const rows = Array.isArray(indexDoc.data) ? (indexDoc.data as Record<string, unknown>[]) : [];
				if (rows.length !== recordFiles.length) fail(`${indexRel} has ${rows.length} rows for ${recordFiles.length} records`);
				for (const row of rows) {
					const rowId = typeof row.id === 'string' ? row.id : '';
					if (!rowId || !hashById.has(rowId) || hashById.get(rowId) !== row.record_hash) {
						fail(`${indexRel} row "${row.id}" hash disagrees with its record file`);
					}
				}
			}
		} else {
			fail(`${indexRel} is missing`);
		}

		// Bulk files carry the same objects and the same hashes.
		const jsonlRel = `bulk/${segment}.jsonl.gz`;
		if (exists(jsonlRel)) {
			let text: string | undefined;
			try {
				text = gunzipSync(read(jsonlRel)).toString('utf8');
			} catch {
				fail(`${jsonlRel} does not gunzip`);
			}
			if (text !== undefined) {
				const lines = text.split('\n').filter((l) => l.trim() !== '');
				if (lines.length !== recordFiles.length) fail(`${jsonlRel} has ${lines.length} lines for ${recordFiles.length} records`);
				let prev = '';
				for (const line of lines) {
					let doc: Record<string, unknown>;
					try {
						doc = JSON.parse(line) as Record<string, unknown>;
					} catch {
						fail(`${jsonlRel} has a line that does not parse as JSON`);
						continue;
					}
					const data = isObject(doc.data) ? doc.data : undefined;
					const rowId = typeof data?.id === 'string' ? data.id : '';
					if (!rowId) fail(`${jsonlRel} has a record with no id`);
					if (rowId < prev) fail(`${jsonlRel} is not sorted by id`);
					prev = rowId;
					if (!rowId || !hashById.has(rowId) || hashById.get(rowId) !== data?.record_hash) {
						fail(`${jsonlRel} record "${data?.id}" hash disagrees with its file`);
					}
				}
			}
		} else {
			fail(`${jsonlRel} is missing`);
		}

		const csvRel = `bulk/${segment}.csv.gz`;
		if (exists(csvRel)) {
			let text: string | undefined;
			try {
				text = gunzipSync(read(csvRel)).toString('utf8');
			} catch {
				fail(`${csvRel} does not gunzip`);
			}
			if (text !== undefined) {
				const rows = parseCsv(text);
				const header = rows[0] ?? [];
				const expectedColumns =
					spec.kind === 'event'
						? [...EVENT_CSV_COLUMNS]
						: [
								'kind',
								'id',
								'record_hash',
								...spec.claimFields.filter((f) => presentClaimKeys.has(f)),
								...(spec.mode === 'claim' ? STANDARD_ENVELOPE_CSV_COLUMNS : []),
								'url'
							];
				if (header.join(',') !== expectedColumns.join(',')) {
					fail(`${csvRel} header does not match the declared columns for ${segment}`);
				}
				if (rows.length - 1 !== recordFiles.length) fail(`${csvRel} has ${rows.length - 1} data rows for ${recordFiles.length} records`);
				const basisCol = header.indexOf('basis');
				for (const row of rows.slice(1)) {
					const rowId = row[1] ?? '';
					if (row.length !== header.length) {
						fail(`${csvRel} row "${rowId}" has ${row.length} cells, expected ${header.length}`);
						continue;
					}
					if (!rowId || !hashById.has(rowId) || row[2] !== hashById.get(rowId)) {
						fail(`${csvRel} row "${rowId}" record_hash disagrees with its file`);
					}
					if (spec.mode === 'claim' && basisCol >= 0 && !BASES.has(row[basisCol] as string)) fail(`${csvRel} row "${rowId}" carries no valid basis`);
				}
			}
		} else {
			fail(`${csvRel} is missing`);
		}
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
		const data = isObject(doc.data) ? doc.data : undefined;
		if (!data) {
			fail(`${rel}: no data block`);
			continue;
		}
		const id = typeof data.id === 'string' ? data.id : '';
		if (rel !== `sources/${id}.json`) fail(`${rel}: source id "${id}" does not match its file name`);
		const expectHash = `sha256:${sha256Hex(canonicalJson({ kind: 'source', id: data.id, source: data.source }))}`;
		if (data.record_hash !== expectHash) fail(`${rel}: record_hash does not recompute`);
		hashByKindId.set(`source/${id}`, String(data.record_hash));
		recordLines.push(`source/${id} ${data.record_hash}`);
		const citedBy = isObject(data.cited_by) ? data.cited_by : undefined;
		const citedIds = Array.isArray(citedBy?.ids) ? (citedBy.ids as string[]) : [];
		if (!citedBy || citedBy.count !== citedIds.length) fail(`${rel}: cited_by count disagrees with its ids`);
		const expected = [...(expectedCitedBy.get(id) ?? [])].sort();
		if (JSON.stringify([...citedIds].sort()) !== JSON.stringify(expected)) {
			fail(`${rel}: cited_by does not recompute from the shipped records`);
		}
		for (const ref of citedIds) {
			const slash = ref.indexOf('/');
			const refKind = slash > 0 ? ref.slice(0, slash) : '';
			const refId = slash > 0 ? ref.slice(slash + 1) : '';
			const segment = SEGMENT_BY_KIND.get(refKind);
			if (!segment || !exists(`${segment}/${refId}.json`)) fail(`${rel}: cited_by names "${ref}", which is not in this release`);
		}
	}
	counts.sources = sourceFiles.length;

	recordLines.sort();
	const recordsRoot = `sha256:${sha256Hex(recordLines.map((l) => `${l}\n`).join(''))}`;
	if (manifest.records_root !== recordsRoot) fail('manifest records_root does not recompute from the record files');

	const manifestCounts = isObject(manifest.counts) ? manifest.counts : {};
	for (const [segment, n] of Object.entries(counts)) {
		if (manifestCounts[segment] !== n) fail(`manifest counts.${segment} is ${manifestCounts[segment]}, tree holds ${n}`);
	}
	const manifestBasis = isObject(manifest.basis_counts) ? manifest.basis_counts : {};
	for (const b of Object.keys(basisCounts)) {
		if (manifestBasis[b] !== basisCounts[b]) fail(`manifest basis_counts.${b} is ${manifestBasis[b]}, recomputed ${basisCounts[b]}`);
	}

	// Changes against the previous release agree with this tree's hashes.
	if (exists('changes.jsonl')) {
		for (const line of read('changes.jsonl').toString('utf8').split('\n').filter((l) => l.trim() !== '')) {
			let entry: Record<string, unknown>;
			try {
				entry = JSON.parse(line) as Record<string, unknown>;
			} catch {
				fail('changes.jsonl has a line that does not parse as JSON');
				continue;
			}
			const entryId = typeof entry.id === 'string' ? entry.id : '';
			if (entry.change === 'removed') {
				if (hashByKindId.has(entryId)) fail(`changes.jsonl marks "${entryId}" removed but it is in this tree`);
			} else if (entry.change === 'added' || entry.change === 'changed') {
				if (entry.new_record_hash !== hashByKindId.get(entryId)) {
					fail(`changes.jsonl ${entry.change} "${entryId}" new_record_hash disagrees with this tree`);
				}
			} else {
				fail(`changes.jsonl entry "${entryId}" has unknown change ${JSON.stringify(entry.change)}`);
			}
		}
	}

	// The bulk dataset copy, when shipped, is the dataset the manifest names.
	if (exists('bulk/dataset.json.gz')) {
		try {
			const inner = JSON.parse(gunzipSync(read('bulk/dataset.json.gz')).toString('utf8')) as Record<string, unknown>;
			const innerMeta = isObject(inner.meta) ? inner.meta : undefined;
			const innerHash = typeof innerMeta?.datasetHash === 'string' ? innerMeta.datasetHash : '';
			if (innerHash && `sha256:${innerHash}` !== datasetHash && innerHash !== datasetHash) {
				fail('bulk/dataset.json.gz datasetHash disagrees with the manifest');
			}
		} catch {
			fail('bulk/dataset.json.gz does not gunzip to JSON');
		}
	}

	if (manifest.corrections === null) {
		if (exists('corrections.jsonl')) fail('corrections.jsonl is in the tree but the manifest corrections block is null');
	} else if (manifest.corrections === undefined) {
		fail('manifest corrections block is missing');
	} else if (!isObject(manifest.corrections)) {
		fail(`manifest corrections block is ${JSON.stringify(manifest.corrections)}, expected null or an object`);
	} else {
		if (!exists('corrections.jsonl')) fail('manifest corrections block present but corrections.jsonl is missing');
		else {
			const c = manifest.corrections;
			const bytes = read('corrections.jsonl');
			if (`sha256:${sha256Hex(bytes)}` !== c.sha256) fail('corrections.jsonl sha256 disagrees with the manifest');
			const lines = bytes.toString('utf8').split(/\r?\n/).filter((l) => l.trim() !== '').length;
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

	return { errors, counts };
}

function main(argv: string[]): void {
	const dir = argv[0];
	if (!dir) {
		console.error('release-verify: usage: tsx scripts/release-verify.ts <release-tree-dir>');
		process.exit(2);
	}
	const result = verifyTree(dir);
	const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
	if (result.errors.length) {
		console.error(`release-verify: FAIL (${result.errors.length} problem${result.errors.length === 1 ? '' : 's'})`);
		for (const e of result.errors.slice(0, 40)) console.error(`  - ${e}`);
		if (result.errors.length > 40) console.error(`  - ... and ${result.errors.length - 40} more`);
		process.exit(1);
	}
	console.log(`release-verify: PASS (${total} records, hashes and checksums recompute)`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	main(process.argv.slice(2));
}
