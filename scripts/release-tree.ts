/**
 * Builds one immutable public data release tree (file tier) from the generated
 * dataset: per-record JSON files under a release id, the sources those records
 * cite, bulk JSONL and CSV, a manifest, checksums and a citation file. Hosting
 * is not this module's business: the tree is a directory a release workflow
 * later uploads unchanged, and any reader can recheck it offline with
 * scripts/release-verify.ts.
 *
 * The record shape follows the public API schema `deepepisteme.api/1.0`: a
 * wrapper naming the deployment, the release and the licence, and a record
 * split into claim, envelope and derived blocks. The projection lives here
 * for now because the engine does not carry a publish module yet; when it
 * gains one, this file should import it instead of restating the rules. The
 * per-kind allowlist below is deny by default either way: a dataset field the
 * allowlist does not name fails the build instead of reaching readers.
 *
 * Only events ship in this first slice. Other kinds, the hosted domain and
 * the DOI arrive in later phases; docs/public-data-releases.md states what
 * is cut and why.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { engine } from './engine.ts';
import { missingSourceCitation } from 'deepepisteme/kernel';

export const API_SCHEMA = 'deepepisteme.api/1.0';
export const DATA_HOST = 'https://data.deeptunisia.org';

export const SUPPORT_STATES = ['supported', 'partly', 'contradicted', 'not-stated', 'unreadable', 'unchecked'] as const;
export type SupportState = (typeof SUPPORT_STATES)[number];

const BASES = new Set(['documented', 'reported', 'inferred', 'unsubstantiated']);
const DISPUTE_STATUSES = new Set(['open', 'adopted', 'rejected']);

/** Authored event fields that belong to the claim block, in emitted order. */
export const EVENT_CLAIM_FIELDS = [
	'date',
	'date_end',
	'title',
	'category',
	'subcategory',
	'location',
	'impact',
	'documents',
	'materials',
	'causes',
	'consequences',
	'rupture',
	'summary',
	'actors',
	'institutions',
	'contested',
	'merged_into'
] as const;

/** Envelope fields, in emitted order. `support` is added by the projection. */
export const ENVELOPE_FIELDS = [
	'basis',
	'basis_derived',
	'basis_override_reason',
	'confidence',
	'verification',
	'source_relation',
	'independence',
	'attributed_to',
	'reasoning',
	'falsifiable_by',
	'review',
	'disputes',
	'sources',
	'source_exception',
	'evidence',
	'support'
] as const;

const EVENT_ENVELOPE_SOURCE_FIELDS = new Set([
	'confidence',
	'basis',
	'basis_derived',
	'basis_override_reason',
	'verification',
	'source_relation',
	'independence',
	'attributed_to',
	'reasoning',
	'falsifiable_by',
	'review',
	'disputes',
	'sources',
	'evidence'
]);

const EVENT_CLAIM_SOURCE_FIELDS = new Set([
	'id',
	'date',
	'date_end',
	'title_en',
	'title_fr',
	'title_ar',
	'category',
	'subcategory',
	'location',
	'impact',
	'documents',
	'materials',
	'causes',
	'consequences',
	'rupture',
	'summary',
	'summary_fr',
	'summary_ar',
	'actors',
	'institutions',
	'contested',
	'merged_into'
]);

/** Dataset-computed fields the projection converts into `derived` or drops. */
const EVENT_DERIVED_SOURCE_FIELDS = new Set(['interval', 'restsOnOrigins', 'encyclopediaOnly', 'origins']);
const EVENT_TRANSLATION_SOURCE_FIELDS = new Set(['summary_fr_by', 'summary_ar_by']);

/** CSV columns for the events bulk file, in order. Long prose stays in JSONL. */
export const EVENT_CSV_COLUMNS = [
	'kind',
	'id',
	'record_hash',
	'date',
	'date_end',
	'title_en',
	'title_fr',
	'title_ar',
	'category',
	'subcategory',
	'location',
	'documents',
	'materials',
	'causes',
	'consequences',
	'rupture',
	'summary_en',
	'summary_fr',
	'summary_ar',
	'actors',
	'institutions',
	'contested_count',
	'merged_into',
	'basis',
	'confidence',
	'verification',
	'source_relation',
	'attributed_to',
	'sources',
	'source_count',
	'evidence_count',
	'dispute_count',
	'support_summary',
	'contested',
	'correction_count',
	'url'
] as const;

export interface SourceRow {
	id: string;
	title: string;
	publisher: string;
	date?: string;
	url: string;
	archive_url?: string;
	tier: number;
	lang: string;
	excerpt?: string;
	excerpt_fr?: string;
	excerpt_ar?: string;
	[key: string]: unknown;
}

export interface CorrectionLineRef {
	id: string;
	decided?: string;
	intent?: string;
	outcome?: string;
	url: string;
}

export interface CorrectionsInfo {
	lines: number;
	sha256: string;
	head: string;
	outcomes: Record<string, number>;
	/** Register lines grouped by target record id, newest first. */
	byRecord: Map<string, CorrectionLineRef[]>;
	/** The register file bytes, mirrored into the tree before checksums. */
	bytes: Buffer;
}

export interface ReleaseOptions {
	release: string;
	commit: string | null;
	dataset: {
		meta?: Record<string, unknown>;
		events: Record<string, unknown>[];
		sources: SourceRow[];
		verifications?: unknown[];
		[key: string]: unknown;
	};
	previous?: string | null;
	baseUrl?: string;
	lockHash?: string | null;
	engineVersion?: string | null;
	engineCommit?: string | null;
	/** null when the corrections register does not exist at this commit. */
	corrections?: CorrectionsInfo | null;
	changelog?: string | null;
	codeLicense?: string | null;
	dataLicense?: string | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
	return typeof v === 'string' && v !== '' ? v : undefined;
}

function arr(v: unknown): unknown[] {
	return Array.isArray(v) ? v : [];
}

/** Canonical JSON bytes for hashing: deep key sort through the engine. */
export function canonicalJson(value: unknown): string {
	return JSON.stringify(engine.canonical.project(value), null, 2) + '\n';
}

export function sha256Hex(data: string | Buffer): string {
	return createHash('sha256').update(data).digest('hex');
}

export function recordHash(kind: string, id: string, claim: unknown, envelope: unknown): string {
	return `sha256:${sha256Hex(canonicalJson({ kind, id, claim, envelope }))}`;
}

export function envelopeHash(envelope: unknown): string {
	return `sha256:${sha256Hex(canonicalJson(envelope))}`;
}

function isoDate(ms: unknown): string | null {
	if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
	const d = new Date(ms);
	return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function disputeIsOpen(d: Record<string, unknown>): boolean {
	// A dispute with no status field is unresolved in the data as authored.
	return d.status === undefined || d.status === 'open';
}

function nestedText(raw: Record<string, unknown>, base: string): Record<string, string> | undefined {
	const out: Record<string, string> = {};
	const en = base === 'summary' ? str(raw.summary) : str(raw[`${base}_en`]);
	if (en !== undefined) out.en = en;
	const fr = str(raw[`${base}_fr`]);
	if (fr !== undefined) out.fr = fr;
	const ar = str(raw[`${base}_ar`]);
	if (ar !== undefined) out.ar = ar;
	return Object.keys(out).length ? out : undefined;
}

export interface ProjectContext {
	release: string;
	baseUrl: string;
	commit: string | null;
	datasetHash: string;
	sourceById: Map<string, SourceRow>;
	corrections: CorrectionsInfo | null;
}

/** One cited source as the inline summary inside a claim record. */
export function sourceSummary(source: SourceRow, ctx: { release: string; baseUrl: string }): Record<string, unknown> {
	return {
		id: source.id,
		title: source.title,
		publisher: source.publisher,
		date: source.date ?? null,
		tier: source.tier,
		lang: source.lang,
		url: source.url,
		archive_url: source.archive_url ?? null,
		file: `${ctx.baseUrl}/v1/${ctx.release}/sources/${source.id}.json`
	};
}

function sourceProjection(source: SourceRow): Record<string, unknown> {
	const excerpt: Record<string, string> = {};
	if (source.excerpt !== undefined) excerpt.en = source.excerpt;
	if (source.excerpt_fr !== undefined) excerpt.fr = source.excerpt_fr;
	if (source.excerpt_ar !== undefined) excerpt.ar = source.excerpt_ar;
	const body: Record<string, unknown> = {
		title: source.title,
		publisher: source.publisher,
		date: source.date ?? null,
		tier: source.tier,
		lang: source.lang,
		url: source.url,
		archive_url: source.archive_url ?? null
	};
	if (Object.keys(excerpt).length) body.excerpt = excerpt;
	return body;
}

/**
 * Project one dataset event into the API record shape. Throws on a sourceless
 * claim, an unresolved source id, an invalid basis, or any dataset field the
 * allowlist does not name. The dataset build enforces most of this already;
 * the release projection enforces it again so the tree cannot drift from the
 * rules by importing a looser copy of the data.
 */
export function projectEvent(
	raw: Record<string, unknown>,
	ctx: ProjectContext
): Record<string, unknown> {
	const id = str(raw.id);
	if (!id) throw new Error('release-tree: event without an id');
	if (missingSourceCitation('event', { id, sources: arr(raw.sources) as string[] })) {
		throw new Error(`release-tree: event "${id}" cites no source and carries no live exception`);
	}
	const basis = str(raw.basis);
	if (!basis || !BASES.has(basis)) {
		throw new Error(`release-tree: event "${id}" has no valid basis (got ${JSON.stringify(raw.basis)})`);
	}

	const allowed = new Set([
		...EVENT_CLAIM_SOURCE_FIELDS,
		...EVENT_ENVELOPE_SOURCE_FIELDS,
		...EVENT_DERIVED_SOURCE_FIELDS,
		...EVENT_TRANSLATION_SOURCE_FIELDS
	]);
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			throw new Error(
				`release-tree: event "${id}" carries field "${key}", which the release allowlist does not name`
			);
		}
	}

	const claim: Record<string, unknown> = {};
	claim.date = raw.date ?? null;
	if (raw.date_end !== undefined) claim.date_end = raw.date_end;
	const title = nestedText(raw, 'title');
	if (title) claim.title = title;
	claim.category = raw.category ?? null;
	if (raw.subcategory !== undefined) claim.subcategory = raw.subcategory;
	claim.location = arr(raw.location);
	if (raw.impact !== undefined) claim.impact = raw.impact;
	claim.documents = arr(raw.documents);
	claim.materials = arr(raw.materials);
	claim.causes = arr(raw.causes);
	claim.consequences = arr(raw.consequences);
	claim.rupture = raw.rupture === true;
	const summary = nestedText(raw, 'summary');
	if (summary) claim.summary = summary;
	claim.actors = arr(raw.actors);
	claim.institutions = arr(raw.institutions);
	claim.contested = arr(raw.contested);
	if (raw.merged_into !== undefined) claim.merged_into = raw.merged_into;

	const sources = arr(raw.sources) as string[];
	const disputes = arr(raw.disputes) as Record<string, unknown>[];
	for (const d of disputes) {
		if (d.status !== undefined && !DISPUTE_STATUSES.has(String(d.status))) {
			throw new Error(`release-tree: event "${id}" dispute has invalid status ${JSON.stringify(d.status)}`);
		}
	}

	const envelope: Record<string, unknown> = {
		basis,
		basis_derived: str(raw.basis_derived) ?? basis,
		basis_override_reason: raw.basis_override_reason ?? null,
		confidence: raw.confidence ?? null,
		verification: raw.verification ?? 'unflagged',
		source_relation: raw.source_relation ?? null,
		independence: raw.independence ?? null,
		attributed_to: raw.attributed_to ?? null,
		reasoning: raw.reasoning ?? null,
		falsifiable_by: raw.falsifiable_by ?? null,
		review: raw.review ?? null,
		disputes,
		sources,
		source_exception: null,
		evidence: arr(raw.evidence),
		support: sources.map((source) => ({
			source,
			state: 'unchecked' as SupportState,
			method: null,
			actor: null,
			checked_at: null,
			evidence: [] as number[]
		}))
	};

	const inlineSources = sources.map((sid) => {
		const source = ctx.sourceById.get(sid);
		if (!source) throw new Error(`release-tree: event "${id}" cites unknown source "${sid}"`);
		return sourceSummary(source, ctx);
	});
	// Dispute and contested-framing sources must resolve in the same release.
	for (const d of disputes) {
		const sid = str(d.source);
		if (sid && !ctx.sourceById.get(sid)) {
			throw new Error(`release-tree: event "${id}" dispute cites unknown source "${sid}"`);
		}
	}
	for (const c of arr(raw.contested) as Record<string, unknown>[]) {
		const sid = str(c.source);
		if (sid && !ctx.sourceById.get(sid)) {
			throw new Error(`release-tree: event "${id}" contested framing cites unknown source "${sid}"`);
		}
	}

	const translations: Record<string, string> = {};
	if (str(raw.summary_fr_by)) translations['summary.fr'] = str(raw.summary_fr_by) as string;
	if (str(raw.summary_ar_by)) translations['summary.ar'] = str(raw.summary_ar_by) as string;

	const interval = isRecord(raw.interval) ? raw.interval : null;
	const derived: Record<string, unknown> = {
		interval: interval
			? {
					start_earliest: isoDate(interval.startEarliest),
					start_latest: isoDate(interval.startLatest),
					end_earliest: isoDate(interval.endEarliest),
					end_latest: isoDate(interval.endLatest),
					precision: interval.startPrecision ?? null,
					end_precision: interval.endPrecision ?? null,
					status: interval.status ?? null
				}
			: null,
		contested: disputes.some(disputeIsOpen),
		rests_on_origins:
			typeof raw.restsOnOrigins === 'number' ? raw.restsOnOrigins : typeof raw.origins === 'number' ? raw.origins : null,
		encyclopedia_only: raw.encyclopediaOnly === true
	};

	const corrLines = ctx.corrections?.byRecord.get(id) ?? [];

	return {
		kind: 'event',
		id,
		url: `${ctx.baseUrl}/v1/${ctx.release}/events/${id}.json`,
		page: `https://deeptunisia.org/e/${id}`,
		record_hash: recordHash('event', id, claim, envelope),
		envelope_hash: envelopeHash(envelope),
		claim,
		envelope,
		sources: inlineSources,
		translations,
		corrections: {
			count: corrLines.length,
			lines: corrLines,
			register: ctx.corrections ? `${ctx.baseUrl}/v1/${ctx.release}/corrections.jsonl` : null
		},
		derived
	};
}

function csvCell(v: unknown): string {
	if (v === null || v === undefined) return '';
	let s: string;
	if (typeof v === 'boolean') s = v ? 'true' : 'false';
	else if (Array.isArray(v)) s = v.map((x) => String(x)).join('|');
	else s = String(v);
	return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function eventCsvRow(rec: Record<string, unknown>): string {
	const claim = rec.claim as Record<string, unknown>;
	const env = rec.envelope as Record<string, unknown>;
	const title = isRecord(claim.title) ? claim.title : {};
	const summary = isRecord(claim.summary) ? claim.summary : {};
	const supportSummary = (arr(env.support) as { state: string }[])
		.reduce<Record<string, number>>((m, s) => {
			m[s.state] = (m[s.state] ?? 0) + 1;
			return m;
		}, {});
	const supportText = Object.entries(supportSummary)
		.map(([k, n]) => `${k}:${n}`)
		.join('|');
	const values: Record<string, unknown> = {
		kind: rec.kind,
		id: rec.id,
		record_hash: rec.record_hash,
		date: claim.date,
		date_end: claim.date_end ?? '',
		title_en: title.en ?? '',
		title_fr: title.fr ?? '',
		title_ar: title.ar ?? '',
		category: claim.category,
		subcategory: claim.subcategory ?? '',
		location: claim.location,
		documents: claim.documents,
		materials: claim.materials,
		causes: claim.causes,
		consequences: claim.consequences,
		rupture: claim.rupture,
		summary_en: summary.en ?? '',
		summary_fr: summary.fr ?? '',
		summary_ar: summary.ar ?? '',
		actors: claim.actors,
		institutions: claim.institutions,
		contested_count: arr(claim.contested).length,
		merged_into: claim.merged_into ?? '',
		basis: env.basis,
		confidence: env.confidence,
		verification: env.verification,
		source_relation: env.source_relation ?? '',
		attributed_to: env.attributed_to ?? '',
		sources: env.sources,
		source_count: arr(env.sources).length,
		evidence_count: arr(env.evidence).length,
		dispute_count: arr(env.disputes).length,
		support_summary: supportText,
		contested: (rec.derived as Record<string, unknown>)?.contested,
		correction_count: (rec.corrections as Record<string, unknown>)?.count,
		url: rec.url
	};
	return EVENT_CSV_COLUMNS.map((c) => csvCell(values[c])).join(',');
}

function citableUrl(ctx: ProjectContext, path: string): string {
	return `${ctx.baseUrl}/v1/${ctx.release}/${path}`;
}

interface WrapperCtx extends ProjectContext {
	datasetHashPrefixed: string;
}

function wrap(ctx: WrapperCtx, data: unknown, page?: { limit: number; next: string | null; total: number }): Record<string, unknown> {
	const out: Record<string, unknown> = {
		schema: API_SCHEMA,
		deployment: { id: 'deeptunisia', name: 'DeepTunisia', jurisdiction: 'Tunisia' },
		release: {
			id: ctx.release,
			dataset_hash: ctx.datasetHashPrefixed,
			commit: ctx.commit,
			doi: null,
			concept_doi: null,
			manifest: citableUrl(ctx, 'manifest.json')
		},
		license: {
			id: 'CC-BY-4.0',
			url: 'https://creativecommons.org/licenses/by/4.0/',
			attribution: `DeepTunisia (deeptunisia.org), dataset release ${ctx.release}, CC BY 4.0`
		},
		data
	};
	if (page) out.page = page;
	return out;
}

function jsonFile(value: unknown): Buffer {
	return Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
}

/**
 * Build the whole release tree in memory: map of tree-relative path to bytes.
 * Pure over its inputs (no clock, no file reads), so two builds from the same
 * dataset produce byte-identical trees, gzip headers included.
 */
export function buildReleaseTree(opts: ReleaseOptions): Map<string, Buffer> {
	const release = opts.release;
	if (!/^\d{4}\.\d{2}(\.\d+)?$/.test(release)) {
		throw new Error(`release-tree: release id "${release}" must look like YYYY.MM or YYYY.MM.N`);
	}
	const baseUrl = (opts.baseUrl ?? DATA_HOST).replace(/\/$/, '');
	const meta = isRecord(opts.dataset.meta) ? opts.dataset.meta : {};
	const rawHash = str(meta.datasetHash) ?? '';
	const datasetHashPrefixed = rawHash.startsWith('sha256:') ? rawHash : `sha256:${rawHash}`;
	const sourceById = new Map(opts.dataset.sources.map((s) => [s.id, s]));
	const ctx: WrapperCtx = {
		release,
		baseUrl,
		commit: opts.commit,
		datasetHash: rawHash,
		datasetHashPrefixed,
		sourceById,
		corrections: opts.corrections ?? null
	};

	const events = [...opts.dataset.events].sort((a, b) => String(a.id).localeCompare(String(b.id)));
	const records = events.map((e) => projectEvent(e, ctx));

	const files = new Map<string, Buffer>();
	for (const rec of records) {
		files.set(`events/${rec.id}.json`, jsonFile(wrap(ctx, rec)));
	}

	// Sources the events cite, including dispute and contested-framing sources
	// so every source id named anywhere in a record resolves in this release.
	const citedBy = new Map<string, string[]>();
	const includedSources = new Set<string>();
	for (const rec of records) {
		const env = rec.envelope as Record<string, unknown>;
		for (const sid of arr(env.sources) as string[]) {
			includedSources.add(sid);
			citedBy.set(sid, [...(citedBy.get(sid) ?? []), `event/${rec.id}`]);
		}
		for (const d of arr(env.disputes) as Record<string, unknown>[]) {
			if (str(d.source)) includedSources.add(str(d.source) as string);
		}
		for (const c of arr((rec.claim as Record<string, unknown>).contested) as Record<string, unknown>[]) {
			if (str(c.source)) includedSources.add(str(c.source) as string);
		}
	}
	const sourceRecords: Record<string, unknown>[] = [];
	for (const sid of [...includedSources].sort()) {
		const source = sourceById.get(sid);
		if (!source) throw new Error(`release-tree: cited source "${sid}" is not in the dataset`);
		const body = sourceProjection(source);
		const ids = (citedBy.get(sid) ?? []).sort();
		const rec = {
			kind: 'source',
			id: sid,
			url: `${baseUrl}/v1/${release}/sources/${sid}.json`,
			record_hash: `sha256:${sha256Hex(canonicalJson({ kind: 'source', id: sid, source: body }))}`,
			source: body,
			cited_by: { count: ids.length, ids }
		};
		sourceRecords.push(rec);
		files.set(`sources/${sid}.json`, jsonFile(wrap(ctx, rec)));
	}

	const indexRows = records.map((rec) => {
		const env = rec.envelope as Record<string, unknown>;
		const title = (rec.claim as Record<string, unknown>).title as Record<string, string> | undefined;
		return {
			id: rec.id,
			record_hash: rec.record_hash,
			basis: env.basis,
			confidence: env.confidence,
			label: title?.en ?? rec.id,
			url: rec.url
		};
	});
	files.set(
		'events/index.json',
		jsonFile(wrap(ctx, indexRows, { limit: indexRows.length, next: null, total: indexRows.length }))
	);

	const jsonl = records.map((rec) => JSON.stringify(wrap(ctx, rec))).join('\n') + '\n';
	files.set('bulk/events.jsonl.gz', gzipSync(Buffer.from(jsonl, 'utf8'), { level: 9, mtime: 0 }));

	const csvText = [EVENT_CSV_COLUMNS.join(','), ...records.map(eventCsvRow)].join('\n') + '\n';
	files.set('bulk/events.csv.gz', gzipSync(Buffer.from(csvText, 'utf8'), { level: 9, mtime: 0 }));
	files.set(
		'bulk/events.csv-metadata.json',
		jsonFile({
			'@context': 'http://www.w3.org/ns/csvw',
			license: 'https://creativecommons.org/licenses/by/4.0/',
			release,
			tables: [
				{
					url: 'events.csv',
					tableSchema: {
						columns: EVENT_CSV_COLUMNS.map((name) => ({
							name,
							datatype:
								name === 'rupture' || name === 'contested'
									? 'boolean'
									: name === 'source_count' ||
										  name === 'evidence_count' ||
										  name === 'dispute_count' ||
										  name === 'contested_count' ||
										  name === 'correction_count'
										? 'integer'
										: 'string'
						}))
					}
				}
			]
		})
	);

	if (opts.corrections) files.set('corrections.jsonl', opts.corrections.bytes);
	if (opts.changelog) files.set('api-changelog.md', Buffer.from(opts.changelog, 'utf8'));
	if (opts.codeLicense) files.set('LICENSE', Buffer.from(opts.codeLicense, 'utf8'));
	if (opts.dataLicense) files.set('data/LICENSE', Buffer.from(opts.dataLicense, 'utf8'));

	const year = release.slice(0, 4);
	const month = release.slice(5, 7);
	files.set(
		'CITATION.cff',
		Buffer.from(
			[
				'cff-version: 1.2.0',
				'message: "If you use this dataset, please cite it as below."',
				'type: dataset',
				'title: DeepTunisia dataset',
				`version: ${release}`,
				`date-released: ${year}-${month}-01`,
				'authors:',
				'  - name: DeepTunisia',
				'    affiliation: DeepOntology Collective',
				'license: CC-BY-4.0',
				'url: "https://deeptunisia.org/data"',
				`abstract: "Release ${release} of the DeepTunisia dataset: source-backed events with their evidence envelope, CC BY 4.0."`,
				''
			].join('\n'),
			'utf8'
		)
	);

	const basisCounts: Record<string, number> = { documented: 0, reported: 0, inferred: 0, unsubstantiated: 0 };
	const disputes = { open: 0, adopted: 0, rejected: 0 };
	let supportUnchecked = 0;
	let reviewedHuman = 0;
	let reviewedAgent = 0;
	for (const rec of records) {
		const env = rec.envelope as Record<string, unknown>;
		basisCounts[String(env.basis)] = (basisCounts[String(env.basis)] ?? 0) + 1;
		for (const d of arr(env.disputes) as Record<string, unknown>[]) {
			if (d.status === 'adopted') disputes.adopted++;
			else if (d.status === 'rejected') disputes.rejected++;
			else disputes.open++;
		}
		supportUnchecked += arr(env.support).length;
		const review = isRecord(env.review) ? env.review : null;
		if (review?.actor === 'human') reviewedHuman++;
		else if (review?.actor === 'agent') reviewedAgent++;
	}
	const metaReview = isRecord(meta.review) ? meta.review : {};

	const recordLines: string[] = [];
	for (const rec of records) recordLines.push(`${rec.kind}/${rec.id} ${rec.record_hash}`);
	for (const rec of sourceRecords) recordLines.push(`${rec.kind}/${rec.id} ${rec.record_hash}`);
	recordLines.sort();
	const recordsRoot = `sha256:${sha256Hex(recordLines.map((l) => `${l}\n`).join(''))}`;

	const manifestFiles = [...files.entries()]
		.map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha256Hex(bytes) }))
		.sort((a, b) => a.path.localeCompare(b.path));

	const manifest: Record<string, unknown> = {
		schema: API_SCHEMA,
		release,
		previous: opts.previous ?? null,
		tag: `data-${release}`,
		commit: opts.commit,
		cutoff: isoDate(meta.cutoff),
		dataset_hash: datasetHashPrefixed,
		records_root: recordsRoot,
		lock_hash: opts.lockHash ?? null,
		engine: { name: 'deepepisteme', version: opts.engineVersion ?? null, commit: opts.engineCommit ?? null },
		kinds: ['events'],
		counts: { events: records.length, sources: sourceRecords.length },
		basis_counts: basisCounts,
		review: {
			reviewed_human: reviewedHuman,
			reviewed_agent: reviewedAgent,
			independent: typeof metaReview.independent === 'number' ? metaReview.independent : 0
		},
		support_counts: { unchecked: supportUnchecked },
		disputes,
		corrections: opts.corrections
			? {
					lines: opts.corrections.lines,
					sha256: opts.corrections.sha256,
					head: opts.corrections.head,
					outcomes: opts.corrections.outcomes
				}
			: null,
		files: manifestFiles,
		doi: null,
		concept_doi: null,
		hash_ledger_rows: [],
		withdrawn: []
	};
	files.set('manifest.json', jsonFile(manifest));

	// SHA256SUMS is computed last, in path order, over every other file.
	const byPath = [...files.entries()].sort((a, b) => a[0].localeCompare(b[0]));
	const sumText = byPath.map(([path, bytes]) => `${sha256Hex(bytes)}  ${path}`).join('\n') + '\n';
	files.set('SHA256SUMS', Buffer.from(sumText, 'utf8'));

	return files;
}

/**
 * Read the corrections register when it exists; absent is a normal state today.
 * The head is the sha256 of the last line's bytes (without its line ending),
 * per the API spec. Verifying the register hash chain needs the register's
 * own format, which does not exist yet; when it lands, the chain recheck
 * belongs here, before anything is mirrored.
 */
export function readCorrectionsRegister(root: string, baseUrl: string, release: string): CorrectionsInfo | null {
	const path = join(root, 'ledger', 'corrections.jsonl');
	if (!existsSync(path)) return null;
	const bytes = readFileSync(path);
	const text = bytes.toString('utf8');
	const rawLines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
	const byRecord = new Map<string, CorrectionLineRef[]>();
	const outcomes: Record<string, number> = {};
	let head = `sha256:${sha256Hex('')}`;
	rawLines.forEach((line, i) => {
		head = `sha256:${sha256Hex(line)}`;
		let parsed: Record<string, unknown> = {};
		try {
			parsed = JSON.parse(line) as Record<string, unknown>;
		} catch {
			throw new Error(`release-tree: ledger/corrections.jsonl line ${i + 1} is not JSON`);
		}
		if (str(parsed.outcome)) outcomes[str(parsed.outcome) as string] = (outcomes[str(parsed.outcome) as string] ?? 0) + 1;
		const target = isRecord(parsed.target) ? parsed.target : null;
		const targetId =
			typeof parsed.target === 'string'
				? parsed.target
				: target && str(target.id)
					? (str(target.id) as string)
					: str(parsed.target_id);
		const lineId = str(parsed.id);
		if (targetId && lineId) {
			const entry = {
				id: lineId,
				decided: str(parsed.decided),
				intent: str(parsed.intent),
				outcome: str(parsed.outcome),
				url: `${baseUrl.replace(/\/$/, '')}/v1/${release}/corrections/${lineId}.json`
			};
			const list = byRecord.get(targetId) ?? [];
			list.unshift(entry);
			byRecord.set(targetId, list);
		}
	});
	return { lines: rawLines.length, sha256: `sha256:${sha256Hex(bytes)}`, head, outcomes, byRecord, bytes };
}

function argValue(argv: string[], name: string): string | undefined {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv: string[]): void {
	const here = dirname(fileURLToPath(import.meta.url));
	const root = join(here, '..');

	const kindsArg = argValue(argv, '--kinds') ?? 'events';
	if (kindsArg !== 'events') {
		throw new Error(`release-tree: this slice builds only --kinds events (got "${kindsArg}"); other kinds are a later phase`);
	}
	const now = new Date();
	const release =
		argValue(argv, '--release') ?? `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
	const datasetPath = argValue(argv, '--dataset') ?? join(root, 'static', 'dataset.json');
	if (!existsSync(datasetPath)) {
		throw new Error(`release-tree: dataset not found at ${datasetPath}; run \`npm run data\` first`);
	}
	const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as ReleaseOptions['dataset'];
	let engineVersion: string | null = null;
	try {
		const pkg = JSON.parse(
			readFileSync(join(root, 'node_modules', 'deepepisteme', 'package.json'), 'utf8')
		) as { version?: string };
		engineVersion = pkg.version ?? null;
	} catch {
		engineVersion = null;
	}

	let commit: string | null = null;
	try {
		commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
	} catch {
		commit = null;
	}
	const lockPath = join(root, 'package-lock.json');
	const lockHash = existsSync(lockPath) ? `sha256:${sha256Hex(readFileSync(lockPath))}` : null;
	const changelogPath = join(root, 'docs', 'api-changelog.md');
	const changelog = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : null;
	const codeLicensePath = join(root, 'LICENSE');
	const dataLicensePath = join(root, 'data', 'LICENSE');
	const baseUrl = argValue(argv, '--base-url') ?? DATA_HOST;

	const files = buildReleaseTree({
		release,
		commit,
		dataset,
		previous: argValue(argv, '--previous') ?? null,
		baseUrl,
		lockHash,
		engineVersion,
		engineCommit: null,
		corrections: readCorrectionsRegister(root, baseUrl, release),
		changelog,
		codeLicense: existsSync(codeLicensePath) ? readFileSync(codeLicensePath, 'utf8') : null,
		dataLicense: existsSync(dataLicensePath) ? readFileSync(dataLicensePath, 'utf8') : null
	});

	const outArg = argValue(argv, '--out');
	const outDir = outArg ? resolve(root, outArg) : join(root, 'release', 'v1', release);
	if (existsSync(outDir) && !argv.includes('--force')) {
		throw new Error(`release-tree: ${outDir} already exists; pass --force to rebuild it (published releases are immutable)`);
	}
	if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
	mkdirSync(outDir, { recursive: true });
	for (const [path, bytes] of [...files.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
		const target = join(outDir, path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, bytes);
	}
	const manifest = JSON.parse(files.get('manifest.json')?.toString('utf8') ?? '{}') as { counts?: Record<string, number> };
	console.log(
		`release-tree: release ${release} written to ${outDir} (${manifest.counts?.events ?? 0} events, ${manifest.counts?.sources ?? 0} sources, ${files.size} files)`
	);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	try {
		main(process.argv.slice(2));
	} catch (e) {
		console.error(e instanceof Error ? e.message : e);
		process.exit(1);
	}
}
