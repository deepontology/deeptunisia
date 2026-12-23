/**
 * Pure, source-backed data index and screen-space layout solver for
 * progressive dot-to-card semantic zoom inside the Network Clusters view.
 *
 * Every bar, count, date, role, and provenance figure comes directly from
 * `ds` and `Scene`: zero synthetic scores, zero invented vectors. Authored
 * claims and measured trade/debt flows stay separated at every tier.
 *
 * No Svelte runes live here so card indexing and parting invariants can be
 * verified directly from Node.
 */

import type { Verification } from '$data/index';
import {
	institutionById,
	personById,
	type Basis,
	type Interval,
	type Layer
} from '../model';
import type { ChamberInfo, Scene, Tie } from './scene';
import {
	BASIS_RANK,
	clusterCardTier,
	type BasisCounts,
	type ClusterScene
} from './clusters';

export type CardTier = 0 | 1 | 2 | 3;

export interface CardPost {
	id: string;
	roleTitle: string;
	roleTitleFr?: string;
	roleTitleAr?: string;
	instId: string;
	interval: Interval;
	acting: boolean;
	primary: boolean;
	basis: Basis;
	constituencyEn?: string;
	constituencyFr?: string;
	constituencyAr?: string;
}

export interface CardRosterEntry {
	personId: string;
	roleTitle: string;
	roleTitleFr?: string;
	roleTitleAr?: string;
	interval: Interval;
	acting: boolean;
	primary: boolean;
	basis: Basis;
	authority: number;
}

export interface CardTieEntry {
	id: string;
	tie: Tie;
	peerId: string;
	dir: 'in' | 'out';
	relType: string;
	basis: Basis;
	crossLayer: boolean;
	bundle?: number;
	interval?: Interval;
}

export interface CardFlowEntry {
	id: string;
	tie: Tie;
	peerId: string;
	dir: 'in' | 'out';
	flowValue: number;
	relType: string;
	label: string;
}

export interface ClusterCardData {
	id: string;
	kind: 'person' | 'institution';
	layer: Layer;
	groupKey: string;
	outside: boolean;
	basis: Basis;
	verification: Verification;
	sourcesCount: number;
	restsOnOrigins: number;
	// Person-specific fields
	posts: CardPost[];
	historicalPosts: number;
	seniorYears: number;
	// Institution-specific fields
	instType?: string;
	abbr?: string;
	instInterval?: Interval;
	chamber?: ChamberInfo;
	peopleCount: number;
	postCount: number;
	roster: CardRosterEntry[];
	// Authored ties (strictly separate from measured flows)
	ties: CardTieEntry[];
	basisCounts: BasisCounts;
	tieTotal: number;
	inCount: number;
	outCount: number;
	// Measured flows
	flows: CardFlowEntry[];
}

export interface CardTargetFrame {
	id: string;
	card: ClusterCardData;
	tier: CardTier;
	anchorX: number;
	anchorY: number;
	sx: number;
	sy: number;
	w: number;
	h: number;
	partDx: number;
	partDy: number;
	focal: boolean;
	pinned: boolean;
	zIndex: number;
}

function emptyBasisCounts(): BasisCounts {
	return { documented: 0, reported: 0, inferred: 0, unsubstantiated: 0 };
}

function weakerBasis(a: Basis, b: Basis): Basis {
	return BASIS_RANK.indexOf(b) > BASIS_RANK.indexOf(a) ? b : a;
}

const cardMemo = new WeakMap<ClusterScene, Map<string, ClusterCardData>>();

/** Build (once per `ClusterScene`) the complete record card index for all nodes. */
export function buildClusterCardIndex(scene: Scene, cl: ClusterScene): Map<string, ClusterCardData> {
	const cached = cardMemo.get(cl);
	if (cached) return cached;

	const out = new Map<string, ClusterCardData>();

	// Index active posts per person and seated roster per institution directly from the scene.
	const postsByPerson = new Map<string, CardPost[]>();
	const rosterByInst = new Map<string, CardRosterEntry[]>();

	for (const u of scene.units) {
		for (const s of u.seats) {
			if (!s.position) continue;
			const pos = s.position;
			const pBasis = (pos.basis ?? 'documented') as Basis;
			let pList = postsByPerson.get(s.person);
			if (!pList) postsByPerson.set(s.person, (pList = []));
			pList.push({
				id: pos.id,
				roleTitle: pos.roleTitle,
				roleTitleFr: pos.roleTitleFr,
				roleTitleAr: pos.roleTitleAr,
				instId: pos.institution,
				interval: pos.interval,
				acting: pos.acting,
				primary: s.primary,
				basis: pBasis,
				constituencyEn: pos.constituency?.name_en,
				constituencyFr: pos.constituency?.name_fr,
				constituencyAr: pos.constituency?.name_ar
			});

			if (u.id) {
				let rList = rosterByInst.get(u.id);
				if (!rList) rosterByInst.set(u.id, (rList = []));
				rList.push({
					personId: s.person,
					roleTitle: pos.roleTitle,
					roleTitleFr: pos.roleTitleFr,
					roleTitleAr: pos.roleTitleAr,
					interval: pos.interval,
					acting: pos.acting,
					primary: s.primary,
					basis: pBasis,
					authority: pos.authority ?? 0
				});
			}
		}
	}

	for (const list of postsByPerson.values()) {
		list.sort((a, b) => Number(b.primary) - Number(a.primary) || a.roleTitle.localeCompare(b.roleTitle));
	}
	for (const list of rosterByInst.values()) {
		list.sort((a, b) => Number(b.primary) - Number(a.primary) || b.authority - a.authority || a.personId.localeCompare(b.personId));
	}

	// Index authored ties and measured flows separately per entity id.
	const tiesByEntity = new Map<string, CardTieEntry[]>();
	const flowsByEntity = new Map<string, CardFlowEntry[]>();
	const countsByEntity = new Map<string, { basis: BasisCounts; total: number; inCount: number; outCount: number }>();

	for (const e of scene.ties) {
		const weight = e.bundle ?? 1;
		if (e.measurement) {
			const val = e.flowValue ?? 0;
			const label = e.rel.subtype || e.rel.description || '';
			for (const [id, peerId, dir] of [
				[e.rel.from, e.rel.to, 'out'],
				[e.rel.to, e.rel.from, 'in']
			] as const) {
				if (id === peerId) continue;
				let fl = flowsByEntity.get(id);
				if (!fl) flowsByEntity.set(id, (fl = []));
				fl.push({ id: e.id, tie: e, peerId, dir, flowValue: val, relType: e.rel.type, label });
			}
			continue;
		}
		const b = (e.rel.basis ?? 'documented') as Basis;
		for (const [id, peerId, dir] of [
			[e.rel.from, e.rel.to, 'out'],
			[e.rel.to, e.rel.from, 'in']
		] as const) {
			if (id === peerId) continue;
			let tl = tiesByEntity.get(id);
			if (!tl) tiesByEntity.set(id, (tl = []));
			tl.push({
				id: e.id,
				tie: e,
				peerId,
				dir,
				relType: e.rel.type,
				basis: b,
				crossLayer: e.crossLayer,
				bundle: e.bundle,
				interval: e.rel.interval
			});
			let c = countsByEntity.get(id);
			if (!c) countsByEntity.set(id, (c = { basis: emptyBasisCounts(), total: 0, inCount: 0, outCount: 0 }));
			c.basis[b] += weight;
			c.total += weight;
			if (dir === 'in') c.inCount += weight;
			else c.outCount += weight;
		}
	}

	for (const list of tiesByEntity.values()) {
		list.sort(
			(a, b) =>
				BASIS_RANK.indexOf(a.basis) - BASIS_RANK.indexOf(b.basis) ||
				(b.bundle ?? 1) - (a.bundle ?? 1) ||
				a.peerId.localeCompare(b.peerId)
		);
	}
	for (const list of flowsByEntity.values()) {
		list.sort((a, b) => b.flowValue - a.flowValue || a.peerId.localeCompare(b.peerId));
	}

	for (const inst of cl.insts) {
		const rec = institutionById.get(inst.id);
		const cnt = countsByEntity.get(inst.id);
		const ties = tiesByEntity.get(inst.id) ?? [];
		const flows = flowsByEntity.get(inst.id) ?? [];
		// Institution card basis reflects weakest authored tie basis when tied, else documented/unflagged.
		let basis: Basis = 'documented';
		if (ties.length) {
			basis = ties[0].basis;
			for (const tr of ties) basis = weakerBasis(basis, tr.basis);
		}
		out.set(inst.id, {
			id: inst.id,
			kind: 'institution',
			layer: inst.layer,
			groupKey: inst.groupKey,
			outside: false,
			basis,
			verification: rec?.verification ?? 'unflagged',
			sourcesCount: rec?.sources?.length ?? 0,
			restsOnOrigins: rec?.restsOnOrigins ?? 0,
			posts: [],
			historicalPosts: 0,
			seniorYears: 0,
			instType: rec?.type,
			abbr: rec?.abbr,
			instInterval: rec?.interval,
			chamber: inst.chamber,
			peopleCount: inst.peopleCount,
			postCount: inst.postCount,
			roster: rosterByInst.get(inst.id) ?? [],
			ties,
			basisCounts: cnt?.basis ?? emptyBasisCounts(),
			tieTotal: cnt?.total ?? 0,
			inCount: cnt?.inCount ?? 0,
			outCount: cnt?.outCount ?? 0,
			flows
		});
	}

	for (const p of cl.people) {
		const rec = personById.get(p.id);
		const cnt = countsByEntity.get(p.id);
		const ties = tiesByEntity.get(p.id) ?? [];
		const flows = flowsByEntity.get(p.id) ?? [];
		const basis: Basis = p.basis ?? (rec?.basis as Basis | undefined) ?? 'documented';
		out.set(p.id, {
			id: p.id,
			kind: 'person',
			layer: p.layer,
			groupKey: p.groupKey,
			outside: p.outside,
			basis,
			verification: rec?.verification ?? 'unflagged',
			sourcesCount: rec?.sources?.length ?? 0,
			restsOnOrigins: rec?.restsOnOrigins ?? 0,
			posts: postsByPerson.get(p.id) ?? [],
			historicalPosts: rec?.positionIds?.length ?? 0,
			seniorYears: rec?.seniorYears ?? 0,
			peopleCount: 0,
			postCount: 0,
			roster: [],
			ties,
			basisCounts: cnt?.basis ?? emptyBasisCounts(),
			tieTotal: cnt?.total ?? 0,
			inCount: cnt?.inCount ?? 0,
			outCount: cnt?.outCount ?? 0,
			flows
		});
	}

	cardMemo.set(cl, out);
	return out;
}

export interface SolveCardParams {
	cl: ClusterScene;
	index: Map<string, ClusterCardData>;
	camX: number;
	camY: number;
	camK: number;
	fitScale: number;
	vw: number;
	vh: number;
	z: number;
	pinnedId: string | null;
	hoverId: string | null;
	selectedId: string | null;
	maxCards?: number;
}

function dimsFor(card: ClusterCardData, tier: CardTier, vw: number, vh: number, focal: boolean, pinned: boolean): { w: number; h: number } {
	const safeW = Math.max(220, vw - 24);
	const safeH = Math.max(180, vh - 108);
	if (tier === 3) {
		const rowBudget =
			(card.kind === 'institution' ? Math.min(3, card.roster.length) : Math.max(0, Math.min(3, card.posts.length - 1))) +
			Math.min(4, card.ties.length) +
			Math.min(2, card.flows.length);
		const sparse = rowBudget === 0;
		const idealH = pinned ? (sparse ? 228 : rowBudget <= 2 ? 320 : 368) : (sparse ? 214 : 316);
		return {
			w: Math.min(pinned ? 344 : 308, safeW),
			h: Math.min(idealH, safeH)
		};
	}
	if (tier === 2) {
		return {
			w: Math.min(focal ? 242 : 208, safeW),
			h: Math.min(focal ? 176 : 146, safeH)
		};
	}
	return { w: Math.min(144, safeW), h: 28 };
}

/**
 * Compute target screen-space frames for morphing cards.
 *
 * Uses pitch-gated global expansion so zoomed-out clusters never pile into a
 * brick wall, paired with an instant single-focal bloom (hover/pin/deep-center)
 * and bounded radial parting of immediate neighbors (capped at 135px).
 */
export function solveCardFrames(params: SolveCardParams): { frames: CardTargetFrame[]; focalId: string | null } {
	const { cl, index, camX, camY, camK, vw, vh, z, pinnedId, hoverId, selectedId, maxCards = 24 } = params;
	if (vw < 80 || vh < 80 || z < 2.85) return { frames: [], focalId: null };

	const cx = vw / 2;
	const cy = vh / 2;
	const pad = 160;

	// Choose the single focal node: pinned beats hover; deep wheel zoom auto-focuses viewport centre.
	let focalId: string | null = null;
	if (pinnedId && cl.pos.has(pinnedId) && index.has(pinnedId)) {
		focalId = pinnedId;
	} else if (hoverId && cl.pos.has(hoverId) && index.has(hoverId)) {
		focalId = hoverId;
	} else if (z >= 10.2) {
		let bestId: string | null = null;
		let bestD = 165;
		for (const [id, p] of cl.pos) {
			if (!index.has(id)) continue;
			const sx = camX + p.x * camK;
			const sy = camY + p.y * camK;
			const d = Math.hypot(sx - cx, sy - cy);
			if (d < bestD) {
				bestD = d;
				bestId = id;
			}
		}
		focalId = bestId;
	}

	const raw: CardTargetFrame[] = [];
	for (const [id, p] of cl.pos) {
		const card = index.get(id);
		if (!card) continue;
		const sx = camX + p.x * camK;
		const sy = camY + p.y * camK;
		const isPinned = id === pinnedId;
		const isFocal = id === focalId;
		const isSelected = id === selectedId;
		if (!isFocal && !isPinned && !isSelected) {
			if (sx < -pad || sx > vw + pad || sy < -pad || sy > vh + pad) continue;
		}
		const globalTier = clusterCardTier(camK, card.kind === 'institution');
		let tier: CardTier = globalTier;
		if (isPinned) tier = 3;
		else if (isFocal) tier = Math.max(globalTier, z >= 13.2 ? 3 : 2) as CardTier;
		else if (isSelected && z >= 3.2) tier = Math.max(globalTier, 1) as CardTier;

		if (tier === 0) continue;

		const { w, h } = dimsFor(card, tier, vw, vh, isFocal, isPinned);
		raw.push({
			id,
			card,
			tier,
			anchorX: sx,
			anchorY: sy,
			sx,
			sy,
			w,
			h,
			partDx: 0,
			partDy: 0,
			focal: isFocal,
			pinned: isPinned,
			zIndex: isPinned ? 40 : isFocal ? 35 : isSelected ? 28 : 10 + tier * 4
		});
	}

	raw.sort((a, b) => {
		if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
		if (a.focal !== b.focal) return a.focal ? -1 : 1;
		if ((a.id === selectedId) !== (b.id === selectedId)) return a.id === selectedId ? -1 : 1;
		const da = Math.hypot(a.anchorX - cx, a.anchorY - cy);
		const db = Math.hypot(b.anchorX - cx, b.anchorY - cy);
		return da - db;
	});

	const frames = raw.slice(0, maxCards);
	const focal = focalId ? frames.find((f) => f.id === focalId) : null;

	if (focal) {
		// Clamp focal card gently inside viewport safe margins so titles and actions stay visible.
		const marginX = 12 + focal.w / 2;
		const marginTop = (vw < 600 ? 72 : 58) + focal.h / 2;
		const marginBot = (vw < 600 ? 64 : 16) + focal.h / 2;
		const clampedX = Math.max(marginX, Math.min(vw - marginX, focal.anchorX));
		const clampedY = Math.max(marginTop, Math.min(vh - marginBot, focal.anchorY));
		focal.sx = clampedX;
		focal.sy = clampedY;

		// Bounded radial parting around the focal card (Continuous UI clearance formula).
		const MAX_PUSH = 135;
		for (const f of frames) {
			if (f === focal) continue;
			const dx = f.anchorX - focal.sx;
			const dy = f.anchorY - focal.sy;
			const reqX = (focal.w + f.w) / 2 + 12;
			const reqY = (focal.h + f.h) / 2 + 12;
			const u = Math.hypot(dx / reqX, dy / reqY);
			if (u < 1.28) {
				const safeU = Math.max(0.06, u);
				const dist = Math.hypot(dx, dy);
				const ux = dist > 0.5 ? dx / dist : 1;
				const uy = dist > 0.5 ? dy / dist : 0;
				const targetScale = 1.28 / safeU;
				const pushX = (dx === 0 ? ux * reqX : dx) * (targetScale - 1) * 0.72;
				const pushY = (dy === 0 ? uy * reqY : dy) * (targetScale - 1) * 0.72;
				const mag = Math.hypot(pushX, pushY);
				if (mag > 0.5) {
					const capped = Math.min(MAX_PUSH, mag);
					f.partDx = (pushX / mag) * capped;
					f.partDy = (pushY / mag) * capped;
					f.sx = f.anchorX + f.partDx;
					f.sy = f.anchorY + f.partDy;
				}
			}
		}
	}

	return { frames, focalId };
}
