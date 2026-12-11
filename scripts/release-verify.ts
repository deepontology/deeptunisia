/**
 * Verifies a DeepTunisia release tree through the engine verifier.
 * Kept as the dt entry point for the npm script; the checks themselves
 * (hashes, records root, checksums, graph recomputation, changes and
 * pointer agreement) are engine code in `deepepisteme/publish`.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyReleaseTree } from 'deepepisteme/publish';

function main(argv: string[]): void {
	const dir = argv[0];
	if (!dir) {
		console.error('release-verify: usage: tsx scripts/release-verify.ts <release-tree-dir>');
		process.exit(2);
	}
	const result = verifyReleaseTree(dir);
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
