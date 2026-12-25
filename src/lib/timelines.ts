import type { Person, TimelineItem } from '../generated';
import {
	CUTOFF,
	FLOOR,
	ds,
	eventsByEntity,
	institutionById,
	personById,
	positionsByHolder,
	relationshipsByEntity,
	resolveInterval
} from './model';

export type TimelineItems = NonNullable<Person['timeline']>;

const COMPANY_TYPES = new Set([
	'company',
	'bank',
	'state-enterprise',
	'holding',
	'media-company',
	'foundation',
	'sovereign-fund',
	'cooperative',
	'utility',
	'port-authority'
]);

const cache = new Map<string, TimelineItems>();

function entityEnName(id: string): string {
	return personById.get(id)?.name_en ?? institutionById.get(id)?.name_en ?? id;
}

/**
 * Derive one entity's timeline on demand from the in-memory graph, matching
 * `buildTimeline()` in `scripts/build-data.ts`. Avoids fetching and parsing
 * the full 3.2 MB `static/timelines.json` index when opening a single card.
 */
export function timelineFor(entityId: string): TimelineItems {
	const hit = cache.get(entityId);
	if (hit) return hit;

	if (!personById.has(entityId)) {
		const inst = institutionById.get(entityId);
		if (!inst || !COMPANY_TYPES.has(inst.type)) {
			cache.set(entityId, []);
			return [];
		}
	}

	const items: TimelineItem[] = [];
	for (const p of positionsByHolder.get(entityId) ?? []) {
		items.push({
			title: `${p.roleTitle} · ${entityEnName(p.institution)}`,
			kind: 'position',
			confidence: p.confidence,
			basis: p.basis,
			disputed: p.disputes.length > 0,
			ref: { kind: 'position', id: p.id },
			interval: p.interval
		});
	}
	for (const r of relationshipsByEntity.get(entityId) ?? []) {
		const other = r.from === entityId ? r.to : r.to === entityId ? r.from : null;
		if (!other) continue;
		items.push({
			title: `${r.type} — ${entityEnName(other)}`,
			kind: 'relationship',
			confidence: r.confidence,
			basis: r.basis,
			disputed: r.disputes.length > 0,
			ref: { kind: 'relationship', id: r.id },
			interval: r.interval
		});
	}
	for (const e of eventsByEntity.get(entityId) ?? []) {
		items.push({
			title: e.title_en,
			kind: 'event',
			confidence: e.confidence,
			basis: e.basis,
			disputed: e.disputes.length > 0,
			ref: { kind: 'event', id: e.id },
			interval: e.interval
		});
	}
	for (const c of ds.contracts) {
		if (c.institution !== entityId && c.winner !== entityId) continue;
		items.push({
			title: `${c.title_en} (${c.kind})`,
			kind: 'contract',
			confidence: c.confidence,
			basis: c.basis,
			disputed: (c.disputes?.length ?? 0) > 0,
			ref: { kind: 'contract', id: c.id },
			interval: c.interval
		});
	}
	for (const l of ds.licences) {
		if (l.holder !== entityId) continue;
		let interval: TimelineItem['interval'];
		try {
			interval = resolveInterval(l.grant ?? null, null);
		} catch {
			interval = resolveInterval(null, null);
		}
		items.push({
			title: `${l.kind} licence — ${entityEnName(l.issuer ?? '')}`,
			kind: 'licence',
			confidence: l.confidence,
			basis: l.basis,
			disputed: (l.disputes?.length ?? 0) > 0,
			ref: { kind: 'licence', id: l.id },
			interval
		});
	}
	for (const e of ds.education) {
		if (e.person !== entityId) continue;
		const degree = e.degree_en ?? '';
		const school = e.institution ? entityEnName(e.institution) : '';
		items.push({
			title: `${degree}${school ? ' · ' + school : ''}`,
			kind: 'education',
			confidence: e.confidence,
			basis: e.basis,
			disputed: (e.disputes?.length ?? 0) > 0,
			ref: { kind: 'education', id: e.id },
			interval: e.interval
		});
	}
	for (const d of ds.declarations) {
		if (d.declarer !== entityId) continue;
		const ts = d.date ? new Date(d.date).getTime() : null;
		items.push({
			title: `${d.kind} (${d.date ?? '?'})`,
			kind: 'declaration',
			confidence: d.confidence,
			basis: d.basis,
			disputed: (d.disputes?.length ?? 0) > 0,
			ref: { kind: 'declaration', id: d.id },
			interval: {
				startEarliest: ts ?? FLOOR,
				startLatest: ts ?? CUTOFF,
				endEarliest: null,
				endLatest: null,
				startPrecision: 'day',
				endPrecision: 'unknown',
				status: 'unknown',
				raw: { start: d.date ?? null, end: null }
			} as TimelineItem['interval']
		});
	}
	items.sort((a, b) => a.interval.startEarliest - b.interval.startEarliest);
	cache.set(entityId, items);
	return items;
}

let pending: Promise<Record<string, TimelineItems>> | null = null;

/**
 * Fetch the full build-time `static/timelines.json` map (versioned by
 * `datasetHash` for safe HTTP caching). Interactive cards prefer `timelineFor`.
 */
export function loadTimelines(): Promise<Record<string, TimelineItems>> {
	const v = ds.meta.datasetHash ? `?v=${encodeURIComponent(ds.meta.datasetHash)}` : '';
	pending ??= fetch(`/timelines.json${v}`)
		.then((r) => (r.ok ? r.json() : {}))
		.catch(() => {
			pending = null;
			return {};
		});
	return pending;
}
