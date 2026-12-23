<script lang="ts">
	import { untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { app } from '$lib/state.svelte';
	import { t, tf, layerLabel, relLabel } from '$lib/t.svelte';
	import { entityName } from '$lib/names.svelte';
	import {
		BASIS_ORDER,
		BASIS_OPACITY,
		DASH,
		LAYER_COLOR,
		ds,
		type Basis,
		type Layer
	} from '$lib/model';
	import { REL_TYPE_COLOR } from '$lib/viz/groups';
	import { compact } from '$lib/design/media.svelte';
	import { Camera } from '$lib/viz/camera.svelte';
	import { navigable } from '$lib/viz/gestures';
	import NavControls from '$lib/viz/NavControls.svelte';
	import BasisLine, { basisLineText } from '$lib/ui/BasisLine.svelte';
	import Chip from '$lib/ui/Chip.svelte';
	import ClusterNodeCard from './ClusterNodeCard.svelte';
	import { ELSEWHERE, type Scene, type Tie, type Unit } from '$lib/network/scene';
	import {
		clustersAt,
		clusterWeights,
		CLUSTER_TARGETS,
		type ClusterBundleEdge,
		type ClusterGroup,
		type ClusterLevel,
		type ClusterMacro
	} from '$lib/network/clusters';
	import {
		buildClusterCardIndex,
		solveCardFrames,
		type CardTargetFrame
	} from '$lib/network/cluster-cards';

	/**
	 * Ground-up Continuous UI view for the Network page.
	 *
	 * Four nested, deterministic levels share one 2D constellation canvas:
	 *   State (up to 7 chambers around Political)
	 *     -> Sub-units (authored groups.yaml subsections, circle-packed inside)
	 *       -> Institutions (cores and chamber seat rings, packed inside)
	 *         -> People (named dots on rings, spokes, and individual claim arcs)
	 *
	 * Labels scale inversely so they stay legible across the full zoom range,
	 * edge bundles dissolve smoothly into individual ties without snapping, and
	 * a live breadcrumb reports which chamber fills the viewport centre.
	 */

	let {
		scene,
		rtl = false,
		onpicktie
	}: {
		scene: Scene;
		rtl?: boolean;
		onpicktie: (e: Tie) => void;
	} = $props();

	const LEVELS: ClusterLevel[] = ['macro', 'groups', 'institutions', 'people', 'dossier'];

	const cl = $derived(clustersAt(scene, rtl));
	const cardIndex = $derived(buildClusterCardIndex(scene, cl));
	const cam = new Camera({ world: { w: 2600, h: 2200 }, minScale: 0.07, maxScale: 24, padding: 24, overscroll: 0.45 });

	// Track world size and fit once measured.
	let framed = false;
	$effect(() => {
		const w = cl.width;
		const h = cl.height;
		const vw = cam.vw;
		untrack(() => {
			cam.world = { w, h };
			// Allow all 7 chambers to fit cleanly even on a 390px phone screen.
			cam.fitFloor = 0.07;
			if (!framed && vw > 2) {
				framed = true;
				cam.fit();
			}
		});
	});
	$effect(() => {
		const vw = cam.vw;
		const vh = cam.vh;
		if (!framed && vw > 2 && vh > 2) {
			untrack(() => {
				framed = true;
				cam.fit();
			});
		}
	});

	// Normalised zoom ratio relative to fitScale so thresholds match any screen size.
	const z = $derived(cam.k / Math.max(0.05, cam.fitScale));
	const w = $derived(clusterWeights(z));

	// Screen-stabilised scale factors: crisp legible text at every zoom level.
	const safeK = $derived(Math.max(0.07, cam.k));
	const macroLabelScale = $derived(Math.min(compact.current ? 5.6 : 7.0, Math.max(1, (compact.current ? 0.8 : 0.92) / safeK)));
	const groupLabelScale = $derived(Math.min(2.6, Math.max(0.85, 0.86 / safeK)));
	const instLabelScale = $derived(Math.min(1.12, Math.max(0.75, 0.9 / safeK)));
	const edgePillScale = $derived(Math.min(7.0, Math.max(0.9, 0.86 / safeK)));

	// --- Spatial breadcrumb (tracks viewport centre live) -----------------------

	const centerWorld = $derived(cam.vw > 2 ? cam.screenToWorld(cam.vw / 2, cam.vh / 2) : { x: cl.width / 2, y: cl.height / 2 });
	const activeMacro = $derived.by((): ClusterMacro | null => {
		if (w.level === 'macro') return null;
		let hit: ClusterMacro | null = null;
		let best = Infinity;
		for (const m of cl.macros) {
			const d = Math.hypot(centerWorld.x - m.x, centerWorld.y - m.y);
			if (d <= m.r * 1.1 && d < best) {
				best = d;
				hit = m;
			}
		}
		return hit;
	});
	const activeGroup = $derived.by((): ClusterGroup | null => {
		if (!activeMacro || (w.level !== 'institutions' && w.level !== 'people' && w.level !== 'dossier')) return null;
		let hit: ClusterGroup | null = null;
		let best = Infinity;
		for (const gk of activeMacro.groupKeys) {
			const g = cl.groupByKey.get(gk);
			if (!g) continue;
			const d = Math.hypot(centerWorld.x - g.x, centerWorld.y - g.y);
			if (d <= g.r * 1.15 && d < best) {
				best = d;
				hit = g;
			}
		}
		return hit;
	});

	// --- Hover, focus, compare ---------------------------------------------------

	let stageEl = $state<HTMLDivElement | null>(null);
	let hoverMacro = $state<Layer | null>(null);
	let hoverGroup = $state<string | null>(null);
	let hoverBundle = $state<string | null>(null);
	let hoverTieId = $state<string | null>(null);
	let pinnedCardId = $state<string | null>(null);
	let localSelectId: string | null = null;
	let leaveTimer: ReturnType<typeof setTimeout> | null = null;
	let tipAt = $state<{ x: number; y: number } | null>(null);

	function enterEntity(id: string, ev?: PointerEvent) {
		if (leaveTimer) {
			clearTimeout(leaveTimer);
			leaveTimer = null;
		}
		app.hovered = id;
		if (ev) tipAt = pointerAt(ev);
	}
	function leaveEntity(id: string) {
		if (leaveTimer) clearTimeout(leaveTimer);
		leaveTimer = setTimeout(() => {
			if (app.hovered === id) app.hovered = null;
			leaveTimer = null;
		}, 45);
	}

	function pointerAt(e: PointerEvent | MouseEvent) {
		const r = stageEl?.getBoundingClientRect();
		if (!r) return null;
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	// Clear stale tier-scoped hover when crossing zoom thresholds.
	$effect(() => {
		const lvl = w.level;
		if (lvl !== 'macro' && hoverMacro) hoverMacro = null;
		if (lvl !== 'groups' && hoverGroup) hoverGroup = null;
		if (lvl !== 'macro' && lvl !== 'groups' && hoverBundle) hoverBundle = null;
		if (lvl !== 'institutions' && lvl !== 'people' && lvl !== 'dossier' && hoverTieId) hoverTieId = null;
		if ((lvl === 'macro' || lvl === 'groups') && pinnedCardId) pinnedCardId = null;
	});

	const tieById = $derived(new Map(scene.ties.map((e) => [e.id, e])));
	const hotBundle = $derived.by((): ClusterBundleEdge | null => {
		if (!hoverBundle) return null;
		return cl.macroEdges.find((e) => e.key === hoverBundle) ?? cl.groupEdges.find((e) => e.key === hoverBundle) ?? null;
	});
	const hotMacro = $derived(hoverMacro ? (cl.macroByLayer.get(hoverMacro) ?? null) : null);
	const hotGroup = $derived(hoverGroup ? (cl.groupByKey.get(hoverGroup) ?? null) : null);
	const hotTie = $derived(hoverTieId ? (tieById.get(hoverTieId) ?? null) : null);

	const focus = $derived(pinnedCardId ?? app.selected ?? app.hovered);
	const near = $derived.by(() => {
		if (!focus) return null;
		const s = new Set<string>([focus]);
		for (const e of scene.ties) {
			if (e.rel.from === focus) s.add(e.rel.to);
			else if (e.rel.to === focus) s.add(e.rel.from);
		}
		return s;
	});
	const topTies = $derived(
		scene.ties.filter((e) => e.id === hoverTieId || (!!focus && (e.rel.from === focus || e.rel.to === focus)))
	);
	const topIds = $derived(new Set(topTies.map((e) => e.id)));

	// Entity lookup for tooltips & tie counts.
	const tiesOf = $derived.by(() => {
		const m = new Map<string, number>();
		for (const e of scene.ties) {
			if (e.measurement) continue;
			m.set(e.rel.from, (m.get(e.rel.from) ?? 0) + 1);
			m.set(e.rel.to, (m.get(e.rel.to) ?? 0) + 1);
		}
		return m;
	});

	function macroLit(layer: Layer): boolean {
		if (hotBundle?.level === 'macro') return hotBundle.fromLayer === layer || hotBundle.toLayer === layer;
		if (!hoverMacro) return false;
		if (hoverMacro === layer) return true;
		return cl.macroEdges.some((e) => (e.fromLayer === hoverMacro && e.toLayer === layer) || (e.toLayer === hoverMacro && e.fromLayer === layer));
	}
	function macroDim(layer: Layer): boolean {
		if (hotBundle?.level === 'macro') return !macroLit(layer);
		return !!hoverMacro && !macroLit(layer);
	}
	function groupLit(gk: string): boolean {
		if (hotBundle?.level === 'group') return hotBundle.from === gk || hotBundle.to === gk;
		if (!hoverGroup) return false;
		if (hoverGroup === gk) return true;
		return cl.groupEdges.some((e) => (e.from === hoverGroup && e.to === gk) || (e.to === hoverGroup && e.from === gk));
	}
	function groupDim(gk: string): boolean {
		if (hotBundle?.level === 'group') return !groupLit(gk);
		return !!hoverGroup && !groupLit(gk);
	}
	function bundleLit(e: ClusterBundleEdge): boolean {
		if (hoverBundle === e.key) return true;
		if (e.level === 'macro' && hoverMacro) return e.fromLayer === hoverMacro || e.toLayer === hoverMacro;
		if (e.level === 'group' && hoverGroup) return e.from === hoverGroup || e.to === hoverGroup;
		return false;
	}
	function bundleDim(e: ClusterBundleEdge): boolean {
		if (hoverBundle) return hoverBundle !== e.key;
		if (e.level === 'macro' && hoverMacro) return !bundleLit(e);
		if (e.level === 'group' && hoverGroup) return !bundleLit(e);
		return false;
	}
	function entityDim(id: string): boolean {
		return !!near && !near.has(id);
	}

	// --- Labels & grammar helpers ------------------------------------------------

	function groupLabel(layer: Layer, group: string): string {
		if (!group) return t('network.outside');
		if (group === ELSEWHERE) return t('network.outside.elsewhere');
		if (group === 'Other') return t('network.group.other');
		const h = (ds.meta as { groupHeaders?: Record<string, Record<string, { fr: string | null; ar: string | null }>> }).groupHeaders?.[layer]?.[group];
		if (app.locale === 'fr' && h?.fr) return h.fr;
		if (app.locale === 'ar' && h?.ar) return h.ar;
		return group;
	}
	function countGroups(n: number): string {
		return tf(n === 1 ? 'network.cl.units.one' : 'network.cl.units.count', { n });
	}
	function countBodies(n: number): string {
		return tf(n === 1 ? 'network.cl.inst.one' : 'network.cl.inst.count', { n });
	}
	function countPeople(n: number): string {
		return tf(n === 1 ? 'network.cl.people.one' : 'network.cl.people.count', { n });
	}
	function macroSub(m: ClusterMacro): string {
		return `${countGroups(m.groupCount)} · ${m.peopleCount > 0 ? countPeople(m.peopleCount) : countBodies(m.institutionCount)}`;
	}
	function bundleLabel(e: ClusterBundleEdge, which: 'from' | 'to'): string {
		if (e.level === 'macro') return layerLabel(which === 'from' ? e.fromLayer : e.toLayer);
		const gk = which === 'from' ? e.from : e.to;
		const g = cl.groupByKey.get(gk);
		return g ? groupLabel(g.layer, g.group) : gk;
	}
	function bundleBreakdown(e: ClusterBundleEdge): string {
		if (e.measurement) return tf('network.cl.bundle.flows', { n: e.count });
		return BASIS_ORDER.filter((b) => e.basisCounts[b] > 0)
			.map((b) => `${e.basisCounts[b]} ${t('basis.' + b).toLowerCase()}`)
			.join(' · ');
	}
	function bundleWidth(e: ClusterBundleEdge): number {
		// Cap stroke width so round-free butt caps never swallow DASH gaps.
		if (e.level === 'macro') return 1.4 + Math.min(3.4, Math.sqrt(e.count) * 0.72);
		return 1.0 + Math.min(2.8, Math.sqrt(e.count) * 0.56);
	}
	function bundleMixed(e: ClusterBundleEdge): boolean {
		if (e.measurement) return false;
		return BASIS_ORDER.filter((b) => e.basisCounts[b] > 0).length > 1;
	}
	function groupEdgeOpacity(e: ClusterBundleEdge): number {
		const base = e.measurement ? 0.42 : BASIS_OPACITY[e.basis];
		if (hoverBundle || hoverGroup) return bundleLit(e) ? Math.min(1, base + 0.12) : 0.1;
		if (!activeMacro) return base * 0.45;
		return e.fromLayer === activeMacro.layer || e.toLayer === activeMacro.layer ? base * 0.62 : base * 0.14;
	}
	function tieEdgeOpacity(e: Tie): number {
		const base = e.measurement ? 0.42 : BASIS_OPACITY[(e.rel.basis ?? 'documented') as Basis];
		if (near) return 0.08;
		if (!activeMacro) return base * 0.2;
		return e.a.layer === activeMacro.layer || e.b.layer === activeMacro.layer ? base * 0.34 : base * 0.09;
	}
	function macroLabelPos(m: ClusterMacro): { x: number; y: number; tx: string; ty: string; origin: string } {
		if (m.layer === 'political') {
			return { x: m.x, y: m.y - m.r + 34, tx: '-50%', ty: '0', origin: 'top center' };
		}
		if (m.layer === 'civil' || m.layer === 'economic') {
			return { x: m.x, y: m.y + m.r + 14, tx: '-50%', ty: '0', origin: 'top center' };
		}
		return { x: m.x, y: m.y - m.r - 14, tx: '-50%', ty: '-100%', origin: 'bottom center' };
	}
	const arrowGlyph = $derived(rtl ? '←' : '→');
	function edgeColor(e: Tie, top: boolean): string {
		if (top && focus && (e.rel.from === focus || e.rel.to === focus)) {
			return REL_TYPE_COLOR[e.rel.type] ?? (e.crossLayer ? 'var(--bridge)' : LAYER_COLOR[e.a.layer]);
		}
		if (e.measurement) return 'var(--text-muted)';
		return e.crossLayer ? 'var(--bridge)' : LAYER_COLOR[e.a.layer];
	}
	function edgeWidth(e: Tie): number {
		if (e.measurement) return 1 + Math.min(2.4, Math.sqrt(Math.max(0, e.flowValue ?? 0)) / 32);
		if (e.bundle) return 1 + Math.min(4.6, Math.sqrt(e.bundle) * 0.52);
		return 1.15 * (1 + 0.4 * Math.min(2, Math.max(1, e.multi) - 1));
	}
	function donutArcs(ch: NonNullable<Unit['chamber']>): { key: string; color: string; start: number; share: number }[] {
		const total = ch.seats || 1;
		const out: { key: string; color: string; start: number; share: number }[] = [];
		let at = 0;
		for (const g of ch.groups) {
			const share = g.n / total;
			out.push({ key: g.id || 'none', color: g.color, start: at, share });
			at += share;
		}
		return out;
	}

	// --- Navigation actions ------------------------------------------------------

	function flyToCircle(cx: number, cy: number, r: number, padRatio = 0.42, minZ = 1.6, maxZ = 8.5) {
		hoverMacro = null;
		hoverGroup = null;
		hoverBundle = null;
		const span = Math.max(80, Math.min(cam.vw, cam.vh) * padRatio);
		const rawK = span / Math.max(24, r);
		const minK = cam.fitScale * minZ;
		const maxK = Math.min(cam.maxScale, cam.fitScale * maxZ);
		const targetK = Math.max(minK, Math.min(maxK, rawK));
		cam.flyTo(cx, cy, targetK, 540, 'inout');
	}
	function zoomToMacro(m: ClusterMacro) {
		flyToCircle(m.x, m.y, m.r, 0.43, 1.9, 3.0);
	}
	function zoomToGroup(g: ClusterGroup) {
		flyToCircle(g.x, g.y, g.r, 0.42, 3.4, 7.6);
	}
	function zoomToBundle(e: ClusterBundleEdge) {
		hoverBundle = null;
		const targetZ = e.level === 'macro' ? CLUSTER_TARGETS.groups : CLUSTER_TARGETS.institutions;
		cam.flyTo(e.mid.x, e.mid.y, Math.min(cam.maxScale, cam.fitScale * targetZ), 480, 'inout');
	}
	function jumpLevel(lvl: ClusterLevel) {
		hoverMacro = null;
		hoverGroup = null;
		hoverBundle = null;
		if (lvl === 'macro') {
			cam.flyTo(cl.width / 2, cl.height / 2, cam.fitScale, 480, 'inout');
			return;
		}
		// Snap to nearest chamber when viewport centre sits over empty paper.
		const c = cam.screenToWorld(cam.vw / 2, cam.vh / 2);
		let tx = c.x;
		let ty = c.y;
		if (lvl === 'groups' && !activeMacro && cl.macros.length) {
			let best = cl.macros[0];
			let bestD = Infinity;
			for (const m of cl.macros) {
				const d = Math.hypot(c.x - m.x, c.y - m.y);
				if (d < bestD) { bestD = d; best = m; }
			}
			tx = best.x;
			ty = best.y;
		} else if ((lvl === 'institutions' || lvl === 'people' || lvl === 'dossier') && !activeGroup && cl.groups.length) {
			const pool = activeMacro ? activeMacro.groupKeys.map((k) => cl.groupByKey.get(k)!).filter(Boolean) : cl.groups;
			let best = pool[0];
			let bestD = Infinity;
			for (const g of pool) {
				const d = Math.hypot(c.x - g.x, c.y - g.y);
				if (d < bestD) { bestD = d; best = g; }
			}
			if (best) {
				tx = best.x;
				ty = best.y;
			}
		}
		if (lvl === 'dossier' && cl.pos.size) {
			// Aim directly at a real entity dot (preferring a tied or active focal node) so the reader sees a full card immediately.
			const preferred = pinnedCardId ?? app.selected ?? app.hovered;
			if (preferred && cl.pos.has(preferred)) {
				const pp = cl.pos.get(preferred)!;
				tx = pp.x;
				ty = pp.y;
			} else {
				let bestId: string | null = null;
				let bestD = Infinity;
				for (const [id, p] of cl.pos) {
					const d = Math.hypot(c.x - p.x, c.y - p.y) - (tiesOf.has(id) ? 45 : 0);
					if (d < bestD) {
						bestD = d;
						bestId = id;
					}
				}
				if (bestId) {
					const pp = cl.pos.get(bestId)!;
					tx = pp.x;
					ty = pp.y;
				}
			}
		}
		const targetK = Math.min(cam.maxScale, cam.fitScale * CLUSTER_TARGETS[lvl]);
		cam.flyTo(tx, ty, targetK, 460, 'inout');
	}
	function cycleLevel() {
		const idx = LEVELS.indexOf(w.level);
		jumpLevel(LEVELS[(idx + 1) % LEVELS.length]);
	}
	function pickEntity(id: string) {
		const p = cl.pos.get(id);
		if (!p) return;
		pinnedCardId = id;
		const inst = cl.instById.get(id);
		const targetK = inst
			? Math.max(cam.k, Math.min(cam.maxScale, cam.fitScale * 11.5))
			: Math.max(cam.k, Math.min(cam.maxScale, cam.fitScale * 12.2));
		cam.flyTo(p.x, p.y, targetK, 500, 'inout');
	}
	function jumpToEntity(peerId: string) {
		const p = cl.pos.get(peerId);
		if (!p) {
			openRecord(peerId);
			return;
		}
		pinnedCardId = peerId;
		if (app.selected) {
			localSelectId = peerId;
			app.select(peerId);
		}
		const targetK = Math.max(cam.k, Math.min(cam.maxScale, cam.fitScale * 12.5));
		cam.flyTo(p.x, p.y, targetK, 520, 'inout');
	}
	function openRecord(id: string) {
		localSelectId = id;
		app.select(id);
		const p = cl.pos.get(id);
		if (!p) return;
		const inst = cl.instById.get(id);
		if (inst) {
			flyToCircle(inst.x, inst.y, Math.max(inst.r, 34), 0.36, 4.6, 12.5);
		} else {
			cam.flyTo(p.x, p.y, Math.max(cam.k, Math.min(cam.maxScale, cam.fitScale * 12.5)), 500, 'inout');
		}
	}
	function closeCard() {
		pinnedCardId = null;
	}
	function onBgClick(e: MouseEvent) {
		const el = e.target as Element | null;
		if (el?.closest('.node, .hit, .cn-card, .cl-crumb, .cl-nav, .viewnav')) return;
		hoverBundle = null;
		hoverTieId = null;
		pinnedCardId = null;
		app.hovered = null;
		if (app.selected) app.selected = null;
	}
	function onStageKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			pinnedCardId = null;
			if (app.selected) app.selected = null;
			app.hovered = null;
		}
	}

	// Fly to external selections only (search, deep link, card jump).
	// `localSelectId` prevents cancelling the flight already issued by `pickEntity`/`openRecord`/`jumpToEntity`.
	$effect(() => {
		const id = app.selected;
		if (!id) return;
		if (id === localSelectId) {
			localSelectId = null;
			return;
		}
		untrack(() => {
			const p = cl.pos.get(id);
			if (!p) return;
			pinnedCardId = id;
			const targetK = Math.max(cam.k, Math.min(cam.maxScale, cam.fitScale * (cl.instById.has(id) ? 10.5 : 12.2)));
			cam.flyTo(p.x, p.y, targetK, 540, 'out');
		});
	});

	// --- Progressive dot-to-card solver & demand-driven morph spring -----------

	const cardSolve = $derived(
		solveCardFrames({
			cl,
			index: cardIndex,
			camX: cam.x,
			camY: cam.y,
			camK: cam.k,
			fitScale: cam.fitScale,
			vw: cam.vw,
			vh: cam.vh,
			z,
			pinnedId: pinnedCardId,
			hoverId: w.level === 'institutions' || w.level === 'people' || w.level === 'dossier' ? app.hovered : null,
			selectedId: app.selected,
			maxCards: 24
		})
	);
	const mountedCardIds = $derived(new Set(cardSolve.frames.map((f) => f.id)));

	interface MorphState {
		w: number;
		h: number;
		partDx: number;
		partDy: number;
	}
	interface RenderedCard extends CardTargetFrame {
		rw: number;
		rh: number;
		rsx: number;
		rsy: number;
	}

	let morphMap = new Map<string, MorphState>();
	let morphRaf = 0;
	let morphLast = 0;
	let renderedCards = $state.raw<RenderedCard[]>([]);

	function projectCards(frames: CardTargetFrame[], snap: boolean): boolean {
		const liveIds = new Set(frames.map((f) => f.id));
		for (const id of [...morphMap.keys()]) {
			if (!liveIds.has(id)) morphMap.delete(id);
		}
		let moving = false;
		const out: RenderedCard[] = [];
		for (const f of frames) {
			let ms = morphMap.get(f.id);
			if (!ms) {
				ms = snap
					? { w: f.w, h: f.h, partDx: f.partDx, partDy: f.partDy }
					: { w: Math.min(28, f.w), h: Math.min(20, f.h), partDx: 0, partDy: 0 };
				morphMap.set(f.id, ms);
			}
			if (snap) {
				ms.w = f.w;
				ms.h = f.h;
				ms.partDx = f.partDx;
				ms.partDy = f.partDy;
			} else if (
				Math.abs(f.w - ms.w) > 0.35 ||
				Math.abs(f.h - ms.h) > 0.35 ||
				Math.abs(f.partDx - ms.partDx) > 0.35 ||
				Math.abs(f.partDy - ms.partDy) > 0.35
			) {
				moving = true;
			}
			out.push({
				...f,
				rw: ms.w,
				rh: ms.h,
				rsx: f.focal ? f.sx : f.anchorX + ms.partDx,
				rsy: f.focal ? f.sy : f.anchorY + ms.partDy
			});
		}
		renderedCards = out;
		return moving;
	}

	$effect(() => {
		const frames = cardSolve.frames;
		const snap = prefersReducedMotion.current;
		const moving = untrack(() => projectCards(frames, snap));
		if (moving && !snap && !morphRaf) {
			morphLast = performance.now();
			const step = (now: number) => {
				const dt = Math.min(0.05, Math.max(0.008, (now - morphLast) / 1000));
				morphLast = now;
				const k = 1 - Math.exp(-18 * dt);
				const targets = cardSolve.frames;
				let still = false;
				const out: RenderedCard[] = [];
				for (const f of targets) {
					let ms = morphMap.get(f.id);
					if (!ms) {
						ms = { w: Math.min(28, f.w), h: Math.min(20, f.h), partDx: 0, partDy: 0 };
						morphMap.set(f.id, ms);
					}
					ms.w += (f.w - ms.w) * k;
					ms.h += (f.h - ms.h) * k;
					ms.partDx += (f.partDx - ms.partDx) * k;
					ms.partDy += (f.partDy - ms.partDy) * k;
					if (
						Math.abs(f.w - ms.w) > 0.35 ||
						Math.abs(f.h - ms.h) > 0.35 ||
						Math.abs(f.partDx - ms.partDx) > 0.35 ||
						Math.abs(f.partDy - ms.partDy) > 0.35
					) {
						still = true;
					} else {
						ms.w = f.w;
						ms.h = f.h;
						ms.partDx = f.partDx;
						ms.partDy = f.partDy;
					}
					out.push({
						...f,
						rw: ms.w,
						rh: ms.h,
						rsx: f.focal ? f.sx : f.anchorX + ms.partDx,
						rsy: f.focal ? f.sy : f.anchorY + ms.partDy
					});
				}
				renderedCards = out;
				if (still) {
					morphRaf = requestAnimationFrame(step);
				} else {
					morphRaf = 0;
				}
			};
			morphRaf = requestAnimationFrame(step);
		}
		return () => {
			if (morphRaf && !cardSolve.frames.length) {
				cancelAnimationFrame(morphRaf);
				morphRaf = 0;
			}
		};
	});

	$effect(() => () => {
		if (morphRaf) cancelAnimationFrame(morphRaf);
		if (leaveTimer) clearTimeout(leaveTimer);
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div
	class="clusters"
	class:rtl
	class:moving={cam.moving}
	class:focusing={!!near}
	class:tier-macro={w.level === 'macro'}
	class:tier-groups={w.level === 'groups'}
	class:tier-inst={w.level === 'institutions'}
	class:tier-people={w.level === 'people'}
	class:tier-dossier={w.level === 'dossier'}
	style:--cw-macro={w.macro}
	style:--cw-macro-ring={w.macroRing}
	style:--cw-group={w.group}
	style:--cw-group-ring={w.groupRing}
	style:--cw-inst={w.inst}
	style:--cw-inst-label={w.instLabel}
	style:--cw-people={w.people}
	style:--cw-names={w.names}
	style:--cw-macro-edge={w.macroEdge}
	style:--cw-group-edge={w.groupEdge}
	style:--cw-tie-edge={w.tieEdge}
	style:--cl-macro-s={macroLabelScale}
	style:--cl-group-s={groupLabelScale}
	style:--cl-inst-s={instLabelScale}
	style:--cl-edge-s={edgePillScale}
	style:--cl-progress={w.progress}
	bind:this={stageEl}
	use:navigable={{ cam }}
	tabindex="0"
	role="application"
	aria-label="{t('network.view.clusters')} — {t('view.hint')}"
	data-cursor="grab"
	onclick={onBgClick}
	onkeydown={onStageKey}
	oncontextmenu={(e) => e.preventDefault()}
>
	<!-- Base SVG: nested chambers, spokes, chamber donuts, bundled chords and raw ties. -->
	<svg class="cl-layer under" viewBox="0 0 {cam.vw} {cam.vh}" role="presentation">
		<defs>
			<marker id="dtc-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="3.6" markerHeight="3.6" orient="auto-start-reverse">
				<path d="M0,0 L8,4 L0,8 z" fill="context-stroke" />
			</marker>
		</defs>
		<g transform={cam.transform}>
			<rect x="0" y="0" width={cl.width} height={cl.height} fill="transparent" />

			<!-- Level 0 apparatus chambers -->
			<g class="cl-macros-svg" aria-hidden="true">
				{#each cl.macros as m (m.key)}
					<circle
						cx={m.x}
						cy={m.y}
						r={m.r}
						class="m-chamber"
						class:lit={macroLit(m.layer)}
						class:dim={macroDim(m.layer)}
						style:--c={LAYER_COLOR[m.layer]}
					/>
				{/each}
			</g>

			<!-- Level 1 sub-unit chambers (previewed inside overview, sharpened as you zoom) -->
			<g class="cl-groups-svg" aria-hidden="true">
				{#each cl.groups as g (g.key)}
					<circle
						cx={g.x}
						cy={g.y}
						r={g.r}
						class="g-chamber"
						class:outside={g.outside}
						class:lit={groupLit(g.key) || (!!hoverMacro && g.layer === hoverMacro)}
						class:dim={groupDim(g.key) || (!!hoverMacro && !macroLit(g.layer))}
						style:--c={LAYER_COLOR[g.layer]}
					/>
				{/each}
			</g>

			<!-- Level 0 bundled chords between apparatus chambers -->
			<g class="cl-macro-edges">
				{#each cl.macroEdges as se (se.key)}
					<path
						d={se.d}
						class="cl-bundle macro"
						class:lit={bundleLit(se)}
						class:dim={bundleDim(se)}
						stroke={se.measurement ? 'var(--text-muted)' : 'var(--bridge)'}
						stroke-dasharray={se.measurement ? undefined : DASH[se.basis]}
						stroke-opacity={se.measurement ? 0.5 : BASIS_OPACITY[se.basis]}
						stroke-width={bundleWidth(se)}
					/>
				{/each}
			</g>

			<!-- Level 1 bundled chords between sub-units -->
			<g class="cl-group-edges">
				{#each cl.groupEdges as se (se.key)}
					<path
						d={se.d}
						class="cl-bundle group"
						class:lit={bundleLit(se)}
						class:dim={bundleDim(se)}
						stroke={se.measurement ? 'var(--text-muted)' : se.crossLayer ? 'var(--bridge)' : LAYER_COLOR[se.fromLayer]}
						stroke-dasharray={se.measurement ? undefined : DASH[se.basis]}
						stroke-opacity={groupEdgeOpacity(se)}
						stroke-width={bundleWidth(se)}
					/>
				{/each}
			</g>

			<!-- Level 2/3 spokes and chamber seat rings -->
			<g class="cl-spokes">
				{#each cl.spokes as sp (sp.key)}
					<path
						d={sp.d}
						class="cl-spoke"
						class:secondary={sp.secondary}
						class:lit={!!near && (near.has(sp.personId) || sp.instId === focus)}
						class:dim={!!near && !(near.has(sp.personId) || sp.instId === focus)}
						stroke={LAYER_COLOR[sp.layer]}
						stroke-dasharray={DASH[sp.basis]}
						stroke-width={sp.secondary ? '1.35px' : '0.9px'}
						stroke-opacity={sp.secondary ? 0.28 : 0.45}
					/>
				{/each}
			</g>

			<g class="cl-donuts">
				{#each cl.insts as inst (inst.key)}
					{#if inst.chamber}
						{@const r = inst.coreR + 3.5}
						{@const circ = 2 * Math.PI * r}
						<g class="cl-donut" class:dim={entityDim(inst.id)} transform="translate({inst.x},{inst.y}) rotate(-90)">
							<circle {r} class="donut-bg" stroke-width="4.5" />
							{#each donutArcs(inst.chamber) as arc (arc.key)}
								<circle
									{r}
									stroke={arc.color}
									stroke-width="4.5"
									stroke-dasharray="{Math.max(0.6, arc.share * circ - 0.8)} {circ}"
									stroke-dashoffset={-arc.start * circ}
									fill="none"
								/>
							{/each}
						</g>
					{/if}
				{/each}
			</g>

			<!-- Level 2/3 individual claims -->
			<g class="cl-ties">
				{#each scene.ties as e (e.id)}
					{#if !topIds.has(e.id)}
						{@const p = cl.tiePaths.get(e.id)}
						{#if p}
							<path
								d={p.d}
								class="cl-tie"
								class:dim={!!near}
								stroke={edgeColor(e, false)}
								stroke-dasharray={e.measurement ? undefined : DASH[(e.rel.basis ?? 'documented') as Basis]}
								stroke-opacity={tieEdgeOpacity(e)}
								stroke-width={edgeWidth(e)}
							/>
						{/if}
					{/if}
				{/each}
			</g>

			<!-- Tier-gated invisible hit twins so hidden layers never intercept clicks -->
			<g class="cl-macro-hits">
				{#each cl.macroEdges as se (se.key)}
					<path
						d={se.d}
						class="hit"
						role="presentation"
						onmouseenter={(ev) => {
							hoverBundle = se.key;
							tipAt = pointerAt(ev);
						}}
						onmouseleave={() => {
							if (hoverBundle === se.key) hoverBundle = null;
						}}
						onclick={() => zoomToBundle(se)}
					/>
				{/each}
			</g>
			<g class="cl-group-hits">
				{#each cl.groupEdges as se (se.key)}
					<path
						d={se.d}
						class="hit"
						role="presentation"
						onmouseenter={(ev) => {
							hoverBundle = se.key;
							tipAt = pointerAt(ev);
						}}
						onmouseleave={() => {
							if (hoverBundle === se.key) hoverBundle = null;
						}}
						onclick={() => zoomToBundle(se)}
					/>
				{/each}
			</g>
			<g class="cl-tie-hits">
				{#each scene.ties as e (e.id)}
					{@const p = cl.tiePaths.get(e.id)}
					{#if p}
						<path
							d={p.d}
							class="hit"
							role="presentation"
							onmouseenter={(ev) => {
								hoverTieId = e.id;
								tipAt = pointerAt(ev);
							}}
							onmouseleave={() => {
								if (hoverTieId === e.id) hoverTieId = null;
							}}
							onclick={() => onpicktie(e)}
						/>
					{/if}
				{/each}
			</g>
		</g>
	</svg>

	<!-- Interactive world HTML layer: shares the single camera transform -->
	<div
		class="cl-world"
		style:transform="translate({cam.x}px, {cam.y}px) scale({cam.k})"
		style:width="{cl.width}px"
		style:height="{cl.height}px"
	>
		<!-- Level 2: Institution cores (labels paint in a separate layer above people dots) -->
		<div class="cl-insts">
			{#each cl.insts as inst (inst.key)}
				<button
					class="node cl-inst"
					class:chamber={!!inst.chamber}
					class:chip={inst.kind === 'chip' || inst.kind === 'register'}
					class:dim={entityDim(inst.id)}
					class:focus={app.selected === inst.id || pinnedCardId === inst.id}
					class:hot={app.hovered === inst.id}
					class:carded={mountedCardIds.has(inst.id)}
					tabindex={w.level === 'institutions' || w.level === 'people' || w.level === 'dossier' ? 0 : -1}
					style:transform="translate({inst.x}px, {inst.y}px) translate(-50%, -50%)"
					style:width="{inst.coreR * 2}px"
					style:height="{inst.coreR * 2}px"
					style:--c={LAYER_COLOR[inst.layer]}
					aria-label="{entityName(inst.id)} — {layerLabel(inst.layer)}"
					onpointerenter={(ev) => {
						if (ev.pointerType === 'touch') return;
						enterEntity(inst.id, ev);
					}}
					onpointerleave={() => leaveEntity(inst.id)}
					onclick={() => pickEntity(inst.id)}
					ondblclick={() => openRecord(inst.id)}
				></button>
			{/each}
		</div>

		<!-- Level 3: People -->
		<div class="cl-people">
			{#each cl.people as p (p.id)}
				<button
					class="node cl-person b-{p.basis ?? 'documented'} side-{p.side}"
					class:outside={p.outside}
					class:named={tiesOf.has(p.id)}
					class:lit={!!near?.has(p.id)}
					class:dim={entityDim(p.id)}
					class:focus={app.selected === p.id || pinnedCardId === p.id}
					class:hot={app.hovered === p.id}
					class:carded={mountedCardIds.has(p.id)}
					tabindex={w.level === 'people' || w.level === 'dossier' || (w.level === 'institutions' && tiesOf.has(p.id)) ? 0 : -1}
					style:transform="translate({p.x}px, {p.y}px) translate(-50%, -50%)"
					style:--r="{p.r}px"
					style:--c={LAYER_COLOR[p.layer]}
					aria-label="{entityName(p.id)}{p.basis ? ', ' + basisLineText({ basis: p.basis }) : ''}"
					onpointerenter={(ev) => {
						if (ev.pointerType === 'touch') return;
						enterEntity(p.id, ev);
					}}
					onpointerleave={() => leaveEntity(p.id)}
					onclick={() => pickEntity(p.id)}
					ondblclick={() => openRecord(p.id)}
				>
					<span class="nm" style:transform="translateY(-50%) scale(var(--cl-inst-s))">{entityName(p.id)}</span>
				</button>
			{/each}
		</div>

		<!-- Institution labels painted after people dots and anchored outside seated rings -->
		<div class="cl-inst-labels">
			{#each cl.insts as inst (inst.key)}
				<button
					class="node cl-inst-lbl"
					class:dim={entityDim(inst.id)}
					class:hot={app.hovered === inst.id}
					class:carded={mountedCardIds.has(inst.id)}
					tabindex="-1"
					style:transform="translate({inst.x}px, {inst.peopleCount > 0 ? inst.y + inst.r + 3 : inst.y + inst.coreR + 5}px) translate(-50%, 0) scale(var(--cl-inst-s))"
					style:--c={LAYER_COLOR[inst.layer]}
					onclick={() => pickEntity(inst.id)}
				>
					<span class="nm">{entityName(inst.id)}</span>
					{#if inst.chamber}
						<b class="mono">{inst.chamber.named}/{inst.chamber.seats}</b>
					{:else if inst.peopleCount > 1}
						<b class="mono">{inst.peopleCount}</b>
					{/if}
				</button>
			{/each}
		</div>

		<!-- Level 1: Sub-unit interactive zones & centered screen-stabilised pills -->
		<div class="cl-groups-html">
			{#each cl.groups as g (g.key)}
				<button
					class="node cl-group-hit"
					class:hot={hoverGroup === g.key}
					tabindex={w.level === 'groups' ? 0 : -1}
					style:transform="translate({g.x}px, {g.y}px) translate(-50%, -50%)"
					style:width="{g.r * 2}px"
					style:height="{g.r * 2}px"
					aria-label="{groupLabel(g.layer, g.group)} — {layerLabel(g.layer)} — {g.peopleCount ? countPeople(g.peopleCount) : countBodies(g.institutionCount)}"
					onpointerenter={(ev) => {
						if (ev.pointerType === 'touch') return;
						hoverGroup = g.key;
						tipAt = pointerAt(ev);
					}}
					onpointermove={(ev) => {
						if (ev.pointerType === 'touch' || hoverGroup !== g.key) return;
						tipAt = pointerAt(ev);
					}}
					onpointerleave={() => {
						if (hoverGroup === g.key) hoverGroup = null;
					}}
					onclick={() => zoomToGroup(g)}
				></button>
				<button
					class="node cl-group-pill"
					class:outside={g.outside}
					class:lit={groupLit(g.key)}
					class:dim={groupDim(g.key)}
					class:hot={hoverGroup === g.key}
					tabindex="-1"
					style:transform="translate({g.x}px, {g.y}px) translate(-50%, -50%) scale(calc(var(--cl-group-s) * 0.86))"
					style:max-width="{Math.max(150, (g.r * 2.15) / Math.max(0.85, groupLabelScale * 0.86))}px"
					style:--c={LAYER_COLOR[g.layer]}
					onpointerenter={(ev) => {
						if (ev.pointerType === 'touch') return;
						hoverGroup = g.key;
						tipAt = pointerAt(ev);
					}}
					onpointerleave={() => {
						if (hoverGroup === g.key) hoverGroup = null;
					}}
					onclick={() => zoomToGroup(g)}
				>
					<i class="g-dot"></i>
					<span class="g-name">{groupLabel(g.layer, g.group)}</span>
					<b class="mono">{g.peopleCount > 0 ? g.peopleCount : g.institutionCount}</b>
				</button>
			{/each}
		</div>

		<!-- Level 1 progressive edge pills (revealed only on hover of an edge or sub-unit) -->
		<div class="cl-group-pills" aria-hidden="true">
			{#each cl.groupEdges as se (se.key)}
				{#if bundleLit(se)}
					<span
						class="cl-edge-pill mono"
						style:transform="translate({se.mid.x}px, {se.mid.y}px) translate(-50%, -50%) scale(var(--cl-group-s))"
						style:--c={se.measurement ? 'var(--text-muted)' : se.crossLayer ? 'var(--bridge)' : LAYER_COLOR[se.fromLayer]}
					>{se.count}</span>
				{/if}
			{/each}
		</div>

		<!-- Level 0 macro edge pills -->
		<div class="cl-macro-pills" aria-hidden="true">
			{#each cl.macroEdges as se (se.key)}
				<span
					class="cl-edge-pill macro mono"
					class:lit={bundleLit(se)}
					class:dim={bundleDim(se)}
					style:transform="translate({se.mid.x}px, {se.mid.y}px) translate(-50%, -50%) scale(calc(var(--cl-edge-s) * 0.85))"
					style:--c={se.measurement ? 'var(--text-muted)' : 'var(--bridge)'}
				>{se.count}</span>
			{/each}
		</div>

		<!-- Level 0 macro interactive disks + crisp top-rim headers -->
		<div class="cl-macros-html">
			{#each cl.macros as m (m.key)}
				<button
					class="node cl-macro-hit"
					tabindex={w.level === 'macro' ? 0 : -1}
					style:transform="translate({m.x}px, {m.y}px) translate(-50%, -50%)"
					style:width="{m.r * 2}px"
					style:height="{m.r * 2}px"
					aria-label="{layerLabel(m.layer)} — {macroSub(m)} — {t('network.cl.enter')}"
					onpointerenter={(ev) => {
						if (ev.pointerType === 'touch') return;
						hoverMacro = m.layer;
						tipAt = pointerAt(ev);
					}}
					onpointermove={(ev) => {
						if (ev.pointerType === 'touch' || hoverMacro !== m.layer) return;
						tipAt = pointerAt(ev);
					}}
					onpointerleave={() => {
						if (hoverMacro === m.layer) hoverMacro = null;
					}}
					onclick={() => zoomToMacro(m)}
				></button>
				{@const lp = macroLabelPos(m)}
				<button
					class="node cl-macro-lbl"
					class:lit={macroLit(m.layer)}
					class:dim={macroDim(m.layer)}
					class:hot={hoverMacro === m.layer}
					tabindex="-1"
					style:transform="translate({lp.x}px, {lp.y}px) translate({lp.tx}, {lp.ty}) scale(calc(var(--cl-macro-s) * 0.88))"
					style:transform-origin={lp.origin}
					style:--c={LAYER_COLOR[m.layer]}
					onpointerenter={(ev) => {
						if (ev.pointerType === 'touch') return;
						hoverMacro = m.layer;
						tipAt = pointerAt(ev);
					}}
					onpointerleave={() => {
						if (hoverMacro === m.layer) hoverMacro = null;
					}}
					onclick={() => zoomToMacro(m)}
				>
					<span class="m-hd">
						<i class="m-sw"></i>
						<span class="m-name">{layerLabel(m.layer)}</span>
					</span>
					<span class="m-meta mono">{macroSub(m)}</span>
				</button>
			{/each}
		</div>
	</div>

	<!-- Top SVG: focused or hovered individual ties above everything -->
	<svg class="cl-layer over" viewBox="0 0 {cam.vw} {cam.vh}" role="presentation" aria-hidden="true">
		<g transform={cam.transform}>
			{#each topTies as e (e.id)}
				{@const p = cl.tiePaths.get(e.id)}
				{#if p}
					<path d={p.d} class="cl-halo" stroke-width={edgeWidth(e) + 3} />
					<path
						d={p.d}
						class="cl-tie top"
						stroke={edgeColor(e, true)}
						stroke-dasharray={e.measurement ? undefined : DASH[(e.rel.basis ?? 'documented') as Basis]}
						stroke-opacity="1"
						stroke-width={edgeWidth(e) + 0.6}
						marker-end={!e.measurement ? 'url(#dtc-arrow)' : undefined}
					/>
				{/if}
			{/each}
		</g>
	</svg>

	<!-- Screen-space morphing dot-to-card overlay (outside scale(cam.k), capped <= 24 cards) -->
	{#if renderedCards.length}
		<div class="cl-cards">
			{#each renderedCards as rf (rf.id)}
				<ClusterNodeCard
					card={rf.card}
					w={rf.rw}
					h={rf.rh}
					sx={rf.rsx}
					sy={rf.rsy}
					tier={rf.tier}
					focal={rf.focal}
					pinned={rf.pinned}
					selected={app.selected === rf.id}
					{rtl}
					onhover={(id) => enterEntity(id)}
					onleave={(id) => leaveEntity(id)}
					onpin={(id) => pickEntity(id)}
					onjump={(peerId) => jumpToEntity(peerId)}
					oninspecttie={(tie) => onpicktie(tie)}
					onopenrecord={(id) => openRecord(id)}
					onclose={() => closeCard()}
				/>
			{/each}
		</div>
	{/if}

	<!-- Honest empty state when every layer is turned off -->
	{#if !cl.macros.length}
		<div class="cl-empty" role="status">
			<p>{t('network.cl.empty')}</p>
		</div>
	{/if}

	<!-- Live spatial breadcrumb -->
	<nav class="cl-crumb" data-no-pan aria-label={t('network.cl.path')}>
		<button class="crumb-btn mono" class:current={!activeMacro} aria-current={!activeMacro ? 'location' : undefined} onclick={() => jumpLevel('macro')}>
			{t('network.cl.state')}
		</button>
		{#if activeMacro}
			<span class="crumb-sep" aria-hidden="true">›</span>
			<button
				class="crumb-btn mono"
				class:current={!activeGroup}
				aria-current={!activeGroup ? 'location' : undefined}
				style:--c={LAYER_COLOR[activeMacro.layer]}
				onclick={() => zoomToMacro(activeMacro)}
			>
				<i class="c-dot"></i>
				{layerLabel(activeMacro.layer)}
			</button>
		{/if}
		{#if activeGroup}
			<span class="crumb-sep" aria-hidden="true">›</span>
			<button
				class="crumb-btn mono current"
				aria-current="location"
				style:--c={LAYER_COLOR[activeGroup.layer]}
				onclick={() => zoomToGroup(activeGroup)}
			>
				{groupLabel(activeGroup.layer, activeGroup.group)}
			</button>
		{/if}
	</nav>

	<!-- Right-side camera + continuous depth rail -->
	<div class="viewnav cl-nav">
		<NavControls {cam} label={t('network.view.clusters')} />
		{#if compact.current}
			<button class="cl-depth-chip mono" data-no-pan onclick={cycleLevel} aria-label={t('network.cl.depth')}>
				{LEVELS.indexOf(w.level) + 1}/{LEVELS.length} {t('network.cl.level.' + w.level)}
			</button>
		{:else}
			<div class="cl-rail" data-no-pan role="group" aria-label={t('network.cl.depth')}>
				<div class="cl-track" aria-hidden="true">
					<i class="cl-fill"></i>
				</div>
				<div class="cl-steps">
					{#each LEVELS as lvl (lvl)}
						<button
							class="cl-step mono"
							class:active={w.level === lvl}
							aria-pressed={w.level === lvl}
							onclick={() => jumpLevel(lvl)}
						>
							{t('network.cl.level.' + lvl)}
						</button>
					{/each}
				</div>
			</div>
		{/if}
		{#if app.selected || pinnedCardId}
			<button
				class="clear-focus mono"
				data-no-pan
				onclick={() => {
					pinnedCardId = null;
					app.selected = null;
					app.hovered = null;
				}}
			>
				{t('network.clear')}
			</button>
		{/if}
	</div>

	<!-- Hover tooltips -->
	{#if hotBundle && tipAt}
		<div class="cl-tip" style:left="{Math.max(8, Math.min(tipAt.x + 14, cam.vw - 320))}px" style:top="{Math.max(8, Math.min(tipAt.y + 16, cam.vh - 130))}px" aria-hidden="true">
			<span class="verb">{hotBundle.measurement ? tf('network.cl.bundle.flows', { n: hotBundle.count }) : tf('network.cl.bundle', { n: hotBundle.count })}</span>
			<strong>{bundleLabel(hotBundle, 'from')} {arrowGlyph} {bundleLabel(hotBundle, 'to')}</strong>
			<div class="tip-meta">
				{#if !hotBundle.measurement}
					<BasisLine record={{ basis: hotBundle.basis }} />
				{/if}
				{#if hotBundle.crossLayer}
					<Chip variant="outline" size="xs" tint="var(--bridge)">{t('network.legend.crosses')}</Chip>
				{/if}
			</div>
			{#if !hotBundle.measurement}
				<span class="tip-sub mono">{bundleBreakdown(hotBundle)}{bundleMixed(hotBundle) ? ` · ${t('network.cl.bundle.weakest')}` : ''}</span>
			{/if}
			<span class="tip-cta">{t('network.cl.enter')}</span>
		</div>
	{:else if hotTie && tipAt}
		<div class="cl-tip" style:left="{Math.max(8, Math.min(tipAt.x + 14, cam.vw - 300))}px" style:top="{Math.max(8, Math.min(tipAt.y + 16, cam.vh - 100))}px" aria-hidden="true">
			<span class="verb">{hotTie.bundle ? tf('network.bundle.label', { n: hotTie.bundle }) : relLabel(hotTie.rel.type)}</span>
			<strong>{entityName(hotTie.rel.from)} {arrowGlyph} {entityName(hotTie.rel.to)}</strong>
			<div class="tip-meta">
				{#if !hotTie.measurement}
					<BasisLine record={hotTie.rel.basis ? hotTie.rel : { basis: 'documented' }} />
				{/if}
				{#if hotTie.crossLayer}
					<Chip variant="outline" size="xs" tint="var(--bridge)">{t('network.legend.crosses')}</Chip>
				{/if}
			</div>
			<span class="tip-cta">{t('network.clickopen')}</span>
		</div>
	{:else if hotMacro && tipAt && !app.selected}
		<div class="cl-tip" style:left="{Math.min(tipAt.x + 14, cam.vw - 290)}px" style:top="{Math.min(tipAt.y + 16, cam.vh - 120)}px" aria-hidden="true">
			<strong>{layerLabel(hotMacro.layer)}</strong>
			<span class="tip-sub">{macroSub(hotMacro)}</span>
			<span class="tip-sub">
				{hotMacro.groupKeys
					.slice(0, 5)
					.map((gk) => {
						const g = cl.groupByKey.get(gk);
						return g ? groupLabel(g.layer, g.group) : '';
					})
					.filter(Boolean)
					.join(' · ')}{hotMacro.groupCount > 5 ? ` +${hotMacro.groupCount - 5}` : ''}
			</span>
			<span class="tip-sub mono">
				{#if hotMacro.internalTies}{tf('network.cl.internal', { n: hotMacro.internalTies })}{/if}
				{#if hotMacro.internalTies && hotMacro.externalTies} · {/if}
				{#if hotMacro.externalTies}{tf('network.tip.ties', { n: hotMacro.externalTies })}{/if}
			</span>
			<span class="tip-cta">{t('network.cl.enter')}</span>
		</div>
	{:else if hotGroup && tipAt && !app.selected}
		<div class="cl-tip" style:left="{Math.min(tipAt.x + 14, cam.vw - 290)}px" style:top="{Math.min(tipAt.y + 16, cam.vh - 120)}px" aria-hidden="true">
			<strong>{groupLabel(hotGroup.layer, hotGroup.group)}</strong>
			<span class="tip-sub">
				{layerLabel(hotGroup.layer)}
				{#if hotGroup.peopleCount} · {countPeople(hotGroup.peopleCount)}{/if}
				{#if hotGroup.institutionCount} · {countBodies(hotGroup.institutionCount)}{/if}
			</span>
			{#if hotGroup.institutionIds.length}
				<span class="tip-sub">
					{hotGroup.institutionIds.slice(0, 4).map((id) => entityName(id)).join(' · ')}{hotGroup.institutionIds.length > 4 ? ` +${hotGroup.institutionIds.length - 4}` : ''}
				</span>
			{/if}
			<span class="tip-sub mono">
				{#if hotGroup.internalTies}{tf('network.cl.internal', { n: hotGroup.internalTies })}{/if}
				{#if hotGroup.internalTies && hotGroup.externalTies} · {/if}
				{#if hotGroup.externalTies}{tf('network.tip.ties', { n: hotGroup.externalTies })}{/if}
			</span>
			<span class="tip-cta">{t('network.cl.enter')}</span>
		</div>
	{:else if app.hovered && !app.selected && !mountedCardIds.has(app.hovered) && (w.level === 'institutions' || w.level === 'people' || w.level === 'dossier') && tipAt}
		<div class="cl-tip" style:left="{Math.min(tipAt.x + 14, cam.vw - 260)}px" style:top="{Math.min(tipAt.y + 16, cam.vh - 80)}px" aria-hidden="true">
			<strong>{entityName(app.hovered)}</strong>
			{#if tiesOf.get(app.hovered)}
				<span class="tip-sub mono">{tf('network.tip.ties', { n: tiesOf.get(app.hovered)! })}</span>
			{/if}
		</div>
	{/if}
</div>

<style>
	.clusters {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
		background-color: var(--surface-base);
		background-image: radial-gradient(var(--border-subtle) 1px, transparent 1px);
		background-size: 26px 26px;
		touch-action: none;
		outline: none;
		cursor: grab;
		-webkit-user-select: none;
		user-select: none;
	}
	.clusters.moving {
		cursor: grabbing;
	}
	.clusters:focus-visible {
		box-shadow: inset 0 0 0 2px var(--accent);
	}

	.cl-layer {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
	}
	.cl-layer.over {
		pointer-events: none;
		z-index: 2;
	}

	/* --- Nested SVG chambers ------------------------------------------------ */

	.m-chamber {
		fill: var(--c);
		fill-opacity: 0.045;
		stroke: var(--c);
		stroke-opacity: 0.62;
		stroke-width: 1.6px;
		vector-effect: non-scaling-stroke;
		transition: fill-opacity var(--dur-fast) var(--ease-out), stroke-opacity var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
	}
	.m-chamber.lit {
		fill-opacity: 0.095;
		stroke-opacity: 0.95;
		stroke-width: 2.2px;
	}
	.m-chamber.dim {
		opacity: var(--dim);
	}
	.cl-macros-svg {
		opacity: var(--cw-macro-ring);
	}

	.g-chamber {
		fill: var(--c);
		fill-opacity: 0.06;
		stroke: var(--c);
		stroke-opacity: 0.48;
		stroke-width: 1px;
		vector-effect: non-scaling-stroke;
		transition: fill-opacity var(--dur-fast) var(--ease-out), stroke-opacity var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
	}
	.g-chamber.outside {
		stroke-dasharray: 4 3;
	}
	.g-chamber.lit {
		fill-opacity: 0.13;
		stroke-opacity: 0.92;
		stroke-width: 1.6px;
	}
	.g-chamber.dim {
		opacity: var(--dim);
	}
	.cl-groups-svg {
		opacity: var(--cw-group-ring);
	}

	.cl-bundle,
	.cl-tie,
	.cl-spoke {
		fill: none;
		stroke-linecap: butt;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
		transition: opacity var(--dur-fast) var(--ease-out), stroke-opacity var(--dur-fast) var(--ease-out);
	}
	.cl-macro-edges {
		opacity: var(--cw-macro-edge);
	}
	.cl-group-edges {
		opacity: var(--cw-group-edge);
	}
	.cl-ties {
		opacity: var(--cw-tie-edge);
	}
	.cl-spokes {
		opacity: var(--cw-people);
	}
	.cl-donuts {
		opacity: var(--cw-inst);
	}
	.cl-bundle.lit {
		stroke-opacity: 0.96;
	}
	.cl-bundle.dim {
		opacity: 0.12;
	}
	.cl-spoke {
		stroke-width: 0.9px;
		stroke-opacity: 0.42;
	}
	.cl-spoke.lit {
		stroke-opacity: 0.92;
		stroke-width: 1.4px;
	}
	.cl-spoke.dim {
		stroke-opacity: 0.08;
	}
	.cl-tie.dim {
		opacity: 0.12;
	}
	.cl-halo {
		fill: none;
		stroke: var(--surface-base);
		stroke-opacity: 0.88;
		vector-effect: non-scaling-stroke;
		stroke-linecap: round;
	}
	.donut-bg {
		fill: none;
		stroke: var(--border-subtle);
	}
	.cl-donut.dim {
		opacity: var(--dim);
	}

	/* --- Hit gating per active semantic tier ------------------------------- */

	.hit {
		fill: none;
		stroke: transparent;
		stroke-width: 14px;
		vector-effect: non-scaling-stroke;
		cursor: pointer;
		pointer-events: none;
	}
	.tier-macro .cl-macro-hits .hit,
	.tier-groups .cl-group-hits .hit,
	.tier-inst .cl-tie-hits .hit,
	.tier-people .cl-tie-hits .hit,
	.tier-dossier .cl-tie-hits .hit {
		pointer-events: stroke;
	}

	/* --- World HTML layer --------------------------------------------------- */

	.cl-world {
		position: absolute;
		top: 0;
		left: 0;
		transform-origin: 0 0;
		pointer-events: none;
		direction: ltr;
		z-index: 1;
		font-family: var(--font-sans);
	}
	.clusters.moving .cl-world {
		will-change: transform;
	}
	.cl-world > div {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
	.node {
		position: absolute;
		top: 0;
		left: 0;
		font: inherit;
		color: inherit;
		background: none;
		border: none;
		padding: 0;
		margin: 0;
		cursor: pointer;
		pointer-events: none;
	}
	.node:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	/* Tier opacity + pointer gating */
	.cl-macros-html,
	.cl-macro-pills {
		opacity: var(--cw-macro);
	}
	.cl-groups-html,
	.cl-group-pills {
		opacity: var(--cw-group);
	}
	.cl-insts,
	.cl-inst-labels {
		opacity: var(--cw-inst);
	}
	.cl-people {
		opacity: var(--cw-people);
	}

	.tier-macro .cl-macro-hit,
	.tier-macro .cl-macro-lbl,
	.tier-groups .cl-group-hit,
	.tier-groups .cl-group-pill,
	.tier-inst .cl-inst,
	.tier-inst .cl-inst-lbl,
	.tier-people .cl-inst,
	.tier-people .cl-inst-lbl,
	.tier-people .cl-person,
	.tier-dossier .cl-inst,
	.tier-dossier .cl-inst-lbl,
	.tier-dossier .cl-person {
		pointer-events: auto;
	}
	.tier-inst .cl-person.named {
		pointer-events: auto;
	}
	.node.carded,
	.node.carded .nm {
		opacity: 0 !important;
		pointer-events: none !important;
	}

	/* Level 0 macro chambers */
	.cl-macro-hit {
		border-radius: 50%;
		background: transparent;
	}
	.cl-macro-lbl {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--s-1);
		padding: var(--s-2) var(--s-4);
		border-radius: var(--r-md);
		background: color-mix(in oklch, var(--surface-overlay) 96%, transparent);
		border: 1px solid color-mix(in oklch, var(--c) 55%, var(--border-default));
		box-shadow: var(--elev-1);
		white-space: nowrap;
		transition: opacity var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}
	.cl-macro-lbl.hot,
	.cl-macro-lbl.lit {
		border-color: var(--accent);
	}
	.cl-macro-lbl.dim {
		opacity: var(--dim);
	}
	.m-hd {
		display: inline-flex;
		align-items: center;
		gap: var(--s-3);
	}
	.m-sw {
		width: var(--s-4);
		height: var(--s-4);
		border-radius: var(--r-xs);
		background: var(--c);
		flex: none;
	}
	.m-name {
		font-size: var(--t-md);
		font-weight: 600;
		color: var(--text-primary);
		line-height: 1.15;
	}
	.m-meta {
		font-size: var(--t-xs);
		color: var(--text-secondary);
		line-height: 1.15;
	}

	/* Level 1 sub-units */
	.cl-group-hit {
		border-radius: 50%;
		background: transparent;
	}
	.cl-group-pill {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 24px;
		padding: var(--s-1) var(--s-4);
		border-radius: var(--r-full);
		background: var(--surface-overlay);
		border: 1px solid color-mix(in oklch, var(--c) 56%, var(--border-default));
		box-shadow: 0 0 0 2px var(--surface-base), var(--elev-1);
		white-space: normal;
		text-align: center;
		line-height: 1.15;
		transition: opacity var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}
	.cl-group-pill.outside {
		border-style: dashed;
	}
	.cl-group-pill.hot,
	.cl-group-pill.lit {
		z-index: 4;
		border-color: var(--accent);
	}
	.cl-group-pill.dim {
		opacity: var(--dim);
	}
	.g-dot {
		width: var(--s-3);
		height: var(--s-3);
		border-radius: var(--r-xs);
		background: var(--c);
		flex: none;
	}
	.cl-group-pill.outside .g-dot {
		border-radius: 50%;
		background: transparent;
		border: 1.5px solid var(--text-muted);
	}
	.g-name {
		font-size: var(--t-xs);
		font-weight: 600;
		color: var(--text-primary);
		min-width: 0;
	}
	.cl-group-pill b {
		font-size: var(--t-2xs);
		font-weight: 500;
		color: var(--text-secondary);
		flex: none;
	}

	/* Level 2 institutions */
	.cl-inst {
		border-radius: var(--r-md);
		background: var(--c);
		box-shadow: 0 0 0 1.5px var(--surface-base);
		transition: opacity var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out);
	}
	.cl-inst.chamber {
		border-radius: 50%;
		background: var(--surface-raised);
		border: 2px solid var(--c);
		box-shadow: none;
	}
	.cl-inst.chip {
		background: var(--surface-base);
		border: 1.5px solid var(--c);
		box-shadow: none;
	}
	.cl-inst.hot,
	.cl-inst.focus {
		box-shadow: 0 0 0 2px var(--surface-base), 0 0 0 4px var(--accent);
	}
	.cl-inst.dim {
		opacity: var(--dim);
	}
	.cl-inst-lbl {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		gap: var(--s-1);
		max-width: 84px;
		padding: var(--s-1) var(--s-2);
		border-radius: var(--r-sm);
		background: var(--surface-base);
		opacity: var(--cw-inst-label);
		white-space: normal;
		text-align: center;
		line-height: 1.15;
		transform-origin: top center;
	}
	.cl-inst-lbl .nm {
		font-size: var(--t-2xs);
		font-weight: 600;
		color: var(--text-primary);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		min-width: 0;
	}
	.cl-inst-lbl b {
		font-size: var(--t-2xs);
		font-weight: 500;
		color: var(--text-muted);
		flex: none;
	}
	.cl-inst-lbl.dim {
		opacity: calc(var(--cw-inst-label) * var(--dim));
	}

	/* Level 3 people (distinct epistemic encodings per DESIGN.md §3) */
	.cl-person {
		width: calc(var(--r) * 2);
		height: calc(var(--r) * 2);
		border-radius: 50%;
		background: var(--c);
		border: 1.5px solid var(--c);
		box-shadow: 0 0 0 1.2px var(--surface-base);
		transition: opacity var(--dur-fast) var(--ease-out);
	}
	.cl-person.b-reported {
		background: var(--surface-base);
		border-style: dashed;
		opacity: 0.82;
	}
	.cl-person.b-inferred {
		background: var(--surface-base);
		border-style: dotted;
		opacity: 0.6;
	}
	.cl-person.b-unsubstantiated {
		background: var(--surface-base);
		border-style: double;
		border-width: 2.5px;
		opacity: 0.45;
	}
	.cl-person.outside {
		background: var(--surface-base);
		border-color: var(--text-muted);
	}
	.cl-person.hot,
	.cl-person.focus {
		z-index: 3;
		box-shadow: 0 0 0 1.5px var(--surface-base), 0 0 0 3px var(--accent);
	}
	.cl-person.dim {
		opacity: var(--dim);
	}
	.cl-person .nm {
		position: absolute;
		top: 50%;
		max-width: 112px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--t-xs);
		line-height: 1.15;
		padding: 1px var(--s-2);
		border-radius: var(--r-sm);
		background: color-mix(in oklch, var(--surface-base) 90%, transparent);
		color: var(--text-primary);
		pointer-events: none;
		opacity: 0;
	}
	/* Show names at rest only for tied people; hover/focus always reveals any person. */
	.cl-person.named .nm {
		opacity: var(--cw-names);
	}
	.cl-person.side-r .nm {
		inset-inline-start: calc(100% + 4px);
		transform-origin: left center;
	}
	.cl-person.side-l .nm {
		inset-inline-end: calc(100% + 4px);
		transform-origin: right center;
	}
	.clusters.focusing .cl-person.lit .nm,
	.cl-person.hot .nm,
	.cl-person.focus .nm {
		opacity: 1;
		font-weight: 600;
	}

	/* Edge count pills */
	.cl-edge-pill {
		position: absolute;
		top: 0;
		left: 0;
		display: inline-grid;
		place-items: center;
		min-width: 19px;
		height: 17px;
		padding: 0 5px;
		border-radius: var(--r-full);
		background: color-mix(in oklch, var(--surface-base) 95%, transparent);
		border: 1px solid color-mix(in oklch, var(--c) 60%, var(--border-default));
		color: var(--text-primary);
		font-size: var(--t-2xs);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.cl-edge-pill.macro.lit {
		border-color: var(--accent);
	}
	.cl-edge-pill.macro.dim {
		opacity: 0.14;
	}

	.clusters.rtl .cl-macro-lbl,
	.clusters.rtl .cl-group-pill,
	.clusters.rtl .cl-inst-lbl,
	.clusters.rtl .cl-person .nm {
		direction: rtl;
	}

	/* --- Screen-space overlays ---------------------------------------------- */

	.cl-cards {
		position: absolute;
		inset: 0;
		pointer-events: none;
		z-index: 3;
		overflow: hidden;
	}

	.cl-crumb {
		position: absolute;
		top: var(--s-5);
		inset-inline-start: var(--s-5);
		z-index: 4;
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		padding: var(--s-2) var(--s-4);
		border-radius: var(--r-full);
		background: color-mix(in oklch, var(--surface-overlay) 92%, transparent);
		border: 1px solid var(--border-default);
		backdrop-filter: blur(8px);
		box-shadow: var(--elev-1);
		max-width: calc(100% - 140px);
		overflow: hidden;
	}
	.crumb-btn {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--t-xs);
		color: var(--text-muted);
		background: none;
		border: none;
		padding: 2px var(--s-2);
		border-radius: var(--r-sm);
		cursor: pointer;
		white-space: nowrap;
	}
	.crumb-btn:hover {
		color: var(--text-primary);
		background: var(--surface-hover);
	}
	.crumb-btn.current {
		color: var(--text-primary);
		font-weight: 600;
	}
	.c-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--c);
		flex: none;
	}
	.crumb-sep {
		color: var(--text-faint);
		font-size: var(--t-xs);
	}

	.cl-nav {
		position: absolute;
		top: var(--s-5);
		inset-inline-end: var(--s-5);
		z-index: 4;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--s-4);
	}
	.cl-rail {
		display: flex;
		align-items: stretch;
		gap: 0;
		background: color-mix(in oklch, var(--surface-panel) 92%, transparent);
		border: 1px solid var(--border-default);
		border-radius: var(--r-md);
		backdrop-filter: blur(8px);
		box-shadow: var(--elev-2);
		overflow: hidden;
	}
	.cl-track {
		position: relative;
		width: 3px;
		background: var(--border-subtle);
		flex: none;
	}
	.cl-fill {
		position: absolute;
		inset: 0;
		background: var(--accent);
		transform-origin: top center;
		transform: scaleY(var(--cl-progress));
	}
	.cl-steps {
		display: flex;
		flex-direction: column;
	}
	.cl-step {
		font-size: var(--t-2xs);
		color: var(--text-muted);
		background: transparent;
		border: none;
		padding: 5px var(--s-4);
		text-align: start;
		cursor: pointer;
		white-space: nowrap;
		transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}
	.cl-step + .cl-step {
		border-top: 1px solid var(--border-subtle);
	}
	.cl-step:hover {
		background: var(--surface-hover);
		color: var(--text-primary);
	}
	.cl-step.active {
		background: var(--surface-active);
		color: var(--text-primary);
		font-weight: 600;
	}
	.cl-depth-chip {
		padding: 5px var(--s-4);
		border-radius: var(--r-md);
		border: 1px solid var(--border-default);
		background: color-mix(in oklch, var(--surface-panel) 92%, transparent);
		color: var(--text-primary);
		font-size: var(--t-2xs);
		cursor: pointer;
		box-shadow: var(--elev-2);
	}
	.clear-focus {
		border: 1px solid var(--border-default);
		background: var(--surface-overlay);
		color: var(--text-secondary);
		border-radius: var(--r-full);
		padding: var(--s-2) var(--s-5);
		font-size: var(--t-2xs);
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		cursor: pointer;
	}

	.cl-tip {
		position: absolute;
		z-index: 6;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: 300px;
		padding: var(--s-4) var(--s-5);
		border-radius: var(--r-md);
		background: var(--surface-overlay);
		border: 1px solid var(--border-default);
		box-shadow: var(--elev-3);
		font-size: var(--t-sm);
		color: var(--text-primary);
	}
	.cl-tip .verb {
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		text-transform: uppercase;
		letter-spacing: var(--track-caps);
		color: var(--text-muted);
	}
	.tip-meta {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		margin-top: var(--s-1);
		flex-wrap: wrap;
	}
	.tip-sub {
		color: var(--text-secondary);
		font-size: var(--t-xs);
	}
	.tip-cta {
		margin-top: var(--s-1);
		font-size: var(--t-2xs);
		color: var(--text-faint);
	}

	.cl-empty {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		padding: var(--s-8);
		pointer-events: none;
		z-index: 3;
	}
	.cl-empty p {
		margin: 0;
		max-width: 36ch;
		text-align: center;
		padding: var(--s-5) var(--s-6);
		border-radius: var(--r-md);
		background: var(--surface-overlay);
		border: 1px solid var(--border-default);
		color: var(--text-secondary);
		font-size: var(--t-sm);
		box-shadow: var(--elev-2);
	}

	@media (max-width: 900px) {
		.cl-crumb {
			max-width: calc(100% - 88px);
			overflow-x: auto;
			scrollbar-width: none;
		}
		.cl-crumb::-webkit-scrollbar {
			display: none;
		}
		.crumb-btn {
			flex: none;
		}
		.cl-depth-chip {
			position: fixed;
			bottom: calc(var(--dock-h) + var(--safe-b) + var(--s-4));
			inset-inline-end: var(--s-4);
			z-index: 5;
		}
		.crumb-btn,
		.cl-depth-chip,
		.clear-focus {
			min-height: var(--touch);
			min-width: var(--touch);
			padding-inline: var(--s-4);
		}
		.cl-macro-lbl {
			padding: var(--s-1) var(--s-3);
		}
		.m-name {
			font-size: var(--t-sm);
		}
		.m-meta {
			font-size: var(--t-2xs);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.m-chamber,
		.g-chamber,
		.cl-bundle,
		.cl-tie,
		.cl-spoke,
		.cl-macro-lbl,
		.cl-group-pill,
		.cl-inst,
		.cl-person,
		.cl-step {
			transition: none;
			animation: none;
		}
	}
</style>
