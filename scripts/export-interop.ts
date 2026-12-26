/**
 * Export DeepTunisia's built dataset into external ecosystem formats using
 * `deepepisteme/interop`:
 *   - output/deeptunisia.ftm.jsonl  (FollowTheMoney NDJSON for OCCRP Aleph / OpenSanctions)
 *   - output/deeptunisia.jsonld     (Schema.org + W3C PROV-O JSON-LD)
 *   - output/sources.csl.json       (CSL-JSON bibliography for Zotero / Pandoc)
 *   - output/sources.bib            (BibTeX bibliography for LaTeX)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	exportBibtex,
	exportCslJson,
	exportFollowTheMoney,
	exportJsonLd
} from 'deepepisteme/interop';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

export interface InteropExportSummary {
	outDir: string;
	datasetHash: string;
	ftmEntities: number;
	jsonLdNodes: number;
	cslSources: number;
	bibtexBytes: number;
}

export function exportDeepTunisiaInterop(options?: {
	datasetPath?: string;
	outDir?: string;
}): InteropExportSummary {
	const datasetPath = resolve(options?.datasetPath ?? join(ROOT, 'static', 'dataset.json'));
	if (!existsSync(datasetPath)) {
		throw new Error(`export-interop: ${datasetPath} not found; run "npm run data" first`);
	}
	const outDir = resolve(options?.outDir ?? join(ROOT, 'output'));
	mkdirSync(outDir, { recursive: true });

	const ds = JSON.parse(readFileSync(datasetPath, 'utf8')) as Record<string, unknown>;
	const meta = (ds.meta ?? {}) as { datasetHash?: string };
	const records: Record<string, readonly Record<string, unknown>[]> = {
		person: (ds.people as Record<string, unknown>[]) ?? [],
		institution: (ds.institutions as Record<string, unknown>[]) ?? [],
		company: (ds.companies as Record<string, unknown>[]) ?? [],
		position: (ds.positions as Record<string, unknown>[]) ?? [],
		relationship: (ds.relationships as Record<string, unknown>[]) ?? [],
		contract: (ds.contracts as Record<string, unknown>[]) ?? [],
		agreement: (ds.agreements as Record<string, unknown>[]) ?? [],
		event: (ds.events as Record<string, unknown>[]) ?? [],
		source: (ds.sources as Record<string, unknown>[]) ?? []
	};

	const datasetInput = {
		records,
		idIndex: new Map(),
		basis: new Map(),
		intervals: new Map(),
		findings: []
	};

	const ftm = exportFollowTheMoney(datasetInput as never, { datasetName: 'DeepTunisia' });
	const jsonld = exportJsonLd(datasetInput as never, {
		baseUrl: 'https://deeptunisia.org',
		datasetName: 'DeepTunisia'
	});
	const csl = exportCslJson(records.source);
	const bibtex = exportBibtex(records.source);

	writeFileSync(join(outDir, 'deeptunisia.ftm.jsonl'), ftm, 'utf8');
	writeFileSync(join(outDir, 'deeptunisia.jsonld'), JSON.stringify(jsonld, null, 2) + '\n', 'utf8');
	writeFileSync(join(outDir, 'sources.csl.json'), JSON.stringify(csl, null, 2) + '\n', 'utf8');
	writeFileSync(join(outDir, 'sources.bib'), bibtex, 'utf8');

	const graph = Array.isArray(jsonld['@graph']) ? jsonld['@graph'] : [];
	return {
		outDir,
		datasetHash: meta.datasetHash ?? '',
		ftmEntities: ftm.split('\n').filter(Boolean).length,
		jsonLdNodes: graph.length,
		cslSources: csl.length,
		bibtexBytes: Buffer.byteLength(bibtex, 'utf8')
	};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const outIdx = process.argv.indexOf('--out');
	const outDir = outIdx !== -1 ? process.argv[outIdx + 1] : undefined;
	const summary = exportDeepTunisiaInterop(outDir ? { outDir } : undefined);
	console.log(
		`  interop exports written to ${summary.outDir}: ${summary.ftmEntities} FtM entities, ${summary.jsonLdNodes} JSON-LD nodes, ${summary.cslSources} CSL sources, ${summary.bibtexBytes} BibTeX bytes (hash ${summary.datasetHash.slice(0, 8)})`
	);
}
