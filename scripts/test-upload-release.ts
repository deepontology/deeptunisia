/**
 * The release upload tooling against a fake S3 client: no network. Covers
 * the safety properties that matter (invalid tree refused before any call,
 * existing prefix refused with zero writes, dry-run touching nothing,
 * post-upload comparison catching a missing object) plus content-type
 * mapping and fail-closed credential handling.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
import {
	contentTypeFor,
	uploadReleaseTree,
	type S3Like,
	type StoredObject
} from './upload-release.ts';
import { buildReleaseTreeForDt } from './release-tree.ts';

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

class FakeS3 implements S3Like {
	store = new Map<string, { size: number; contentType: string }>();
	listCalls = 0;
	putCalls = 0;
	dropKey: string | null = null;

	async listObjects(_bucket: string, prefix: string): Promise<StoredObject[]> {
		this.listCalls++;
		return [...this.store.entries()]
			.filter(([key]) => key.startsWith(prefix))
			.map(([key, v]) => ({ key, size: v.size }))
			.sort((a, b) => a.key.localeCompare(b.key));
	}

	async putObject(input: { bucket: string; key: string; body: Buffer; contentType: string }): Promise<void> {
		this.putCalls++;
		if (input.key === this.dropKey) return;
		this.store.set(input.key, { size: input.body.length, contentType: input.contentType });
	}
}

function writeFiles(files: Map<string, Buffer>, dir: string): void {
	for (const [path, bytes] of files) {
		const target = join(dir, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, bytes);
	}
}

const dataset = {
	meta: { datasetHash: 'a'.repeat(64), cutoff: Date.UTC(2026, 10, 30) },
	sources: [
		{
			id: 'src-one',
			title: 'A source',
			publisher: 'Example Publisher',
			date: '2024-01-01',
			url: 'https://example.org/one',
			tier: 2,
			lang: 'en'
		}
	],
	events: [
		{
			id: 'ev-one',
			date: '2024-01-01',
			title_en: 'Event one',
			category: 'political',
			location: [],
			documents: [],
			materials: [],
			causes: [],
			consequences: [],
			rupture: false,
			summary: 'An event for upload tests.',
			actors: [],
			institutions: [],
			confidence: 'B',
			verification: 'unflagged',
			disputes: [],
			sources: ['src-one']
		}
	]
};

const work = mkdtempSync(join(tmpdir(), 'dt-upload-test-'));
try {
	const treeDir = join(work, 'tree');
	writeFiles(buildReleaseTreeForDt(dataset, { release: '2026.12', commit: '0'.repeat(40) }), treeDir);

	// Happy path.
	{
		const fake = new FakeS3();
		const result = await uploadReleaseTree({ treeDir, bucket: 'test-bucket' }, { client: fake });
		ok('happy path uploads every planned file', result.uploaded === result.plan.files.length, `${result.uploaded}/${result.plan.files.length}`);
		ok('happy path stores under the release prefix', [...fake.store.keys()].every((k) => k.startsWith('v1/2026.12/')));
		ok('happy path post-upload comparison passes implicitly', fake.listCalls === 2, `${fake.listCalls} listings`);
	}

	// Refuses an existing prefix with zero writes.
	{
		const fake = new FakeS3();
		fake.store.set('v1/2026.12/manifest.json', { size: 10, contentType: 'application/json' });
		let message = '';
		try {
			await uploadReleaseTree({ treeDir, bucket: 'test-bucket' }, { client: fake });
		} catch (e) {
			message = (e as Error).message;
		}
		ok('existing prefix is refused', /refusing to overwrite/.test(message), message);
		ok('refusal writes nothing', fake.putCalls === 0, `${fake.putCalls} puts`);
	}

	// Dry-run touches nothing and needs no credentials.
	{
		const exploding: S3Like = {
			async listObjects() {
				throw new Error('network in dry-run');
			},
			async putObject() {
				throw new Error('network in dry-run');
			}
		};
		const result = await uploadReleaseTree({ treeDir, bucket: 'test-bucket', dryRun: true }, { client: exploding, env: {} });
		ok('dry-run plans without any client call', result.dryRun === true && result.uploaded === 0 && result.plan.files.length > 0);
		const noCreds = await uploadReleaseTree({ treeDir, dryRun: true }, { env: {} });
		ok('dry-run needs no credentials', noCreds.plan.bucket === 'deeptunisia-releases');
	}

	// Content types.
	ok('content type: json', contentTypeFor('events/ev-one.json') === 'application/json');
	ok('content type: gzip bulk', contentTypeFor('bulk/events.jsonl.gz') === 'application/gzip' && contentTypeFor('bulk/dataset.json.gz') === 'application/gzip');
	ok('content type: markdown and cff', contentTypeFor('api-changelog.md') === 'text/markdown' && contentTypeFor('CITATION.cff') === 'text/yaml');
	ok('content type: checksums plain text', contentTypeFor('SHA256SUMS') === 'text/plain');

	// Post-upload comparison catches a missing object.
	{
		const fake = new FakeS3();
		fake.dropKey = 'v1/2026.12/events/index.json';
		let message = '';
		try {
			await uploadReleaseTree({ treeDir, bucket: 'test-bucket' }, { client: fake });
		} catch (e) {
			message = (e as Error).message;
		}
		ok('missing object is caught after upload', /post-upload comparison failed/.test(message) && message.includes('missing'), message);
	}

	// Invalid tree refused before any client call.
	{
		const badDir = join(work, 'tree-bad');
		writeFiles(buildReleaseTreeForDt(dataset, { release: '2026.12', commit: '0'.repeat(40) }), badDir);
		const victim = join(badDir, 'events', 'ev-one.json');
		writeFileSync(victim, readFileSync(victim, 'utf8').replace('Event one', 'Event tamper'));
		const fake = new FakeS3();
		let message = '';
		try {
			await uploadReleaseTree({ treeDir: badDir, bucket: 'test-bucket' }, { client: fake });
		} catch (e) {
			message = (e as Error).message;
		}
		ok('invalid tree is refused before upload', /invalid tree/.test(message), message);
		ok('invalid tree makes no client calls', fake.putCalls === 0 && fake.listCalls === 0, `${fake.listCalls} lists ${fake.putCalls} puts`);
	}

	// Missing environment fails closed with named variables.
	{
		let message = '';
		try {
			await uploadReleaseTree({ treeDir, bucket: 'test-bucket' }, { env: {} });
		} catch (e) {
			message = (e as Error).message;
		}
		ok('missing env fails closed by name', /R2_ACCESS_KEY_ID/.test(message) && /R2_SECRET_ACCESS_KEY/.test(message) && /R2_ACCOUNT_ID/.test(message), message);
	}

	// Prefix override is honored in keys.
	{
		const fake = new FakeS3();
		const result = await uploadReleaseTree({ treeDir, bucket: 'test-bucket', prefix: 'v1/custom' }, { client: fake });
		ok('prefix override keys the upload', result.plan.prefix === 'v1/custom' && [...fake.store.keys()].every((k) => k.startsWith('v1/custom/')));
	}

	// Prefix normalization: slashes trimmed both ends, empty rejected.
	{
		const fake = new FakeS3();
		const result = await uploadReleaseTree({ treeDir, bucket: 'test-bucket', prefix: 'v1/x/' }, { client: fake });
		ok(
			'trailing slash prefix normalizes',
			result.plan.prefix === 'v1/x' &&
				[...fake.store.keys()].every((k) => k.startsWith('v1/x/') && !k.includes('//') && !k.startsWith('/'))
		);
		for (const bad of ['', '/']) {
			let message = '';
			try {
				await uploadReleaseTree({ treeDir, bucket: 'test-bucket', prefix: bad }, { client: new FakeS3() });
			} catch (e) {
				message = (e as Error).message;
			}
			ok(`empty prefix ${JSON.stringify(bad)} is rejected`, /must not be empty/.test(message), message);
		}
		let cliStatus: number | undefined;
		try {
			execFileSync('npx', ['tsx', join(ROOT, 'scripts', 'upload-release.ts'), '--tree', treeDir, '--prefix', '', '--dry-run'], {
				cwd: ROOT,
				encoding: 'utf8',
				stdio: 'pipe'
			});
		} catch (e) {
			cliStatus = (e as { status?: number }).status;
		}
		ok('cli rejects an empty prefix with exit 2', cliStatus === 2, String(cliStatus));
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}

console.log(`\n  ${checks - failures}/${checks} upload checks passed\n`);
if (failures) process.exit(1);
