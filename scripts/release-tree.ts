/**
 * Builds one immutable public data release tree (file tier) by publishing
 * the generated dataset through the engine (`engine.publish`).
 *
 * This file is the DeepTunisia-side configuration for the engine publisher,
 * not a second implementation. What stays dt-side, deliberately:
 * - the collection map below (dataset plural keys to engine kinds, with the
 *   dataset-computed fields stripped per kind before projection),
 * - the licence pin (CC BY 4.0 with the DeepTunisia attribution line),
 * - the planned host (`https://data.deeptunisia.org`) and site page host,
 * - changelog/licence file locations and the previous-tree CLI resolution.
 * Everything else (projection, hashes, allowlist, graph, changes, pointers,
 * bulk files, manifest, checksums) is engine code and verifies through the
 * engine's own verifier (`npm run release:verify`).
 *
 * Known shape differences from the pre-dedupe local builder, all deliberate:
 * events publish flat authored fields (`title_en`, `summary_fr`) instead of
 * the local nested `title {en, fr, ar}` objects, so event record hashes
 * change while record content stays identical (the test suite proves
 * content equivalence by re-nesting); envelope prose translations
 * (`reasoning_fr` and siblings) travel in claim fields instead of optional
 * envelope fields; only cited sources ship (the engine publisher ships the
 * sources shipped records cite, not the whole register); the wrapper
 * deployment name is the jurisdiction name the deployment object carries.
 * Hosting is still a separate owner step: the tree is built and verified
 * locally under `release/` (gitignored) until the bucket and domain exist.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engine } from './engine.ts';
import { previousHashesFromTree } from 'deepepisteme/publish';
import { readExceptionRegister } from 'deepepisteme/ops';

export const DATA_HOST = 'https://data.deeptunisia.org';
const SITE_HOST = 'https://deeptunisia.org';

interface DtKind {
	segment: string;
	kind: string;
	datasetKey: string;
	/** Dataset-computed fields stripped before projection (per kind, so claim fields of other kinds survive). */
	derivedFields: readonly string[];
	/**
	 * Generic kinds (no envelope) are listed for the map but excluded from
	 * the default build: the published engine verifier flags envelope-named
	 * fields (`sources`, `confidence`, ...) in generic claims even though
	 * the builder emits them faithfully. One-line engine fix (only flag
	 * envelope names when the envelope is non-null) belongs in a 2.1.1;
	 * until then these kinds stay out of the engine tree rather than ship
	 * a tree its own verifier rejects.
	 */
	generic?: boolean;
}

const DT_KINDS: readonly DtKind[] = [
	{ segment: 'institutions', kind: 'institution', datasetKey: 'institutions', derivedFields: ['timeline', 'group'] },
	{
		segment: 'people',
		kind: 'person',
		datasetKey: 'people',
		derivedFields: [
			'timeline', 'group', 'trajectoryDerived', 'birthResolved', 'deathResolved', 'positionIds',
			'institutionsTouched', 'layerCount', 'seniorYears', 'erasSpanned', 'peakAuthority'
		]
	},
	{
		segment: 'positions',
		kind: 'position',
		datasetKey: 'positions',
		derivedFields: [
			'datesInferred', 'years', 'roleTitle', 'roleTitleFr', 'roleTitleAr', 'institution',
			'authority', 'layer', 'row', 'predecessorDerived', 'successorDerived'
		]
	},
	{ segment: 'relationships', kind: 'relationship', datasetKey: 'relationships', derivedFields: ['direction'] },
	{ segment: 'events', kind: 'event', datasetKey: 'events', derivedFields: [] },
	{ segment: 'agreements', kind: 'agreement', datasetKey: 'agreements', derivedFields: [] },
	{ segment: 'world-claims', kind: 'world-claim', datasetKey: 'worldClaims', derivedFields: [] },
	{ segment: 'companies', kind: 'company', datasetKey: 'companies', derivedFields: [] },
	{ segment: 'contracts', kind: 'contract', datasetKey: 'contracts', derivedFields: [] },
	{ segment: 'licences', kind: 'licence', datasetKey: 'licences', derivedFields: [] },
	{ segment: 'vacancies', kind: 'vacancy', datasetKey: 'vacancies', derivedFields: [] },
	{ segment: 'declarations', kind: 'declaration', datasetKey: 'declarations', derivedFields: [] },
	{ segment: 'education', kind: 'education', datasetKey: 'education', derivedFields: [] },
	{ segment: 'regions', kind: 'region', datasetKey: 'regions', derivedFields: ['createdEarliest', 'createdLatest'] },
	{ segment: 'places', kind: 'place', datasetKey: 'places', derivedFields: [] },
	{ segment: 'eras', kind: 'era', datasetKey: 'eras', derivedFields: [], generic: true },
	{ segment: 'roles', kind: 'role', datasetKey: 'roles', derivedFields: [], generic: true },
	{ segment: 'questions', kind: 'question', datasetKey: 'questions', derivedFields: [], generic: true },
	{ segment: 'hypotheses', kind: 'hypothesis', datasetKey: 'hypotheses', derivedFields: [], generic: true }
];

const SPEC_BY_SEGMENT = new Map(DT_KINDS.map((s) => [s.segment, s]));

function sha256Hex(data: string | Buffer): string {
	return createHash('sha256').update(data).digest('hex');
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Convert the generated dt dataset (plural collections, derived fields attached) to the engine dataset shape. */
export function convertDataset(
	dataset: Record<string, unknown>,
	segments?: readonly string[]
): { engineDataset: Record<string, unknown>; kinds: string[] } {
	for (const segment of segments ?? []) {
		const spec = SPEC_BY_SEGMENT.get(segment);
		if (!spec) {
			throw new Error(
				`release-tree: unknown kind segment "${segment}"; known segments: ${DT_KINDS.map((s) => s.segment).join(', ')}`
			);
		}
		if (spec.generic) {
			throw new Error(
				`release-tree: kind segment "${segment}" is generic (no envelope) and the published engine verifier rejects envelope-named fields in generic claims; excluded until the engine fix ships (see DT_KINDS)`
			);
		}
	}
	const wanted = segments
		? DT_KINDS.filter((s) => segments.includes(s.segment))
		: DT_KINDS.filter((s) => !s.generic);
	const engineDataset: Record<string, unknown> = {
		meta: isRecord(dataset.meta) ? dataset.meta : {},
		source: Array.isArray(dataset.sources) ? dataset.sources : []
	};
	const kinds: string[] = [];
	for (const spec of wanted) {
		const rows = Array.isArray(dataset[spec.datasetKey]) ? (dataset[spec.datasetKey] as Record<string, unknown>[]) : [];
		if (segments === undefined && rows.length === 0) continue;
		const strip = new Set(spec.derivedFields);
		engineDataset[spec.kind] = rows.map((row) => {
			const copy: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(row)) {
				if (!strip.has(k)) copy[k] = v;
			}
			return copy;
		});
		kinds.push(spec.kind);
	}
	return { engineDataset, kinds };
}

export interface DtBuildOptions {
	release: string;
	commit?: string | null;
	segments?: readonly string[];
	baseUrl?: string;
	previous?: string | null;
	previousHashes?: ReadonlyMap<string, string>;
	lockHash?: string | null;
	engineVersion?: string | null;
	corrections?: Buffer | string | null;
	datasetBytes?: Buffer | string | null;
}

/** Build the dt release tree in memory through the engine publisher. */
export function buildReleaseTreeForDt(
	dataset: Record<string, unknown>,
	opts: DtBuildOptions
): Map<string, Buffer> {
	const { engineDataset, kinds } = convertDataset(dataset, opts.segments);
	return engine.publish.buildReleaseTree(engineDataset, {
		release: opts.release,
		kinds,
		commit: opts.commit ?? null,
		previous: opts.previous ?? null,
		...(opts.previousHashes !== undefined ? { previousHashes: opts.previousHashes } : {}),
		baseUrl: opts.baseUrl ?? DATA_HOST,
		pageBaseUrl: SITE_HOST,
		deploymentId: 'deeptunisia',
		jurisdiction: 'Tunisia',
		license: {
			id: 'CC-BY-4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			attribution: `DeepTunisia (deeptunisia.org), dataset release ${opts.release}, CC BY 4.0`
		},
		authorName: 'DeepTunisia',
		affiliation: 'DeepOntology Collective',
		lockHash: opts.lockHash ?? null,
		engineVersion: opts.engineVersion ?? null,
		engineCommit: null,
		...(opts.corrections ? { corrections: opts.corrections } : {}),
		...(opts.datasetBytes ? { datasetBytes: opts.datasetBytes } : {})
	});
}

/** Release-id ordering: YYYY.MM[.N] compared numerically, so 2026.12.10 sorts after 2026.12.2. */
export function compareReleaseIds(a: string, b: string): number {
	const parts = (s: string): number[] => s.split('.').map((p) => Number.parseInt(p, 10) || 0);
	const pa = parts(a);
	const pb = parts(b);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

function argValue(argv: string[], name: string): string | undefined {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

function readOptionalText(path: string): string | null {
	return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function main(argv: string[]): void {
	const here = dirname(fileURLToPath(import.meta.url));
	const root = join(here, '..');

	const datasetPath = argValue(argv, '--dataset') ?? join(root, 'static', 'dataset.json');
	if (!existsSync(datasetPath)) {
		throw new Error(`release-tree: dataset not found at ${datasetPath}; run \`npm run data\` first`);
	}
	const datasetBytes = readFileSync(datasetPath);
	const dataset = JSON.parse(datasetBytes.toString('utf8')) as Record<string, unknown>;

	const now = new Date();
	const release =
		argValue(argv, '--release') ?? `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
	const kindsArg = argValue(argv, '--kinds');
	const segments = kindsArg ? kindsArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
	const baseUrl = argValue(argv, '--base-url') ?? DATA_HOST;
	const outDir = argValue(argv, '--out') ? resolve(root, argValue(argv, '--out') as string) : join(root, 'release', 'v1', release);

	let commit: string | null = null;
	try {
		commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		}).trim();
	} catch {
		commit = null;
	}
	const lockPath = join(root, 'package-lock.json');
	const lockHash = existsSync(lockPath) ? `sha256:${sha256Hex(readFileSync(lockPath))}` : null;
	let engineVersion: string | null = null;
	try {
		const pkg = JSON.parse(
			readFileSync(join(root, 'node_modules', 'deepepisteme', 'package.json'), 'utf8')
		) as { version?: string };
		engineVersion = pkg.version ?? null;
	} catch {
		engineVersion = null;
	}
	const registerPath = join(root, 'ledger', 'corrections.jsonl');
	const corrections = existsSync(registerPath) ? readFileSync(registerPath) : null;
	const exceptions = readExceptionRegister(root);

	let previousHashes: Map<string, string> | undefined;
	let previousRelease: string | null = null;
	const previousTreeArg = argValue(argv, '--previous-tree');
	if (previousTreeArg) {
		const prev = previousHashesFromTree(resolve(root, previousTreeArg));
		previousHashes = prev.hashes;
		previousRelease = prev.release;
	} else if (!argv.includes('--no-previous')) {
		const v1Dir = dirname(outDir);
		if (existsSync(v1Dir) && resolve(v1Dir).split('/').pop() === 'v1') {
			const self = outDir.split('/').pop();
			const candidates = readdirSync(v1Dir, { withFileTypes: true })
				.filter(
					(e) =>
						e.isDirectory() &&
						e.name !== self &&
						e.name < String(self) &&
						existsSync(join(v1Dir, e.name, 'manifest.json'))
				)
				.map((e) => e.name)
				.sort(compareReleaseIds);
			const newest = candidates[candidates.length - 1];
			if (newest) {
				const prev = previousHashesFromTree(join(v1Dir, newest));
				previousHashes = prev.hashes;
				previousRelease = prev.release;
			}
		}
	}

	const { engineDataset, kinds } = convertDataset(dataset, segments);
	const result = engine.publish.writeReleaseTree(engineDataset, {
		release,
		kinds,
		outDir,
		force: argv.includes('--force'),
		commit,
		previous: previousRelease,
		...(previousHashes !== undefined ? { previousHashes } : {}),
		baseUrl,
		pageBaseUrl: SITE_HOST,
		deploymentId: 'deeptunisia',
		jurisdiction: 'Tunisia',
		license: {
			id: 'CC-BY-4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			attribution: `DeepTunisia (deeptunisia.org), dataset release ${release}, CC BY 4.0`
		},
		authorName: 'DeepTunisia',
		affiliation: 'DeepOntology Collective',
		lockHash,
		engineVersion,
		engineCommit: null,
		datasetBytes,
		...(exceptions !== undefined ? { exceptions } : {}),
		...(corrections !== null ? { corrections } : {}),
		changelog: readOptionalText(join(root, 'docs', 'api-changelog.md')),
		codeLicense: readOptionalText(join(root, 'LICENSE')),
		dataLicense: readOptionalText(join(root, 'data', 'LICENSE'))
	});
	const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
	console.log(
		`release-tree: release ${release} written to ${outDir} (${kinds.length} kinds, ${total} records, ${result.files.length} files)`
	);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	try {
		main(process.argv.slice(2));
	} catch (e) {
		console.error(e instanceof Error ? e.message : e);
		process.exit(1);
	}
}
