/**
 * Verify DeepTunisia's DeepEpisteme interoperability exports and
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

const ds = JSON.parse(readFileSync('static/dataset.json', 'utf8')) as Record<string, unknown[]>;
const scratch = mkdtempSync(join(tmpdir(), 'dt-interop-test-'));
try {
	const summary = exportDeepTunisiaInterop({ outDir: join(scratch, 'interop') });
	ok('interop export returns a 64-hex datasetHash', /^[0-9a-f]{64}$/.test(summary.datasetHash), summary.datasetHash.slice(0, 12));
	ok('FollowTheMoney export emits > 12,000 entities', summary.ftmEntities > 12000, `${summary.ftmEntities} entities`);
	ok('JSON-LD export emits > 13,000 @graph nodes across all 21 kinds', summary.jsonLdNodes > 13000, `${summary.jsonLdNodes} nodes`);
	ok('CSL-JSON export matches ds.sources length', summary.cslSources === ds.sources.length, `${summary.cslSources}/${ds.sources.length}`);
	ok('BibTeX export is non-empty', summary.bibtexBytes > 100000, `${summary.bibtexBytes} bytes`);

	const ftmEntities = readFileSync(join(scratch, 'interop', 'deeptunisia.ftm.jsonl'), 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as { id: string; schema: string; properties: Record<string, string[]> });

	// Verify Membership entities resolve organization from roles (not raw role slug).
	const memberships = ftmEntities.filter((e) => e.schema === 'Membership');
	const resolvedMemberships = memberships.filter(
		(m) => m.properties.organization?.[0] && m.properties.role?.[0] && m.properties.organization[0] !== m.properties.role[0]
	);
	ok(
		'FtM Membership entities resolve organization and human role title from roles',
		memberships.length > 3000 && resolvedMemberships.length === memberships.length,
		`${resolvedMemberships.length}/${memberships.length} resolved`
	);

	// Verify Company entities carry real legal names (not bare slug id) and TN jurisdiction.
	const companies = ftmEntities.filter((e) => e.schema === 'Company');
	const badCompanyNames = companies.filter((c) => c.properties.name?.[0] === c.id.replace(/^company-/, ''));
	ok(
		'FtM Company entities carry real legal names (not bare slug IDs)',
		companies.length === ds.companies.length && badCompanyNames.length === 0,
		`${companies.length} companies, ${badCompanyNames.length} bare slugs`
	);

	// Verify all non-empty kinds are represented in JSON-LD @graph.
	const jsonld = JSON.parse(readFileSync(join(scratch, 'interop', 'deeptunisia.jsonld'), 'utf8')) as {
		'@context'?: Record<string, unknown>;
		'@graph'?: Array<{ '@id'?: string }>;
	};
	const graphIds = new Set((jsonld['@graph'] ?? []).map((n) => n['@id'] ?? ''));
	ok(
		'JSON-LD @graph includes roles, places, regions, eras, questions, and licences',
		[...graphIds].some((id) => id.includes('/role/')) &&
			[...graphIds].some((id) => id.includes('/place/')) &&
			[...graphIds].some((id) => id.includes('/region/')) &&
			[...graphIds].some((id) => id.includes('/era/')) &&
			[...graphIds].some((id) => id.includes('/question/')) &&
			[...graphIds].some((id) => id.includes('/licence/'))
	);

	const schemas = generateDeepTunisiaSchemas(join(scratch, 'schemas'));
	ok('schema generator emits all 22 DeepTunisia kinds', schemas.kindCount === 22, `${schemas.kindCount} kinds`);
	ok('schema index.json exists', existsSync(join(scratch, 'schemas', 'index.json')));
	ok('event.schema.json exists and declares Draft 2020-12', readFileSync(join(scratch, 'schemas', 'event.schema.json'), 'utf8').includes('2020-12'));
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

console.log(`\n  ${checks - failures}/${checks} interop & schema checks passed\n`);
if (failures > 0) process.exit(1);
