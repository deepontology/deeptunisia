/**
 * Builds one immutable public data release tree (file tier) from the
 * generated dataset: per-record JSON files under a release id for every
 * shipped kind, the full source register, changes against the previous
 * release when one is supplied, bulk JSONL and CSV, a manifest, checksums
 * and a citation file. Hosting is not this module's business: the tree is a
 * directory a release workflow later uploads unchanged, and any reader can
 * recheck it offline with scripts/release-verify.ts.
 *
 * The record shape follows the public API schema `deepepisteme.api/1.0`: a
 * wrapper naming the deployment, the release and the licence, and a record
 * split into claim, envelope and derived blocks. This builder is
 * DeepTunisia-local for now: the engine now carries a publish module with
 * the same contract, but this deployment has not bumped its engine pin yet,
 * so the projection still lives here in the deployment's own shape (events
 * nest title and summary by language; other kinds keep authored field names).
 * The per-kind allowlist below is deny by default: a dataset field the
 * allowlist does not name fails the build instead of reaching readers.
 * Dedupe onto the engine module is a later step, after the pin bump.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { parse as parseYaml } from 'yaml';
import { engine } from './engine.ts';
import { deriveBasis } from './schema.ts';
import { missingSourceCitation } from 'deepepisteme/kernel';

export const API_SCHEMA = 'deepepisteme.api/1.0';
export const DATA_HOST = 'https://data.deeptunisia.org';

export const SUPPORT_STATES = ['supported', 'partly', 'contradicted', 'not-stated', 'unreadable', 'unchecked'] as const;
export type SupportState = (typeof SUPPORT_STATES)[number];

const BASES = new Set(['documented', 'reported', 'inferred', 'unsubstantiated']);
const DISPUTE_STATUSES = new Set(['open', 'adopted', 'rejected']);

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

/** Optional envelope fields: translations of envelope prose, only when the record carries them. */
export const ENVELOPE_OPTIONAL_FIELDS = [
	'reasoning_fr',
	'reasoning_ar',
	'falsifiable_by_fr',
	'falsifiable_by_ar'
] as const;

const ENVELOPE_SOURCE_FIELDS = new Set([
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

/** Dataset-computed fields the projection converts into `derived` or drops. */
const GLOBAL_DERIVED_FIELDS = new Set(['interval', 'restsOnOrigins', 'encyclopediaOnly', 'origins']);

const TRANSLATION_SUFFIXES = ['_fr_by', '_ar_by'] as const;

export interface KindSpec {
	/** File-tier segment: `events`, `people`, `world-claims`. */
	segment: string;
	/** Singular kind name used in hashes, refs and the manifest. */
	kind: string;
	/** Key of the collection in the generated dataset. */
	datasetKey: string;
	/** `claim` carries a full envelope; `generic` publishes authored fields with a null envelope. */
	mode: 'claim' | 'generic';
	/** Authored claim fields, in emitted order. The allowlist, deny by default. */
	claimFields: readonly string[];
	/** Dataset-computed fields beyond the global derived set, dropped after conversion. */
	derivedFields?: readonly string[];
}

const EVENT_CLAIM_SOURCE_FIELDS = [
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
] as const;

export const KIND_SPECS: readonly KindSpec[] = [
	{
		segment: 'institutions',
		kind: 'institution',
		datasetKey: 'institutions',
		mode: 'claim',
		claimFields: [
			'name_en', 'name_fr', 'name_ar', 'aliases', 'type', 'layer', 'parent', 'active',
			'order', 'abbr', 'iso2', 'seat', 'seat_split', 'summary', 'summary_fr', 'summary_ar',
			'notes', 'notes_fr', 'notes_ar'
		],
		derivedFields: ['timeline', 'group']
	},
	{
		segment: 'people',
		kind: 'person',
		datasetKey: 'people',
		mode: 'claim',
		claimFields: [
			'name_en', 'name_fr', 'name_ar', 'aliases', 'nationality', 'layers', 'tagline',
			'tagline_fr', 'tagline_ar', 'summary', 'summary_fr', 'summary_ar', 'trajectory',
			'trajectory_fr', 'trajectory_ar', 'notes', 'notes_fr', 'notes_ar', 'birth', 'death'
		],
		derivedFields: [
			'timeline', 'group', 'trajectoryDerived', 'birthResolved', 'deathResolved',
			'positionIds', 'institutionsTouched', 'layerCount', 'seniorYears', 'erasSpanned',
			'peakAuthority'
		]
	},
	{
		segment: 'positions',
		kind: 'position',
		datasetKey: 'positions',
		mode: 'claim',
		claimFields: [
			'role', 'holder', 'acting', 'start', 'end', 'predecessor', 'constituency',
			'notes', 'notes_fr', 'notes_ar'
		],
		derivedFields: [
			'datesInferred', 'years', 'roleTitle', 'roleTitleFr', 'roleTitleAr', 'institution',
			'authority', 'layer', 'row', 'predecessorDerived', 'successorDerived'
		]
	},
	{
		segment: 'relationships',
		kind: 'relationship',
		datasetKey: 'relationships',
		mode: 'claim',
		claimFields: [
			'from', 'to', 'type', 'subtype', 'start', 'end', 'description', 'description_fr',
			'description_ar', 'notes', 'notes_fr', 'notes_ar', 'equity', 'influence'
		],
		derivedFields: ['direction']
	},
	{
		segment: 'events',
		kind: 'event',
		datasetKey: 'events',
		mode: 'claim',
		claimFields: EVENT_CLAIM_SOURCE_FIELDS
	},
	{
		segment: 'agreements',
		kind: 'agreement',
		datasetKey: 'agreements',
		mode: 'claim',
		claimFields: [
			'title_en', 'title_fr', 'title_ar', 'kind', 'parties', 'signed', 'in_force',
			'text_url', 'summary', 'summary_fr', 'summary_ar'
		]
	},
	{
		segment: 'world-claims',
		kind: 'world-claim',
		datasetKey: 'worldClaims',
		mode: 'claim',
		claimFields: [
			'entity', 'claim', 'claim_fr', 'claim_ar', 'assessment', 'assessment_fr',
			'assessment_ar', 'notes', 'notes_fr', 'notes_ar'
		]
	},
	{
		segment: 'companies',
		kind: 'company',
		datasetKey: 'companies',
		mode: 'claim',
		claimFields: [
			'legal_name_en', 'legal_name_fr', 'legal_name_ar', 'legal_form', 'status',
			'state_owned', 'founded', 'capital', 'activities', 'notes', 'notes_fr', 'notes_ar'
		]
	},
	{
		segment: 'contracts',
		kind: 'contract',
		datasetKey: 'contracts',
		mode: 'claim',
		claimFields: [
			'title_en', 'title_fr', 'title_ar', 'kind', 'institution', 'winner', 'losers',
			'financing', 'status', 'location', 'procurement', 'award', 'start', 'end',
			'notes', 'notes_fr', 'notes_ar'
		]
	},
	{
		segment: 'licences',
		kind: 'licence',
		datasetKey: 'licences',
		mode: 'claim',
		claimFields: [
			'holder', 'issuer', 'kind', 'grant', 'status', 'term', 'scope', 'fees',
			'notes', 'notes_fr', 'notes_ar'
		]
	},
	{
		segment: 'vacancies',
		kind: 'vacancy',
		datasetKey: 'vacancies',
		mode: 'claim',
		claimFields: ['role', 'start', 'end', 'notes', 'notes_fr', 'notes_ar']
	},
	{
		segment: 'declarations',
		kind: 'declaration',
		datasetKey: 'declarations',
		mode: 'claim',
		claimFields: [
			'declarer', 'date', 'kind', 'jurisdiction', 'body', 'status', 'summary',
			'summary_fr', 'summary_ar', 'notes', 'notes_fr', 'notes_ar'
		]
	},
	{
		segment: 'education',
		kind: 'education',
		datasetKey: 'education',
		mode: 'claim',
		claimFields: [
			'person', 'institution', 'degree_en', 'degree_fr', 'degree_ar', 'kind', 'field',
			'field_fr', 'field_ar', 'start', 'end', 'notes', 'notes_fr', 'notes_ar'
		]
	},
	{
		segment: 'regions',
		kind: 'region',
		datasetKey: 'regions',
		mode: 'claim',
		claimFields: [
			'kind', 'name_en', 'name_fr', 'name_ar', 'parent', 'code', 'created',
			'notes', 'notes_fr', 'notes_ar'
		],
		derivedFields: ['createdEarliest', 'createdLatest']
	},
	{
		segment: 'places',
		kind: 'place',
		datasetKey: 'places',
		mode: 'claim',
		claimFields: [
			'kind', 'name_en', 'name_fr', 'name_ar', 'parent', 'coordinates', 'asset',
			'owner', 'notes', 'notes_fr', 'notes_ar'
		]
	},
	{
		segment: 'eras',
		kind: 'era',
		datasetKey: 'eras',
		mode: 'generic',
		claimFields: [
			'label_en', 'label_fr', 'label_ar', 'start', 'end', 'thesis', 'thesis_fr',
			'thesis_ar', 'formula', 'accent', 'sources', 'confidence', 'attributed_to',
			'reasoning', 'reasoning_fr', 'reasoning_ar', 'falsifiable_by', 'falsifiable_by_fr',
			'falsifiable_by_ar'
		]
	},
	{
		segment: 'roles',
		kind: 'role',
		datasetKey: 'roles',
		mode: 'generic',
		claimFields: [
			'title_en', 'title_fr', 'title_ar', 'institution', 'authority', 'region', 'row',
			'seats', 'summary', 'summary_fr', 'summary_ar', 'sources'
		]
	},
	{
		segment: 'questions',
		kind: 'question',
		datasetKey: 'questions',
		mode: 'generic',
		claimFields: [
			'question', 'question_fr', 'question_ar', 'kind', 'status', 'relates_to',
			'references', 'answer', 'answer_fr', 'answer_ar', 'notes', 'notes_fr', 'notes_ar',
			'sources', 'basis', 'confidence', 'verification', 'reasoning', 'falsifiable_by',
			'attributed_to'
		]
	},
	{
		segment: 'hypotheses',
		kind: 'hypothesis',
		datasetKey: 'hypotheses',
		mode: 'generic',
		claimFields: [
			'label', 'label_fr', 'label_ar', 'statement', 'statement_fr', 'statement_ar',
			'support', 'reasoning', 'reasoning_fr', 'reasoning_ar', 'falsifiable_by',
			'falsifiable_by_fr', 'falsifiable_by_ar', 'sources', 'references', 'evidence'
		]
	}
];

/** Claim keys as emitted for events (nested title/summary), for verifier allowlist checks. */
export const EVENT_CLAIM_OUTPUT_FIELDS = [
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

export const SPEC_BY_SEGMENT = new Map(KIND_SPECS.map((s) => [s.segment, s]));
export const SEGMENT_BY_KIND = new Map(KIND_SPECS.map((s) => [s.kind, s.segment]));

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

export const STANDARD_ENVELOPE_CSV_COLUMNS = [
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
	'correction_count'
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
	byRecord: Map<string, CorrectionLineRef[]>;
	bytes: Buffer;
}

export interface SourceExceptionEntry {
	reason: string;
	expires: string;
}

export interface ReleaseOptions {
	release: string;
	commit: string | null;
	dataset: {
		meta?: Record<string, unknown>;
		sources: SourceRow[];
		verifications?: unknown[];
		[key: string]: unknown;
	};
	/** File-tier segments to ship. Default: every spec kind with records in the dataset. */
	kinds?: readonly string[];
	previous?: string | null;
	/** Previous release record hashes (`kind/id` to record_hash), for changes.jsonl. */
	previousHashes?: ReadonlyMap<string, string>;
	baseUrl?: string;
	lockHash?: string | null;
	engineVersion?: string | null;
	engineCommit?: string | null;
	corrections?: CorrectionsInfo | null;
	/** Live no-source exceptions keyed `${kind}:${id}`, from the deployment register. */
	exceptedNoSource?: ReadonlyMap<string, SourceExceptionEntry>;
	changelog?: string | null;
	codeLicense?: string | null;
	dataLicense?: string | null;
	/** The generated dataset.json bytes, shipped as bulk/dataset.json.gz. */
	datasetBytes?: Buffer | string | null;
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

/** Gzip with a fixed header timestamp, so identical inputs give identical bytes. */
function gzipDeterministic(bytes: Buffer): Buffer {
	const opts = { level: 9, mtime: 0 } as unknown as Parameters<typeof gzipSync>[1];
	return gzipSync(bytes, opts);
}

function collectTranslations(raw: Record<string, unknown>): Record<string, string> {
	const translations: Record<string, string> = {};
	for (const key of Object.keys(raw)) {
		for (const suf of TRANSLATION_SUFFIXES) {
			if (key.endsWith(suf)) {
				const tier = str(raw[key]);
				if (tier) translations[`${key.slice(0, -suf.length)}.${suf.slice(1, -3)}`] = tier;
			}
		}
	}
	return translations;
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
	exceptedNoSource?: ReadonlyMap<string, SourceExceptionEntry>;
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

function derivedOf(raw: Record<string, unknown>): Record<string, unknown> {
	const interval = isRecord(raw.interval) ? raw.interval : null;
	return {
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
		rests_on_origins:
			typeof raw.restsOnOrigins === 'number' ? raw.restsOnOrigins : typeof raw.origins === 'number' ? raw.origins : null,
		encyclopedia_only: raw.encyclopediaOnly === true
	};
}

function checkDisputes(kind: string, id: string, disputes: Record<string, unknown>[]): void {
	for (const d of disputes) {
		if (d.status !== undefined && !DISPUTE_STATUSES.has(String(d.status))) {
			throw new Error(`release-tree: ${kind} "${id}" dispute has invalid status ${JSON.stringify(d.status)}`);
		}
	}
}

function resolveDisputeSources(
	kind: string,
	id: string,
	ctx: ProjectContext,
	disputes: Record<string, unknown>[]
): void {
	for (const d of disputes) {
		const sid = str(d.source);
		if (sid && !ctx.sourceById.get(sid)) {
			throw new Error(`release-tree: ${kind} "${id}" dispute cites unknown source "${sid}"`);
		}
	}
}

function assertAllowedKeys(spec: KindSpec, raw: Record<string, unknown>, id: string): void {
	// Generic kinds have no envelope, so envelope-only field names are not
	// allowlisted for them: an authored disputes/review on a role would be
	// dropped silently if it passed here. Their curated claimFields list
	// already names the envelope-shaped fields they legitimately carry.
	const envelopeBases = spec.mode === 'claim' ? [...ENVELOPE_SOURCE_FIELDS] : [];
	const allowed = new Set<string>([
		'id',
		...spec.claimFields,
		...envelopeBases,
		...GLOBAL_DERIVED_FIELDS,
		...(spec.derivedFields ?? [])
	]);
	// Translated siblings of claim (and, for claim kinds, envelope) prose
	// fields, the same pattern the schemas' translatable spreads declare.
	// No blanket suffix rule: a tier marker for a field nobody recognizes
	// fails here instead of reaching the translations map.
	for (const base of [...spec.claimFields, ...envelopeBases]) {
		allowed.add(`${base}_fr`);
		allowed.add(`${base}_ar`);
		allowed.add(`${base}_fr_by`);
		allowed.add(`${base}_ar_by`);
	}
	for (const key of Object.keys(raw)) {
		if (!allowed.has(key)) {
			throw new Error(
				`release-tree: ${spec.kind} "${id}" carries field "${key}", which the release allowlist does not name`
			);
		}
	}
}

function buildEnvelope(
	spec: KindSpec,
	raw: Record<string, unknown>,
	id: string,
	ctx: ProjectContext
): Record<string, unknown> {
	const sources = arr(raw.sources).filter((s): s is string => typeof s === 'string');
	const confidence = str(raw.confidence) ?? 'B';
	if (!['A', 'B', 'C', 'D'].includes(confidence)) {
		throw new Error(`release-tree: ${spec.kind} "${id}" confidence ${JSON.stringify(raw.confidence)} is not A to D`);
	}
	const verification = str(raw.verification) ?? 'unflagged';
	const derivedBasis = deriveBasis(
		confidence as 'A' | 'B' | 'C' | 'D',
		verification as 'unflagged' | 'verified' | 'needs-primary-source' | 'disputed',
		undefined
	);
	const authored = str(raw.basis);
	if (authored !== undefined && !BASES.has(authored)) {
		throw new Error(`release-tree: ${spec.kind} "${id}" basis ${JSON.stringify(raw.basis)} is not in the closed enum`);
	}
	const basis = authored ?? derivedBasis;

	let sourceException: Record<string, unknown> | null = null;
	if (missingSourceCitation(spec.kind, { id, sources })) {
		const entry = ctx.exceptedNoSource?.get(`${spec.kind}:${id}`);
		if (!entry) {
			throw new Error(
				`release-tree: ${spec.kind} "${id}" cites no source and carries no live exception`
			);
		}
		sourceException = {
			register: 'data/source-exceptions.yaml',
			entry: `${spec.kind}:${id}`,
			reason: entry.reason,
			expires: entry.expires
		};
	}

	const disputes = arr(raw.disputes).filter(isRecord) as Record<string, unknown>[];
	checkDisputes(spec.kind, id, disputes);
	for (const sid of sources) {
		if (!ctx.sourceById.get(sid)) {
			throw new Error(`release-tree: ${spec.kind} "${id}" cites unknown source "${sid}"`);
		}
	}
	resolveDisputeSources(spec.kind, id, ctx, disputes);

	return {
		basis,
		basis_derived: str(raw.basis_derived) ?? derivedBasis,
		basis_override_reason: raw.basis_override_reason ?? null,
		confidence,
		verification,
		source_relation: raw.source_relation ?? null,
		independence: raw.independence ?? null,
		attributed_to: raw.attributed_to ?? null,
		reasoning: raw.reasoning ?? null,
		...(str(raw.reasoning_fr) ? { reasoning_fr: raw.reasoning_fr } : {}),
		...(str(raw.reasoning_ar) ? { reasoning_ar: raw.reasoning_ar } : {}),
		falsifiable_by: raw.falsifiable_by ?? null,
		...(str(raw.falsifiable_by_fr) ? { falsifiable_by_fr: raw.falsifiable_by_fr } : {}),
		...(str(raw.falsifiable_by_ar) ? { falsifiable_by_ar: raw.falsifiable_by_ar } : {}),
		review: raw.review ?? null,
		disputes,
		sources,
		source_exception: sourceException,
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
}

function eventClaim(raw: Record<string, unknown>): Record<string, unknown> {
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
	return claim;
}

/**
 * Project one dataset record into the API record shape. Throws on a
 * sourceless claim, an unresolved source id, an invalid basis, or any
 * dataset field the allowlist does not name.
 */
export function projectRecord(
	spec: KindSpec,
	raw: Record<string, unknown>,
	ctx: ProjectContext
): Record<string, unknown> {
	const id = str(raw.id);
	if (!id) throw new Error(`release-tree: ${spec.kind} without an id`);
	assertAllowedKeys(spec, raw, id);

	if (spec.kind === 'event') {
		for (const c of arr(raw.contested) as Record<string, unknown>[]) {
			const sid = str(c.source);
			if (sid && !ctx.sourceById.get(sid)) {
				throw new Error(`release-tree: event "${id}" contested framing cites unknown source "${sid}"`);
			}
		}
	}

	const claim: Record<string, unknown> = {};
	if (spec.kind === 'event') {
		Object.assign(claim, eventClaim(raw));
	} else {
		for (const field of spec.claimFields) {
			if (field in raw && raw[field] !== undefined) claim[field] = raw[field];
		}
		if (spec.mode === 'generic') {
			for (const sid of arr(raw.sources).filter((s): s is string => typeof s === 'string')) {
				if (!ctx.sourceById.get(sid)) {
					throw new Error(`release-tree: ${spec.kind} "${id}" cites unknown source "${sid}"`);
				}
			}
		}
	}

	const isClaim = spec.mode === 'claim';
	const envelope = isClaim ? buildEnvelope(spec, raw, id, ctx) : null;
	const derived = derivedOf(raw);
	if (isClaim) {
		derived.contested = (arr(raw.disputes).filter(isRecord) as Record<string, unknown>[]).some(disputeIsOpen);
	}

	const corrLines = ctx.corrections?.byRecord.get(id) ?? [];
	const out: Record<string, unknown> = {
		kind: spec.kind,
		id,
		url: `${ctx.baseUrl}/v1/${ctx.release}/${spec.segment}/${id}.json`,
		page: `https://deeptunisia.org/e/${id}`,
		record_hash: recordHash(spec.kind, id, claim, envelope),
		envelope_hash: envelope !== null ? envelopeHash(envelope) : null,
		claim,
		envelope,
		translations: collectTranslations(raw),
		corrections: {
			count: corrLines.length,
			lines: corrLines,
			register: ctx.corrections ? `${ctx.baseUrl}/v1/${ctx.release}/corrections.jsonl` : null
		},
		derived
	};
	if (isClaim && envelope !== null) {
		out.sources = (arr(envelope.sources) as string[]).map((sid) => {
			const source = ctx.sourceById.get(sid);
			if (!source) throw new Error(`release-tree: ${spec.kind} "${id}" cites unknown source "${sid}"`);
			return sourceSummary(source, ctx);
		});
	}
	return out;
}

/** Backwards-compatible single-kind projector for events. */
export function projectEvent(raw: Record<string, unknown>, ctx: ProjectContext): Record<string, unknown> {
	const spec = SPEC_BY_SEGMENT.get('events') as KindSpec;
	return projectRecord(spec, raw, ctx);
}

function csvCell(v: unknown): string {
	if (v === null || v === undefined) return '';
	let s: string;
	if (typeof v === 'boolean') s = v ? 'true' : 'false';
	else if (Array.isArray(v)) {
		s = v.some((x) => typeof x === 'object' && x !== null) ? JSON.stringify(v) : v.map((x) => String(x)).join('|');
	} else if (typeof v === 'object') s = JSON.stringify(v);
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

function genericCsvRow(rec: Record<string, unknown>, claimColumns: readonly string[]): string {
	const claim = rec.claim as Record<string, unknown>;
	const env = isRecord(rec.envelope) ? rec.envelope : null;
	const values: Record<string, unknown> = { kind: rec.kind, id: rec.id, record_hash: rec.record_hash, url: rec.url ?? '' };
	for (const col of claimColumns) values[col] = claim[col];
	if (env) {
		const supportSummary = (arr(env.support) as Record<string, unknown>[])
			.reduce<Record<string, number>>((m, s) => {
				const state = String(s.state);
				m[state] = (m[state] ?? 0) + 1;
				return m;
			}, {});
		values.basis = env.basis;
		values.confidence = env.confidence;
		values.verification = env.verification;
		values.source_relation = env.source_relation ?? '';
		values.attributed_to = env.attributed_to ?? '';
		values.sources = env.sources;
		values.source_count = arr(env.sources).length;
		values.evidence_count = arr(env.evidence).length;
		values.dispute_count = arr(env.disputes).length;
		values.support_summary = Object.entries(supportSummary)
			.map(([k, n]) => `${k}:${n}`)
			.join('|');
		values.contested = (rec.derived as Record<string, unknown>)?.contested;
		values.correction_count = (rec.corrections as Record<string, unknown>)?.count;
	}
	const columns = ['kind', 'id', 'record_hash', ...claimColumns, ...(env ? STANDARD_ENVELOPE_CSV_COLUMNS : []), 'url'];
	return columns.map((c) => csvCell(values[c])).join(',');
}

function csvwFor(segment: string, columns: readonly string[], release: string, licenseUrl: string): Buffer {
	return Buffer.from(
		JSON.stringify(
			{
				'@context': 'http://www.w3.org/ns/csvw',
				license: licenseUrl,
				release,
				tables: [
					{
						url: `${segment}.csv`,
						tableSchema: {
							columns: columns.map((name) => ({
								name,
								datatype:
									name === 'contested'
										? 'boolean'
										: name === 'source_count' ||
												name === 'evidence_count' ||
												name === 'dispute_count' ||
												name === 'correction_count'
											? 'integer'
											: 'string'
							}))
						}
					}
				]
			},
			null,
			2
		) + '\n',
		'utf8'
	);
}

function labelOf(rec: Record<string, unknown>): string {
	const claim = isRecord(rec.claim) ? rec.claim : {};
	const title = isRecord(claim.title) ? claim.title : null;
	const candidates: unknown[] = [
		title?.en,
		claim.title_en,
		typeof claim.title === 'string' ? claim.title : undefined,
		claim.name_en,
		claim.name,
		claim.label_en,
		claim.label,
		claim.legal_name_en
	];
	const found = candidates.find((v) => typeof v === 'string' && v !== '');
	return typeof found === 'string' ? found : String(rec.id);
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
			manifest: `${ctx.baseUrl}/v1/${ctx.release}/manifest.json`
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
		corrections: opts.corrections ?? null,
		exceptedNoSource: opts.exceptedNoSource
	};

	const specs = resolveSpecs(opts);
	const files = new Map<string, Buffer>();
	const counts: Record<string, number> = {};
	const basisCounts: Record<string, number> = { documented: 0, reported: 0, inferred: 0, unsubstantiated: 0 };
	const supportCounts: Record<string, number> = {};
	const disputeCounts = { open: 0, adopted: 0, rejected: 0 };
	let reviewedHuman = 0;
	let reviewedAgent = 0;
	const hashEntries: { kind: string; id: string; record_hash: string }[] = [];
	const citedBy = new Map<string, string[]>();

	const noteCited = (sid: string, ref: string): void => {
		citedBy.set(sid, [...(citedBy.get(sid) ?? []), ref]);
	};

	for (const spec of specs) {
		const rows = arr(opts.dataset[spec.datasetKey]) as Record<string, unknown>[];
		const sorted = [...rows].sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')));
		const records = sorted.map((row) => projectRecord(spec, row, ctx));
		counts[spec.segment] = records.length;

		for (const rec of records) {
			hashEntries.push({ kind: spec.kind, id: String(rec.id), record_hash: String(rec.record_hash) });
			files.set(`${spec.segment}/${rec.id}.json`, jsonFile(wrap(ctx, rec)));
			const env = isRecord(rec.envelope) ? rec.envelope : null;
			if (env) {
				basisCounts[String(env.basis)] = (basisCounts[String(env.basis)] ?? 0) + 1;
				for (const s of arr(env.support) as Record<string, unknown>[]) {
					const state = String(s.state);
					supportCounts[state] = (supportCounts[state] ?? 0) + 1;
				}
				for (const d of arr(env.disputes) as Record<string, unknown>[]) {
					if (d.status === 'adopted') disputeCounts.adopted++;
					else if (d.status === 'rejected') disputeCounts.rejected++;
					else disputeCounts.open++;
				}
				const review = isRecord(env.review) ? env.review : null;
				if (review?.actor === 'human') reviewedHuman++;
				else if (review?.actor === 'agent') reviewedAgent++;
				for (const sid of arr(env.sources) as string[]) noteCited(sid, `${spec.kind}/${rec.id}`);
			} else {
				const claim = isRecord(rec.claim) ? rec.claim : {};
				for (const sid of arr(claim.sources) as string[]) {
					if (typeof sid === 'string') noteCited(sid, `${spec.kind}/${rec.id}`);
				}
			}
		}

		const indexRows = records.map((rec) => {
			const env = isRecord(rec.envelope) ? rec.envelope : null;
			return {
				id: rec.id,
				record_hash: rec.record_hash,
				...(env ? { basis: env.basis, confidence: env.confidence } : {}),
				label: labelOf(rec),
				url: rec.url
			};
		});
		files.set(
			`${spec.segment}/index.json`,
			jsonFile(wrap(ctx, indexRows, { limit: indexRows.length, next: null, total: indexRows.length }))
		);

		const jsonl = records.map((rec) => JSON.stringify(wrap(ctx, rec))).join('\n') + (records.length ? '\n' : '');
		files.set(`bulk/${spec.segment}.jsonl.gz`, gzipDeterministic(Buffer.from(jsonl, 'utf8')));

		if (spec.kind === 'event') {
			const csvText = [EVENT_CSV_COLUMNS.join(','), ...records.map(eventCsvRow)].join('\n') + '\n';
			files.set(`bulk/${spec.segment}.csv.gz`, gzipDeterministic(Buffer.from(csvText, 'utf8')));
			files.set(
				`bulk/${spec.segment}.csv-metadata.json`,
				csvwFor(spec.segment, EVENT_CSV_COLUMNS, release, 'https://creativecommons.org/licenses/by/4.0/')
			);
		} else {
			const claimColumns = spec.claimFields.filter((f) => records.some((r) => isRecord(r.claim) && f in r.claim));
			const columns = [
				'kind',
				'id',
				'record_hash',
				...claimColumns,
				...(spec.mode === 'claim' ? STANDARD_ENVELOPE_CSV_COLUMNS : []),
				'url'
			];
			const csvText = [columns.join(','), ...records.map((r) => genericCsvRow(r, claimColumns))].join('\n') + '\n';
			files.set(`bulk/${spec.segment}.csv.gz`, gzipDeterministic(Buffer.from(csvText, 'utf8')));
			files.set(
				`bulk/${spec.segment}.csv-metadata.json`,
				csvwFor(spec.segment, columns, release, 'https://creativecommons.org/licenses/by/4.0/')
			);
		}
	}

	// Every source in the register ships, cited or not.
	const sourceRecords: Record<string, unknown>[] = [];
	for (const sid of [...sourceById.keys()].sort()) {
		const source = sourceById.get(sid) as SourceRow;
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
		hashEntries.push({ kind: 'source', id: sid, record_hash: String(rec.record_hash) });
		files.set(`sources/${sid}.json`, jsonFile(wrap(ctx, rec)));
	}
	counts.sources = sourceRecords.length;

	if (opts.datasetBytes) {
		const bytes = Buffer.isBuffer(opts.datasetBytes) ? opts.datasetBytes : Buffer.from(opts.datasetBytes, 'utf8');
		files.set('bulk/dataset.json.gz', gzipDeterministic(bytes));
	}

	if (opts.previousHashes) {
		files.set('changes.jsonl', Buffer.from(changesText(opts.previousHashes, hashEntries), 'utf8'));
	}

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
				`abstract: "Release ${release} of the DeepTunisia dataset: source-backed records with their evidence envelope, CC BY 4.0."`,
				''
			].join('\n'),
			'utf8'
		)
	);

	const metaReview = isRecord(meta.review) ? meta.review : {};
	const recordLines = hashEntries.map((e) => `${e.kind}/${e.id} ${e.record_hash}`).sort();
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
		kinds: specs.map((s) => s.segment),
		counts,
		basis_counts: basisCounts,
		review: {
			reviewed_human: reviewedHuman,
			reviewed_agent: reviewedAgent,
			independent: typeof metaReview.independent === 'number' ? metaReview.independent : 0
		},
		support_counts: supportCounts,
		disputes: disputeCounts,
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

function resolveSpecs(opts: ReleaseOptions): KindSpec[] {
	if (opts.kinds !== undefined) {
		return opts.kinds.map((segment) => {
			const spec = SPEC_BY_SEGMENT.get(segment);
			if (!spec) {
				throw new Error(
					`release-tree: unknown kind segment "${segment}"; known segments: ${KIND_SPECS.map((s) => s.segment).join(', ')}`
				);
			}
			return spec;
		});
	}
	return KIND_SPECS.filter((spec) => arr(opts.dataset[spec.datasetKey]).length > 0);
}

function changesText(
	previousHashes: ReadonlyMap<string, string>,
	current: readonly { kind: string; id: string; record_hash: string }[]
): string {
	const now = new Map(current.map((e) => [`${e.kind}/${e.id}`, e.record_hash]));
	const lines: string[] = [];
	const ids = new Set([...previousHashes.keys(), ...now.keys()]);
	for (const id of [...ids].sort()) {
		const before = previousHashes.get(id);
		const after = now.get(id);
		if (before !== undefined && after === undefined) {
			lines.push(JSON.stringify({ id, change: 'removed', old_record_hash: before }));
		} else if (before === undefined && after !== undefined) {
			lines.push(JSON.stringify({ id, change: 'added', new_record_hash: after }));
		} else if (before !== after) {
			lines.push(JSON.stringify({ id, change: 'changed', old_record_hash: before, new_record_hash: after }));
		}
	}
	return lines.length ? lines.join('\n') + '\n' : '';
}

/** Read the corrections register when it exists; absent is a normal state today. */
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
				...(str(parsed.decided) ? { decided: str(parsed.decided) } : {}),
				...(str(parsed.intent) ? { intent: str(parsed.intent) } : {}),
				...(str(parsed.outcome) ? { outcome: str(parsed.outcome) } : {}),
				url: `${baseUrl.replace(/\/$/, '')}/v1/${release}/corrections/${lineId}.json`
			};
			const list = byRecord.get(targetId) ?? [];
			list.unshift(entry);
			byRecord.set(targetId, list);
		}
	});
	return { lines: rawLines.length, sha256: `sha256:${sha256Hex(bytes)}`, head, outcomes, byRecord, bytes };
}

/** Live no-source exceptions from data/source-exceptions.yaml, when the register holds any. */
export function readExceptedNoSource(root: string): Map<string, SourceExceptionEntry> {
	const path = join(root, 'data', 'source-exceptions.yaml');
	const out = new Map<string, SourceExceptionEntry>();
	if (!existsSync(path)) return out;
	const parsed = parseYaml(readFileSync(path, 'utf8')) as unknown;
	if (!Array.isArray(parsed)) return out;
	const today = new Date().toISOString().slice(0, 10);
	for (const entry of parsed as Record<string, unknown>[]) {
		if (entry.rule !== 'no-source') continue;
		const kind = str(entry.kind);
		const id = str(entry.id);
		const deadline = str(entry.deadline);
		if (!kind || !id || !deadline || deadline < today) continue;
		out.set(`${kind}:${id}`, { reason: str(entry.reason) ?? 'excepted in data/source-exceptions.yaml', expires: deadline });
	}
	return out;
}

function argValue(argv: string[], name: string): string | undefined {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

/** Previous-release record hashes read back from a built tree (`kind/id` to record_hash). */
export function previousHashesFromTree(treeDir: string): { release: string; hashes: Map<string, string> } {
	const manifest = JSON.parse(readFileSync(join(treeDir, 'manifest.json'), 'utf8')) as {
		release?: string;
		kinds?: string[];
	};
	const hashes = new Map<string, string>();
	for (const segment of manifest.kinds ?? []) {
		const spec = SPEC_BY_SEGMENT.get(segment);
		const indexPath = join(treeDir, segment, 'index.json');
		if (!spec || !existsSync(indexPath)) continue;
		const indexDoc = JSON.parse(readFileSync(indexPath, 'utf8')) as { data?: { id: string; record_hash: string }[] };
		for (const row of indexDoc.data ?? []) hashes.set(`${spec.kind}/${row.id}`, row.record_hash);
	}
	const sourcesDir = join(treeDir, 'sources');
	if (existsSync(sourcesDir)) {
		for (const name of readdirSync(sourcesDir)) {
			if (!name.endsWith('.json')) continue;
			const doc = JSON.parse(readFileSync(join(sourcesDir, name), 'utf8')) as {
				data?: { id: string; record_hash: string };
			};
			if (doc.data?.id) hashes.set(`source/${doc.data.id}`, doc.data.record_hash);
		}
	}
	return { release: String(manifest.release ?? ''), hashes };
}

/** Refresh releases.json and v1/latest.json beside the tree, when the tree sits under a v1/ directory. */
function writeReleasePointers(outDir: string, baseUrl: string): void {
	const v1Dir = dirname(outDir);
	if (resolve(v1Dir).split('/').pop() !== 'v1') return;
	const entries: Record<string, unknown>[] = [];
	for (const name of readdirSync(v1Dir, { withFileTypes: true })
		.filter((e) => e.isDirectory())
		.map((e) => e.name)
		.sort()) {
		const manifestPath = join(v1Dir, name, 'manifest.json');
		if (!existsSync(manifestPath)) continue;
		const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
		entries.push({
			release: manifest.release,
			dataset_hash: manifest.dataset_hash,
			commit: manifest.commit,
			counts: manifest.counts,
			manifest: `${baseUrl.replace(/\/$/, '')}/v1/${String(manifest.release)}/manifest.json`
		});
	}
	entries.sort((a, b) => String(b.release).localeCompare(String(a.release)));
	if (!entries.length) return;
	const releaseRoot = dirname(v1Dir);
	writeFileSync(join(releaseRoot, 'releases.json'), JSON.stringify(entries, null, 2) + '\n', 'utf8');
	writeFileSync(join(v1Dir, 'latest.json'), JSON.stringify({ release: entries[0]?.release }, null, 2) + '\n', 'utf8');
}

function main(argv: string[]): void {
	const here = dirname(fileURLToPath(import.meta.url));
	const root = join(here, '..');

	const now = new Date();
	const release =
		argValue(argv, '--release') ?? `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
	const datasetPath = argValue(argv, '--dataset') ?? join(root, 'static', 'dataset.json');
	if (!existsSync(datasetPath)) {
		throw new Error(`release-tree: dataset not found at ${datasetPath}; run \`npm run data\` first`);
	}
	const datasetBytes = readFileSync(datasetPath);
	const dataset = JSON.parse(datasetBytes.toString('utf8')) as ReleaseOptions['dataset'];

	const kindsArg = argValue(argv, '--kinds');
	const kinds = kindsArg
		? kindsArg.split(',').map((s) => s.trim()).filter(Boolean)
		: undefined;

	let commit: string | null = null;
	try {
		commit = execFileSync('git', ['rev-parse', 'HEAD'], {
			cwd: root,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		}).trim();
	} catch {
		commit = null;
	}
	const lockPath = join(root, 'package-lock.json');
	const lockHash = existsSync(lockPath) ? `sha256:${sha256Hex(readFileSync(lockPath))}` : null;
	let engineVersion: string | null = null;
	try {
		const pkg = JSON.parse(
			readFileSync(join(root, 'node_modules', 'deepepisteme', 'package.json'), 'utf8')
		) as { version?: string };
		engineVersion = pkg.version ?? null;
	} catch {
		engineVersion = null;
	}
	const changelogPath = join(root, 'docs', 'api-changelog.md');
	const changelog = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : null;
	const codeLicensePath = join(root, 'LICENSE');
	const dataLicensePath = join(root, 'data', 'LICENSE');
	const baseUrl = argValue(argv, '--base-url') ?? DATA_HOST;

	const outArg = argValue(argv, '--out');
	const outDir = outArg ? resolve(root, outArg) : join(root, 'release', 'v1', release);

	let previousHashes: Map<string, string> | undefined;
	let previousRelease: string | null = argValue(argv, '--previous') ?? null;
	const previousTreeArg = argValue(argv, '--previous-tree');
	if (previousTreeArg) {
		const prev = previousHashesFromTree(resolve(root, previousTreeArg));
		previousHashes = prev.hashes;
		previousRelease = prev.release;
	} else if (!argv.includes('--no-previous')) {
		// Auto-detect the newest sibling release tree as the diff base.
		const v1Dir = dirname(outDir);
		if (existsSync(v1Dir)) {
			const self = outDir.split('/').pop();
			const candidates = readdirSync(v1Dir, { withFileTypes: true })
				.filter((e) => e.isDirectory() && e.name !== self && e.name < String(self) && existsSync(join(v1Dir, e.name, 'manifest.json')))
				.map((e) => e.name)
				.sort();
			const newest = candidates[candidates.length - 1];
			if (newest) {
				const prev = previousHashesFromTree(join(v1Dir, newest));
				previousHashes = prev.hashes;
				previousRelease = prev.release;
			}
		}
	}

	const files = buildReleaseTree({
		release,
		commit,
		dataset,
		...(kinds !== undefined ? { kinds } : {}),
		previous: previousRelease,
		...(previousHashes !== undefined ? { previousHashes } : {}),
		baseUrl,
		lockHash,
		engineVersion,
		engineCommit: null,
		corrections: readCorrectionsRegister(root, baseUrl, release),
		exceptedNoSource: readExceptedNoSource(root),
		changelog,
		codeLicense: existsSync(codeLicensePath) ? readFileSync(codeLicensePath, 'utf8') : null,
		dataLicense: existsSync(dataLicensePath) ? readFileSync(dataLicensePath, 'utf8') : null,
		datasetBytes
	});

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
	writeReleasePointers(outDir, baseUrl);
	const manifest = JSON.parse(files.get('manifest.json')?.toString('utf8') ?? '{}') as { counts?: Record<string, number>; kinds?: string[] };
	const total = Object.values(manifest.counts ?? {}).reduce((a, b) => a + b, 0);
	console.log(
		`release-tree: release ${release} written to ${outDir} (${manifest.kinds?.length ?? 0} kinds, ${total} records, ${files.size} files)`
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
