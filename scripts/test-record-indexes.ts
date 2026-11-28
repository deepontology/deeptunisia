/**
 * The compact record indexes must agree with the graph they describe.
 *
 * A discovery file that silently drops a kind is worse than no file: an agent
 * reads it, believes it has the whole set, and never asks for the rest. This
 * test holds the three files to the dataset counts, checks both URLs per row
 * resolve to a built page and twin, and checks the person rows are present now
 * that person pages are public.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BUILD = join(ROOT, 'build');

let checks = 0;
let failures = 0;
function ok(name: string, pass: boolean, detail = '') {
	checks++;
	if (!pass) failures++;
	console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

if (!existsSync(join(BUILD, 'dataset.json'))) {
	console.error('\n  test-record-indexes: build/dataset.json is missing. Run `npm run build` first.\n');
	process.exit(1);
}

interface Row {
	id: string;
	kind: string;
	name: string;
	url: string;
	json: string;
	indexable?: boolean;
	indexed?: boolean;
	sitemap?: boolean;
	noindex?: boolean;
}
interface IndexFile {
	schema?: string;
	datasetHash?: string;
	counts?: Record<string, number>;
	records?: Row[];
}

const dataset = JSON.parse(readFileSync(join(BUILD, 'dataset.json'), 'utf8')) as {
	meta: { datasetHash: string };
	people: { id: string }[];
	institutions: { id: string }[];
	events: { id: string }[];
};

function load(name: string): IndexFile {
	const file = join(BUILD, name);
	return JSON.parse(readFileSync(file, 'utf8')) as IndexFile;
}

const events = load('events.json');
const institutions = load('institutions.json');
const records = load('records-index.json');

ok('events.json holds every event', events.records?.length === dataset.events.length, `${events.records?.length ?? 0} of ${dataset.events.length}`);
ok('institutions.json holds every institution', institutions.records?.length === dataset.institutions.length, `${institutions.records?.length ?? 0} of ${dataset.institutions.length}`);
ok('records-index.json holds every record', records.records?.length === dataset.people.length + dataset.institutions.length + dataset.events.length, `${records.records?.length ?? 0} of ${dataset.people.length + dataset.institutions.length + dataset.events.length}`);
ok('records-index.json includes the person rows', records.records?.filter((r) => r.kind === 'person').length === dataset.people.length, `${records.records?.filter((r) => r.kind === 'person').length ?? 0} people`);

for (const [name, index] of [
	['events.json', events],
	['institutions.json', institutions],
	['records-index.json', records]
] as const) {
	const rows = index.records ?? [];
	const ids = new Set(rows.map((r) => r.id));
	const missing = rows.filter((r) => !r.id || !r.name || !r.url || !r.json);
	const noPage = rows.filter((r) => !existsSync(join(BUILD, 'e', `${r.id}.html`)));
	const noTwin = rows.filter((r) => !existsSync(join(BUILD, 'e', `${r.id}.json`)));
	const wrongIndex = rows.filter((r) => {
		const person = name === 'records-index.json' && r.kind === 'person';
		return person
			? r.indexable !== false || r.indexed !== false || r.sitemap !== false || r.noindex !== true
			: r.indexable !== true || r.indexed !== true || r.sitemap !== true || r.noindex !== false;
	});
	ok(`${name} has unique ids`, ids.size === rows.length, `${ids.size} of ${rows.length}`);
	ok(`${name} has the required fields`, missing.length === 0, missing.length ? missing.slice(0, 5).map((r) => r.id).join(', ') : '');
	ok(`${name} points at built pages`, noPage.length === 0, noPage.length ? noPage.slice(0, 5).map((r) => r.id).join(', ') : '');
	ok(`${name} points at built twins`, noTwin.length === 0, noTwin.length ? noTwin.slice(0, 5).map((r) => r.id).join(', ') : '');
	ok(`${name} marks person rows noindex and the other kinds indexable`, wrongIndex.length === 0, wrongIndex.length ? wrongIndex.slice(0, 5).map((r) => r.id).join(', ') : '');
	ok(`${name} carries the dataset hash`, index.datasetHash === dataset.meta.datasetHash, index.datasetHash ?? 'missing');
}

const recordIds = new Set((records.records ?? []).map((r) => r.id));
const missingFromIndex = [
	...dataset.people.map((r) => r.id),
	...dataset.institutions.map((r) => r.id),
	...dataset.events.map((r) => r.id)
].filter((id) => !recordIds.has(id));
ok('records-index.json has no missing record', missingFromIndex.length === 0, missingFromIndex.slice(0, 8).join(', '));

console.log(`\n  ${checks - failures}/${checks} record-index checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
if (failures) process.exit(1);
