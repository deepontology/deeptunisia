/**
 * Uploads one built release tree to the R2 releases bucket, once.
 *
 * Safety order, all before any write:
 *   1. the tree must verify clean through the engine verifier
 *      (`verifyReleaseTree`, reused not reimplemented),
 *   2. credentials must be present in the environment (fail closed with
 *      named missing variables; nothing is read from files and no secret
 *      is ever logged),
 *   3. the target prefix must be empty (S3 ListObjectsV2). Published
 *      releases are immutable, so there is no overwrite mode.
 * Uploads run at bounded concurrency (default 8). After uploading, the
 * prefix is listed again and the full key+size set is compared against
 * the manifest; any mismatch exits non-zero.
 *
 * `--dry-run` prints the plan (bucket, prefix, file count, bytes) with no
 * network calls and no credential requirement at all.
 *
 * Credentials (environment only):
 *   R2_ACCOUNT_ID (or R2_ENDPOINT override), R2_ACCESS_KEY_ID,
 *   R2_SECRET_ACCESS_KEY. See docs/hosting-r2.md for creating the
 *   bucket-scoped token. Exit codes: 0 success, 1 refusal/verification or
 *   post-upload mismatch, 2 usage or missing environment.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { verifyReleaseTree } from 'deepepisteme/publish';

export interface StoredObject {
	key: string;
	size: number;
}

export interface S3Like {
	listObjects(bucket: string, prefix: string): Promise<StoredObject[]>;
	putObject(input: { bucket: string; key: string; body: Buffer; contentType: string }): Promise<void>;
}

export interface UploadOptions {
	treeDir: string;
	bucket?: string;
	prefix?: string;
	dryRun?: boolean;
	concurrency?: number;
}

export interface PlannedFile {
	path: string;
	key: string;
	size: number;
	contentType: string;
}

export interface UploadPlan {
	bucket: string;
	prefix: string;
	release: string;
	files: PlannedFile[];
	totalBytes: number;
}

export interface UploadResult {
	plan: UploadPlan;
	uploaded: number;
	dryRun: boolean;
}

const DEFAULT_BUCKET = 'deeptunisia-releases';
const DEFAULT_CONCURRENCY = 8;

export function contentTypeFor(relPath: string): string {
	if (relPath === 'SHA256SUMS' || relPath === 'LICENSE') return 'text/plain';
	if (relPath.endsWith('.jsonl')) return 'application/x-ndjson';
	if (relPath.endsWith('.json')) return 'application/json';
	if (relPath.endsWith('.gz')) return 'application/gzip';
	if (relPath.endsWith('.md')) return 'text/markdown';
	if (relPath.endsWith('.cff')) return 'text/yaml';
	if (relPath.endsWith('.csv')) return 'text/csv';
	return 'application/octet-stream';
}

function walkFiles(dir: string, base: string, out: string[]): void {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) walkFiles(full, base, out);
		else if (entry.isFile()) out.push(relative(base, full).split('/').join('/'));
	}
}

function readManifest(treeDir: string): { release: string; files: { path: string; bytes: number }[] } {
	const path = join(treeDir, 'manifest.json');
	if (!existsSync(path)) throw new Error(`upload: no manifest.json in ${treeDir} (not a release tree)`);
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		throw new Error(`upload: manifest.json in ${treeDir} does not parse`);
	}
	const manifest = parsed as { release?: unknown; files?: unknown };
	if (typeof manifest.release !== 'string' || manifest.release === '') {
		throw new Error(`upload: manifest.json in ${treeDir} has no release id`);
	}
	if (!Array.isArray(manifest.files)) {
		throw new Error(`upload: manifest.json in ${treeDir} has no files list`);
	}
	return manifest as { release: string; files: { path: string; bytes: number }[] };
}

export function planUpload(treeDir: string, bucket: string, prefixOverride?: string): { plan: UploadPlan; manifest: { release: string; files: { path: string; bytes: number }[] } } {
	const root = resolve(treeDir);
	const manifest = readManifest(root);
	const prefix = (prefixOverride ?? `v1/${manifest.release}`).replace(/^\/+|\/+$/g, '');
	if (!prefix) {
		throw new Error('upload: --prefix must not be empty after trimming slashes');
	}
	const relPaths: string[] = [];
	walkFiles(root, root, relPaths);
	relPaths.sort();
	const files: PlannedFile[] = relPaths.map((path) => ({
		path,
		key: `${prefix}/${path}`,
		size: statSync(join(root, path)).size,
		contentType: contentTypeFor(path)
	}));
	return {
		manifest,
		plan: {
			bucket,
			prefix,
			release: manifest.release,
			files,
			totalBytes: files.reduce((a, f) => a + f.size, 0)
		}
	};
}

export function compareObjectSets(
	expected: readonly StoredObject[],
	actual: readonly StoredObject[]
): { missing: string[]; extra: string[]; sizeMismatch: string[] } {
	const actualByKey = new Map(actual.map((o) => [o.key, o.size]));
	const expectedKeys = new Set(expected.map((o) => o.key));
	const missing: string[] = [];
	const sizeMismatch: string[] = [];
	for (const e of expected) {
		const got = actualByKey.get(e.key);
		if (got === undefined) missing.push(e.key);
		else if (got !== e.size) sizeMismatch.push(e.key);
	}
	const extra = actual.filter((o) => !expectedKeys.has(o.key)).map((o) => o.key);
	return { missing, extra, sizeMismatch };
}

export function createS3ClientFromEnv(env: Record<string, string | undefined>): S3Like {
	const accountId = env.R2_ACCOUNT_ID?.trim();
	const endpoint = env.R2_ENDPOINT?.trim() || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
	const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
	const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
	const missing: string[] = [];
	if (!endpoint) missing.push('R2_ACCOUNT_ID (or R2_ENDPOINT)');
	if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
	if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
	if (missing.length) {
		throw new Error(
			`upload: missing required environment: ${missing.join(', ')}. Set them in your shell (see docs/hosting-r2.md); never commit them`
		);
	}
	const client = new S3Client({
		region: 'auto',
		endpoint,
		credentials: { accessKeyId: accessKeyId as string, secretAccessKey: secretAccessKey as string },
		// R2's S3 endpoint is addressed path-style (bucket in the path).
		forcePathStyle: true
	});
	return {
		async listObjects(bucket: string, prefix: string): Promise<StoredObject[]> {
			const out: StoredObject[] = [];
			let token: string | undefined;
			do {
				const page = await client.send(
					new ListObjectsV2Command({
						Bucket: bucket,
						Prefix: prefix,
						ContinuationToken: token
					})
				);
				for (const obj of page.Contents ?? []) {
					if (obj.Key !== undefined) out.push({ key: obj.Key, size: obj.Size ?? 0 });
				}
				token = page.IsTruncated ? page.NextContinuationToken : undefined;
			} while (token !== undefined);
			return out;
		},
		async putObject(input: { bucket: string; key: string; body: Buffer; contentType: string }): Promise<void> {
			await client.send(
				new PutObjectCommand({
					Bucket: input.bucket,
					Key: input.key,
					Body: input.body,
					ContentType: input.contentType
				})
			);
		}
	};
}

export async function uploadReleaseTree(
	opts: UploadOptions,
	deps: { client?: S3Like; env?: Record<string, string | undefined> } = {}
): Promise<UploadResult> {
	const treeDir = resolve(opts.treeDir);
	const bucket = opts.bucket ?? DEFAULT_BUCKET;
	const concurrency = Math.max(1, Math.floor(opts.concurrency ?? DEFAULT_CONCURRENCY));

	const { plan, manifest } = planUpload(treeDir, bucket, opts.prefix);

	const verification = verifyReleaseTree(treeDir);
	if (verification.errors.length > 0) {
		const first = verification.errors.slice(0, 3).join('; ');
		throw new Error(
			`upload: refusing to upload an invalid tree (${verification.errors.length} problem(s)): ${first}`
		);
	}

	if (opts.dryRun) {
		return { plan, uploaded: 0, dryRun: true };
	}

	const client = deps.client ?? createS3ClientFromEnv(deps.env ?? process.env);
	const listPrefix = `${plan.prefix}/`;
	const existing = await client.listObjects(bucket, listPrefix);
	if (existing.length > 0) {
		throw new Error(
			`upload: refusing to overwrite: ${bucket}/${listPrefix} already holds ${existing.length} object(s) (first: ${existing[0]?.key}); releases are immutable, cut a new release instead`
		);
	}

	let next = 0;
	let uploaded = 0;
	const workers = Array.from({ length: Math.min(concurrency, plan.files.length) }, async () => {
		for (;;) {
			const index = next++;
			const file = plan.files[index];
			if (!file) return;
			const body = readFileSync(join(treeDir, file.path));
			await client.putObject({ bucket, key: file.key, body, contentType: file.contentType });
			uploaded++;
		}
	});
	await Promise.all(workers);

	// Post-upload: full key+size set against the manifest (its file list plus
	// manifest.json and SHA256SUMS themselves, which the list cannot name).
	const expected: StoredObject[] = [
		...manifest.files.map((f) => ({ key: `${plan.prefix}/${f.path}`, size: f.bytes })),
		{ key: `${plan.prefix}/manifest.json`, size: statSync(join(treeDir, 'manifest.json')).size },
		{ key: `${plan.prefix}/SHA256SUMS`, size: statSync(join(treeDir, 'SHA256SUMS')).size }
	];
	const actual = await client.listObjects(bucket, listPrefix);
	const diff = compareObjectSets(expected, actual);
	if (diff.missing.length || diff.extra.length || diff.sizeMismatch.length) {
		const parts: string[] = [];
		if (diff.missing.length) parts.push(`missing ${diff.missing.length} (first: ${diff.missing[0]})`);
		if (diff.extra.length) parts.push(`extra ${diff.extra.length} (first: ${diff.extra[0]})`);
		if (diff.sizeMismatch.length) parts.push(`size mismatch ${diff.sizeMismatch.length} (first: ${diff.sizeMismatch[0]})`);
		throw new Error(`upload: post-upload comparison failed for ${bucket}/${listPrefix}: ${parts.join('; ')}`);
	}

	return { plan, uploaded, dryRun: false };
}

function argValue(argv: string[], name: string): string | undefined {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
	const tree = argValue(argv, '--tree');
	if (!tree) {
		console.error('usage: tsx scripts/upload-release.ts --tree <release-tree-dir> [--bucket <name>] [--prefix <p>] [--dry-run] [--concurrency N]');
		return 2;
	}
	const concurrencyText = argValue(argv, '--concurrency');
	const concurrency = concurrencyText === undefined ? undefined : Number.parseInt(concurrencyText, 10);
	if (concurrencyText !== undefined && (!Number.isInteger(concurrency) || (concurrency as number) < 1)) {
		console.error('upload: --concurrency must be a positive integer');
		return 2;
	}
	try {
		const result = await uploadReleaseTree({
			treeDir: tree,
			bucket: argValue(argv, '--bucket') ?? DEFAULT_BUCKET,
			...(argValue(argv, '--prefix') !== undefined ? { prefix: argValue(argv, '--prefix') } : {}),
			dryRun: argv.includes('--dry-run'),
			...(concurrency !== undefined ? { concurrency } : {})
		});
		const { plan } = result;
		if (result.dryRun) {
			console.log(`upload: dry run, nothing uploaded`);
			console.log(`  bucket: ${plan.bucket}`);
			console.log(`  prefix: ${plan.prefix}/ (release ${plan.release})`);
			console.log(`  files: ${plan.files.length}, bytes: ${plan.totalBytes}`);
			console.log(`  first key: ${plan.files[0]?.key}`);
			console.log(`  last key: ${plan.files[plan.files.length - 1]?.key}`);
		} else {
			console.log(
				`upload: ${result.uploaded} objects uploaded to ${plan.bucket}/${plan.prefix}/ (${plan.totalBytes} bytes), post-upload comparison passed`
			);
		}
		return 0;
	} catch (e) {
		const message = e instanceof Error ? e.message : String(e);
		console.error(message);
		return message.includes('missing required environment') || message.includes('must not be empty') ? 2 : 1;
	}
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	main(process.argv.slice(2))
		.then((code) => process.exit(code))
		.catch((e) => {
			console.error(e instanceof Error ? e.message : e);
			process.exit(1);
		});
}
