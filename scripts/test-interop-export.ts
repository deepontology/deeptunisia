/**
 * Verify DeepTunisia's DeepEpisteme v2.4 interoperability exports and
 * Draft 2020-12 JSON Schema generation against the real corpus.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportDeepTunisiaInterop } from './export-interop.ts';
import { generateDeepTunisiaSchemas } from './generate-schemas.ts';

let checks = 0;
let failures = 0;

function ok(name: string, cond: boolean, detail = ''): void {
	checks++;
	if (cond) console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
	}
}

const scratch = mkdtempSync(join(tmpdir(), 'dt-interop-test-'));
try {
	const summary = exportDeepTunisiaInterop({ outDir: join(scratch, 'interop') });
	ok('interop export returns a 64-hex datasetHash', /^[0-9a-f]{64}$/.test(summary.datasetHash), summary.datasetHash.slice(0, 12));
	ok('FollowTheMoney export emits > 12,000 entities', summary.ftmEntities > 12000, `${summary.ftmEntities} entities`);
	ok('JSON-LD export emits > 12,000 @graph nodes', summary.jsonLdNodes > 12000, `${summary.jsonLdNodes} nodes`);
	ok('CSL-JSON export emits > 3,500 sources', summary.cslSources > 3500, `${summary.cslSources} sources`);
	ok('BibTeX export is non-empty', summary.bibtexBytes > 100000, `${summary.bibtexBytes} bytes`);

	const firstFtm = JSON.parse(
		readFileSync(join(scratch, 'interop', 'deeptunisia.ftm.jsonl'), 'utf8').split('\n')[0]!
	) as { id?: string; schema?: string; properties?: Record<string, unknown> };
	ok('first FtM NDJSON line parses with id, schema, properties', Boolean(firstFtm.id && firstFtm.schema && firstFtm.properties));

	const schemas = generateDeepTunisiaSchemas(join(scratch, 'schemas'));
	ok('schema generator emits all 22 DeepTunisia kinds', schemas.kindCount === 22, `${schemas.kindCount} kinds`);
	ok('schema index.json exists', existsSync(join(scratch, 'schemas', 'index.json')));
	ok('event.schema.json exists and declares Draft 2020-12', readFileSync(join(scratch, 'schemas', 'event.schema.json'), 'utf8').includes('2020-12'));
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

console.log(`\n  ${checks - failures}/${checks} interop & schema checks passed\n`);
if (failures > 0) process.exit(1);
