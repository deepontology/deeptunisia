/**
 * The DeepTunisia release wrapper over the engine publisher, checked for
 * equivalence with the pre-dedupe local builder on the real dataset:
 * - the full tree builds through `engine.publish` and verifies clean,
 * - source and person spot hashes match the values the local builder
 *   produced for the same data commit,
 * - the independence event matches after re-nesting the engine's flat
 *   title/summary fields into the local builder's nested shape (the one
 *   deliberate shape change of the dedupe; content identical, hash input
 *   representation different),
 * - shipped sources are exactly the cited set, and the CLI wrapper smoke
 *   test passes end to end.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyReleaseTree } from 'deepepisteme/publish';
import { buildReleaseTreeForDt, compareReleaseIds, convertDataset } from './release-tree.ts';
import { engine } from './engine.ts';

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

/** Spot hashes the local builder produced for this dataset (record_hash values). */
const SPOT = {
	event: 'sha256:59113b5478647c7d91d6b1cd5d4a466b41da8f79718f6cb4c3d6fbe15f5fc17e',
	person: 'sha256:8ab876eed1b53dce4e3e1e5b41434d32647f363289dc0c8f022b62b5dbb42567',
	source: 'sha256:e3c56a961965d440c138de001756d4b5b30d67969cc93d6bf8b0a0cadb5a8644'
} as const;

function canonicalHash(value: unknown): string {
	const bytes = JSON.stringify(engine.canonical.project(value), null, 2) + '\n';
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function writeTree(files: Map<string, Buffer>, dir: string): void {
	for (const [path, bytes] of files) {
		const target = join(dir, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, bytes);
	}
}

ok('release ids order patch numbers numerically', compareReleaseIds('2026.12.10', '2026.12.2') > 0 && compareReleaseIds('2026.12', '2026.12.1') < 0 && compareReleaseIds('2027.01', '2026.12.9') > 0);

const datasetPath = join(ROOT, 'static', 'dataset.json');
if (existsSync(datasetPath)) {
	const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as Record<string, unknown>;
	const files = buildReleaseTreeForDt(dataset, { release: '2026.12', commit: '0'.repeat(40) });
	const manifest = JSON.parse(files.get('manifest.json')?.toString('utf8') ?? '{}') as {
		kinds?: string[];
		counts?: Record<string, number>;
	};
	ok('engine path ships every populated kind', Array.isArray(manifest.kinds) && manifest.kinds.length === 19, JSON.stringify(manifest.kinds));
	ok('events segment carries every event', [...files.keys()].filter((p) => p.startsWith('events/') && p.endsWith('.json') && p !== 'events/index.json').length === ((dataset.events as unknown[])?.length ?? 0));

	// Shipped sources are exactly the cited set over the shipped records.
	const cited = new Set<string>();
	for (const [key, value] of Object.entries(dataset)) {
		if (key === 'meta' || key === 'sources' || key === 'verifications' || !Array.isArray(value)) continue;
		for (const row of value as Record<string, unknown>[]) {
			for (const sid of (row.sources as string[] | undefined) ?? []) cited.add(sid);
			for (const d of (row.disputes as Record<string, unknown>[] | undefined) ?? []) {
				if (typeof d.source === 'string') cited.add(d.source);
			}
			for (const c of (row.contested as Record<string, unknown>[] | undefined) ?? []) {
				if (typeof c.source === 'string') cited.add(c.source);
			}
		}
	}
	const shippedSources = [...files.keys()].filter((p) => p.startsWith('sources/')).length;
	ok('shipped sources are exactly the cited set', shippedSources === cited.size, `${shippedSources} shipped, ${cited.size} cited`);

	const dir = mkdtempSync(join(tmpdir(), 'dt-release-engine-'));
	try {
		writeTree(files, dir);
		const result = verifyReleaseTree(dir);
		ok('engine-built real tree verifies clean', result.errors.length === 0, result.errors.slice(0, 3).join('; '));

		const readData = (rel: string): Record<string, unknown> =>
			(JSON.parse(readFileSync(join(dir, rel), 'utf8')) as { data: Record<string, unknown> }).data;

		const source = readData('sources/carnegie-quiet-revolution.json');
		ok('source spot hash matches the local builder', source.record_hash === SPOT.source, String(source.record_hash));

		const person = readData('people/abada-kefi.json');
		ok('person spot hash matches the local builder', person.record_hash === SPOT.person, String(person.record_hash));

		const event = readData('events/independence.json');
		const claim = event.claim as Record<string, unknown>;
		const renested: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(claim)) {
			if (k === 'title_en' || k === 'title_fr' || k === 'title_ar') {
				const title = (renested.title ??= {}) as Record<string, unknown>;
				title[k.slice(-2)] = v;
			} else if (k === 'summary') {
				renested.summary = { en: v };
			} else if (k === 'summary_fr' || k === 'summary_ar') {
				const summary = (renested.summary ??= {}) as Record<string, unknown>;
				summary[k.slice(-2)] = v;
			} else {
				renested[k] = v;
			}
		}
		const rehash = canonicalHash({ kind: 'event', id: 'independence', claim: renested, envelope: event.envelope });
		ok('event content matches the local builder after re-nesting', rehash === SPOT.event, rehash);
		ok('event ships flat authored fields through the engine', typeof claim.title_en === 'string' && claim.title === undefined);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}

	// CLI smoke: wrapper build + wrapper verify on a scratch tree.
	const cliDir = mkdtempSync(join(tmpdir(), 'dt-release-cli-'));
	try {
		const out = join(cliDir, 'release', 'v1', '2026.12');
		execFileSync('npx', ['tsx', join(ROOT, 'scripts', 'release-tree.ts'), '--release', '2026.12', '--kinds', 'events', '--out', out, '--force'], {
			cwd: ROOT,
			encoding: 'utf8',
			stdio: 'pipe'
		});
		ok('cli wrapper wrote the events tree', existsSync(join(out, 'manifest.json')));
		const verifyOut = execFileSync('npx', ['tsx', join(ROOT, 'scripts', 'release-verify.ts'), out], {
			cwd: ROOT,
			encoding: 'utf8'
		});
		ok('cli verify wrapper passes', verifyOut.includes('PASS'), verifyOut.trim());
	} finally {
		rmSync(cliDir, { recursive: true, force: true });
	}

	// convertDataset keeps every populated kind and drops zero-record kinds by default.
	const converted = convertDataset(dataset);
	ok('conversion covers every populated kind', converted.kinds.length === 19, converted.kinds.join(','));
} else {
	ok('real dataset tree (skipped: run npm run data first)', true);
}

// Previous-tree detection orders patch releases numerically, in the sibling
// filter as well as the sort: building 2026.12.10 must see 2026.12.9 as
// previous, and building 2027.01 with both patches present must pick 2026.12.10.
if (existsSync(datasetPath)) {
	const siblingRoot = mkdtempSync(join(tmpdir(), 'dt-release-siblings-'));
	try {
		const writeSibling = (rel: string): void => {
			const dir = join(siblingRoot, 'v1', rel);
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ release: rel, kinds: [] }) + '\n');
		};
		const buildRelease = (rel: string): string => {
			execFileSync(
				'npx',
				[
					'tsx',
					join(ROOT, 'scripts', 'release-tree.ts'),
					'--release', rel,
					'--kinds', 'events',
					'--out', join(siblingRoot, 'v1', rel),
					'--force'
				],
				{ cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }
			);
			return String(
				(JSON.parse(readFileSync(join(siblingRoot, 'v1', rel, 'manifest.json'), 'utf8')) as { previous?: unknown }).previous
			);
		};
		writeSibling('2026.12.9');
		ok('building 2026.12.10 names 2026.12.9 as previous', buildRelease('2026.12.10') === '2026.12.9');
		ok('building 2027.01 names 2026.12.10 as previous', buildRelease('2027.01') === '2026.12.10');
	} finally {
		rmSync(siblingRoot, { recursive: true, force: true });
	}
}

console.log(`\n  ${checks - failures}/${checks} release tree checks passed\n`);
if (failures) process.exit(1);
