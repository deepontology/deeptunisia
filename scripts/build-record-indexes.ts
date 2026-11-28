/**
 * Write the compact record indexes an agent can read without pulling the full
 * graph.
 *
 * The full dataset is the product, but it is 16 MB. A browsing agent that wants
 * "the events" or "the institutions" should not have to fetch it, and a person
 * who wants one record should not have to guess an id. These three files are
 * discovery surfaces, not a second source of truth: every row points at the
 * record page and at its JSON twin, and the twin remains the authoritative
 * machine record.
 *
 * Person rows are included deliberately. The owner opened person pages to
 * search on 2026-11-28; hiding them from the index while publishing them in
 * dataset.json would be a distinction the reader cannot see.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BUILD = join(ROOT, 'build');
const DATA = join(BUILD, 'dataset.json');
const SITE = 'https://deeptunisia.org';

if (!existsSync(BUILD)) {
	console.error('\n  build-record-indexes: build/ does not exist. Run `npm run build`.\n');
	process.exit(1);
}
if (!existsSync(DATA)) {
	console.error('\n  build-record-indexes: build/dataset.json is missing. Run `npm run data`.\n');
	process.exit(1);
}

type Rec = Record<string, unknown> & { id: string };
interface Dataset {
	meta: {
		datasetHash: string;
		parameters?: { time?: { cutoff?: string } };
		cutoff?: number;
	};
	people: Rec[];
	institutions: Rec[];
	events: Rec[];
}

const data = JSON.parse(readFileSync(DATA, 'utf8')) as Dataset;
const hash = data.meta.datasetHash;
const cutoff =
	data.meta.parameters?.time?.cutoff ??
	(typeof data.meta.cutoff === 'number' ? new Date(data.meta.cutoff).toISOString().slice(0, 10) : '');

function text(value: unknown): string {
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function detail(rec: Rec): string {
	const tagline = text(rec.tagline);
	if (tagline) return tagline;
	const summary = text(rec.summary);
	return summary.length > 220 ? `${summary.slice(0, 217).trimEnd()}...` : summary;
}

function url(id: string): string {
	return `${SITE}/e/${encodeURIComponent(id)}`;
}

function twin(id: string): string {
	return `${url(id)}.json`;
}

function base(rec: Rec, kind: 'person' | 'institution' | 'event') {
	const indexed = kind !== 'person';
	return {
		id: rec.id,
		kind,
		name: text(rec.name_en ?? rec.title_en ?? rec.id),
		name_fr: text(rec.name_fr ?? rec.title_fr),
		name_ar: text(rec.name_ar ?? rec.title_ar),
		detail: detail(rec),
		url: url(rec.id),
		json: twin(rec.id),
		basis: text(rec.basis),
		confidence: text(rec.confidence),
		verification: text(rec.verification),
		indexable: indexed,
		indexed,
		sitemap: indexed,
		noindex: !indexed
	};
}

const people = data.people.map((rec) => ({
	...base(rec, 'person'),
	layer: text((rec.layers as string[] | undefined)?.join(', '))
}));

const institutions = data.institutions.map((rec) => ({
	...base(rec, 'institution'),
	type: text(rec.type),
	layer: text(rec.layer),
	parent: text(rec.parent)
}));

const events = data.events.map((rec) => ({
	...base(rec, 'event'),
	date: text(rec.date ?? (rec.interval as { raw?: { start?: string } } | undefined)?.raw?.start),
	category: text(rec.category),
	actors: (rec.actors as string[] | undefined) ?? [],
	institutions: (rec.institutions as string[] | undefined) ?? []
}));

const records = [...people, ...institutions, ...events].sort((a, b) =>
	a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind.localeCompare(b.kind)
);

const meta = {
	schema: 'deeptunisia.records-index/1',
	datasetHash: hash,
	cutoff,
	site: SITE,
	recordPage: `${SITE}/e/<id>`,
	recordJson: `${SITE}/e/<id>.json`,
	counts: {
		person: people.length,
		institution: institutions.length,
		event: events.length,
		total: records.length
	}
};

function write(name: string, schema: string, rows: unknown[], counts: Record<string, number>, indent = 1) {
	const payload = { ...meta, schema, counts, records: rows };
	writeFileSync(join(BUILD, name), JSON.stringify(payload, null, indent) + '\n', 'utf8');
}

write('events.json', 'deeptunisia.events/1', events, { event: events.length });
write('institutions.json', 'deeptunisia.institutions/1', institutions, { institution: institutions.length });
write('records-index.json', 'deeptunisia.records-index/1', records, meta.counts, 0);

console.log(
	`\n  record indexes  events.json ${events.length} · institutions.json ${institutions.length} · records-index.json ${records.length} (${people.length} people)\n`
);
