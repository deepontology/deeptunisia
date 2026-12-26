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
import type { ParsedDataset } from 'deepepisteme';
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

type RawRow = Record<string, unknown>;

function rows(ds: Record<string, unknown>, key: string): RawRow[] {
	const value = ds[key];
	return Array.isArray(value) ? (value as RawRow[]) : [];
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

	// Preserve real legal names and Tunisia jurisdiction for companies whose
	// canonical YAML carries legal_name_fr without legal_name_en.
	const companies = rows(ds, 'companies').map((c) => ({
		...c,
		...(typeof c.legal_name_en !== 'string' || !c.legal_name_en.trim()
			? { legal_name_en: (c.legal_name_fr as string | undefined) ?? (c.legal_name_ar as string | undefined) }
			: {}),
		...(typeof c.jurisdiction !== 'string' && typeof c.country !== 'string' ? { country: 'TN' } : {})
	}));

	const records: Record<string, readonly { id: string }[]> = {
		source: rows(ds, 'sources') as { id: string }[],
		question: rows(ds, 'questions') as { id: string }[],
		hypothesis: rows(ds, 'hypotheses') as { id: string }[],
		verification: rows(ds, 'verifications') as { id: string }[],
		institution: rows(ds, 'institutions') as { id: string }[],
		role: rows(ds, 'roles') as { id: string }[],
		person: rows(ds, 'people') as { id: string }[],
		position: rows(ds, 'positions') as { id: string }[],
		relationship: rows(ds, 'relationships') as { id: string }[],
		event: rows(ds, 'events') as { id: string }[],
		era: rows(ds, 'eras') as { id: string }[],
		agreement: rows(ds, 'agreements') as { id: string }[],
		'world-claim': rows(ds, 'worldClaims') as { id: string }[],
		company: companies as { id: string }[],
		contract: rows(ds, 'contracts') as { id: string }[],
		licence: rows(ds, 'licences') as { id: string }[],
		vacancy: rows(ds, 'vacancies') as { id: string }[],
		declaration: rows(ds, 'declarations') as { id: string }[],
		education: rows(ds, 'education') as { id: string }[],
		place: rows(ds, 'places') as { id: string }[],
		region: rows(ds, 'regions') as { id: string }[]
	};

	const datasetInput: ParsedDataset = records;

	const ftm = exportFollowTheMoney(datasetInput, { datasetName: 'DeepTunisia' });
	const jsonld = exportJsonLd(datasetInput, {
		baseUrl: 'https://deeptunisia.org',
		datasetName: 'DeepTunisia'
	});
	const sourceRows = rows(ds, 'sources');
	const csl = exportCslJson(sourceRows);
	const bibtex = exportBibtex(sourceRows);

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
	const outDir = outIdx !== -1 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : undefined;
	const summary = exportDeepTunisiaInterop(outDir ? { outDir } : undefined);
	console.log(
		`  interop exports written to ${summary.outDir}: ${summary.ftmEntities} FtM entities, ${summary.jsonLdNodes} JSON-LD nodes, ${summary.cslSources} CSL sources, ${summary.bibtexBytes} BibTeX bytes (hash ${summary.datasetHash.slice(0, 8)})`
	);
}
