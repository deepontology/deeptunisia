/**
 * Ground-up nested spatial layout engine for the Network Clusters view.
 *
 * Unlike the seven-column seating chart (`scene.ts`) and lane-based dot diagram
 * (`dots.ts`), this module lays out the state as a deterministic 2D nested
 * constellation built specifically for Continuous UI semantic zooming:
 *
 *   Level 0 — State / Apparatus chambers (up to 7 circles):
 *             `political` sits at the centre of gravity; the remaining layers
 *             orbit it radially at fixed, balanced angles so cross-layer bridge
 *             chords have direct sightlines instead of crossing intermediate
 *             columns.
 *   Level 1 — Sub-unit chambers (`data/groups.yaml` subsections, plus outside
 *             office and hidden-layer sections): tightly circle-packed inside
 *             their owning apparatus chamber.
 *   Level 2 — Institution hubs (and chambers with seat-composition rings):
 *             circle-packed inside their owning sub-unit chamber.
 *   Level 3 — Individuals: seated officials on concentric rings around their
 *             institution core, and outside-office actors packed cleanly inside
 *             their sub-unit chamber.
 *
 * Every position is computed deterministically bottom-up with zero randomness
 * and zero force simulation. Children never overlap siblings and never escape
 * their parent chamber, so zooming unfolds each macro-unit directly into the
 * exact units and people it contains.
 *
 * Ties aggregate honestly at every level: bundled edges carry the weakest
 * epistemic basis among their constituent claims (matching `scene.ts`) plus the
 * exact count per basis, and measured trade/debt flows stay separate from
 * authored claims.
 *
 * No Svelte runes and no display-name lookups live here, so invariants can be
 * verified directly against the dataset across all dates.
 */

import type { Basis, Layer } from '../model';
import { personById } from '../model';
import type { ChamberInfo, Scene, Tie } from './scene';

// --- Zoom continuum (normalised to fitScale: z = k / fitScale) ----------------

export type ClusterLevel = 'macro' | 'groups' | 'institutions' | 'people' | 'dossier';

export interface ClusterWeights {
	/** Macro apparatus title/count pill and bridge arcs. */
	macro: number;
	/** Macro outer ring stays faintly visible at deeper zoom as context. */
	macroRing: number;
	/** Sub-unit hub labels and sub-unit bundled edges. */
	group: number;
	/** Sub-unit circles stay softly legible from overview down to close zoom. */
	groupRing: number;
	/** Institution cores, chamber donuts and labels. */
	inst: number;
	instLabel: number;
	/** People dots and post spokes. */
	people: number;
	/** Individual person name labels. */
	names: number;
	/** Edge layers (partition unity everywhere). */
	macroEdge: number;
	groupEdge: number;
	tieEdge: number;
	/** Active interactive tier. */
	level: ClusterLevel;
	/** Normalised progress 0..1 across the zoom continuum. */
	progress: number;
}

function smoothstep(e0: number, e1: number, x: number): number {
	const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
	return t * t * (3 - 2 * t);
}

/**
 * Target zoom ratios `z = k / fitScale` for the quick-jump depth control.
 * Calibrated relative to `fitScale` so every viewport size lands cleanly on the
 * same semantic tier.
 */
export const CLUSTER_TARGETS: Record<ClusterLevel, number> = {
	macro: 1,
	groups: 2.25,
	institutions: 4.1,
	people: 7.4,
	dossier: 16.5
};

/**
 * Screen-pitch threshold that decides when unfocused nodes auto-expand from
 * dots/cores into compact tags (1), summary cards (2), or dossier cards (3).
 * Tied to real world-to-screen spacing so cards never pile into a brick wall.
 */
export function clusterCardTier(k: number, isInst: boolean, z?: number): 0 | 1 | 2 | 3 {
	// Unfocused nodes only auto-promote to lightweight T1 name tags when screen
	// pitch allows. T2 summary cards and T3 dossiers open strictly on explicit
	// hover intent or click so zooming never pops uninvited boxes over the map.
	// Using effectiveK = max(k, z * 0.28) ensures compact 390px viewports with a
	// smaller fitScale still promote T1 tags at the 5/5 Cards depth stop (z=16.5).
	const effK = z !== undefined ? Math.max(k, z * 0.28) : k;
	const sepPx = (isInst ? 76 : 25) * effK;
	if (isInst) return sepPx < 130 ? 0 : 1;
	return sepPx < 105 ? 0 : 1;
}

/**
 * Continuous weights driven by `z = cam.k / cam.fitScale`.
 * Edge weights satisfy `macroEdge + groupEdge + tieEdge === 1` everywhere so
 * zooming never flashes blank or double-stacks two full edge layers.
 */
export function clusterWeights(z: number): ClusterWeights {
	const toGroups = smoothstep(1.3, 1.85, z);
	// Keep sub-unit pills opaque across the entire Sub-units tier so edges never bleed through.
	const leaveGroupLabel = smoothstep(3.05, 3.7, z);
	const toInst = smoothstep(2.85, 3.55, z);
	const toPeople = smoothstep(4.6, 5.7, z);

	const macro = 1 - toGroups;
	const macroRing = 1 - 0.55 * smoothstep(1.6, 2.8, z);
	const group = toGroups * (1 - leaveGroupLabel);
	// Sub-unit outlines preview inside macro chambers at overview (0.44),
	// sharpen at sub-unit zoom (1.0), and soften to quiet landmarks up close.
	const groupRing = 0.44 + 0.56 * smoothstep(1.2, 1.9, z) - 0.52 * smoothstep(3.4, 5.2, z);
	// Institutions peek subtly inside sub-units before blooming at Level 2.
	const inst = 0.14 * smoothstep(1.4, 2.2, z) + 0.86 * toInst;
	const instLabel = smoothstep(3.15, 3.85, z);
	const people = 0.18 * smoothstep(3.0, 3.9, z) + 0.82 * toPeople;
	const names = smoothstep(5.4, 6.6, z);

	const macroEdge = macro;
	const groupEdge = toGroups * (1 - toInst);
	const tieEdge = toGroups * toInst;

	const level: ClusterLevel =
		z < 1.55 ? 'macro' : z < 3.15 ? 'groups' : z < 5.15 ? 'institutions' : z < 11.2 ? 'people' : 'dossier';
	const progress = Math.max(0, Math.min(1, Math.log(Math.max(1, z)) / Math.log(17)));

	return {
		macro,
		macroRing,
		group,
		groupRing,
		inst,
		instLabel,
		people,
		names,
		macroEdge,
		groupEdge,
		tieEdge,
		level,
		progress
	};
}

// --- Data model ---------------------------------------------------------------

export const BASIS_RANK: readonly Basis[] = ['documented', 'reported', 'inferred', 'unsubstantiated'];
export type BasisCounts = Record<Basis, number>;

export interface ClusterPerson {
	id: string;
	layer: Layer;
	groupKey: string;
	instId: string | null;
	x: number;
	y: number;
	r: number;
	basis?: Basis;
	side: 'l' | 'r';
	outside: boolean;
}

export interface ClusterInst {
	key: string;
	id: string;
	layer: Layer;
	groupKey: string;
	kind: 'office' | 'chamber' | 'chip' | 'register';
	x: number;
	y: number;
	/** Outer radius enclosing the institution's core and all seated people. */
	r: number;
	/** Core square/donut radius. */
	coreR: number;
	chamber?: ChamberInfo;
	peopleCount: number;
	postCount: number;
}

export interface ClusterGroup {
	key: string;
	layer: Layer;
	/** Group header id from `groups.yaml`, `''` for outside office, or `@elsewhere`. */
	group: string;
	x: number;
	y: number;
	r: number;
	outside: boolean;
	institutionCount: number;
	peopleCount: number;
	internalTies: number;
	externalTies: number;
	institutionIds: string[];
	personIds: string[];
}

export interface ClusterMacro {
	key: string;
	layer: Layer;
	x: number;
	y: number;
	r: number;
	groupKeys: string[];
	groupCount: number;
	institutionCount: number;
	peopleCount: number;
	internalTies: number;
	externalTies: number;
}

export interface ClusterSpoke {
	key: string;
	instId: string;
	personId: string;
	layer: Layer;
	groupKey: string;
	basis: Basis;
	secondary: boolean;
	d: string;
}

export interface ClusterBundleEdge {
	key: string;
	level: 'macro' | 'group';
	from: string;
	to: string;
	fromLayer: Layer;
	toLayer: Layer;
	crossLayer: boolean;
	measurement: boolean;
	count: number;
	basis: Basis;
	basisCounts: BasisCounts;
	tieIds: string[];
	d: string;
	mid: { x: number; y: number };
}

export interface ClusterTiePath {
	d: string;
	mid: { x: number; y: number };
	fromGroup: string;
	toGroup: string;
}

export interface ClusterScene {
	width: number;
	height: number;
	macros: ClusterMacro[];
	groups: ClusterGroup[];
	insts: ClusterInst[];
	people: ClusterPerson[];
	spokes: ClusterSpoke[];
	macroEdges: ClusterBundleEdge[];
	groupEdges: ClusterBundleEdge[];
	tiePaths: Map<string, ClusterTiePath>;
	pos: Map<string, { x: number; y: number; r: number; layer: Layer; groupKey: string }>;
	groupKeyOf: Map<string, string>;
	macroByLayer: Map<Layer, ClusterMacro>;
	groupByKey: Map<string, ClusterGroup>;
	instById: Map<string, ClusterInst>;
	stats: {
		rawTies: number;
		macroEdgeCount: number;
		groupEdgeCount: number;
		macroInternalTies: number;
		groupInternalTies: number;
	};
}

// --- Deterministic circle packing --------------------------------------------

interface Placed {
	id: string;
	x: number;
	y: number;
	r: number;
}

/**
 * Deterministic close circle packer with guaranteed pairwise separation.
 *
 * Items are sorted largest-first (stable tie-break by id) and placed by testing
 * exact tangent candidates against every placed pair, choosing the valid point
 * nearest the origin. Small groups pack cleanly in microseconds with zero
 * randomness or force iterations.
 */
function packCircles(items: { id: string; r: number }[], gap: number, margin: number): { placed: Map<string, { x: number; y: number }>; radius: number } {
	const out = new Map<string, { x: number; y: number }>();
	if (!items.length) return { placed: out, radius: margin };

	const sorted = [...items].sort((a, b) => b.r - a.r || a.id.localeCompare(b.id));
	if (sorted.length === 1) {
		out.set(sorted[0].id, { x: 0, y: 0 });
		return { placed: out, radius: sorted[0].r + margin };
	}

	const placed: Placed[] = [];
	placed.push({ id: sorted[0].id, x: 0, y: 0, r: sorted[0].r });
	placed.push({ id: sorted[1].id, x: sorted[0].r + sorted[1].r + gap, y: 0, r: sorted[1].r });

	const overlaps = (x: number, y: number, r: number): boolean => {
		for (const p of placed) {
			const minD = p.r + r + gap - 1e-3;
			const dx = x - p.x;
			const dy = y - p.y;
			if (dx * dx + dy * dy < minD * minD) return true;
		}
		return false;
	};

	const candidates = (a: Placed, b: Placed, r: number): { x: number; y: number }[] => {
		const ra = a.r + r + gap;
		const rb = b.r + r + gap;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const d = Math.hypot(dx, dy);
		if (d < 1e-6 || d > ra + rb || d < Math.abs(ra - rb)) return [];
		const proj = (ra * ra - rb * rb + d * d) / (2 * d);
		const h2 = Math.max(0, ra * ra - proj * proj);
		const h = Math.sqrt(h2);
		const mx = a.x + (proj * dx) / d;
		const my = a.y + (proj * dy) / d;
		const ox = (-dy * h) / d;
		const oy = (dx * h) / d;
		return h < 1e-6 ? [{ x: mx, y: my }] : [{ x: mx + ox, y: my + oy }, { x: mx - ox, y: my - oy }];
	};

	for (let i = 2; i < sorted.length; i++) {
		const cur = sorted[i];
		let best: { x: number; y: number; score: number; ang: number } | null = null;
		// Track centroid of already placed circles to keep the pack round.
		let cx = 0;
		let cy = 0;
		for (const p of placed) {
			cx += p.x;
			cy += p.y;
		}
		cx /= placed.length;
		cy /= placed.length;

		for (let a = 0; a < placed.length; a++) {
			for (let b = a + 1; b < placed.length; b++) {
				for (const pt of candidates(placed[a], placed[b], cur.r)) {
					if (overlaps(pt.x, pt.y, cur.r)) continue;
					const score = Math.hypot(pt.x - cx, pt.y - cy) + cur.r * 0.05;
					const ang = Math.atan2(pt.y - cy, pt.x - cx);
					if (!best || score < best.score - 1e-4 || (Math.abs(score - best.score) <= 1e-4 && ang < best.ang)) {
						best = { x: pt.x, y: pt.y, score, ang };
					}
				}
			}
		}

		if (!best) {
			// Fallback golden-angle spiral if tangent pair misses (extreme radii ratios).
			const golden = 2.399963229728653;
			let dist = placed[0].r + cur.r + gap;
			for (let step = 0; step < 360; step++) {
				const ang = step * golden;
				const x = cx + Math.cos(ang) * dist;
				const y = cy + Math.sin(ang) * dist;
				if (!overlaps(x, y, cur.r)) {
					best = { x, y, score: dist, ang };
					break;
				}
				dist += cur.r * 0.25 + 2;
			}
		}
		placed.push({ id: cur.id, x: best?.x ?? 0, y: best?.y ?? 0, r: cur.r });
	}

	// Centre on the enclosing bounding box, then refine slightly toward the farthest rim.
	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	for (const p of placed) {
		minX = Math.min(minX, p.x - p.r);
		maxX = Math.max(maxX, p.x + p.r);
		minY = Math.min(minY, p.y - p.r);
		maxY = Math.max(maxY, p.y + p.r);
	}
	let ox = (minX + maxX) / 2;
	let oy = (minY + maxY) / 2;
	for (let iter = 0; iter < 6; iter++) {
		let far = placed[0];
		let farD = -1;
		for (const p of placed) {
			const d = Math.hypot(p.x - ox, p.y - oy) + p.r;
			if (d > farD) {
				farD = d;
				far = p;
			}
		}
		const dx = far.x - ox;
		const dy = far.y - oy;
		const len = Math.hypot(dx, dy);
		if (len > 1e-4) {
			const step = 0.08 * len;
			ox += (dx / len) * step;
			oy += (dy / len) * step;
		}
	}

	let maxR = 0;
	for (const p of placed) {
		const lx = p.x - ox;
		const ly = p.y - oy;
		out.set(p.id, { x: lx, y: ly });
		maxR = Math.max(maxR, Math.hypot(lx, ly) + p.r);
	}
	return { placed: out, radius: maxR + margin };
}

// --- Geometry helpers ---------------------------------------------------------

const f1 = (v: number) => Math.round(v * 10) / 10;

function dotR(id: string): number {
	const a = personById.get(id)?.peakAuthority ?? 40;
	return 3.4 + Math.min(1, Math.max(0, a / 100)) * 2.2;
}

function ringsFor(n: number, isChamber: boolean): { r: number; count: number }[] {
	const out: { r: number; count: number }[] = [];
	let left = n;
	const r0 = isChamber ? 36 : n <= 3 ? 25 : 32;
	const step = 24;
	const pitch = 25;
	for (let i = 0; left > 0; i++) {
		const r = r0 + i * step;
		const cap = Math.max(n <= 3 ? 3 : 6, Math.floor((2 * Math.PI * r) / pitch));
		const count = Math.min(cap, left);
		out.push({ r, count });
		left -= count;
	}
	return out;
}

function emptyBasisCounts(): BasisCounts {
	return { documented: 0, reported: 0, inferred: 0, unsubstantiated: 0 };
}

function weakerBasis(a: Basis, b: Basis): Basis {
	return BASIS_RANK.indexOf(b) > BASIS_RANK.indexOf(a) ? b : a;
}

function canonicalSlug(kind: string, group: string): string {
	if (kind === 'actors') return group ? 'elsewhere' : 'outside';
	return group;
}

/** Smooth quadratic chord with gentle perpendicular bow so opposite edges stay distinct. */
function chordCurve(
	a: { x: number; y: number },
	b: { x: number; y: number },
	bowFactor = 0.14,
	flip = 1
): { d: string; mid: { x: number; y: number } } {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const dist = Math.hypot(dx, dy) || 1;
	const nx = (-dy / dist) * flip;
	const ny = (dx / dist) * flip;
	const bow = Math.min(92, dist * bowFactor);
	const cx = (a.x + b.x) / 2 + nx * bow;
	const cy = (a.y + b.y) / 2 + ny * bow;
	return {
		d: `M${f1(a.x)},${f1(a.y)} Q${f1(cx)},${f1(cy)} ${f1(b.x)},${f1(b.y)}`,
		mid: { x: 0.25 * (a.x + b.x) + 0.5 * cx, y: 0.25 * (a.y + b.y) + 0.5 * cy }
	};
}

/**
 * Fixed 2D constellation angles for the 7 analytical layers.
 *
 * `political` anchors the centre so cross-layer bridges radiate outward with
 * short, clean sightlines instead of crossing intermediate vertical columns.
 * Horizontal components mirror automatically when `rtl` is true.
 */
const LAYER_ANGLE_DEG: Record<Layer, number | null> = {
	political: null,
	security: 182,
	foreign: -2,
	judicial: -124,
	media: -56,
	civil: 124,
	economic: 56
};

// --- Builder ------------------------------------------------------------------

interface EdgeAcc {
	key: string;
	from: string;
	to: string;
	fromLayer: Layer;
	toLayer: Layer;
	measurement: boolean;
	count: number;
	basis: Basis;
	basisCounts: BasisCounts;
	tieIds: string[];
}

function accumulateEdge(map: Map<string, EdgeAcc>, aKey: string, bKey: string, aLayer: Layer, bLayer: Layer, e: Tie) {
	const [from, to, fromLayer, toLayer] = aKey.localeCompare(bKey) <= 0 ? [aKey, bKey, aLayer, bLayer] : [bKey, aKey, bLayer, aLayer];
	const key = `${e.measurement ? 'm' : 'c'}:${from}|${to}`;
	let acc = map.get(key);
	if (!acc) {
		acc = {
			key,
			from,
			to,
			fromLayer,
			toLayer,
			measurement: e.measurement,
			count: 0,
			basis: (e.rel.basis ?? 'documented') as Basis,
			basisCounts: emptyBasisCounts(),
			tieIds: []
		};
		map.set(key, acc);
	}
	const w = e.bundle ?? 1;
	acc.count += w;
	acc.tieIds.push(e.id);
	if (!e.measurement) {
		const b = (e.rel.basis ?? 'documented') as Basis;
		acc.basis = weakerBasis(acc.basis, b);
		acc.basisCounts[b] += w;
	}
}

export function buildClusters(scene: Scene, rtl = false): ClusterScene {
	const groupKeyOf = new Map<string, string>();
	for (const u of scene.units) {
		const slug = canonicalSlug(u.kind, u.group);
		const gk = `${u.layer}:${slug}`;
		if (u.id) groupKeyOf.set(u.id, gk);
		for (const s of u.seats) if (s.primary) groupKeyOf.set(s.person, gk);
	}

	// Preserve authored group order per layer (from scene.heads).
	const groupMeta = new Map<string, { layer: Layer; group: string; outside: boolean; instUnits: Scene['units']; actorUnits: Scene['units'] }>();
	for (const h of scene.heads) {
		const gk = h.key.slice(0); // `<layer>:<group|outside|elsewhere>`
		if (!groupMeta.has(gk)) {
			const outside = !h.group || h.group === '@elsewhere';
			groupMeta.set(gk, { layer: h.layer, group: h.group, outside, instUnits: [], actorUnits: [] });
		}
	}
	for (const u of scene.units) {
		const slug = canonicalSlug(u.kind, u.group);
		const gk = `${u.layer}:${slug}`;
		let gm = groupMeta.get(gk);
		if (!gm) {
			gm = { layer: u.layer, group: u.group, outside: u.kind === 'actors', instUnits: [], actorUnits: [] };
			groupMeta.set(gk, gm);
		}
		if (u.kind === 'actors') gm.actorUnits.push(u);
		else gm.instUnits.push(u);
	}

	// 1. Bottom-up: compute local layouts for every institution and group.
	interface BuiltGroup {
		meta: { layer: Layer; group: string; outside: boolean };
		key: string;
		r: number;
		localInsts: { id: string; kind: ClusterInst['kind']; chamber?: ChamberInfo; lx: number; ly: number; r: number; coreR: number; peopleCount: number; postCount: number; localPeople: { id: string; lx: number; ly: number; r: number; basis?: Basis; side: 'l' | 'r' }[] }[];
		localActors: { id: string; lx: number; ly: number; r: number }[];
		secondaries: { instId: string; personId: string; layer: Layer; groupKey: string; basis: Basis }[];
	}

	const builtGroups: BuiltGroup[] = [];
	const groupsByLayer = new Map<Layer, BuiltGroup[]>();

	for (const [gk, gm] of groupMeta) {
		const localInsts: BuiltGroup['localInsts'] = [];
		const localActors: BuiltGroup['localActors'] = [];
		const secondaries: BuiltGroup['secondaries'] = [];
		let groupR = 34;

		if (gm.actorUnits.length) {
			const actorItems = gm.actorUnits.flatMap((u) => u.seats.filter((s) => s.primary).map((s) => ({ id: s.person, r: dotR(s.person) + 28 })));
			const packed = packCircles(actorItems, 18, 38);
			for (const it of actorItems) {
				const p = packed.placed.get(it.id)!;
				localActors.push({ id: it.id, lx: p.x, ly: p.y, r: dotR(it.id) });
			}
			groupR = Math.max(64, packed.radius);
		} else {
			for (const u of gm.instUnits) {
				if (!u.id) continue;
				const isChamber = !!u.chamber;
				const own = u.seats.filter((s) => s.primary);
				const rings = ringsFor(own.length, isChamber);
				const outerR = rings.length ? rings[rings.length - 1].r + 8 : isChamber ? 22 : u.kind === 'office' ? 14 : 11;
				const instR = Math.max(isChamber ? 40 : 34, outerR + (own.length > 0 ? 14 : 12));
				const localPeople: BuiltGroup['localInsts'][number]['localPeople'] = [];
				let k = 0;
				rings.forEach((rg, ri) => {
					const offset = ri % 2 ? Math.PI / rg.count : 0;
					for (let j = 0; j < rg.count; j++, k++) {
						const s = own[k];
						const ang = -Math.PI / 2 + offset + (2 * Math.PI * j) / rg.count;
						const px = Math.cos(ang) * rg.r;
						const py = Math.sin(ang) * rg.r;
						localPeople.push({
							id: s.person,
							lx: px,
							ly: py,
							r: dotR(s.person),
							basis: (s.position?.basis as Basis | undefined) || undefined,
							side: Math.cos(ang) < -0.18 ? 'l' : 'r'
						});
					}
				});
				for (const s of u.seats) {
					if (!s.primary) secondaries.push({ instId: u.id, personId: s.person, layer: gm.layer, groupKey: gk, basis: (s.position?.basis ?? 'documented') as Basis });
				}
				localInsts.push({
					id: u.id,
					kind: u.kind as ClusterInst['kind'],
					chamber: u.chamber,
					lx: 0,
					ly: 0,
					r: instR,
					coreR: isChamber ? 15 : own.length > 0 ? 8 : 5.5,
					peopleCount: own.length,
					postCount: u.seats.length,
					localPeople
				});
			}
			const packed = packCircles(
				localInsts.map((it) => ({ id: it.id, r: it.r })),
				42,
				36
			);
			for (const it of localInsts) {
				const p = packed.placed.get(it.id)!;
				it.lx = p.x;
				it.ly = p.y;
			}
			groupR = Math.max(64, packed.radius);
		}

		const bg: BuiltGroup = { meta: { layer: gm.layer, group: gm.group, outside: gm.outside }, key: gk, r: groupR, localInsts, localActors, secondaries };
		builtGroups.push(bg);
		(groupsByLayer.get(gm.layer) ?? groupsByLayer.set(gm.layer, []).get(gm.layer)!).push(bg);
	}

	// 2. Pack sub-units inside each macro apparatus chamber.
	const macroLocal = new Map<Layer, { r: number; groupOffsets: Map<string, { x: number; y: number }>; groups: BuiltGroup[] }>();
	for (const layer of scene.lanes) {
		const gs = groupsByLayer.get(layer) ?? [];
		const packed = packCircles(
			gs.map((g) => ({ id: g.key, r: g.r })),
			34,
			68
		);
		macroLocal.set(layer, { r: Math.max(105, packed.radius), groupOffsets: packed.placed, groups: gs });
	}

	// Guard empty state when all layers are switched off.
	if (!scene.lanes.length) {
		return {
			width: 1200,
			height: 800,
			macros: [],
			groups: [],
			insts: [],
			people: [],
			spokes: [],
			macroEdges: [],
			groupEdges: [],
			tiePaths: new Map(),
			pos: new Map(),
			groupKeyOf,
			macroByLayer: new Map(),
			groupByKey: new Map(),
			instById: new Map(),
			stats: { rawTies: 0, macroEdgeCount: 0, groupEdgeCount: 0, macroInternalTies: 0, groupInternalTies: 0 }
		};
	}

	// 3. Place the 7 macro chambers in a balanced, overlap-free 2D constellation.
	const macroPos = new Map<Layer, { x: number; y: number; r: number }>();
	const MACRO_GAP = 136;
	const hasPolitical = scene.lanes.includes('political');
	const centerLayer: Layer = hasPolitical ? 'political' : scene.lanes[0];
	const centerR = macroLocal.get(centerLayer)?.r ?? 120;
	macroPos.set(centerLayer, { x: 0, y: 0, r: centerR });

	const outerLanes = scene.lanes.filter((l) => l !== centerLayer);
	outerLanes.forEach((layer, idx) => {
		const r = macroLocal.get(layer)?.r ?? 110;
		const baseDeg = LAYER_ANGLE_DEG[layer] ?? -90 + (360 * idx) / Math.max(1, outerLanes.length);
		const rad = (baseDeg * Math.PI) / 180;
		const dirX = Math.cos(rad) * (rtl ? -1 : 1);
		const dirY = Math.sin(rad);
		// Slight horizontal ellipse fills widescreen viewports cleanly.
		const dist = (centerR + r + MACRO_GAP) * (1 + 0.16 * Math.abs(Math.cos(rad)));
		macroPos.set(layer, { x: dirX * dist, y: dirY * dist * 0.94, r });
	});

	// Deterministic collision resolution among outer chambers so zero overlap holds for every year.
	const placedLayers = scene.lanes.slice();
	for (let iter = 0; iter < 40; iter++) {
		let moved = false;
		for (let i = 0; i < placedLayers.length; i++) {
			for (let j = i + 1; j < placedLayers.length; j++) {
				const li = placedLayers[i];
				const lj = placedLayers[j];
				const a = macroPos.get(li)!;
				const b = macroPos.get(lj)!;
				const dx = b.x - a.x;
				const dy = b.y - a.y;
				const d = Math.hypot(dx, dy) || 1;
				const minD = a.r + b.r + MACRO_GAP;
				if (d < minD) {
					const push = minD - d + 0.5;
					const ux = dx / d;
					const uy = dy / d;
					if (li === centerLayer) {
						b.x += ux * push;
						b.y += uy * push;
					} else if (lj === centerLayer) {
						a.x -= ux * push;
						a.y -= uy * push;
					} else {
						a.x -= ux * push * 0.5;
						a.y -= uy * push * 0.5;
						b.x += ux * push * 0.5;
						b.y += uy * push * 0.5;
					}
					moved = true;
				}
			}
		}
		if (!moved) break;
	}

	// Shift world into positive coordinates with generous outer padding.
	const WORLD_PAD = 96;
	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	for (const m of macroPos.values()) {
		minX = Math.min(minX, m.x - m.r);
		maxX = Math.max(maxX, m.x + m.r);
		minY = Math.min(minY, m.y - m.r);
		maxY = Math.max(maxY, m.y + m.r);
	}
	const shiftX = -minX + WORLD_PAD;
	const shiftY = -minY + WORLD_PAD;
	const width = maxX - minX + WORLD_PAD * 2;
	const height = maxY - minY + WORLD_PAD * 2;

	// 4. Materialise world coordinates top-down.
	const macros: ClusterMacro[] = [];
	const groups: ClusterGroup[] = [];
	const insts: ClusterInst[] = [];
	const people: ClusterPerson[] = [];
	const spokes: ClusterSpoke[] = [];
	const pos: ClusterScene['pos'] = new Map();
	const macroByLayer = new Map<Layer, ClusterMacro>();
	const groupByKey = new Map<string, ClusterGroup>();
	const instById = new Map<string, ClusterInst>();
	const allSecondaries: BuiltGroup['secondaries'] = [];

	for (const layer of scene.lanes) {
		const mp = macroPos.get(layer)!;
		const ml = macroLocal.get(layer)!;
		const mx = mp.x + shiftX;
		const my = mp.y + shiftY;
		let macroInsts = 0;
		let macroPeople = 0;

		for (const bg of ml.groups) {
			const off = ml.groupOffsets.get(bg.key)!;
			const gx = mx + off.x;
			const gy = my + off.y;
			const instIds: string[] = [];
			const personIds: string[] = [];
			let groupPeople = 0;

			for (const it of bg.localInsts) {
				const ix = gx + it.lx;
				const iy = gy + it.ly;
				const inst: ClusterInst = {
					key: `ci:${it.id}`,
					id: it.id,
					layer,
					groupKey: bg.key,
					kind: it.kind,
					x: ix,
					y: iy,
					r: it.r,
					coreR: it.coreR,
					chamber: it.chamber,
					peopleCount: it.peopleCount,
					postCount: it.postCount
				};
				insts.push(inst);
				instById.set(it.id, inst);
				instIds.push(it.id);
				pos.set(it.id, { x: ix, y: iy, r: it.coreR, layer, groupKey: bg.key });

				for (const lp of it.localPeople) {
					// Mirror X in RTL so flipped `side` labels always point outward from the core.
					const px = ix + (rtl ? -lp.lx : lp.lx);
					const py = iy + lp.ly;
					const side = rtl ? (lp.side === 'l' ? 'r' : 'l') : lp.side;
					people.push({
						id: lp.id,
						layer,
						groupKey: bg.key,
						instId: it.id,
						x: px,
						y: py,
						r: lp.r,
						basis: lp.basis,
						side,
						outside: false
					});
					personIds.push(lp.id);
					pos.set(lp.id, { x: px, y: py, r: lp.r, layer, groupKey: bg.key });
					spokes.push({
						key: `csp:${it.id}:${lp.id}`,
						instId: it.id,
						personId: lp.id,
						layer,
						groupKey: bg.key,
						basis: lp.basis ?? 'documented',
						secondary: false,
						d: `M${f1(ix)},${f1(iy)} L${f1(px)},${f1(py)}`
					});
					groupPeople++;
				}
			}

			for (const a of bg.localActors) {
				const lx = rtl ? -a.lx : a.lx;
				const px = gx + lx;
				const py = gy + a.ly;
				people.push({
					id: a.id,
					layer,
					groupKey: bg.key,
					instId: null,
					x: px,
					y: py,
					r: a.r,
					side: lx < 0 ? 'l' : 'r',
					outside: true
				});
				personIds.push(a.id);
				pos.set(a.id, { x: px, y: py, r: a.r, layer, groupKey: bg.key });
				groupPeople++;
			}

			allSecondaries.push(...bg.secondaries);

			const group: ClusterGroup = {
				key: bg.key,
				layer,
				group: bg.meta.group,
				x: gx,
				y: gy,
				r: bg.r,
				outside: bg.meta.outside,
				institutionCount: instIds.length,
				peopleCount: groupPeople,
				internalTies: 0,
				externalTies: 0,
				institutionIds: instIds,
				personIds
			};
			groups.push(group);
			groupByKey.set(bg.key, group);
			macroInsts += instIds.length;
			macroPeople += groupPeople;
		}

		const macro: ClusterMacro = {
			key: `cm:${layer}`,
			layer,
			x: mx,
			y: my,
			r: mp.r,
			groupKeys: ml.groups.map((g) => g.key),
			groupCount: ml.groups.length,
			institutionCount: macroInsts,
			peopleCount: macroPeople,
			internalTies: 0,
			externalTies: 0
		};
		macros.push(macro);
		macroByLayer.set(layer, macro);
	}

	// Secondary post spokes across institutions.
	for (const s of allSecondaries) {
		const inst = instById.get(s.instId);
		const target = pos.get(s.personId);
		if (!inst || !target) continue;
		const geo = chordCurve({ x: inst.x, y: inst.y }, { x: target.x, y: target.y }, 0.18, 1);
		spokes.push({
			key: `csp2:${s.instId}:${s.personId}`,
			instId: s.instId,
			personId: s.personId,
			layer: s.layer,
			groupKey: s.groupKey,
			basis: s.basis,
			secondary: true,
			d: geo.d
		});
	}

	// 5. Aggregate macro/group bundles and compute individual tie chords.
	const macroAcc = new Map<string, EdgeAcc>();
	const groupAcc = new Map<string, EdgeAcc>();
	const tiePaths = new Map<string, ClusterTiePath>();
	let macroInternalTies = 0;
	let groupInternalTies = 0;

	for (const e of scene.ties) {
		const w = e.bundle ?? 1;
		const la = e.a.layer;
		const lb = e.b.layer;
		const ma = macroByLayer.get(la);
		const mb = macroByLayer.get(lb);
		if (la === lb) {
			if (ma && !e.measurement) {
				ma.internalTies += w;
				macroInternalTies += w;
			}
		} else if (ma && mb) {
			if (!e.measurement) {
				ma.externalTies += w;
				mb.externalTies += w;
			}
			accumulateEdge(macroAcc, la, lb, la, lb, e);
		}

		const gka = groupKeyOf.get(e.rel.from);
		const gkb = groupKeyOf.get(e.rel.to);
		if (gka && gkb) {
			const ga = groupByKey.get(gka);
			const gb = groupByKey.get(gkb);
			if (gka === gkb) {
				if (ga && !e.measurement) {
					ga.internalTies += w;
					groupInternalTies += w;
				}
			} else if (ga && gb) {
				if (!e.measurement) {
					ga.externalTies += w;
					gb.externalTies += w;
				}
				accumulateEdge(groupAcc, gka, gkb, ga.layer, gb.layer, e);
			}
		}

		const pa = pos.get(e.rel.from);
		const pb = pos.get(e.rel.to);
		if (pa && pb) {
			const sameInst = e.rel.from === e.rel.to;
			if (!sameInst) {
				const geo = chordCurve(pa, pb, e.crossLayer ? 0.14 : 0.22, e.multi % 2 === 0 ? -1 : 1);
				tiePaths.set(e.id, {
					d: geo.d,
					mid: geo.mid,
					fromGroup: pa.groupKey,
					toGroup: pb.groupKey
				});
			}
		}
	}

	const centerMacro = macroByLayer.get(centerLayer);
	const macroEdges: ClusterBundleEdge[] = [...macroAcc.values()]
		.sort((a, b) => a.key.localeCompare(b.key))
		.map((acc, i) => {
			const a = macroByLayer.get(acc.fromLayer)!;
			const b = macroByLayer.get(acc.toLayer)!;
			const isSpoke = a.layer === centerLayer || b.layer === centerLayer;
			// Route outer-to-outer chords gracefully around the central Political chamber
			// instead of cutting across its face.
			let geo: { d: string; mid: { x: number; y: number } };
			if (!isSpoke && centerMacro) {
				const abx = b.x - a.x;
				const aby = b.y - a.y;
				const abLen2 = abx * abx + aby * aby || 1;
				const proj = Math.max(0, Math.min(1, ((centerMacro.x - a.x) * abx + (centerMacro.y - a.y) * aby) / abLen2));
				const px = a.x + proj * abx;
				const py = a.y + proj * aby;
				const distCenter = Math.hypot(centerMacro.x - px, centerMacro.y - py);
				if (distCenter < centerMacro.r * 1.18) {
					// Sweep outward on whichever side of the central chamber is closer.
					const vx = px - centerMacro.x;
					const vy = py - centerMacro.y;
					const abLen = Math.hypot(abx, aby) || 1;
					let nx = -aby / abLen;
					let ny = abx / abLen;
					// Pick the outward normal away from center (or top-side if colinear).
					if (vx * nx + vy * ny < 0 || (Math.abs(vx * nx + vy * ny) < 1 && ny > 0)) {
						nx = -nx;
						ny = -ny;
					}
					const clearance = centerMacro.r + 128 + (i % 3) * 34;
					const ctrlX = centerMacro.x + nx * clearance * 1.16;
					const ctrlY = centerMacro.y + ny * clearance * 1.08;
					// Trim start/end rims toward the curve tangent (control point).
					const da = Math.hypot(ctrlX - a.x, ctrlY - a.y) || 1;
					const db = Math.hypot(ctrlX - b.x, ctrlY - b.y) || 1;
					const sa = { x: a.x + ((ctrlX - a.x) / da) * a.r, y: a.y + ((ctrlY - a.y) / da) * a.r };
					const sb = { x: b.x + ((ctrlX - b.x) / db) * b.r, y: b.y + ((ctrlY - b.y) / db) * b.r };
					geo = {
						d: `M${f1(sa.x)},${f1(sa.y)} Q${f1(ctrlX)},${f1(ctrlY)} ${f1(sb.x)},${f1(sb.y)}`,
						mid: { x: 0.25 * (sa.x + sb.x) + 0.5 * ctrlX, y: 0.25 * (sa.y + sb.y) + 0.5 * ctrlY }
					};
				} else {
					const d = Math.hypot(abx, aby) || 1;
					const ux = abx / d;
					const uy = aby / d;
					const sa = { x: a.x + ux * a.r, y: a.y + uy * a.r };
					const sb = { x: b.x - ux * b.r, y: b.y - uy * b.r };
					geo = chordCurve(sa, sb, 0.16, i % 2 === 0 ? 1 : -1);
				}
			} else {
				const dx = b.x - a.x;
				const dy = b.y - a.y;
				const d = Math.hypot(dx, dy) || 1;
				const ux = dx / d;
				const uy = dy / d;
				const sa = { x: a.x + ux * a.r, y: a.y + uy * a.r };
				const sb = { x: b.x - ux * b.r, y: b.y - uy * b.r };
				geo = chordCurve(sa, sb, 0.08, i % 2 === 0 ? 1 : -1);
			}
			return {
				key: `cme:${acc.key}`,
				level: 'macro',
				from: acc.from,
				to: acc.to,
				fromLayer: acc.fromLayer,
				toLayer: acc.toLayer,
				crossLayer: acc.fromLayer !== acc.toLayer,
				measurement: acc.measurement,
				count: acc.count,
				basis: acc.basis,
				basisCounts: acc.basisCounts,
				tieIds: acc.tieIds,
				d: geo.d,
				mid: geo.mid
			};
		});

	const groupEdges: ClusterBundleEdge[] = [...groupAcc.values()]
		.sort((a, b) => a.key.localeCompare(b.key))
		.map((acc, i) => {
			const a = groupByKey.get(acc.from)!;
			const b = groupByKey.get(acc.to)!;
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const d = Math.hypot(dx, dy) || 1;
			const ux = dx / d;
			const uy = dy / d;
			const sa = { x: a.x + ux * a.r, y: a.y + uy * a.r };
			const sb = { x: b.x - ux * b.r, y: b.y - uy * b.r };
			const geo = chordCurve(sa, sb, a.layer === b.layer ? 0.18 : 0.12, i % 2 === 0 ? 1 : -1);
			return {
				key: `cge:${acc.key}`,
				level: 'group',
				from: acc.from,
				to: acc.to,
				fromLayer: acc.fromLayer,
				toLayer: acc.toLayer,
				crossLayer: acc.fromLayer !== acc.toLayer,
				measurement: acc.measurement,
				count: acc.count,
				basis: acc.basis,
				basisCounts: acc.basisCounts,
				tieIds: acc.tieIds,
				d: geo.d,
				mid: geo.mid
			};
		});

	return {
		width,
		height,
		macros,
		groups,
		insts,
		people,
		spokes,
		macroEdges,
		groupEdges,
		tiePaths,
		pos,
		groupKeyOf,
		macroByLayer,
		groupByKey,
		instById,
		stats: {
			rawTies: scene.stats.ties,
			macroEdgeCount: macroEdges.length,
			groupEdgeCount: groupEdges.length,
			macroInternalTies,
			groupInternalTies
		}
	};
}

const memo = new WeakMap<Scene, Map<string, ClusterScene>>();

/** Cached nested constellation layout, built once per `(Scene, rtl)`. */
export function clustersAt(scene: Scene, rtl = false): ClusterScene {
	let m = memo.get(scene);
	if (!m) memo.set(scene, (m = new Map()));
	const k = rtl ? 'rtl' : 'ltr';
	let out = m.get(k);
	if (!out) m.set(k, (out = buildClusters(scene, rtl)));
	return out;
}
