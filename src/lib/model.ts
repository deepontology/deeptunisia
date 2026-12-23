import data from '$data/index';
import { createTime } from 'deepepisteme/kernel/time';
import { dateFormatter, format, translate, type Locale } from './i18n';
import {
	CUTOFF,
	BASIS_COLOR,
	BASIS_OPACITY,
	BASIS_ORDER,
	CONFIDENCE_LABEL,
	DASH,
	FLOOR,
	LAYERS,
	LAYER_COLOR,
	LAYER_LABEL,
	REL_LABEL,
	type Basis
} from './vocab';
import { describeInterval, durationLabel, formatDate } from './dates';
import type {
	Company,
	Confidence,
	Contract,
	Declaration,
	Education,
	Era,
	Graph,
	GraphEvent as EventRec,
	GraphInstitution as Institution,
	GraphPerson as Person,
	GraphPosition as Position,
	GraphRelationship as Relationship,
	Hypothesis,
	Interval,
	Layer,
	Licence,
	Question,
	Role,
	SourceCite as Source
} from '$data/index';

export type {
	Basis,
	Confidence,
	Era,
	EventRec,
	Institution,
	Interval,
	Layer,
	Person,
	Position,
	Relationship,
	Role,
	Source,
	Question,
	Hypothesis,
	Company,
	Contract,
	Licence,
	Declaration,
	Education
};

/**
 * The graph the browser loads. A source in it is its citation (its excerpt is in
 * `source-prose.svelte.ts`), and a person, institution, position, relationship or event
 * has no long English text: read that through `prose()`, which waits for `prose-en.json`.
 * The record types exported here are those slimmer types, so a direct read of a moved
 * field does not compile.
 */
export const ds: Graph = data;

/** The window dates and pure vocabulary live in `vocab.ts`; re-exported here. */
export {
	BASIS_COLOR,
	BASIS_OPACITY,
	BASIS_ORDER,
	CONFIDENCE_LABEL,
	CUTOFF,
	DASH,
	FLOOR,
	LAYERS,
	LAYER_COLOR,
	LAYER_LABEL,
	REL_LABEL
};

/** Date rendering is pure; re-exported so existing importers keep one path. */
export { describeInterval, durationLabel, formatDate };

// --- Lookups ---------------------------------------------------------------

export const personById = new Map(ds.people.map((p) => [p.id, p]));
export const institutionById = new Map(ds.institutions.map((i) => [i.id, i]));
export const roleById = new Map(ds.roles.map((r) => [r.id, r]));
export const positionById = new Map(ds.positions.map((p) => [p.id, p]));
export const sourceById = new Map(ds.sources.map((s) => [s.id, s]));

export const positionsByHolder = groupBy(ds.positions, (p) => p.holder);
export const positionsByRole = groupBy(ds.positions, (p) => p.role);
export const relationshipsByEntity = (() => {
	const map = new Map<string, Relationship[]>();
	for (const rel of ds.relationships) {
		for (const key of [rel.from, rel.to]) {
			const list = map.get(key) ?? [];
			list.push(rel);
			map.set(key, list);
		}
	}
	return map;
})();
export const eventsByEntity = (() => {
	const map = new Map<string, EventRec[]>();
	for (const ev of ds.events) {
		for (const a of [...(ev.actors ?? []), ...(ev.institutions ?? [])]) {
			const list = map.get(a) ?? [];
			list.push(ev);
			map.set(a, list);
		}
	}
	return map;
})();

function groupBy<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
	const map = new Map<K, T[]>();
	for (const row of rows) {
		const k = key(row);
		const list = map.get(k) ?? [];
		list.push(row);
		map.set(k, list);
	}
	return map;
}

// --- Entity abstraction ----------------------------------------------------
// Selections can land on a person or an institution, so the detail panel needs
// one shape covering both.

export type EntityKind = 'person' | 'institution';

export interface EntityRef {
	kind: EntityKind;
	id: string;
	name: string;
	layers: Layer[];
}

export function resolveEntity(id: string): EntityRef | null {
	const person = personById.get(id);
	if (person) {
		return { kind: 'person', id, name: person.name_en, layers: person.layers as Layer[] };
	}
	const inst = institutionById.get(id);
	if (inst) {
		return { kind: 'institution', id, name: inst.name_en, layers: [inst.layer as Layer] };
	}
	return null;
}

export function entityName(id: string): string {
	return resolveEntity(id)?.name ?? id;
}

export const relationshipById = new Map(ds.relationships.map((r) => [r.id, r]));
export const eventById = new Map(ds.events.map((e) => [e.id, e]));
export const companyById = new Map(ds.companies.map((c) => [c.id, c]));
export const contractById = new Map(ds.contracts.map((c) => [c.id, c]));
export const licenceById = new Map(ds.licences.map((l) => [l.id, l]));
export const declarationById = new Map(ds.declarations.map((d) => [d.id, d]));
export const educationById = new Map(ds.education.map((e) => [e.id, e]));

/**
 * The community target type a graph id resolves to.
 *
 * One place decides, so the Agora rail, mention peeks and proposal targets all
 * name a record the same way the API does. The graph's own answer is the truth;
 * callers that already have a declared type use it only as a fallback.
 */
export function communityTypeOf(id: string): string {
	if (personById.has(id)) return 'person';
	if (institutionById.has(id)) return 'institution';
	if (contractById.has(id)) return 'contract';
	if (licenceById.has(id)) return 'licence';
	if (declarationById.has(id)) return 'declaration';
	if (educationById.has(id)) return 'education';
	if (eventById.has(id)) return 'event';
	if (companyById.has(id)) return 'company';
	if (relationshipById.has(id)) return 'relationship';
	if (sourceById.has(id)) return 'source';
	if (positionById.has(id)) return 'position';
	if (roleById.has(id)) return 'role';
	return 'open';
}

/** The v0.0.2 record kinds a selection can land on (companies resolve as institutions). */
export const RECORD_KINDS = ['contract', 'licence', 'declaration', 'education', 'event'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

/**
 * A human name for anything the Agora can hang a thread on.
 *
 * Relationships became addressable when they got their own card, which meant thread
 * targets started arriving as ids like `rel-leila-trabelsi-ben-ali-family`. Rendering
 * that raw is a small betrayal of the whole point: the reader is being asked to
 * discuss a claim, and the claim should be legible without decoding a slug.
 *
 * Falls back to the id, deliberately. A target this build does not recognise — an
 * older thread, a record since renamed — should still show *something* addressable
 * rather than an empty chip, and the id is at least a thing you can search for.
 */
export function targetName(type: string, id: string): string {
	if (type === 'relationship') {
		const rel = relationshipById.get(id);
		if (rel) return `${entityName(rel.from)} → ${entityName(rel.to)}`;
		return id;
	}
	return entityName(id);
}

// --- Time ------------------------------------------------------------------
//
// The predicates are owned by the DeepEpisteme engine and imported here, so
// the build algebra and the interface answer with one implementation. The
// jurisdiction's parameters are installed at module load: without that, the
// engine's cutoff clamp would use its shipped defaults instead of the
// dataset's cutoff, and nothing could be certain at the horizon. The values
// themselves come from `ds.meta`, exactly as before.

const time = createTime(ds.meta.parameters.time);

export function certainlyActive(iv: Interval, t: number): boolean {
	return time.certainlyActive(iv, t);
}

export function possiblyActive(iv: Interval, t: number): boolean {
	return time.possiblyActive(iv, t);
}

export function resolveInterval(start?: string | null, end?: string | null): Interval {
	return time.resolveInterval(start ?? undefined, end ?? undefined);
}

/** 0 = not active, 1 = possibly active, 2 = certainly active. */
export function activity(iv: Interval, t: number): 0 | 1 | 2 {
	if (certainlyActive(iv, t)) return 2;
	if (possiblyActive(iv, t)) return 1;
	return 0;
}

export function overlaps(iv: Interval, from: number, to: number): boolean {
	const end = iv.endLatest ?? CUTOFF;
	return iv.startEarliest <= to && end >= from;
}

export function yearOf(t: number): number {
	return new Date(t).getUTCFullYear();
}

export function eraAt(t: number): Era | null {
	return ds.eras.find((e) => t >= e.interval.startEarliest && t <= (e.interval.endLatest ?? CUTOFF)) ?? null;
}

// --- Epistemic basis -------------------------------------------------------
//
// The primary axis of the whole site. Not "how sure are we" but "what kind of
// claim is this", which is the more useful question and the harder one to fake.

export const BASIS_LABEL: Record<Basis, string> = {
	documented: 'Documented',
	reported: 'Reported',
	inferred: 'Inferred',
	unsubstantiated: 'Unsubstantiated'
};

export const BASIS_SHORT: Record<Basis, string> = {
	documented: 'DOC',
	reported: 'REP',
	inferred: 'INF',
	unsubstantiated: 'UNS'
};

export const BASIS_DESC: Record<Basis, string> = {
	documented:
		'An official record, decree, gazette entry or primary document states this directly.',
	reported:
		'One or more credible publications report it, with attribution. Not independently checked against a primary record.',
	inferred:
		'Nobody states this directly. It is reasoned from documented structure, and carries both the reasoning and what would falsify it.',
	unsubstantiated:
		'A claim that circulates without reliable evidence. Recorded so it can be examined, never presented as evidence.'
};

const BASIS_RANK: Record<Basis, number> = {
	documented: 0,
	reported: 1,
	inferred: 2,
	unsubstantiated: 3
};

export function meetsBasis(b: Basis, floor: Basis): boolean {
	return BASIS_RANK[b] <= BASIS_RANK[floor];
}


// --- Confidence (authoring shorthand, kept visible for auditability) --------

export const CONFIDENCE_ORDER: Confidence[] = ['A', 'B', 'C', 'D'];

// --- Layers ----------------------------------------------------------------

// --- Relationship types ----------------------------------------------------

/**
 * The critical distinction in the whole project. Documented ties, reported
 * influence and allegations must never render identically, or the visualisation
 * silently converts speculation into apparent fact.
 */
export const REL_KIND: Record<string, 'documented' | 'reported' | 'alleged'> = {
	institutional: 'documented',
	appointment: 'documented',
	succession: 'documented',
	family: 'documented',
	business: 'documented',
	party: 'documented',
	security: 'documented',
	funding: 'documented',
	diplomatic: 'documented',
	'political-alliance': 'documented',
	'political-conflict': 'documented',
	prosecution: 'documented',
	'reported-influence': 'reported',
	allegation: 'alleged'
};


export function relKind(type: string) {
	return REL_KIND[type] ?? 'reported';
}

// --- Slicing ---------------------------------------------------------------

export interface SliceOptions {
	t: number;
	basisFloor: Basis;
	layers: Set<Layer>;
}

export interface Slice {
	positions: Position[];
	relationships: Relationship[];
	/** Person ids active at this instant. */
	activePeople: Set<string>;
}

/**
 * The single core query. Every view is a projection of this, which is what keeps
 * the three views genuinely coordinated instead of merely adjacent.
 */
export function sliceAt({ t, basisFloor, layers }: SliceOptions): Slice {
	const positions = ds.positions.filter(
		(p) =>
			possiblyActive(p.interval, t) &&
			meetsBasis(p.basis as Basis, basisFloor) &&
			layers.has(p.layer as Layer)
	);
	const activePeople = new Set(positions.map((p) => p.holder));
	const relationships = ds.relationships.filter((r) => {
		if (!meetsBasis(r.basis as Basis, basisFloor)) return false;
		if (!possiblyActive(r.interval, t) && r.interval.raw.start !== null) return false;
		const a = resolveEntity(r.from);
		const b = resolveEntity(r.to);
		if (!a || !b) return false;
		return a.layers.some((l) => layers.has(l)) && b.layers.some((l) => layers.has(l));
	});
	return { positions, relationships, activePeople };
}

export function positionsFor(personId: string, t?: number): Position[] {
	const list = positionsByHolder.get(personId) ?? [];
	if (t === undefined) return list;
	return list.filter((p) => possiblyActive(p.interval, t));
}

/** All sources cited by a record, resolved and sorted best-tier-first. */
export function sourcesFor(ids: string[]): Source[] {
	return ids
		.map((id) => sourceById.get(id))
		.filter((s): s is Source => Boolean(s))
		.sort((a, b) => a.tier - b.tier);
}

/** Wayback lookup for a source URL. Tunisian media and JORT links rot fast. */
export function archiveLookup(source: Source): string {
	return source.archive_url ?? `https://web.archive.org/web/2026/${source.url}`;
}

