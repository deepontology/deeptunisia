<script lang="ts">
	import { browser } from '$app/environment';
	import { untrack } from 'svelte';
	import AboutView from '$lib/shell/AboutView.svelte';
	import { AxisCamera, navigableAxis } from '$lib/viz/axis.svelte';
	import { fits } from '$lib/viz/measure';
	import { relationshipsByEntity } from '$lib/model';
	import { app } from '$lib/state.svelte';
	import { applyEntityLink } from '$lib/deeplink.svelte';
	import { t, tf, basisLabel, describeInterval, durationLabel, formatDate, eventCategoryLabel } from '$lib/t.svelte';
	import { englishList, eventTitle, nameOf } from '$lib/names.svelte';
	import Button from '$lib/ui/Button.svelte';
	import Chip from '$lib/ui/Chip.svelte';
	import BasisLine from '$lib/ui/BasisLine.svelte';
	import Segmented from '$lib/ui/Segmented.svelte';
	import Tooltip from '$lib/ui/Tooltip.svelte';
	import { BASIS_COLOR } from '$lib/model';
	import {
		CUTOFF,
		DASH,
		FLOOR,
		LAYER_COLOR,
		BASIS_OPACITY,
		activity,
		ds,
		eventById,
		institutionById,
		meetsBasis,
		personById,
		roleById,
		type Confidence,
		type Basis,
		type EventRec,
		type Layer,
		type Position
	} from '$lib/model';
	import { buildGroups, visiblePositions, type ChronRow } from '$lib/chronicle/rows';
	import { buildEventLinks } from '$lib/chronicle/links';
	import {
		YEAR_MS,
		axisTicks as ticksFor,
		chainOf,
		clusterRange,
		eventEnd,
		eventInDomain as inDomain,
		isLongSpan,
		linkedIds
	} from '$lib/chronicle/events';

	/**
	 * A layered Gantt of officeholding, 1956-2026.
	 *
	 * The design decision that matters: bar length equals tenure, and rows are
	 * grouped by institution. That makes the dataset's sharpest finding legible
	 * pre-attentively rather than as prose — the National Guard row is chopped into
	 * seven short bars while the three service-chief rows are long unbroken slabs.
	 * You can see it in half a second without reading a word.
	 *
	 * Fuzzy dates render as hatched extensions beyond the solid core, so an
	 * estimated span never masquerades as a documented one.
	 */

	const ROW_H = 24;
	const GROUP_H = 26;
	const PAD_T = 30;
	const PAD_B = 8;
	/**
	 * The events lane: one strip between the axis and the first group, sharing
	 * the camera domain and the gutter mapping. Dots are always drawn (visible,
	 * not readable, at full range); labels are tier-gated (see `tierLabels`).
	 */
	const LANE_H = 72;

	let plotEl = $state<HTMLDivElement | null>(null);
	let width = $state(1000);

	/**
	 * The time window.
	 *
	 * Driven by the shared axis camera rather than by hand-rolled handlers, so this
	 * chart gains pinch-zoom and momentum and answers the same gestures as the
	 * Network. It is not the 2-D `Camera`: rows must stay put and the label gutter
	 * must stay stuck to the left, so only time moves. See src/lib/viz/axis.svelte.ts.
	 */
	const axis = new AxisCamera({
		min: FLOOR,
		max: CUTOFF,
		// Eighteen months is about as far in as this chart stays meaningful; below it
		// most tenures are wider than the window and the bars lose their shape.
		minSpan: 365.2425 * 86_400_000 * 1.5
	});

	const domain = $derived<[number, number]>([axis.d0, axis.d1]);
	const rtl = $derived(app.locale === 'ar');

	/** Must match the `.era-label` rule below, or the fit test lies about the render. */
	const ERA_LABEL_TYPE = {
		size: 9,
		family: 'JetBrains Mono, monospace',
		tracking: 0.1,
		uppercase: true
	};

	/** Must match `.bar-label` (10px Inter 500) so in-bar names never overflow onto hatches. */
	const BAR_LABEL_TYPE = {
		size: 10,
		family: 'Inter, system-ui, -apple-system, sans-serif',
		weight: 500
	};

	/** Must match `.row-label` (11px Inter) so the truncation decision is honest. */
	const ROW_LABEL_TYPE = {
		size: 11,
		family: 'Inter, system-ui, -apple-system, sans-serif',
		weight: 400
	};

	/**
	 * Must match `.ev-label` (10px JetBrains Mono, no tracking, no uppercase).
	 * Using ERA_LABEL_TYPE here measured at 9px uppercase+tracked and so
	 * under-estimated the rendered width — expanded labels overlapped the
	 * marks they were meant to sit beside.
	 */
	const EV_LABEL_TYPE = {
		size: 10,
		family: 'JetBrains Mono, monospace'
	};

	/**
	 * The tenure tooltip. Its content is reactive only in *what* is hovered;
	 * its position is written straight to the element, so following the pointer
	 * never re-renders a template the whole chart depends on.
	 */
	let tipPos = $state<Position | null>(null);
	let tipEl = $state<HTMLElement | null>(null);
	let tipXY = { x: 0, y: 0 };
	let tipFrame = 0;

	function placeTip() {
		tipFrame = 0;
		if (!tipEl) return;
		tipEl.style.left = `${Math.min(tipXY.x + 14, width - 300)}px`;
		tipEl.style.top = `${tipXY.y + 16}px`;
	}

	$effect(() => {
		if (tipPos && tipEl) placeTip();
	});

	/** Hover preview for the events lane, positioned in plot coordinates. */
	let evTip = $state<{ x: number; y: number; title: string; sub: string } | null>(null);

	/** A cluster badge's expanded list, positioned in plot coordinates. */
	let clusterPop = $state<{ x: number; y: number; members: EventRec[] } | null>(null);

	/** The lane background rect: the ruler every lane click is measured against. */
	let laneBg = $state<SVGRectElement | null>(null);

	/**
	 * W2 deep link: `?id=` selects a person or institution on arrival. The
	 * selection is global (app.selected), so the Inspector opens and the row
	 * highlights on its own; this effect only applies the id. One-shot, like the
	 * Network's `deepLinked` — the URL is a door, not a state that keeps
	 * re-applying.
	 */
	let deepLinked = false;
	$effect(() => {
		if (!deepLinked && applyEntityLink()) deepLinked = true;
	});

	/**
	 * The label gutter.
	 *
	 * A fixed 264px is right on a desktop and absurd on a phone: at 390px it left
	 * 126px for the chart, so two thirds of the screen was role names and the tenures
	 * they describe were a sliver. Below 640px it becomes a fraction of the width
	 * instead, floored so the names do not vanish entirely.
	 *
	 * Long names are clipped rather than allowed to spill — see `gutter-clip`. Clipping
	 * loses the tail of a few titles, which is recoverable by rotating the phone or
	 * opening the table below; overlapping the chart with text is not recoverable at all.
	 */
	const GUTTER = $derived(width < 640 ? Math.max(112, Math.round(width * 0.42)) : 264);

	/**
	 * Ellipsize a gutter label so it sits inside GUTTER - 30px without clipping
	 * mid-word. SVG <text> cannot `text-overflow: ellipsis` — it clips — so we
	 * measure with the same canvas helper the era bands use and shorten with "…"
	 * when the string is wider than the gutter affords. The full title remains
	 * reachable via the <title> tooltip inside the <text>.
	 * When the gutter is narrow (<200px) a character-count heuristic (≈32 chars)
	 * gates the measurement so very long titles are shortened early.
	 */
	function gutterLabel(title: string): string {
		const avail = GUTTER - 36;
		if (avail <= 24) return title;
		// Fast path for narrow gutters: long titles are guaranteed to clip.
		if (GUTTER < 200 && title.length > 32) {
			let cand = title.slice(0, 32).trimEnd() + '…';
			if (!fits(cand, avail, ROW_LABEL_TYPE)) {
				for (let n = 31; n > 0; n--) {
					cand = title.slice(0, n).trimEnd() + '…';
					if (fits(cand, avail, ROW_LABEL_TYPE)) return cand;
				}
				return '…';
			}
			// Try to use more of the space if 32 was conservative
			for (let n = 33; n < title.length; n++) {
				const wider = title.slice(0, n).trimEnd() + '…';
				if (!fits(wider, avail, ROW_LABEL_TYPE)) return cand;
				cand = wider;
			}
			return cand.length < title.length ? cand : title;
		}
		if (fits(title, avail, ROW_LABEL_TYPE)) return title;
		const ellipsis = '…';
		for (let len = title.length - 1; len > 0; len--) {
			const cand = title.slice(0, len).trimEnd() + ellipsis;
			if (fits(cand, avail, ROW_LABEL_TYPE)) return cand;
		}
		return ellipsis;
	}

	const plotW = $derived(Math.max(200, width - GUTTER));
	const x = $derived((t: number) => ((t - domain[0]) / (domain[1] - domain[0])) * plotW);
	const invX = $derived((px: number) => domain[0] + (px / plotW) * (domain[1] - domain[0]));

	// --- Rows -----------------------------------------------------------------
	// Rows are filtered by layer only, never by confidence. Keeping the layout
	// stable while the evidence dial moves is what lets the reader perceive edges
	// appearing and vanishing instead of watching the whole chart reflow.

	interface Row extends ChronRow {
		kind: 'row';
		y: number;
	}
	interface Group {
		kind: 'group';
		id: string;
		label: string;
		layer: Layer;
		y: number;
	}

	const layout = $derived.by(() => {
		const items: (Row | Group)[] = [];
		let y = PAD_T + LANE_H;

		const groups = buildGroups({
			institutions: ds.institutions,
			roles: ds.roles,
			positions: ds.positions,
			activeLayers: app.activeLayers,
			nameOf
		});

		for (const group of groups) {
			items.push({
				kind: 'group',
				id: group.institutionId,
				label: group.label,
				layer: group.layer,
				y
			});
			y += GROUP_H;
			for (const row of group.rows) {
				items.push({ kind: 'row', ...row, y });
				y += ROW_H;
			}
			y += 6;
		}
		return { items, height: y + PAD_B };
	});

	// --- The drawn window -----------------------------------------------------
	//
	// Only rows inside the scroll container's visible band (plus a margin) are
	// in the document. The SVG keeps its full height, so every `y` and the
	// scrollbar stay exactly as they were. A row outside the band is still
	// addressable by its `y`: nothing may compute a target from an element that
	// may not be drawn.

	const WINDOW_MARGIN = 800;
	/** What the prerender draws: the first screen of rows, before any scroll. */
	const PRERENDER_PX = 1400;

	let scrollEl = $state<HTMLDivElement | null>(null);
	let win = $state({ top: 0, bottom: PRERENDER_PX });

	const rowsInView = $derived(
		layout.items.filter((it) => it.y + GROUP_H >= win.top && it.y <= win.bottom)
	);

	/** Rows enter with a stagger on arrival; a row drawn by a scroll does not. */
	let enterDone = $state(false);

	$effect(() => {
		if (!browser) return;
		const id = setTimeout(() => (enterDone = true), 1200);
		return () => clearTimeout(id);
	});

	/** The band around a y that must be drawn so a focused row can be reached. */
	function ensureDrawn(y: number) {
		if (!Number.isFinite(y)) return;
		const edge = 160;
		if (y >= win.top + edge && y <= win.bottom - edge) return;
		win = {
			top: Math.max(0, Math.min(win.top, y - WINDOW_MARGIN)),
			bottom: Math.max(win.bottom, y + WINDOW_MARGIN)
		};
	}

	/**
	 * Tab reaches the last drawn bar and must not strand the reader there: when
	 * focus arrives near the edge of the drawn band, draw the next band before
	 * the following Tab. Focus itself scrolls the container, which re-measures.
	 */
	function onPlotFocusIn(e: FocusEvent) {
		const host = (e.target as Element | null)?.closest?.('[data-y]') as HTMLElement | null;
		if (!host) return;
		ensureDrawn(Number(host.dataset.y));
	}

	$effect(() => {
		const el = scrollEl;
		if (!browser || !el) return;
		let queued = false;
		const measure = () => {
			queued = false;
			const top = Math.max(0, el.scrollTop - WINDOW_MARGIN);
			const bottom = el.scrollTop + el.clientHeight + WINDOW_MARGIN;
			const prev = untrack(() => win);
			if (top !== prev.top || bottom !== prev.bottom) win = { top, bottom };
		};
		const onScroll = () => {
			if (queued) return;
			queued = true;
			requestAnimationFrame(measure);
		};
		measure();
		el.addEventListener('scroll', onScroll, { passive: true });
		const ro = new ResizeObserver(onScroll);
		ro.observe(el);
		return () => {
			el.removeEventListener('scroll', onScroll);
			ro.disconnect();
		};
	});

	const ruptures = ds.events.filter((e) => e.rupture);

	// --- Events lane --------------------------------------------------------
	// Non-rupture events had no geometry on this view: only rupture:true drew.
	// The lane gives every event a mark on the shared time axis. Labels are a
	// function of zoom (tiers), never of importance: at full range the lane is
	// dots, and zooming in is what makes text appear.

	const LANE_TOP = PAD_T;
	/** Point/cluster track centre. */
	const POINT_MID = PAD_T + 24;
	/** Long-duration track centre, below the points so bars never occlude them. */
	const SPAN_MID = PAD_T + LANE_H - 12;
	/** Anchors closer than this on screen collapse into one cluster badge. */
	const CLUSTER_PX = 14;
	/** A rendered mark narrower than this is a point, not a span. */
	const DOT_PX = 7;

	const eventsSorted = $derived(
		[...ds.events].sort((a, b) => a.interval.startEarliest - b.interval.startEarliest)
	);

	const spanYears = $derived((domain[1] - domain[0]) / (365.2425 * 86_400_000));
	/** Tier 1: ruptures labeled. Tier 2: plus elections/constitutional. Tier 3: all. */
	const tier = $derived(spanYears > 20 ? 1 : spanYears > 3 ? 2 : 3);
	const MAJOR_EVENT_CATS = new Set(['election', 'constitutional']);

	function eventTiered(e: EventRec): boolean {
		if (tier === 3) return true;
		if (tier === 2) return e.rupture || MAJOR_EVENT_CATS.has(e.category);
		return e.rupture;
	}

	function eventPasses(e: EventRec): boolean {
		return meetsBasis(e.basis as Basis, app.basisFloor);
	}

	function eventInDomain(e: EventRec): boolean {
		return inDomain(e, domain[0], domain[1]);
	}

	const laneEvents = $derived(
		eventsSorted.filter((e) => eventPasses(e) && eventInDomain(e))
	);

	type LaneMark = { kind: 'mark'; event: EventRec; x: number };
	type LaneCluster = { kind: 'cluster'; members: EventRec[]; x: number };
	type LaneSpan = { kind: 'span'; event: EventRec; x0: number; x1: number };
	type LaneItem = LaneMark | LaneCluster | LaneSpan;

	/**
	 * What the lane draws, at the current zoom. Ruptures and long spans are
	 * always individual (they are the backbone and the duration track);
	 * everything else collapses into a cluster when its anchor sits within
	 * CLUSTER_PX of the previous one. At full range the 45 events of 2026 are
	 * one badge; zooming splits it. This is the difference between a legible
	 * overview and 45 indistinguishable pixels.
	 */
	const laneItems = $derived.by((): LaneItem[] => {
		const items: LaneItem[] = [];
		const clusters: { members: EventRec[]; anchor: number; lastX: number }[] = [];
		for (const e of laneEvents) {
			const ex = x(e.interval.startEarliest);
			if (isLongSpan(e)) {
				items.push({
					kind: 'span',
					event: e,
					x0: ex,
					x1: Math.max(ex + 4, x(eventEnd(e)))
				});
				continue;
			}
			if (e.rupture) {
				items.push({ kind: 'mark', event: e, x: ex });
				continue;
			}
			const last = clusters[clusters.length - 1];
			if (last && ex - last.lastX <= CLUSTER_PX) {
				last.members.push(e);
				last.lastX = ex;
			} else {
				clusters.push({ members: [e], anchor: ex, lastX: ex });
			}
		}
		for (const c of clusters) {
			if (c.members.length === 1) items.push({ kind: 'mark', event: c.members[0], x: c.anchor });
			else {
				const cx = c.members.reduce((s, m) => s + x(m.interval.startEarliest), 0) / c.members.length;
				items.push({ kind: 'cluster', members: c.members, x: cx });
			}
		}
		return items.sort((a, b) => (a.kind === 'span' ? a.x0 : a.x) - (b.kind === 'span' ? b.x0 : b.x));
	});

	/**
	 * Label placement: greedy two-row stagger over the tier-granted individual
	 * marks only — clusters carry their count, and spans their own track.
	 * A tier grant is necessary but never sufficient; `fits()` decides.
	 */
	const laneLabels = $derived.by(() => {
		const placed = new Map<string, 0 | 1>();
		const marks = laneItems.filter((it): it is LaneMark => it.kind === 'mark');
		const ends = [-Infinity, -Infinity];
		for (let i = 0; i < marks.length; i++) {
			const e = marks[i].event;
			if (!eventTiered(e)) continue;
			const sx = marks[i].x;
			const title = eventTitle(e);
			// Latin-approx width for the stagger pass; fits() below measures
			// the real glyphs, so a wrong estimate only costs a row.
			const est = title.length * 6.1 + 14;
			const r = ends.findIndex((end) => end <= sx);
			if (r === -1) continue;
			const nx = i + 1 < marks.length ? marks[i + 1].x : plotW;
			if (!fits(title, Math.max(0, nx - sx - 10), EV_LABEL_TYPE)) continue;
			ends[r] = sx + est;
			placed.set(e.id, r as 0 | 1);
		}
		return placed;
	});

	// --- Event selection and chain ------------------------------------------
	// A lane click is app.select(eventId): toggle, Escape, and the Inspector
	// come free, and RecordPanel already renders the event card. The lane only
	// traces the causal chain; it designs no card.

	const eventSelected = $derived(
		app.selected ? (eventById.get(app.selected) ?? null) : null
	);

	// --- Event <-> post cross-highlight ---------------------------------------
	// Events name institutions and people; `buildEventLinks` turns those into the
	// posts each event involves. A hovered or selected event lights its linked rows
	// and pushes every other bar back; a focused person lights their events in the
	// lane and pushes the other marks back. Both directions use `--dim`.

	const links = buildEventLinks({
		events: ds.events,
		roles: ds.roles,
		positions: ds.positions,
		people: ds.people,
		institutions: ds.institutions,
		cutoff: CUTOFF
	});

	/** The lane event under the pointer, if any. Hover previews; selection holds. */
	let hoverEventId = $state<string | null>(null);

	const focusEventId = $derived(hoverEventId ?? eventSelected?.id ?? null);

	/** Posts the focused event links to, or null when no event is focused. */
	const focusRoles = $derived<Set<string> | null>(
		focusEventId ? (links.byEvent.get(focusEventId)?.roleIds ?? new Set<string>()) : null
	);

	/** Events linked to the focused person, or null when no person is focused. */
	const personEvents = $derived.by<Set<string> | null>(() => {
		const who = app.selected ?? app.hovered;
		if (!who || !personById.has(who)) return null;
		return new Set(links.eventsByPerson.get(who) ?? []);
	});

	const linkedEventIds = $derived(linkedIds(eventSelected, ds.events));

	/**
	 * One owner for pointer picking. Marks are `pointer-events: none`, so the
	 * lane background is the only pointer target and nothing can steal a click:
	 * a distance rule decides what the reader meant. Span bars score zero
	 * anywhere along their own track; points and clusters score by screen
	 * distance; empty space clears. Keyboard focus/Enter stays per mark.
	 */
	const PICK_R = 24;

	function lanePick(clientX: number, clientY: number): LaneItem | null {
		if (!laneBg) return null;
		const r = laneBg.getBoundingClientRect();
		const px = clientX - r.left;
		// Convert to SVG-local y: the lane rect starts at LANE_TOP, while the
		// track constants (POINT_MID/SPAN_MID) are measured from the SVG origin.
		const py = clientY - r.top + LANE_TOP;
		let best: LaneItem | null = null;
		let bestD = Infinity;
		for (const it of laneItems) {
			if (it.kind === 'span') {
				// In its own thin band and within its body: exact hit.
				if (py >= SPAN_MID - 7 && py <= SPAN_MID + 7 && px >= it.x0 - 4 && px <= it.x1 + 4) return it;
				const cx = Math.max(it.x0, Math.min(px, it.x1));
				const d = Math.hypot(px - cx, py - SPAN_MID);
				if (d < bestD) {
					bestD = d;
					best = it;
				}
			} else {
				const d = Math.hypot(px - it.x, py - POINT_MID);
				if (d < bestD) {
					bestD = d;
					best = it;
				}
			}
		}
		return bestD <= PICK_R ? best : null;
	}

	function onLaneClick(e: MouseEvent) {
		const it = lanePick(e.clientX, e.clientY);
		if (!it) {
			app.select(null);
			clusterPop = null;
			return;
		}
		if (it.kind === 'cluster') {
			openCluster(it.members, e.clientX, e.clientY);
			return;
		}
		clusterPop = null;
		app.select(it.event.id);
	}

	function onLaneMove(e: MouseEvent) {
		const it = lanePick(e.clientX, e.clientY);
		hoverEventId = it && it.kind !== 'cluster' ? it.event.id : null;
		const r = plotEl?.getBoundingClientRect();
		if (!it || !r) {
			evTip = null;
			return;
		}
		if (it.kind === 'cluster') {
			evTip = {
				x: e.clientX - r.left,
				y: e.clientY - r.top,
				title: `${it.members.length} events`,
				sub: clusterRange(it.members)
			};
		} else {
			evTip = {
				x: e.clientX - r.left,
				y: e.clientY - r.top,
				title: eventTitle(it.event),
				sub: formatDate(it.event.interval.startEarliest, 'day')
			};
		}
	}

	function onLaneLeave() {
		evTip = null;
		hoverEventId = null;
	}

	/** Width of the cluster card, in step with `.ev-pop` below. */
	const POP_W = 340;

	function openCluster(members: EventRec[], clientX: number, clientY: number) {
		const r = plotEl?.getBoundingClientRect();
		if (!r) return;
		clusterPop = {
			x: Math.max(8, Math.min(clientX - r.left, width - POP_W - 8)),
			y: clientY - r.top + 14,
			members: [...members].sort((a, b) => a.interval.startEarliest - b.interval.startEarliest)
		};
		evTip = null;
	}

	/*
	 * A popover closes on a press anywhere outside it, and on Escape. The lane's
	 * own click only covers the events lane, so without this the card stayed open
	 * for a click on the tenure rows, the header or the page. A press on another
	 * cluster is left alone: its click reopens the card on that group.
	 */
	$effect(() => {
		if (!clusterPop) return;
		const away = (e: PointerEvent) => {
			const el = e.target as Element | null;
			if (el?.closest?.('.ev-pop') || el?.closest?.('[data-cluster]')) return;
			clusterPop = null;
		};
		const esc = (e: KeyboardEvent) => {
			// The card takes the key, so the shell's Escape does not also close the open record.
			if (e.key === 'Escape') {
				e.stopPropagation();
				clusterPop = null;
			}
		};
		document.addEventListener('pointerdown', away, true);
		document.addEventListener('keydown', esc);
		return () => {
			document.removeEventListener('pointerdown', away, true);
			document.removeEventListener('keydown', esc);
		};
	});

	/** Fit the camera to a cluster so its members separate in place. */
	function zoomToCluster(members: EventRec[]) {
		const t0 = Math.min(...members.map((m) => m.interval.startEarliest));
		const t1 = Math.max(...members.map((m) => m.interval.startEarliest));
		const pad = Math.max((t1 - t0) * 0.6, YEAR_MS * 1.5);
		axis.setDomain(Math.max(FLOOR, t0 - pad), Math.min(CUTOFF, t1 + pad));
		clusterPop = null;
	}

	/** Split for connector styling: dashed back to causes, solid to consequences. */
	const chainLinks = $derived(chainOf(eventSelected, ds.events));

	function eventDim(e: EventRec): boolean {
		if (eventSelected) return e.id !== eventSelected.id && !linkedEventIds.has(e.id);
		return personEvents !== null && !personEvents.has(e.id);
	}

	/** Ticks adapt to the zoom: decades out to months, so the axis says which time it shows. */
	const axisTicks = $derived(ticksFor(domain[0], domain[1], app.locale));

	/** Date readout on the axis cursor, at a precision that matches the zoom. */
	const axisDateLabel = $derived(
		formatDate(app.t, spanYears > 20 ? 'year' : spanYears > 3 ? 'month' : 'day')
	);

	/** Playhead x, clamped so its date chip stays inside the plot. */
	const headX = $derived(Math.min(Math.max(x(app.t), 32), Math.max(32, plotW - 32)));

	/** The cursor is only drawn while the scrubbed date is inside the window. */
	const headInDomain = $derived(app.t >= domain[0] && app.t <= domain[1]);

	// The axis is a scrub surface too: drag anywhere along the top to move the
	// playhead, the way a timeline cursor works, without reaching for the dock.
	let scrubbing = $state(false);
	function axisTimeAt(clientX: number): number {
		const r = plotEl?.getBoundingClientRect();
		if (!r) return app.t;
		const local = clientX - r.left - GUTTER;
		return invX(Math.min(plotW, Math.max(0, local)));
	}
	function onAxisDown(e: PointerEvent) {
		scrubbing = true;
		app.playing = false;
		(e.currentTarget as Element).setPointerCapture?.(e.pointerId);
		app.setDate(axisTimeAt(e.clientX));
	}
	function onAxisMove(e: PointerEvent) {
		if (scrubbing) app.setDate(axisTimeAt(e.clientX));
	}
	function onAxisUp(e: PointerEvent) {
		scrubbing = false;
		const el = e.currentTarget as Element;
		// Capture may already be gone (lostpointercapture), so do not assume it.
		if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
	}

	// --- Bar geometry ---------------------------------------------------------

	interface Bar {
		coreX: number;
		coreW: number;
		leadX: number;
		leadW: number;
		tailX: number;
		tailW: number;
	}

	function barGeometry(pos: Position): Bar {
		const iv = pos.interval;
		const endEarly = iv.endEarliest ?? CUTOFF;
		const endLate = iv.endLatest ?? CUTOFF;
		const coreStart = x(iv.startLatest);
		const coreEnd = x(Math.max(iv.startLatest, endEarly));
		const leadStart = x(iv.startEarliest);
		const tailEnd = x(Math.max(endEarly, endLate));
		return {
			coreX: coreStart,
			coreW: Math.max(1.5, coreEnd - coreStart),
			leadX: leadStart,
			leadW: Math.max(0, coreStart - leadStart),
			tailX: coreEnd,
			tailW: Math.max(0, tailEnd - coreEnd)
		};
	}

	/**
	 * Pick a bar's in-bar name strictly within its unobstructed visible width so
	 * labels never clip against an overlapping subsequent tenure or chop Arabic
	 * compound names (e.g. "عبد الرزاق كافي").
	 */
	function barLabelInfo(pos: Position, rowPos: Position[], b: Bar): { text: string; x: number; isAr: boolean } | null {
		let rightBound = Math.min(plotW, b.coreX + b.coreW);
		for (const other of rowPos) {
			if (other.id === pos.id) continue;
			const ox = x(other.interval.startLatest);
			if (ox > b.coreX + 1 && ox < rightBound) rightBound = ox - 2;
		}
		const leftBound = Math.max(0, b.coreX);
		const freeW = rightBound - leftBound;
		if (freeW <= 54) return null;
		const full = nameOf(personById.get(pos.holder));
		if (!full) return null;
		const isAr = /[\u0600-\u06FF]/.test(full);
		let text: string | null = null;
		if (fits(full, freeW - 14, BAR_LABEL_TYPE)) {
			text = full;
		} else if (!isAr) {
			const parts = full.split(' ');
			const short = parts.length > 2 ? parts.slice(-2).join(' ') : full;
			if (short !== full && fits(short, freeW - 14, BAR_LABEL_TYPE)) text = short;
		}
		if (!text) return null;
		return {
			text,
			x: isAr ? rightBound - 6 : leftBound + 6,
			isAr
		};
	}

	function isFocused(pos: Position) {
		return app.selected === pos.holder || app.hovered === pos.holder;
	}

	const anyFocus = $derived(Boolean(app.selected || app.hovered));

	/**
	 * Everyone the focused person is documented as connected to.
	 *
	 * WHY THIS IS ON THE CHRONICLE AT ALL
	 *
	 * Selecting a person used to dim everything else, which made their connections
	 * invisible on the one view that shows *when* things overlapped. That is the
	 * project's actual question — which relationships are genuinely continuous rather
	 * than reconstructed after each rupture — and it is answered by seeing whether two
	 * people were in post at the same time, which only a timeline can show.
	 *
	 * Deliberately NOT drawn as edges. Routing curves between bars scattered across a
	 * seventy-row Gantt chart produces spaghetti that obscures the tenures underneath,
	 * and the connection itself is already a first-class record with its own card. A
	 * third emphasis state says the same thing without covering the data.
	 *
	 * Only `documented` ties count here. A reported influence claim rendered in the
	 * same weight as a gazette-recorded appointment would be exactly the collapse this
	 * project exists to prevent — the Network and the entity card are where the weaker
	 * tiers are shown, with their basis attached.
	 */
	const connected = $derived.by(() => {
		const who = app.selected ?? app.hovered;
		if (!who) return null;
		const set = new Set<string>();
		for (const rel of relationshipsByEntity.get(who) ?? []) {
			if (rel.basis !== 'documented') continue;
			set.add(rel.from === who ? rel.to : rel.from);
		}
		set.delete(who);
		return set.size ? set : null;
	});

	function isConnected(pos: Position) {
		return Boolean(connected?.has(pos.holder));
	}

	// --- Interaction ----------------------------------------------------------

	function zoomToEra(id: string) {
		const era = ds.eras.find((e) => e.id === id);
		if (!era) return;
		const pad = (era.interval.endLatest ?? CUTOFF) - era.interval.startEarliest;
		axis.setDomain(
			Math.max(FLOOR, era.interval.startEarliest - pad * 0.05),
			Math.min(CUTOFF, (era.interval.endLatest ?? CUTOFF) + pad * 0.05)
		);
	}

	function showTip(e: MouseEvent, pos: Position) {
		const rect = plotEl?.getBoundingClientRect();
		if (!rect) return;
		tipXY = { x: e.clientX - rect.left, y: e.clientY - rect.top };
		if (tipPos !== pos) tipPos = pos;
		if (!tipFrame) tipFrame = requestAnimationFrame(placeTip);
	}

	const zoomed = $derived(domain[0] > FLOOR + 1 || domain[1] < CUTOFF - 1);

	/**
	 * The two tables below the chart are its text alternative. They are drawn
	 * only while the reader has the section open, so a closed section costs
	 * nothing to load and nothing to keep. The same records are published as
	 * files for a reader with no scripts.
	 */
	let a11yOpen = $state(false);

	function onA11yToggle(e: Event) {
		const open = (e.currentTarget as HTMLDetailsElement).open;
		if (open !== a11yOpen) a11yOpen = open;
	}
</script>

<div class="chronicle">
	<div class="toolbar">
		<span class="eyebrow">{t('nav.chronicle')}</span>
		<AboutView hint={t('chronicle.hint')} />
		<div class="era-jump">
			<!-- These zoom the horizontal DOMAIN, which is a different action from the
			     dock's era labels: those move the date, these change what span is
			     visible. Both are useful and they are deliberately not merged. -->
			{#each ds.eras as era (era.id)}
				<Tooltip content={era.thesis}>
					<Button size="xs" variant="outline" tint={era.accent} onclick={() => zoomToEra(era.id)}>
						<i class="era-swatch" style:background={era.accent}></i>
						{nameOf(era)}
					</Button>
				</Tooltip>
			{/each}
			{#if zoomed}
				<Button size="xs" variant="soft" onclick={() => axis.reset()}>
					{t('chronicle.fullrange')}
				</Button>
			{/if}
		</div>
	</div>

	<div class="plot-scroll" bind:this={scrollEl} onfocusin={onPlotFocusIn}>
		<!--
			The gesture surface. Offset by the gutter so a pinch or a wheel-zoom anchors
			on the date actually under the pointer rather than on one shifted left by the
			width of the row labels.
		-->
		<div
			class="plot"
			bind:this={plotEl}
			bind:clientWidth={width}
			use:navigableAxis={{ axis, width: () => plotW, offset: () => GUTTER }}
			class:moving={axis.moving}
			class:focusing={anyFocus && focusRoles === null}
		>
			<!-- Sticky timeline header: stays pinned while scrolling vertically through office rows. -->
			<svg
				class="axis-sticky"
				{width}
				height={PAD_T}
				style:margin-bottom="{-PAD_T}px"
				role="presentation"
			>
				<defs>
					<clipPath id="axis-clip-local">
						<rect x="0" y="0" width={plotW} height={PAD_T} />
					</clipPath>
				</defs>
				<rect x="0" y="0" width={width} height={PAD_T} class="axis-sticky-bg" />
				<g clip-path="url(#axis-clip-local)" transform="translate({GUTTER},0)">
					{#each ds.eras as era (era.id)}
						{@const ex = x(era.interval.startEarliest)}
						{@const ew = x(era.interval.endLatest ?? CUTOFF) - ex}
						<rect
							{...{ x: ex, width: Math.max(0, ew) }}
							y="0"
							height={PAD_T}
							class="era-band-bg"
							fill={era.accent}
							opacity="0.022"
						/>
						{#if fits(nameOf(era), ew, ERA_LABEL_TYPE)}
							<text
								x={ex + 6}
								y="13"
								class="era-label"
								text-anchor={rtl ? 'end' : 'start'}
								direction={rtl ? 'rtl' : 'ltr'}
								fill={`color-mix(in srgb, ${era.accent} 42%, var(--text-primary))`}
							>
								{nameOf(era)}
							</text>
						{/if}
					{/each}
					{#each axisTicks as tk (tk.t)}
						<line x1={x(tk.t)} x2={x(tk.t)} y1={PAD_T - 8} y2={PAD_T} class="grid" />
						<text x={x(tk.t) + 4} y={PAD_T - 4} direction="ltr" text-anchor="start" class="tick-label" class:major={tk.major}>
							{tk.label}
						</text>
					{/each}
					{#each ruptures as ev (ev.id)}
						{@const rx = x(ev.interval.startEarliest)}
						<line x1={rx} x2={rx} y1={PAD_T - 10} y2={PAD_T} class="rupture-line" />
					{/each}
					{#if headInDomain}
						<g class="axis-head" transform="translate({headX},0)">
							<rect class="axis-tag-bg" x="-31" y="1" width="62" height="13" rx="3" />
							<text class="axis-tag" x="0" y="10.5" text-anchor="middle">{axisDateLabel}</text>
							<path class="axis-grip" d="M -5 {PAD_T - 12} h 10 l -5 10 z" />
						</g>
					{/if}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<rect
						class="axis-scrub"
						data-no-pan
						data-cursor="scrub"
						data-cursor-hint="drag to scrub"
						x="0"
						y="0"
						width={plotW}
						height={PAD_T}
						onpointerdown={onAxisDown}
						onpointermove={onAxisMove}
						onpointerup={onAxisUp}
						onpointercancel={onAxisUp}
						onlostpointercapture={onAxisUp}
					/>
				</g>
				<rect x="0" y="0" width={GUTTER} height={PAD_T} class="gutter-mask" />
				<line x1={GUTTER} x2={GUTTER} y1="0" y2={PAD_T} class="gutter-edge" />
				<line x1="0" x2={width} y1={PAD_T - 0.5} y2={PAD_T - 0.5} class="axis-sticky-rule" />
			</svg>

			<svg {width} height={layout.height} role="presentation">
				<defs>
					<!-- Uncertainty hatch: used for every fuzzy date edge in the chart, so
					     estimated spans are never mistaken for documented ones. -->
					<pattern id="hatch" width="5" height="5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
						<line x1="0" y1="0" x2="0" y2="5" stroke="currentColor" stroke-width="1.6" opacity="0.55" />
					</pattern>
					<clipPath id="plot-clip">
						<rect x={GUTTER} y="0" width={plotW} height={layout.height} />
					</clipPath>
					<!--
						The same window, for the groups that carry BOTH a clip and a
						translate(GUTTER) transform. `clip-path` is resolved in the
						element's own user space, which that transform has already
						shifted — so `plot-clip` would clip at rendered x >= 2*GUTTER and
						hide everything before ~1970. Local origin, local width: correct
						after the shift. The untransformed row wrapper keeps `plot-clip`.
					-->
					<clipPath id="plot-clip-local">
						<rect x="0" y="0" width={plotW} height={layout.height} />
					</clipPath>
					<!-- Keeps row and group names inside the gutter. SVG text cannot
					     ellipsize, so containing it is the only way to stop a long title
					     from being drawn across the tenure bars it labels. -->
					<clipPath id="gutter-clip">
						<rect x="0" y="0" width={GUTTER - 6} height={layout.height} />
					</clipPath>
				</defs>

				<!-- Era bands -->
				<g clip-path="url(#plot-clip-local)" transform="translate({GUTTER},0)">
					{#each ds.eras as era (era.id)}
						{@const ex = x(era.interval.startEarliest)}
						{@const ew = x(era.interval.endLatest ?? CUTOFF) - ex}
						<rect
							{...{ x: ex, width: Math.max(0, ew) }}
							y={PAD_T}
							height={Math.max(0, layout.height - PAD_T)}
							class="era-band-bg"
							fill={era.accent}
							opacity="0.018"
						/>
					{/each}
				</g>

				<!-- Vertical time grid lines -->
				<g clip-path="url(#plot-clip-local)" transform="translate({GUTTER},0)">
					{#each axisTicks as tk (tk.t)}
						<line x1={x(tk.t)} x2={x(tk.t)} y1={PAD_T} y2={layout.height} class="grid" />
					{/each}
				</g>

				<!-- Ruptures: vertical lines across every row -->
				<g clip-path="url(#plot-clip-local)" transform="translate({GUTTER},0)">
					{#each ruptures as ev (ev.id)}
						{@const rx = x(ev.interval.startEarliest)}
						<line x1={rx} x2={rx} y1={PAD_T} y2={layout.height} class="rupture-line" />
					{/each}
				</g>

			<!-- Events lane. Two tracks: points and clusters on top, long spans on a
			     thin band below so duration never occludes a point. Marks carry
			     pointer-events:none and the background rect owns picking (lanePick),
			     which is what stops a wide bar swallowing every click along it. -->
			<g clip-path="url(#plot-clip-local)" transform="translate({GUTTER},0)">
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<rect
					bind:this={laneBg}
					x="0"
					y={LANE_TOP}
					width={plotW}
					height={LANE_H}
					class="ev-lane-bg"
					role="presentation"
					onclick={onLaneClick}
					onmousemove={onLaneMove}
					onmouseleave={onLaneLeave}
				/>
				{#if eventSelected}
					{#each chainLinks.causes as l (l.id)}
						{@const sx = x(eventSelected.interval.startEarliest)}
						{@const lx = x(l.interval.startEarliest)}
						<path d="M {sx} {POINT_MID} Q {(sx + lx) / 2} {POINT_MID + 20} {lx} {POINT_MID}" class="ev-link-cause" />
					{/each}
					{#each chainLinks.consequences as l (l.id)}
						{@const sx = x(eventSelected.interval.startEarliest)}
						{@const lx = x(l.interval.startEarliest)}
						<path d="M {sx} {POINT_MID} Q {(sx + lx) / 2} {POINT_MID + 20} {lx} {POINT_MID}" class="ev-link-conseq" />
					{/each}
				{/if}
				{#each laneItems as it (it.kind === 'cluster' ? 'c-' + it.members[0].id : it.kind === 'span' ? 's-' + it.event.id : 'm-' + it.event.id)}
					{#if it.kind === 'mark'}
						{@const e = it.event}
						{@const isSel = eventSelected?.id === e.id}
						{@const mx = Math.max(6, Math.min(plotW - 6, it.x))}
						{@const w = Math.max(0, x(e.interval.endLatest ?? e.interval.endEarliest ?? e.interval.startEarliest) - it.x)}
						<g
							class="ev-mark"
							class:dim={eventDim(e)}
							role="button"
							tabindex="0"
							aria-label="{eventTitle(e)}, {formatDate(e.interval.startEarliest, 'day')}"
							onkeydown={(ke) => {
								if (ke.key === 'Enter' || ke.key === ' ') {
									ke.preventDefault();
									app.select(e.id);
								}
							}}
						>
							<title>{formatDate(e.interval.startEarliest, 'day')} — {eventTitle(e)}</title>
							{#if e.rupture}
								<rect
									x={mx - 4.5}
									y={POINT_MID - 4.5}
									width="9"
									height="9"
									transform="rotate(45 {mx} {POINT_MID})"
									class="ev-diamond"
									class:sel={isSel}
								/>
							{:else if w >= DOT_PX}
								<rect
									x={it.x}
									y={POINT_MID - 5}
									width={w}
									height="10"
									rx="5"
									class="ev-pill"
									class:sel={isSel}
									style:opacity={BASIS_OPACITY[e.basis]}
								/>
							{:else}
								<circle
									cx={mx}
									cy={POINT_MID}
									r={isSel ? 5 : 3.5}
									class="ev-dot"
									class:sel={isSel}
									style:opacity={BASIS_OPACITY[e.basis]}
								/>
							{/if}
							{#if e.contested.length}
								<circle cx={it.x} cy={POINT_MID} r="6.5" class="ev-contested" />
							{/if}
							{#if isSel}
								<circle cx={it.x} cy={POINT_MID} r="9" class="ev-selring" />
							{/if}
							{#if laneLabels.has(e.id)}
								<text x={it.x + 10} y={laneLabels.get(e.id) === 0 ? POINT_MID - 6 : POINT_MID + 12} class="ev-label">
									{eventTitle(e)}
								</text>
							{/if}
						</g>
					{:else if it.kind === 'cluster'}
						{@const membersSel = it.members.some((m) => m.id === eventSelected?.id)}
						{@const w = Math.max(18, Math.min(36, 14 + String(it.members.length).length * 7))}
						{@const cx = Math.max(w / 2 + 6, Math.min(plotW - w / 2 - 8, it.x))}
						<g
							class="ev-mark"
							data-cluster
							class:dim={eventSelected !== null ? !membersSel : personEvents !== null && !it.members.some((m) => personEvents.has(m.id))}
							role="button"
							tabindex="0"
							aria-label={tf('chronicle.vertical.spine.cluster', { n: it.members.length, range: clusterRange(it.members) })}
							onkeydown={(ke) => {
								if (ke.key === 'Enter' || ke.key === ' ') {
									ke.preventDefault();
									zoomToCluster(it.members);
								}
							}}
						>
							<title>{tf('chronicle.vertical.spine.cluster', { n: it.members.length, range: clusterRange(it.members) })}</title>
							<rect
								x={cx - w / 2}
								y={POINT_MID - 8}
								width={w}
								height="16"
								rx="8"
								class="ev-cluster"
								class:sel={membersSel}
							/>
							<text x={cx} y={POINT_MID + 3.5} class="ev-cluster-count">{it.members.length}</text>
						</g>
					{:else}
						{@const e = it.event}
						{@const isSel = eventSelected?.id === e.id}
						<g
							class="ev-mark"
							class:dim={eventDim(e)}
							role="button"
							tabindex="0"
							aria-label="{eventTitle(e)}, {formatDate(e.interval.startEarliest, 'day')}"
							onkeydown={(ke) => {
								if (ke.key === 'Enter' || ke.key === ' ') {
									ke.preventDefault();
									app.select(e.id);
								}
							}}
						>
							<title>{formatDate(e.interval.startEarliest, 'day')} — {eventTitle(e)}</title>
							<rect
								x={it.x0}
								y={SPAN_MID - 2}
								width={Math.max(4, it.x1 - it.x0)}
								height="4"
								rx="2"
								class="ev-spanbar"
								class:sel={isSel}
								style:opacity={BASIS_OPACITY[e.basis]}
							/>
						</g>
					{/if}
				{/each}
			</g>

			<!-- Rows. Only the drawn window is in the document; every row's y comes
			     from the layout, never from its element. -->
				{#each rowsInView as item (item.kind === 'group' ? 'g-' + item.id : 'r-' + item.roleId)}
					{#if item.kind === 'group'}
						<g transform="translate(0,{item.y})">
							<rect x="0" y="0" width={width} height={GROUP_H} class="group-bg" />
						</g>
					{:else}
						{@const rowPositions = visiblePositions(item, app.basisFloor)}
						{@const focusedRow = item.positions.some(isFocused)}
						{@const tiedRow = !focusedRow && (item.positions.some(isConnected) || (focusRoles?.has(item.roleId) ?? false))}
						<!-- Stagger keyed to vertical position so the chart assembles top-down.
						     Derived from y rather than an index because rows are interleaved
						     with group headers, and y is what the eye actually tracks. -->
						<g
							transform="translate(0,{item.y})"
							data-y={item.y}
							class="row"
							class:enter={!enterDone}
							class:row-focus={focusedRow}
							class:row-tied={tiedRow}
							style:--enter-delay="{Math.min(420, item.y * 0.45)}ms"
						>
							<rect x="0" y="0" width={width} height={ROW_H} class="row-bg" />

							<g clip-path="url(#plot-clip)">
								<g transform="translate({GUTTER},0)">
									{#each rowPositions as pos (pos.id)}
										{@const b = barGeometry(pos)}
										{@const lbl = barLabelInfo(pos, rowPositions, b)}
										{@const act = activity(pos.interval, app.t)}
										{@const focus = isFocused(pos)}
										{@const tied = !focus && isConnected(pos)}
										{@const evdim = focusRoles !== null && !focusRoles.has(item.roleId)}
										<g
											class="bar"
											class:evdim
											class:focus
											class:tied
											style:color={LAYER_COLOR[item.layer]}
											role="button"
											tabindex="0"
											aria-label="{nameOf(personById.get(pos.holder))}, {item.title}, {describeInterval(
												pos.interval
											)}{tied ? ' — documented connection' : ''}"
											onclick={() => app.select(pos.holder)}
											onkeydown={(e) => {
												if (e.key === 'Enter' || e.key === ' ') {
													e.preventDefault();
													app.select(pos.holder);
												}
											}}
											onmouseenter={(e) => {
												if (app.hovered !== pos.holder) app.hovered = pos.holder;
												showTip(e, pos);
											}}
											onmousemove={(e) => showTip(e, pos)}
											onmouseleave={() => {
												if (app.hovered === pos.holder) app.hovered = null;
												tipPos = null;
											}}
										>
											<!--
												Marks a tenure held by someone the selected person is
												documented as connected to. Drawn under the bar so it can
												never obscure the tenure or its hatched, uncertain ends,
												which are the data.
											-->
											{#if tied}
												<line
													x1={b.coreX}
													x2={b.coreX + b.coreW}
													y1={ROW_H - 3}
													y2={ROW_H - 3}
													class="tie-mark"
												/>
											{/if}

											<!-- Uncertainty envelope, before the documented core -->
											{#if b.leadW > 0.6}
												<rect
													x={b.leadX}
													y="6"
													width={b.leadW}
													height={ROW_H - 12}
													fill="url(#hatch)"
													class="fuzz"
												/>
											{/if}
											<!-- Documented core: crisp architectural slab with hairline layer frame -->
											<rect
												x={b.coreX}
												y="5"
												width={b.coreW}
												height={ROW_H - 10}
												rx="1.5"
												class="bar-core c-{pos.confidence}"
												stroke="currentColor"
												stroke-opacity={act === 2 ? 0.92 : 0.58}
												stroke-width={act === 2 ? 1.3 : 0.9}
												stroke-dasharray={DASH[pos.basis as Basis]}
											/>
											{#if pos.acting}
												<rect
													x={b.coreX}
													y="5"
													width={b.coreW}
													height={ROW_H - 10}
													rx="2"
													fill="url(#hatch)"
													class="acting"
												/>
											{/if}
											<!-- Uncertainty envelope, after the documented core -->
											{#if b.tailW > 0.6}
												<rect
													x={b.tailX}
													y="6"
													width={b.tailW}
													height={ROW_H - 12}
													fill="url(#hatch)"
													class="fuzz"
												/>
											{/if}
											<!-- Name label, measured against unobstructed bar width so it never clips or chops compound names -->
											{#if lbl}
												<text
													x={lbl.x}
													y={ROW_H / 2 + 3.5}
													direction={lbl.isAr ? 'rtl' : 'ltr'}
													class="bar-label"
												>
													{lbl.text}
												</text>
											{/if}
										</g>
									{/each}
								</g>
							</g>
						</g>
					{/if}
				{/each}

				<!-- Gutter mask and playhead -->
				<rect x="0" y="0" width={GUTTER} height={layout.height} class="gutter-mask" />
			<g clip-path="url(#gutter-clip)">
				<!-- The events layer's own header. The full events view is a page of its
				     own (/events), so the header is a plain link there and this chart keeps
				     the slim lane only: no second events view lives here. -->
				<a class="lane-head" href="/events" data-no-pan aria-label={t('chronicle.allEvents')}>
					<title>{t('chronicle.allEvents')}</title>
					<rect x="4" y={LANE_TOP + 4} width={GUTTER - 10} height="30" rx="2" class="lane-head-bg" />
					<text x={rtl ? GUTTER - 14 : 13} y={LANE_TOP + 23} class="lane-head-label" direction={rtl ? 'rtl' : 'ltr'}>{t('timeline.lane.event')}</text>
					<text x={rtl ? 16 : GUTTER - 18} y={LANE_TOP + 23} class="lane-head-count" text-anchor="end" direction={rtl ? 'rtl' : 'ltr'}>{laneEvents.length}</text>
				</a>
				{#each rowsInView as item (item.kind === 'group' ? 'lg-' + item.id : 'lr-' + item.roleId)}
						{#if item.kind === 'group'}
							<g transform="translate(0,{item.y})">
								<rect x={rtl ? GUTTER - 3 : 0} y="0" width="3" height={GROUP_H} fill={LAYER_COLOR[item.layer]} opacity="0.8" />
								<text x={rtl ? GUTTER - 14 : 14} y={GROUP_H / 2 + 4} class="group-label" direction={rtl ? 'rtl' : 'ltr'}>{item.label}</text>
							</g>
						{:else}
							{@const focusedRow = item.positions.some(isFocused)}
							{@const tiedRow = !focusedRow && (item.positions.some(isConnected) || (focusRoles?.has(item.roleId) ?? false))}
							<!-- The single label pass: after the gutter mask, with the row's
							     own stagger and focus/tied colours applied directly (they used
							     to be drawn twice — once under the mask, once above — and the
							     visible copy carried none of this). spec §14.3
							     Truncated with `gutterLabel()` so SVG text never clips mid-word;
							     full title reachable via native <title> tooltip. -->
							<text
								x={rtl ? GUTTER - 22 : 24}
								y={item.y + ROW_H / 2 + 4}
								direction={rtl ? 'rtl' : 'ltr'}
								class="row-label"
								class:enter={!enterDone}
								class:row-label-focus={focusedRow}
								class:row-label-tied={tiedRow}
								style:--enter-delay="{Math.min(420, item.y * 0.45)}ms"
							><title>{item.title}</title>{gutterLabel(item.title)}</text>
						{/if}
					{/each}
				</g>
				<line x1={GUTTER} x2={GUTTER} y1="0" y2={layout.height} class="gutter-edge" />

				{#if headInDomain}
					<g clip-path="url(#plot-clip-local)" transform="translate({GUTTER},0)">
						<line x1={x(app.t)} x2={x(app.t)} y1={PAD_T} y2={layout.height} class="playhead" />
					</g>
				{/if}

			</svg>

			{#if tipPos}
				{@const person = personById.get(tipPos.holder)}
				{@const role = roleById.get(tipPos.role)}
				<div class="tooltip" bind:this={tipEl}>
					<strong>{nameOf(person)}</strong>
					<span class="t-role">{nameOf(role)}</span>
					<span class="t-span mono">{describeInterval(tipPos.interval)}</span>
					<span class="t-meta">
						<!-- Basis, not the raw confidence letter. What kind of claim this is
						     matters more to a reader than an internal grading code. -->
						<BasisLine record={tipPos} />
						<span class="mono">{durationLabel(tipPos.years)}</span>
						{#if tipPos.datesInferred}
							<span class="warn-flag">{t('chronicle.datesEstimated')}</span>
						{/if}
					</span>
					{#if englishList(tipPos, 'notes').length}
						<span class="t-note">{englishList(tipPos, 'notes')[0]}</span>
					{/if}
				</div>
			{/if}

			{#if evTip}
				<div
					class="ev-tip"
					style:left="{Math.min(evTip.x + 12, Math.max(8, width - 240))}px"
					style:top="{evTip.y + 16}px"
				>
					<strong>{evTip.title}</strong>
					<span class="mono">{evTip.sub}</span>
				</div>
			{/if}

			{#if clusterPop}
				<!-- data-no-pan: the card scrolls its own rows, so its wheel must not zoom the chart. -->
				<div
					class="ev-pop"
					data-no-pan
					style:left="{clusterPop.x}px"
					style:top="{clusterPop.y}px"
					role="dialog"
					aria-label={t('chronicle.cluster.group')}
				>
					<div class="ev-pop-head">
						<span class="mono">{tf('chronicle.cluster.count', { n: clusterPop.members.length })}</span>
						<button onclick={() => zoomToCluster(clusterPop?.members ?? [])}>{t('view.zoomin')}</button>
						<button class="ev-pop-x" onclick={() => (clusterPop = null)} aria-label={t('ctl.close')}>×</button>
					</div>
					<ul>
						{#each clusterPop.members as m (m.id)}
							<li>
								<button
									class="ev-pop-row"
									onclick={() => {
										app.select(m.id);
										clusterPop = null;
									}}
								>
									<span class="ev-pop-d mono">{formatDate(m.interval.startEarliest, 'day')}</span>
									<span class="ev-pop-t">{eventTitle(m)}</span>
									<i class="ev-pop-b" style:--c={BASIS_COLOR[m.basis as Basis]} aria-hidden="true"></i>
								</button>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		</div>
	</div>

	<details class="a11y" ontoggle={onA11yToggle}>
		<summary>{t('chronicle.table')}</summary>
		<p class="a11y-note">{t('chronicle.table.files')}</p>
		<p class="a11y-files">
			<a href="/positions.csv" download>{t('chronicle.table.positions')}</a>
			<span aria-hidden="true"> · </span>
			<a href="/dataset.json" download>{t('chronicle.table.dataset')}</a>
		</p>
		{#if a11yOpen}
		<table>
			<caption>{t('chronicle.table.caption')}</caption>
			<thead>
				<tr><th>{t('tbl.post')}</th><th>{t('tbl.holder')}</th><th>{t('tbl.span')}</th><th>{t('tbl.duration')}</th><th>{t('tbl.evidence')}</th><th>{t('tbl.origins')}</th></tr>
			</thead>
			<tbody>
				{#each layout.items.filter((i) => i.kind === 'row') as row (row.roleId)}
					{#each visiblePositions(row as Row, app.basisFloor) as pos (pos.id)}
						<tr>
							<td>{(row as Row).title}</td>
							<td>{nameOf(personById.get(pos.holder))}</td>
							<td>{describeInterval(pos.interval)}</td>
							<td>{durationLabel(pos.years)}</td>
							<td>{pos.confidence}</td>
							<td>{pos.origins ?? pos.independence ?? '?'}</td>
						</tr>
					{/each}
				{/each}
			</tbody>
		</table>
		<table>
			<caption>{t('timeline.lane.event')}</caption>
			<thead>
				<tr><th>{t('tbl.date')}</th><th>{t('tbl.event')}</th><th>{t('tbl.category')}</th><th>{t('tbl.rupture')}</th><th>{t('tbl.evidence')}</th><th>{t('tbl.origins')}</th></tr>
			</thead>
			<tbody>
				{#each eventsSorted.filter(eventPasses) as e (e.id)}
					<tr>
						<td>{formatDate(e.interval.startEarliest, 'day')}</td>
						<td>{eventTitle(e)}</td>
						<td>{eventCategoryLabel(e.category)}</td>
						<td>{e.rupture ? t('record.yes') : t('record.no')}</td>
						<td>{e.confidence}</td>
						<td>{e.origins ?? e.independence ?? '?'}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		{/if}
	</details>
</div>

<style>
	.chronicle {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
	}

	.toolbar {
		display: flex;
		align-items: center;
		gap: var(--s-6);
		padding: var(--s-4) var(--s-6);
		border-bottom: 1px solid var(--border-subtle);
		flex-wrap: wrap;
	}
	.era-swatch {
		width: 6px;
		height: 6px;
		border-radius: 2px;
		flex-shrink: 0;
	}
	.era-jump {
		display: flex;
		gap: var(--s-2);
		margin-inline-start: auto;
		flex-wrap: wrap;
	}
	@media (max-width: 600px) {
		.era-jump {
			flex-wrap: nowrap;
			overflow-x: auto;
			scrollbar-width: none;
			-ms-overflow-style: none;
			padding-bottom: 2px;
		}
		.era-jump::-webkit-scrollbar {
			display: none;
		}
	}
	/* Era-jump buttons are <Button> components now; their appearance lives in the
	   primitive, which is the point of having one. */

	.plot-scroll {
		flex: 1;
		min-height: 0;
		overflow: auto;
		/*
		   The timeline is several screens tall and its scrollbar is the way down for
		   anyone who cannot use the wheel here. The global thin, faint bar disappears
		   against this chart, so this container draws its own at full width.
		*/
		scrollbar-width: auto;
		scrollbar-color: var(--text-faint) transparent;
		scrollbar-gutter: stable;
	}
	.plot {
		position: relative;
		cursor: grab;
		/*
		   `pan-y`, not `none`.

		   The browser keeps vertical scrolling, which this chart needs because it is
		   far taller than the window; everything else — horizontal drag and pinch — is
		   ours. `touch-action: none` would claim the vertical axis too and trap a phone
		   reader inside the plot with no way to reach the rows below it.
		*/
		touch-action: pan-y;
	}
	.plot.moving {
		cursor: grabbing;
	}
	svg {
		display: block;
	}
	.axis-sticky {
		position: sticky;
		top: 0;
		z-index: 6;
		background: var(--surface-base);
	}
	.axis-sticky-bg {
		fill: var(--surface-base);
	}
	.axis-sticky-rule {
		stroke: var(--border-subtle);
		stroke-width: 1;
	}

	.group-bg {
		fill: var(--surface-panel);
	}
	.group-label {
		font-size: 11px;
		font-weight: 500;
		fill: var(--text-primary);
		letter-spacing: 0.02em;
	}
	:global([dir='rtl']) .group-label,
	:global([dir='rtl']) .lane-head-label {
		letter-spacing: 0;
	}
	.row-bg {
		fill: transparent;
	}
	.row:hover .row-bg,
	.row-focus .row-bg {
		fill: color-mix(in srgb, var(--text-primary) 3.5%, transparent);
	}
	/* A row containing a connected tenure stays legible while the rest of the chart
	   recedes, so the reader can read the office as well as see the bar. */
	/* Labels are drawn once, after the gutter mask, so focus/tied styling is
	   applied via a class of their own rather than a .row ancestor. */
	.row-label {
		font-size: 11px;
		fill: var(--text-secondary);
	}
	/* Only the rows drawn on arrival assemble in sequence. A row that a scroll
	   brings into the window is already where it belongs. */
	.row-label.enter {
		animation: row-enter var(--dur-slow) var(--ease-out) both;
		animation-delay: var(--enter-delay, 0ms);
	}
	.row-label-tied {
		fill: var(--text-secondary);
	}
	.row-label-focus {
		fill: var(--text-primary);
	}

	.grid {
		stroke: var(--border-subtle);
		stroke-width: 1;
		pointer-events: none;
	}
	.tick-label {
		font-family: var(--font-mono);
		font-size: 9.5px;
		fill: var(--text-faint);
	}
	.tick-label.major {
		fill: var(--text-secondary);
	}
	.axis-scrub {
		fill: transparent;
		cursor: ew-resize;
	}
	.axis-head {
		pointer-events: none;
	}
	.axis-grip {
		fill: var(--text-primary);
		opacity: 0.85;
	}
	.axis-tag-bg {
		fill: var(--surface-overlay);
		stroke: var(--border-strong);
		stroke-width: 1;
	}
	.axis-tag {
		font-family: var(--font-mono);
		font-size: 9.5px;
		fill: var(--text-primary);
	}
	.era-label {
		font-family: var(--font-mono);
		font-size: 9px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	/* One quiet line per rupture through the rows. The lane diamond is the
	   rupture's only marker; the line just carries the date down the chart. */
	.rupture-line {
		stroke: var(--rupture);
		stroke-width: 1;
		opacity: var(--dim);
		pointer-events: none;
	}

	/* Events lane. Marks reuse the basis language (opacity) and rupture red;
	   category never gets a hue. Connectors stay in the lane: solid accent
	   forward to consequences, dashed faint back to causes. */
	.lane-head {
		cursor: pointer;
	}
	.lane-head:focus-visible {
		outline: none;
	}
	.lane-head-bg {
		fill: color-mix(in oklch, var(--accent) 9%, var(--surface-raised));
		stroke: var(--accent-border);
		stroke-width: 1;
		transition:
			fill var(--dur-fast) var(--ease-out),
			stroke var(--dur-fast) var(--ease-out);
	}
	.lane-head:hover .lane-head-bg,
	.lane-head:focus-visible .lane-head-bg {
		fill: color-mix(in oklch, var(--accent) 16%, var(--surface-raised));
		stroke: var(--accent);
	}
	.lane-head:focus-visible .lane-head-bg {
		stroke: var(--accent);
		stroke-width: 2;
	}
	.lane-head-label {
		font-size: 10px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		fill: var(--accent);
	}
	.lane-head-count {
		font-family: var(--font-mono);
		font-size: 9.5px;
		fill: var(--text-faint);
	}
	.ev-mark {
		/* Picking is owned by the lane background (lanePick), so a wide bar can
		   never swallow a click meant for a point beside it. */
		pointer-events: none;
		transition: opacity var(--dur-fast) var(--ease-out);
	}
	.ev-mark.dim {
		opacity: 0.3;
	}
	.ev-mark:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.ev-lane-bg {
		/* A quiet accent wash marks the events band as its own layer. */
		fill: color-mix(in oklch, var(--accent) 4%, transparent);
		cursor: pointer;
	}
	.ev-diamond {
		fill: var(--rupture);
	}
	.ev-diamond.sel {
		stroke: var(--accent);
		stroke-width: 2;
	}
	.ev-dot {
		fill: var(--text-secondary);
	}
	.ev-dot.sel {
		fill: var(--accent);
	}
	.ev-pill {
		fill: var(--text-secondary);
	}
	.ev-pill.sel {
		fill: var(--accent);
	}
	.ev-contested {
		fill: none;
		stroke: var(--text-faint);
		stroke-width: 1;
		stroke-dasharray: 2 2;
	}
	.ev-selring {
		fill: none;
		stroke: var(--accent);
		stroke-width: 1.6;
	}
	/* Cluster badge: an aggregate is a different thing from an event, so it
	   reads as a counted chip rather than a mark. */
	.ev-cluster {
		fill: var(--surface-overlay);
		stroke: var(--border-strong);
		stroke-width: 1;
	}
	.ev-cluster.sel {
		stroke: var(--accent);
		stroke-width: 1.6;
	}
	.ev-cluster-count {
		font-family: var(--font-mono);
		font-size: 9.5px;
		font-weight: 600;
		fill: var(--text-primary);
		text-anchor: middle;
	}
	/* Long-duration track: thinner than a mark and clearly off the point row. */
	.ev-spanbar {
		fill: var(--text-secondary);
	}
	.ev-spanbar.sel {
		fill: var(--accent);
		stroke: var(--accent);
		stroke-width: 2;
	}
	.ev-label {
		font-family: var(--font-mono);
		font-size: 10px;
		fill: var(--text-secondary);
	}
	.ev-link-conseq {
		fill: none;
		stroke: var(--accent);
		stroke-width: 1.6;
	}
	.ev-link-cause {
		fill: none;
		stroke: var(--text-faint);
		stroke-width: 1.4;
		stroke-dasharray: 4 3;
	}

	/* Lane hover preview and the cluster's list. Same surface language as the
	   tenure tooltip; the cluster popover is interactive, the preview is not. */
	.ev-tip {
		position: absolute;
		z-index: 21;
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: 232px;
		padding: 7px 9px;
		background: var(--surface-panel);
		border: 1px solid var(--border-default);
		border-radius: var(--r-md);
		box-shadow: var(--elev-3);
		pointer-events: none;
		font-size: var(--t-sm);
	}
	.ev-tip strong {
		font-weight: 500;
	}
	.ev-tip .mono {
		font-size: var(--t-2xs);
		color: var(--text-faint);
	}
	.ev-pop {
		position: absolute;
		z-index: 30;
		width: 340px;
		max-height: min(60vh, 480px);
		overflow-y: auto;
		background: var(--surface-panel);
		border: 1px solid var(--border-strong);
		border-radius: var(--r-md);
		box-shadow: var(--elev-3);
		padding: var(--s-3);
	}
	.ev-pop-head {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: 0 var(--s-1) var(--s-2);
		border-bottom: 1px solid var(--border-subtle);
		font-size: var(--t-2xs);
		color: var(--text-faint);
	}
	.ev-pop-head button {
		margin-inline-start: auto;
		font-size: var(--t-2xs);
		color: var(--accent);
		border: 1px solid var(--accent-border);
		border-radius: var(--r-sm);
		padding: 2px 8px;
	}
	.ev-pop-head .ev-pop-x {
		margin-inline-start: 0;
		color: var(--text-faint);
		border-color: transparent;
		font-size: var(--t-lg);
		line-height: 1;
		padding: 0 6px;
	}
	.ev-pop ul {
		list-style: none;
		margin: var(--s-2) 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.ev-pop-row {
		display: grid;
		grid-template-columns: 9ch 1fr auto;
		align-items: baseline;
		gap: var(--s-2);
		width: 100%;
		text-align: start;
		padding: var(--s-1) var(--s-2);
		border-radius: var(--r-sm);
	}
	.ev-pop-row:hover {
		background: var(--surface-hover);
	}
	.ev-pop-d {
		font-size: var(--t-2xs);
		color: var(--text-faint);
		white-space: nowrap;
	}
	.ev-pop-t {
		font-size: var(--t-sm);
		color: var(--text-secondary);
		line-height: var(--lh-snug);
	}
	.ev-pop-row:hover .ev-pop-t {
		color: var(--text-primary);
	}
	.ev-pop-b {
		width: 6px;
		height: 6px;
		border-radius: 2px;
		background: var(--c, var(--text-muted));
		align-self: center;
	}

	.playhead {
		stroke: var(--text-primary);
		stroke-width: 1.3;
		opacity: 0.85;
		pointer-events: none;
	}

	/* Rows fade up in sequence on mount. The view is keyed on the route, so this
	   plays once on arrival and never re-runs while filtering — a chart that
	   re-animates every time you move a control is unusable. */
	.row.enter {
		animation: row-enter var(--dur-slow) var(--ease-out) both;
		animation-delay: var(--enter-delay, 0ms);
	}
	/* Opacity only. These groups position themselves with a `transform` ATTRIBUTE,
	   and a CSS transform overrides it — animating translate here would collapse
	   every row to the top of the chart. */
	@keyframes row-enter {
		from {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.row.enter,
		.row-label.enter {
			animation: none;
		}
	}

	.bar {
		cursor: pointer;
		transition: opacity var(--dur-fast) var(--ease-out);
	}
	/*
	   One class on the plot root says something is focused; this rule dims the
	   rest. Only the focused and tied bars carry a class of their own, so a
	   hover changes one attribute on the root plus a handful on the few bars
	   that changed state, never a class on every bar in the chart.
	*/
	.focusing .bar:not(.focus):not(.tied) {
		opacity: 0.24;
	}
	/* Under an event focus: rows the event does not involve step back. */
	.bar.evdim {
		opacity: var(--dim);
	}
	.bar.focus {
		opacity: 1;
	}
	/*
	   The third state: someone the selected person is documented as connected to.

	   It has to read as clearly between focused and dimmed, and it must not be
	   mistakable for the selection itself — so it keeps its own layer colour and full
	   opacity but is marked rather than highlighted. The dotted underline is the mark;
	   it sits below the bar so it never obscures the tenure or its hatched, uncertain
	   ends, which are the data.
	*/
	.bar.tied {
		opacity: 0.92;
	}
	.tie-mark {
		stroke: var(--text-primary);
		stroke-width: 1.2;
		stroke-dasharray: 1.5 2;
		opacity: 0.75;
	}
	.bar .fuzz {
		pointer-events: none;
	}
	.bar .acting {
		opacity: 0.5;
		pointer-events: none;
	}
	.bar-core {
		fill: color-mix(in oklch, currentColor 12%, var(--surface-panel));
		transition: fill var(--dur-fast) var(--ease-out), stroke-opacity var(--dur-fast) var(--ease-out);
	}
	.bar-core.c-A {
		fill: color-mix(in oklch, currentColor 17%, var(--surface-panel));
	}
	.bar-core.c-B {
		fill: color-mix(in oklch, currentColor 11%, var(--surface-panel));
	}
	.bar-core.c-C {
		fill: color-mix(in oklch, currentColor 6%, var(--surface-panel));
	}
	.bar:hover .bar-core,
	.bar.focus .bar-core {
		fill: color-mix(in oklch, currentColor 28%, var(--surface-overlay));
		stroke-opacity: 1;
	}
	/* Eclipse & Daylight: pure hardcore monochrome ground — zero yellow/brown tint
	   mud inside bars or era washes; layer hues stay strictly on crisp hairline strokes. */
	:global([data-palette='eclipse']) .era-band-bg,
	:global([data-palette='daylight']) .era-band-bg {
		opacity: 0;
	}
	:global([data-palette='eclipse']) .bar-core.c-A,
	:global([data-palette='daylight']) .bar-core.c-A {
		fill: var(--surface-overlay);
	}
	:global([data-palette='eclipse']) .bar-core.c-B,
	:global([data-palette='daylight']) .bar-core.c-B {
		fill: var(--surface-panel);
	}
	:global([data-palette='eclipse']) .bar-core.c-C,
	:global([data-palette='daylight']) .bar-core.c-C {
		fill: var(--surface-raised);
	}
	:global([data-palette='eclipse']) .bar:hover .bar-core,
	:global([data-palette='eclipse']) .bar.focus .bar-core,
	:global([data-palette='daylight']) .bar:hover .bar-core,
	:global([data-palette='daylight']) .bar.focus .bar-core {
		fill: color-mix(in oklch, currentColor 18%, var(--surface-overlay));
		stroke-opacity: 1;
	}
	:global([data-palette='paper']) .bar-core.c-A {
		fill: color-mix(in oklch, currentColor 24%, var(--surface-panel));
	}
	:global([data-palette='paper']) .bar-core.c-B {
		fill: color-mix(in oklch, currentColor 17%, var(--surface-panel));
	}
	:global([data-palette='paper']) .bar-core.c-C {
		fill: color-mix(in oklch, currentColor 11%, var(--surface-panel));
	}
	.bar-label {
		font-family: var(--font-sans);
		font-size: 10px;
		fill: var(--text-primary);
		font-weight: 500;
		pointer-events: none;
	}
	.focusing .bar:not(.focus):not(.tied) .bar-label {
		fill: var(--text-muted);
	}

	.gutter-mask {
		fill: var(--surface-base);
	}
	.gutter-edge {
		stroke: var(--border-subtle);
		stroke-width: 1;
	}

	.tooltip {
		position: absolute;
		z-index: 20;
		display: flex;
		flex-direction: column;
		gap: 3px;
		width: 288px;
		padding: 9px 11px;
		background: var(--surface-panel);
		border: 1px solid var(--border-default);
		border-radius: var(--r-md);
		box-shadow: var(--elev-3);
		pointer-events: none;
		font-size: var(--t-sm);
	}
	.tooltip strong {
		font-weight: 500;
		font-size: var(--t-base);
	}
	.t-role {
		color: var(--text-secondary);
		font-size: var(--t-sm);
	}
	.t-span {
		font-size: var(--t-xs);
		color: var(--accent);
	}
	.t-meta {
		display: flex;
		align-items: center;
		gap: 7px;
		font-size: var(--t-xs);
		color: var(--text-faint);
		margin-top: 2px;
	}
	.t-note {
		margin-top: 4px;
		padding-top: 5px;
		border-top: 1px solid var(--border-subtle);
		font-size: var(--t-sm);
		color: var(--text-secondary);
		line-height: 1.45;
	}

	.a11y {
		border-top: 1px solid var(--border-subtle);
		padding: 10px 18px;
		font-size: var(--t-sm);
		color: var(--text-secondary);
	}
	.a11y summary {
		cursor: pointer;
		font-size: var(--t-sm);
	}
	.a11y-note {
		margin: var(--s-2) 0 0;
		color: var(--text-faint);
		font-size: var(--t-xs);
	}
	.a11y-files {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1);
		margin: var(--s-1) 0 0;
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
	}
	.a11y-files a {
		color: var(--accent);
	}
	.a11y table {
		width: 100%;
		border-collapse: collapse;
		margin-top: 10px;
		font-size: var(--t-sm);
	}
	.a11y caption {
		text-align: start;
		color: var(--text-faint);
		font-size: var(--t-xs);
		padding-bottom: 6px;
	}
	.a11y th,
	.a11y td {
		text-align: start;
		padding: 3px 10px 3px 0;
		border-bottom: 1px solid var(--border-subtle);
	}
	.a11y th {
		color: var(--text-faint);
		font-weight: 400;
		font-size: var(--t-xs);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
</style>
