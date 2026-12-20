/**
 * UI-consistency assertions (spec §14).
 *
 * What this covers and what it does not: the browser tests (smoke) see rendered
 * pages; this suite pins, at the source level, the things that make a page render
 * wrong in a way no screenshot catches — the Network legend claiming a basis that
 * does not exist, two distinct bases sharing one visual encoding, or a basis
 * label missing from one of the three languages. Rendering the legend from the
 * model (BASIS_ORDER/DASH/BASIS_COLOR) makes drift structurally impossible; these
 * assertions make removing that guarantee a failure.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASIS_ORDER, BASIS_COLOR, BASIS_OPACITY, DASH, LAYERS, REL_KIND } from '../src/lib/model.ts';
import { translate } from '../src/lib/i18n.ts';
import { studyShareMessage } from '../src/lib/share.ts';
import { CLUSTER_PX, clusterWidth, clusterX, markX, pickLane } from '../src/lib/chronicle/lane.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const NETWORK = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'NetworkView.svelte'), 'utf8');

let failures = 0;
let checks = 0;

function ok(name: string, condition: boolean, detail = '') {
	checks++;
	if (condition) console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
	}
}

console.log('\n  ── §14.1: the basis legend and its encodings ──\n');

ok(
	'basis order runs documented → unsubstantiated',
	JSON.stringify(BASIS_ORDER) === JSON.stringify(['documented', 'reported', 'inferred', 'unsubstantiated']),
	BASIS_ORDER.join(', ')
);
ok('every basis has a dash', BASIS_ORDER.every((b) => typeof DASH[b] === 'string'));
ok('the dashes are pairwise distinct', new Set(BASIS_ORDER.map((b) => DASH[b])).size === 4);
ok(
	'unsubstantiated reads as the weakest claim (longest dash)',
	(DASH.unsubstantiated.match(/\d+/g) ?? []).reduce((a, b) => a + Number(b), 0) >
		(DASH.inferred.match(/\d+/g) ?? []).reduce((a, b) => a + Number(b), 0)
);
ok(
	'every basis has a token colour and an opacity',
	BASIS_ORDER.every((b) => BASIS_COLOR[b]?.startsWith('var(--basis-') && typeof BASIS_OPACITY[b] === 'number')
);

// The legend is rendered from the model, not hand-typed beside it.
ok('the legend iterates the model order', NETWORK.includes('{#each BASIS_ORDER as b'));
ok('the legend labels come from the dictionary', NETWORK.includes("t('basis.' + b)"));
ok('the invented "Corroborated" label is gone', !NETWORK.includes('Corroborated'));
ok('the swapped "Reported only" label is gone', !NETWORK.includes('Reported only'));
ok('the reported+alleged colour collapse is gone', !NETWORK.includes('.edge.reported,') && !NETWORK.includes('.edge.alleged {'));
ok(
	'every basis name appears as a legend label key in the component',
	BASIS_ORDER.every((b) => NETWORK.includes(`basis.${b}`) || NETWORK.includes(`'basis.' + b`))
);

console.log('\n  ── §14.2: the basis labels exist and stay distinct in every locale ──\n');

for (const loc of ['en', 'fr', 'ar'] as const) {
	const labels = BASIS_ORDER.map((b) => translate(loc, `basis.${b}`));
	ok(`basis labels exist in ${loc}`, labels.every((l) => l && !l.startsWith('basis.')), labels.join(' / '));
	ok(`basis labels are distinct in ${loc}`, new Set(labels).size === 4, labels.join(' / '));
}

console.log('\n  ── §14.3: the network view — containment, tie families, the layer matrix ──\n');

const SCENE_TS = readFileSync(join(HERE, '..', 'src', 'lib', 'network', 'scene.ts'), 'utf8');
const ROUTE_TS = readFileSync(join(HERE, '..', 'src', 'lib', 'network', 'route.ts'), 'utf8');
const MATRIX = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'network', 'NetworkMatrix.svelte'), 'utf8');

// Holding office is containment: a seat inside its institution, never a line.
ok('holding office is drawn as a seat, not synthesised as an edge', SCENE_TS.includes("kind: chamber ? 'chamber' : 'office'") && !NETWORK.includes("'pos-'"));
ok('a chamber is one box counted by group, from the shared civic rule', SCENE_TS.includes('seatedAt(term, t, floor)') && SCENE_TS.includes('seatGroups(term'));
ok('the hemicycle seats members by the same rule', readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'ParliamentView.svelte'), 'utf8').includes('seatedAt(term, app.t, app.basisFloor)'));
ok('ties route through gutters with interval-coloured tracks', ROUTE_TS.includes('Interval colouring per gutter') && ROUTE_TS.includes('scene.gutters[g]'));
ok('the card anchors to the midpoint of the line on screen', NETWORK.includes('tiePaths.get(pinned.id)?.mid') && NETWORK.includes('dots ? dots.paths : routes'));
// The dot view: the same scene as a node-link diagram, posts drawn as spokes.
const DOTS_TS = readFileSync(join(HERE, '..', 'src', 'lib', 'network', 'dots.ts'), 'utf8');
ok('the dot view is built from the scene, once per scene', DOTS_TS.includes('export function buildDots(scene: Scene') && DOTS_TS.includes('new WeakMap<Scene'));
ok('the dot view is a third reading in the switch and the URL', NETWORK.includes("const VIEWS: View[] = ['map', 'dots', 'matrix']") && NETWORK.includes("t('network.view.dots')"));
ok('the dot view draws posts as spokes and a chamber as a ring of seat colours', NETWORK.includes('dots.spokes') && NETWORK.includes('donutArcs('));
ok('the legend is the reader\'s to open: no width-driven open attribute', NETWORK.includes('open={legendOpen} ontoggle={onLegendToggle}') && !NETWORK.includes('open={!compact.current'));
ok('lanes stretch on a wide screen, in steps', NETWORK.includes('Math.floor(w * 8) / 8') && SCENE_TS.includes('export function laneWidth(layer: Layer, widen = 1)'));

// The lens: tie families, honest about what they hold back.
ok('tie families are URL-addressable and read the older ?mode= links', NETWORK.includes("params.get('ties')") && NETWORK.includes("familiesFromMode(params.get('mode'))") && NETWORK.includes('syncFamiliesUrl'));
ok('a switched-off family is counted, never dropped silently', NETWORK.includes('scene.stats.notShown') && NETWORK.includes('network.stat.notshown') && NETWORK.includes('familyCount'));

// Focus: staged colour, distance by opacity, direction on the focused ties.
ok('edge colour is staged by focus scope', NETWORK.includes('function edgeColor'));
ok('focus dims by opacity, never by recolouring the rest', NETWORK.includes('function dimmed') && NETWORK.includes('.seat.dim {') && NETWORK.includes('opacity: var(--dim)'));
ok('focused ties are drawn over the boxes with direction', NETWORK.includes('class="layer over"') && NETWORK.includes('marker-end'));
ok('the focused legend section is declared', NETWORK.includes('network.legend.focused'));
ok('legend swatches render from the relationship constants', NETWORK.includes('LEGEND_REL_TYPES') && NETWORK.includes('REL_TYPE_COLOR[rt]'));
ok(
	'every legend swatch type is a real relationship kind',
	(['appointment', 'family', 'business', 'prosecution', 'reported-influence', 'party'] as const).every((t) => t in REL_KIND)
);

// Performance: one transform per frame, text hidden by level of detail.
ok('all world text shares the camera transform in one layer', NETWORK.includes('class="world"') && NETWORK.includes('translate({cam.x}px, {cam.y}px) scale({cam.k})'));
ok('text is hidden by level of detail, not placed per frame', NETWORK.includes('class="canvas lod-{lod}"') && !NETWORK.includes('placeLabels'));
ok('hover is delegated: one listener for every seat', NETWORK.includes('onpointerover={onWorldOver}'));
ok('the table renders only while open, and always in the prerendered page', NETWORK.includes('bind:open={tableOpen}') && NETWORK.includes('{#if tableOpen || !browser}'));
ok('the off-map notice reads its sentence from the chamber rule', NETWORK.includes('chamberStanding(id, app.t, app.basisFloor)'));
ok('a chamber known only by its party split counts its seats as held, and its box names what the count leaves out', NETWORK.includes('const held = c.split ?') && NETWORK.includes('chamberAria(u.id, u.layer, u.chamber)') && NETWORK.includes('chamberAria(c.id, c.layer, c.chamber)'));

// The matrix is a real table and uses one sequential hue.
ok('the layer matrix is an HTML table', MATRIX.includes('<table class="grid"') && MATRIX.includes('scope="row"') && MATRIX.includes('scope="col"'));
ok('the matrix ramp is one hue, stepped in lightness', ['--seq-1', '--seq-5', '--seq-ink-5'].every((k) => readFileSync(join(HERE, '..', 'src', 'lib', 'design', 'tokens.css'), 'utf8').includes(k + ':')));

// The dismissal machine: click-away pops exactly one level of the stack.
ok('background click-away exists', NETWORK.includes('function onCanvasBgClick'));
ok(
	'click-away pops one level: card first, then selection (and compare)',
	NETWORK.includes('if (pinnedId) pinnedId = null;') && NETWORK.includes('else if (app.selected) {') && NETWORK.includes('compareId = null;')
);
ok('a click on a seat, box, line, card or lane is never a dismissal', NETWORK.includes("t.closest('.node, .hit, .box, .vlane, .edgecard, .viewnav, .legend, .minimap, .offmap, .dlabel, .spoke, .donut, .ghead')"));
ok('long-press is the touch hover tier', NETWORK.includes('startPress') && NETWORK.includes('500'));
ok('a long-press suppresses the click that follows it', NETWORK.includes('if (pressed)'));

// The accessible equivalent keeps pace: the focused ego-network is a table too.
ok('the focus table exists (the highlight, for screen readers)', NETWORK.includes('network.table.focus'));
ok('the table caption carries the families', NETWORK.includes('network.table.caption'));
ok('who sits where is a table too', NETWORK.includes('network.table.seats'));

// v0.0.2 records are first-class UI: a card, a route, and a search that opens it.
const RECORD_PANEL = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'RecordPanel.svelte'), 'utf8');
const ENTITY_PANEL = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'EntityPanel.svelte'), 'utf8');
const INSPECTOR = readFileSync(join(HERE, '..', 'src', 'lib', 'shell', 'Inspector.svelte'), 'utf8');
const SEARCH = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'SearchPalette.svelte'), 'utf8');
const MODEL = readFileSync(join(HERE, '..', 'src', 'lib', 'model.ts'), 'utf8');
ok('the record card exists and carries its basis line', RECORD_PANEL.includes('BasisLine') && RECORD_PANEL.includes('CommunityActions'));
ok(
	'the entity panel shows kind and strength as separate chips',
	ENTITY_PANEL.includes('<BasisLine') &&
		ENTITY_PANEL.includes('confidenceLabel(')
);
ok('every record kind has a lookup map', ['companyById', 'contractById', 'licenceById', 'declarationById', 'educationById', 'eventById'].every((m) => MODEL.includes(m)));
ok('the Inspector routes records away from the entity panel', INSPECTOR.includes('RecordPanel') && INSPECTOR.includes('personById.has(panelSel)'));
ok(
	'the record panel scrolls inside the docked Inspector and yields to the single-scroll phone sheet',
	/\.rpanel \{[^}]*overflow-y: auto;/.test(RECORD_PANEL) &&
		/\.inner :global\(\.rpanel\) \{[^}]*overflow: visible;/.test(INSPECTOR)
);
ok(
	'the docked Inspector has a keyboard- and pointer-resizable edge handle',
	INSPECTOR.includes('class="resize-edge"') &&
		INSPECTOR.includes('role="separator"') &&
		INSPECTOR.includes('ondblclick={resetWidth}')
);
ok('search opens record cards instead of redirecting to a party', SEARCH.includes("app.selected = r.id") && !SEARCH.includes('no card yet'));
ok('the record card renders entity references as buttons', RECORD_PANEL.includes('class="ref"'));

// Polishing pass: the inspector keeps the card mounted through its exit and the
// docked panel animates width, so the chart gives way smoothly rather than
// snapping; long record values wrap instead of running out of the panel.
ok(
	'the inspector renders the last selection through its close transition',
	INSPECTOR.includes('let panelId') && INSPECTOR.includes('class:closing') && INSPECTOR.includes('panelSel') && INSPECTOR.includes('untrack')
);
ok(
	'the docked inspector animates width, with an exit transition',
	INSPECTOR.includes('dock-in-width') &&
		/\.inspector\.closing\s*\{[^}]*width:\s*0/.test(INSPECTOR) &&
		/\.inspector\s+\.inner\s*\{[^}]*width:\s*var\(--inspector-w\)/.test(INSPECTOR)
);
ok(
	'record rows let long values wrap instead of overflowing the panel',
	/\.kv b,\s*\.kv \.refs\s*\{[^}]*min-width:\s*0/.test(RECORD_PANEL) &&
		/\.ref\s*\{[^}]*max-width:\s*100%/.test(RECORD_PANEL)
);

/*
 * The sheet pass: every phone bottom sheet drags through one shared action
 * (src/lib/ui/sheet-drag.ts), the entity card is the sheet's only scroller, and
 * the z-scale keeps the dock above the companion sheet so a dismissal tucks the
 * card under the chrome. The smoke suite measures the geometry at 390x844;
 * these pin the source contracts a refactor could drop while every rendered
 * desktop check still passed.
 */
const SHEET_DRAG = readFileSync(join(HERE, '..', 'src', 'lib', 'ui', 'sheet-drag.ts'), 'utf8');
const APP_CSS = readFileSync(join(HERE, '..', 'src', 'app.css'), 'utf8');
const TOKENS_CSS = readFileSync(join(HERE, '..', 'src', 'lib', 'design', 'tokens.css'), 'utf8');
const POPOVER = readFileSync(join(HERE, '..', 'src', 'lib', 'ui', 'Popover.svelte'), 'utf8');
const WORLD_TOTALS = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'WorldTotals.svelte'), 'utf8');
const FLOW_CARD = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'FlowCard.svelte'), 'utf8');
const APP_HTML = readFileSync(join(HERE, '..', 'src', 'app.html'), 'utf8');

ok(
	'every phone sheet shares the one drag action',
	[INSPECTOR, POPOVER, WORLD_TOTALS, FLOW_CARD, NETWORK].every((f) => f.includes('sheet-drag')) &&
		SHEET_DRAG.includes('export function sheetDrag'),
	'Inspector, Popover, WorldTotals, FlowCard, NetworkView'
);
ok(
	'the global sheet skin stays in app.css',
	APP_CSS.includes('.sheet-handle') &&
		APP_CSS.includes('.sheet-grip') &&
		APP_CSS.includes('.sheet-scroll') &&
		APP_CSS.includes('.sheet-dragging')
);
ok(
	'the z-scale keeps the dock above the companion sheet',
	Number(TOKENS_CSS.match(/--z-sheet:\s*(\d+)/)?.[1]) <
		Number(TOKENS_CSS.match(/--z-dock:\s*(\d+)/)?.[1]),
	`--z-sheet=${TOKENS_CSS.match(/--z-sheet:\s*(\d+)/)?.[1]} < --z-dock=${TOKENS_CSS.match(/--z-dock:\s*(\d+)/)?.[1]}`
);
ok(
	'the phone inspector is the clip box with one scrolling inner',
	INSPECTOR.includes('class="inner sheet-scroll"') && /\.inspector\s*\{[^}]*overflow:\s*hidden;/.test(INSPECTOR)
);
ok(
	'the phone card body stops scrolling and its header sticks',
	/\.inner :global\(\.panel \.body\)\s*\{[^}]*overflow:\s*visible/.test(INSPECTOR) &&
		/\.inner :global\(\.panel header\)\s*\{[^}]*position:\s*sticky/.test(INSPECTOR)
);
ok(
	'the viewport opts into the safe area and the chrome token carries it',
	APP_HTML.includes('viewport-fit=cover') && /--chrome-h:\s*calc\([^;]*var\(--safe-t\)/.test(TOKENS_CSS)
);

// Deep links for cards that do not live on the map they were shared from.
const WORLD = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'WorldView.svelte'), 'utf8');
ok(
	'the network hands energy flows and agreements to the world ledger',
	NETWORK.includes("flow?.startsWith('energy:')") &&
		NETWORK.includes("params.get('agreement')") &&
		WORLD.includes("searchParams.get('flow')") &&
		WORLD.includes("searchParams.get('agreement')"),
	'NetworkView redirects, WorldView opens the card'
);

// Hierarchy + navigation overlays + smoothing.
const AXIS_TS = readFileSync(join(HERE, '..', 'src', 'lib', 'viz', 'axis.svelte.ts'), 'utf8');
ok(
	'the axis gesture yields to no-pan controls (scrub strip vs camera)',
	AXIS_TS.includes("closest?.('[data-no-pan]')")
);
const GROUPS_TS = readFileSync(join(HERE, '..', 'src', 'lib', 'viz', 'groups.ts'), 'utf8');
ok('lane subsections are ordered by the authored groupOrder, never alphabetical', GROUPS_TS.includes('ds.meta.groupOrder') && !GROUPS_TS.includes('localeCompare'));
ok('the minimap exists with a live viewport rect', NETWORK.includes('miniView') && NETWORK.includes('class="minimap"'));
ok('clear-focus is an explicit dismissal', NETWORK.includes('clear-focus') && NETWORK.includes("t('network.clear')"));
ok('wheel zoom is smoothed, with direct fallback', (() => {
	const G = readFileSync(join(HERE, '..', 'src', 'lib', 'viz', 'gestures.ts'), 'utf8');
	const C = readFileSync(join(HERE, '..', 'src', 'lib', 'viz', 'camera.svelte.ts'), 'utf8');
	return G.includes('zoomSmoothTo') && G.includes('else cam.zoomAt') && C.includes('zoomSmoothTo(');
})());
ok('one wheel notch zooms by a step, not an e-fold', (() => {
	const G = readFileSync(join(HERE, '..', 'src', 'lib', 'viz', 'gestures.ts'), 'utf8');
	return G.includes('Math.max(-0.2, Math.min(0.2, -px * 0.01))') && G.includes('e.deltaMode === 1');
})());

console.log('\n  ── §14.4: the chronicle events timeline ──\n');

// Geometry over the graph, not decoration: the lane iterates ds.events and the
// marks read the basis language. v2 reworked the interaction model, so these
// assertions pin the two tracks, the cluster overview and the single picker.
const CHRONICLE = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'Chronicle.svelte'), 'utf8');
// The event geometry the Chronicle's lane and the events page share.
const EVENTS_DIR = join(HERE, '..', 'src', 'lib', 'components', 'events');
const EVENTS_TIMELINE = readFileSync(join(EVENTS_DIR, 'EventsTimeline.svelte'), 'utf8');
const EVENTS_LIST = readFileSync(join(EVENTS_DIR, 'EventsList.svelte'), 'utf8');
const EVENTS_PAGE = readFileSync(join(EVENTS_DIR, 'EventsPage.svelte'), 'utf8');
const EVENTS_VIEW = readFileSync(join(EVENTS_DIR, 'view.svelte.ts'), 'utf8');
const FACE_SWITCH = readFileSync(join(EVENTS_DIR, 'FaceSwitch.svelte'), 'utf8');
const EVENTS_RINGS = readFileSync(join(EVENTS_DIR, 'EventsRings.svelte'), 'utf8');
const RINGS_GEOMETRY = readFileSync(join(EVENTS_DIR, 'rings.ts'), 'utf8');
const EVENT_GEOMETRY = readFileSync(join(HERE, '..', 'src', 'lib', 'chronicle', 'events.ts'), 'utf8');
// The lane's own markup, so the no-raw-colour assertion cannot trip on the
// tenure rows below it (era accents, layer colours) or the tooltip above.
const LANE = CHRONICLE.slice(
	CHRONICLE.indexOf('<!-- Events lane'),
	CHRONICLE.indexOf('<!-- Rows -->')
);
ok('the lane block exists as one contiguous group', LANE.length > 1000, `${LANE.length} chars`);
ok('the lane band is tall enough to read as a layer', CHRONICLE.includes('const LANE_H = 72'));
ok(
	'the lane iterates the dataset, nothing hardcoded',
	CHRONICLE.includes('[...ds.events]') && CHRONICLE.includes('{#each laneItems as it')
);
// A rupture has one marker, the lane diamond, plus one quiet line through the
// rows. The old axis dot and floating tag were a second and third marker.
ok(
	'a rupture is one diamond plus one quiet line, with no axis dot or tag',
	CHRONICLE.includes('class="rupture-line"') &&
		CHRONICLE.includes('class="ev-diamond"') &&
		!CHRONICLE.includes('rupture-dot') &&
		!CHRONICLE.includes('rupture-tag') &&
		/\.rupture-line\s*\{[^}]*opacity:\s*var\(--dim\)/.test(CHRONICLE)
);
ok('lane marks read BASIS_OPACITY, not a hand-picked alpha', LANE.includes('BASIS_OPACITY'));

// v2 #1: shape is decided by RENDERED width, not by "has an end" — every event
// has an end in this dataset, so the old test made every mark a pill.
ok(
	'shape follows rendered width, not the presence of an end',
	CHRONICLE.includes('const DOT_PX =') && CHRONICLE.includes('w >= DOT_PX') && !CHRONICLE.includes('isSpanEvent')
);
// v2 #2: clusters. Dense anchors collapse; ruptures and long spans are exempt.
ok(
	'dense anchors collapse into counted clusters',
	CHRONICLE.includes("from '$lib/chronicle/lane'") &&
		CHRONICLE.includes('CLUSTER_PX') &&
		CHRONICLE.includes("kind: 'cluster'") &&
		CHRONICLE.includes('laneItems') &&
		CHRONICLE.includes('ev-cluster-count')
);
{
	const pointMid = 54;
	const spanMid = 90;
	const plotW = 1321;
	const pickR = 24;
	const mark = { kind: 'mark' as const, x: 1080.3 };
	const cluster = { kind: 'cluster' as const, x: 1080.93, members: new Array(4).fill(null) };
	ok(
		'a click inside a cluster badge opens the cluster even when a mark anchor is closer',
		pickLane([mark, cluster], 1080, pointMid, plotW, pointMid, spanMid, pickR) === cluster,
		`badge centre ${clusterX(cluster.x, 4, plotW).toFixed(2)}, mark at ${mark.x}`
	);
	const edgeCluster = { kind: 'cluster' as const, x: 1307.1, members: new Array(202).fill(null) };
	const edgeMark = { kind: 'mark' as const, x: 1306.2 };
	ok(
		'an edge-clamped cluster badge is clickable at its drawn centre',
		pickLane([edgeMark, edgeCluster], 1295, pointMid, plotW, pointMid, spanMid, pickR) === edgeCluster &&
			clusterX(edgeCluster.x, 202, plotW) === 1295.5 &&
			clusterWidth(202) === 35,
		`raw ${edgeCluster.x}, drawn ${clusterX(edgeCluster.x, 202, plotW)}`
	);
	const span = { kind: 'span' as const, x0: 200, x1: 600 };
	const point = { kind: 'mark' as const, x: 300 };
	ok(
		'a point over a long span still selects the point',
		pickLane([span, point], 300, pointMid, plotW, pointMid, spanMid, pickR) === point,
		`point at ${markX(point.x, plotW)}`
	);
	ok(
		'empty lane space clears the selection',
		pickLane([span, point], 100, pointMid, plotW, pointMid, spanMid, pickR) === null
	);
	ok('clusters collapse within the shared pixel threshold', CLUSTER_PX === 14);
}
ok(
	'ruptures and long spans are outside the clustering rule',
	CHRONICLE.includes('if (e.rupture)') && CHRONICLE.includes('if (isLongSpan(e))')
);
// v2 #4: long spans get their own track, classified by intrinsic duration.
ok(
	'long spans sit on their own track by intrinsic duration',
	EVENT_GEOMETRY.includes('export function intrinsicYears') &&
		EVENT_GEOMETRY.includes('export function isLongSpan') &&
		/import \{[^}]*\bisLongSpan\b[^}]*\} from '\$lib\/chronicle\/events'/.test(CHRONICLE) &&
		CHRONICLE.includes('SPAN_MID') &&
		LANE.includes('ev-spanbar')
);
// v2: one owner for pointer picking. Marks cannot intercept a click.
ok(
	'marks cannot intercept pointer picking',
	/\.ev-mark\s*\{[^}]*pointer-events:\s*none/.test(CHRONICLE) &&
		CHRONICLE.includes('function lanePick') &&
		LANE.includes('onclick={onLaneClick}')
);
ok(
	'cluster opens a list and offers zoom-to-drill',
	CHRONICLE.includes('function openCluster') &&
		CHRONICLE.includes('function zoomToCluster') &&
		CHRONICLE.includes('ev-pop') &&
		CHRONICLE.includes("t('view.zoomin')")
);
ok('the lane respects the evidence dial via the shared predicate', CHRONICLE.includes('meetsBasis(e.basis') && CHRONICLE.includes('eventPasses('));
ok(
	'no raw colour literals in the lane code (semantic tokens only)',
	!/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(LANE) && !/rgba?\(/.test(LANE),
	'category never gets a hue'
);
ok(
	'tier predicate plus fits() gating present on labels',
	CHRONICLE.includes('function eventTiered') && CHRONICLE.includes('laneLabels') && CHRONICLE.includes('eventTiered(e)') && CHRONICLE.includes('fits(title')
);
ok('the two-row stagger survives', CHRONICLE.includes('laneLabels') && CHRONICLE.includes('.findIndex('));
ok(
	'connectors render inside the lane group only',
	LANE.includes('ev-link-cause') &&
		LANE.includes('ev-link-conseq') &&
		!CHRONICLE.slice(CHRONICLE.indexOf('<!-- Rows -->'), CHRONICLE.indexOf('<!-- Gutter mask')).includes('ev-link-'),
	'no path element crosses into the rows'
);
ok(
	'indicator strokes never swallow mark clicks',
	/\.grid\s*\{[^}]*pointer-events:\s*none/.test(CHRONICLE) &&
		/\.rupture-line\s*\{[^}]*pointer-events:\s*none/.test(CHRONICLE) &&
		/\.playhead\s*\{[^}]*pointer-events:\s*none/.test(CHRONICLE),
	'.grid / .rupture-line / .playhead'
);
ok(
	'keyboard Enter/Space selects exactly that event',
	LANE.includes("ke.key === 'Enter'") && LANE.includes('app.select(e.id)')
);
ok(
	'pointer picking is measured against the lane rect, never the clicked mark',
	CHRONICLE.includes('laneBg.getBoundingClientRect()') && CHRONICLE.includes('function lanePick')
);
// Cross-highlighting: an event and the posts it involves light together, from
// the shared link index, and the uninvolved bars step back to --dim.
ok(
	'event focus reads the shared link index, not its own matching',
	CHRONICLE.includes("from '$lib/chronicle/links'") && CHRONICLE.includes('buildEventLinks(')
);
ok(
	'focusing an event dims the bars it does not involve',
	CHRONICLE.includes('focusRoles') && CHRONICLE.includes('class:evdim') && /\.bar\.evdim\s*\{[^}]*opacity:\s*var\(--dim\)/.test(CHRONICLE)
);
ok(
	'marks are keyboard-reachable buttons with spoken labels',
	LANE.includes('class="ev-mark"') && LANE.includes('role="button"') && LANE.includes('tabindex="0"') && LANE.includes('aria-label')
);
ok(
	'every mark kind the timeline draws is present',
	['ev-diamond', 'ev-dot', 'ev-pill', 'ev-contested', 'ev-selring', 'ev-cluster', 'ev-spanbar'].every((c) => LANE.includes(c)),
	'rupture, point, pill, contested, selection, cluster, duration'
);
// The expanded events view moved out of the Chronicle to its own route,
// /events. The Chronicle keeps the slim lane; its header is a plain link there.
ok(
	'the events lane header links to the events page and opens no mode of its own',
	/<a class="lane-head" href="\/events"[^>]*data-no-pan[^>]*aria-label=\{t\('chronicle\.allEvents'\)\}/.test(CHRONICLE) &&
		!CHRONICLE.includes('setView(') &&
		!/\bexpanded\b/.test(CHRONICLE.slice(CHRONICLE.indexOf('</script>'))) &&
		!CHRONICLE.includes('expandedLayout') &&
		!CHRONICLE.includes('events-bar')
);
ok(
	'the Chronicle no longer carries the events filters or the range presets',
	!CHRONICLE.includes('hiddenCats') &&
		!CHRONICLE.includes('rupturesOnly') &&
		!CHRONICLE.includes('allEventCats') &&
		!CHRONICLE.includes('function setRange') &&
		!CHRONICLE.includes("t('chronicle.events.expand')") &&
		!CHRONICLE.includes("t('chronicle.events.collapse')")
);
ok(
	'the lane and the events page share one event geometry',
	['eventEnd', 'chainOf', 'linkedIds', 'clusterRange', 'axisTicks'].every(
		(fn) => EVENT_GEOMETRY.includes(`export function ${fn}`) && CHRONICLE.includes(fn) && EVENTS_TIMELINE.includes(fn)
	)
);
ok(
	'the events timeline gives each event or cluster its own row on one linear axis',
	EVENTS_TIMELINE.includes('const layout = $derived') &&
		EVENTS_TIMELINE.includes('ROWS_T + row * ROW_H') &&
		!EVENTS_TIMELINE.includes('function packRows')
);
ok(
	'the gutter names every row with its date and title, and is the keyboard path through the rows',
	EVENTS_TIMELINE.includes('class="gl"') &&
		EVENTS_TIMELINE.includes('gl-date') &&
		/class="gl"[\s\S]{0,400}role="button"[\s\S]{0,40}tabindex="0"[\s\S]{0,40}aria-label=/.test(EVENTS_TIMELINE) &&
		EVENTS_TIMELINE.includes("ke.key === 'ArrowDown'") &&
		EVENTS_TIMELINE.includes('ensureDrawn(')
);
ok(
	'events aggregate into counted clusters, with ruptures and long spans kept apart',
	EVENTS_TIMELINE.includes('const CLUSTER_PX') &&
		EVENTS_TIMELINE.includes('if (m.event.rupture || isLongSpan(m.event))') &&
		EVENTS_TIMELINE.includes('cluster-count') &&
		EVENTS_TIMELINE.includes('function zoomToCluster')
);
ok(
	'the time axis ticks adapt from decades down to months and weeks',
	EVENT_GEOMETRY.includes('export function axisTicks') &&
		EVENT_GEOMETRY.includes('stepMonths') &&
		EVENT_GEOMETRY.includes('dayFmt') &&
		EVENTS_TIMELINE.includes('ticksFor(domain[0], domain[1], app.locale)')
);
ok(
	'the events timeline axis is a scrub surface with a date cursor',
	EVENTS_TIMELINE.includes('function timeAt') &&
		EVENTS_TIMELINE.includes('onAxisDown') &&
		EVENTS_TIMELINE.includes('class="axis-scrub"') &&
		EVENTS_TIMELINE.includes('headX')
);
ok(
	'gutter titles truncate to the gutter with metrics matching the render',
	EVENT_GEOMETRY.includes('export function fitText') &&
		EVENTS_TIMELINE.includes('fitText(full, room(date), TITLE_TYPE)') &&
		/const TITLE_TYPE = \{ size: 11,/.test(EVENTS_TIMELINE) &&
		/\.gl-title\s*\{[^}]*font-size:\s*11px/.test(EVENTS_TIMELINE)
);
ok(
	'the events page opens on the full recorded span up to today',
	EVENTS_VIEW.includes('export const DEFAULT_LENS = FIRST_YEAR') &&
		EVENTS_VIEW.includes('lens = $state(DEFAULT_LENS)') &&
		EVENTS_TIMELINE.includes('axis.setDomain(lensStart(view.lens), CUTOFF)')
);
ok(
	'filters narrow events by category, rupture and thread, and every face reads the same state',
	EVENTS_VIEW.includes('hiddenCats') &&
		EVENTS_VIEW.includes('rupturesOnly') &&
		EVENTS_VIEW.includes('thread') &&
		EVENTS_TIMELINE.includes('view.passes(e, app.basisFloor)') &&
		EVENTS_LIST.includes('view.passes(e, app.basisFloor)')
);
ok(
	'the events filter bar reuses existing dictionary keys for words the app already has',
	EVENTS_PAGE.includes("t('feed.all')") &&
		EVENTS_PAGE.includes("t('record.rupture')") &&
		EVENTS_PAGE.includes("t('record.category')") &&
		EVENTS_PAGE.includes('eventCategoryLabel(cat)')
);
ok(
	'selection on the events page is the app selection, so the Inspector opens the record',
	EVENTS_TIMELINE.includes('app.select(e.id)') && EVENTS_LIST.includes('app.select(e.id)') && !EVENTS_TIMELINE.includes('selectedEvent = $state')
);
ok(
	'the face switch is one tab stop, walks with the arrows and turns them around in Arabic',
	FACE_SWITCH.includes('role="radiogroup"') &&
		FACE_SWITCH.includes('role="radio"') &&
		FACE_SWITCH.includes('tabindex={o.value === value ? 0 : -1}') &&
		FACE_SWITCH.includes("app.locale === 'ar'") &&
		FACE_SWITCH.includes("e.key === 'Home'")
);
ok(
	'the face switch shows only when there is more than one face (no dead control)',
	EVENTS_PAGE.includes('{#if FACES.length > 1}') && EVENTS_VIEW.includes('parseFace(')
);
{
	/* The rings face: the growth rings, ported from the old standalone script into the app. */
	const ringsStyle = EVENTS_RINGS.slice(EVENTS_RINGS.indexOf('<style>'));
	ok(
		'the page offers two faces, rings (default) and timeline, and draws the rings for ?view=rings',
		/FACES: Face\[\] = \['rings', 'timeline'\]/.test(EVENTS_VIEW) &&
			EVENTS_PAGE.includes("{#if view.face === 'rings'}") &&
			EVENTS_PAGE.includes('<EventsRings {view}')
	);
	ok(
		'one ring per year, as thick as 0.5 + n^0.75, every year before the lens squeezed',
		RINGS_GEOMETRY.includes('return 0.5 + Math.pow(n, 0.75);') && RINGS_GEOMETRY.includes('Math.exp(-(fy - y + (F % 1)) / TAU)')
	);
	ok(
		'every colour in the rings comes from the theme tokens (no literal colour, no fixed plate, no era accents)',
		!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/.test(ringsStyle) &&
			!EVENTS_RINGS.includes('--plate-') &&
			!EVENTS_RINGS.includes('era.accent') &&
			!/fill="(?!none)[^"{]|stroke="(?!url)[^"{]/.test(EVENTS_RINGS)
	);
	ok(
		'ruptures draw in --rupture: their own ring, a scar that fades toward the bark, a tick on the strip',
		/\.mark \.rr \{[^}]*stroke: var\(--rupture\)/.test(ringsStyle) &&
			/\.scar-from \{[^}]*stop-color: var\(--rupture\)/.test(ringsStyle) &&
			/\.scar-to \{[^}]*stop-opacity: 0\.0\d/.test(ringsStyle) &&
			/\.strip-ruptures \{[^}]*fill: var\(--rupture\)/.test(ringsStyle)
	);
	ok(
		'marks keep the basis by fill and dash, not colour alone',
		['documented', 'reported', 'inferred', 'unsubstantiated'].every((b) => ringsStyle.includes(`.mark.b-${b} .m`)) &&
			/\.mark\.b-reported \.m \{[^}]*stroke-dasharray/.test(ringsStyle)
	);
	ok(
		'the lens: the shared presets move it, the core-sample strip and slider move it, and it writes back the first year in view',
		EVENTS_RINGS.includes('const s = view.lensSeq;') &&
			EVENTS_RINGS.includes('class="strip"') &&
			EVENTS_RINGS.includes('type="range"') &&
			EVENTS_RINGS.includes('if (view.lens !== y) view.lens = y;')
	);
	ok(
		'chords join the selected event to every event sharing a person or institution, and a followed thread draws its path',
		EVENTS_RINGS.includes('o.entities.some((id) => sel.entities.includes(id))') &&
			EVENTS_RINGS.includes('class="chord"') &&
			EVENTS_RINGS.includes('class="thread"') &&
			EVENTS_RINGS.includes('smooth(')
	);
	ok(
		'the last 30 days tick the bark, and today (or the scrubbed playhead) is marked',
		EVENTS_RINGS.includes('activeDay - r.day <= 30') &&
			EVENTS_RINGS.includes('class="fresh"') &&
			EVENTS_RINGS.includes("ew('events.rings.today')") &&
			EVENTS_RINGS.includes('const scrubDay = $derived(dayOf(app.t));')
	);
	ok(
		'the desktop side list shows the lens newest first and opens records through the app selection',
		EVENTS_RINGS.includes('const newest = [...ring].sort((a, b) => b.day - a.day') &&
			EVENTS_RINGS.includes("ew('events.rings.side')") &&
			EVENTS_RINGS.includes('{#if !compact.current}') &&
			EVENTS_RINGS.includes('app.select(r.id)')
	);
	ok(
		'the figure is one tab stop: arrows walk, Enter opens, plus and minus move the lens, Escape clears',
		/class="figure"[\s\S]{0,200}tabindex="0"/.test(EVENTS_RINGS) &&
			["'ArrowRight'", "'ArrowLeft'", "'ArrowUp'", "'ArrowDown'", "'Enter'", "'+'", "'-'", "'Escape'"].every((k) => EVENTS_RINGS.includes(`key === ${k}`)) &&
			EVENTS_RINGS.includes('setFocus(lensYear + 1)') &&
			EVENTS_RINGS.includes('aria-live="polite">{announce}')
	);
	ok(
		'a right-to-left reader walks the other way round the mirrored figure',
		EVENTS_RINGS.includes("dir > 0 ? key === 'ArrowRight' : key === 'ArrowLeft'") && EVENTS_RINGS.includes('const dir = $derived(rtl ? -1 : 1)')
	);
	ok(
		'"Watch it grow" animates, and steps through the era starts under reduced motion',
		EVENTS_RINGS.includes("new MediaQuery('(prefers-reduced-motion: reduce)'") &&
			EVENTS_RINGS.includes('if (reduced.current) {') &&
			EVENTS_RINGS.includes('eraSteps.map((y) => startOfYear(y) - 1)') &&
			EVENTS_RINGS.includes('growthClock(')
	);
	ok(
		'selection is the app selection (the Inspector opens it), never a page load',
		EVENTS_RINGS.includes('app.select(cursor)') && !EVENTS_RINGS.includes('location.href') && !EVENTS_RINGS.includes("'/e/'")
	);
	ok(
		'the rings draw the shared filters: below the evidence floor hidden, failing a filter dimmed',
		EVENTS_RINGS.includes('meetsBasis(r.e.basis as Basis, app.basisFloor)') &&
			EVENTS_RINGS.includes('view.passes(r.e, app.basisFloor)') &&
			EVENTS_RINGS.includes('class:dim={!passing[r.i]}')
	);
	ok(
		'a lens move redraws the figure per frame but the list and the shared state once, when it lands',
		EVENTS_RINGS.includes('const lensYear = $derived(Math.floor(settled));') && EVENTS_RINGS.includes('const F = settled;')
	);
}
// ZERO new i18n keys were added: every literal key the view calls must already
// resolve in all three locales (the sweep in test-i18n pins this repo-wide;
// this pins it for this view).
{
	const keys = [...CHRONICLE.matchAll(/\bt\(\s*'([^']+)'/g)].map((m) => m[1]);
	ok('the lane caption key already exists (no new keys)', keys.includes('timeline.lane.event'), `${keys.length} literal keys in the view`);
	ok(
		'every literal key in Chronicle.svelte exists in the dictionary',
		keys.every((k) => translate('en', k) !== k),
		keys.join(', ')
	);
	for (const loc of ['en', 'fr', 'ar'] as const) {
		ok(
			`the lane caption resolves in ${loc}`,
			translate(loc, 'timeline.lane.event') !== 'timeline.lane.event',
			translate(loc, 'timeline.lane.event')
		);
	}
}

console.log('\n  ── shell: phone frame, words over codes, identity first ──\n');

{
	const SHELL = join(HERE, '..', 'src', 'lib', 'shell');
	const MENUBAR = readFileSync(join(SHELL, 'MenuBar.svelte'), 'utf8');
	const SHEET = readFileSync(join(SHELL, 'ViewsSheet.svelte'), 'utf8');
	const DOCK = readFileSync(join(SHELL, 'TimeDock.svelte'), 'utf8');
	const INSPECTOR = readFileSync(join(SHELL, 'Inspector.svelte'), 'utf8');
	const TOKENS = readFileSync(join(HERE, '..', 'src', 'lib', 'design', 'tokens.css'), 'utf8');
	const compactBlock = TOKENS.slice(TOKENS.indexOf('@media (max-width: 900px)'));
	ok(
		'compact chrome is one bar and one pill',
		/--menubar-h:\s*var\(--bar-h\)/.test(compactBlock) &&
			/--subnav-h:\s*0px/.test(compactBlock) &&
			/--dock-h:\s*var\(--pill-h\)/.test(compactBlock)
	);
	ok(
		'the Views sheet and the bubble slots are driven by BUBBLES, not a count',
		SHEET.includes('{#each BUBBLES as b') && MENUBAR.includes('style:--n={BUBBLES.length}') && !MENUBAR.includes('/ 3)')
	);
	ok(
		'the evidence dial and layer chips speak words, not codes',
		!/'DOC'|'\+REP'|'\+INF'|'\+UNS'/.test(DOCK) && DOCK.includes('basis.dial.') && DOCK.includes('lchip-word')
	);
	ok('the speed control is labelled', DOCK.includes("t('ctl.speed')"));
	ok(
		'reading notes are built from edges, never from the audit reason',
		!INSPECTOR.includes('.reason') && INSPECTOR.includes("tf('inspector.notes'") && INSPECTOR.includes('relationshipById')
	);
}

console.log('\n  ── V29 origins: the derived origin count on claim cards ──\n');

const ORIGINS_CHIP = readFileSync(join(HERE, '..', 'src', 'lib', 'ui', 'OriginsChip.svelte'), 'utf8');
const CONNECTION_CARD = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'ConnectionCard.svelte'), 'utf8');
ok(
	'the origins chip composes the ui primitives',
	ORIGINS_CHIP.includes("from './Chip.svelte'") && ORIGINS_CHIP.includes("from './Tooltip.svelte'")
);
ok(
	'the chip reads the dictionary pair and prefers the derived count',
	ORIGINS_CHIP.includes("t('origins.note')") &&
		ORIGINS_CHIP.includes("tf('origins.count'") &&
		ORIGINS_CHIP.includes('origins ?? independence')
);
ok(
	'the chip renders nothing when neither count is present',
	ORIGINS_CHIP.includes('{#if value != null}')
);
ok(
	'the agreement card carries the origins chip',
	FLOW_CARD.includes('OriginsChip') && FLOW_CARD.includes('agreement.origins') && FLOW_CARD.includes('agreement.independence')
);
ok(
	'the event record card carries the origins chip',
	RECORD_PANEL.includes('OriginsChip') &&
		RECORD_PANEL.includes('?.origins') &&
		RECORD_PANEL.includes('?.independence')
);
ok(
	'the relationship card carries the origins chip',
	CONNECTION_CARD.includes('OriginsChip') && CONNECTION_CARD.includes('rel.origins') && CONNECTION_CARD.includes('rel.independence')
);
ok(
	'the entity panel office rows carry the origins chip',
	ENTITY_PANEL.includes('OriginsChip') && ENTITY_PANEL.includes('pos.origins') && ENTITY_PANEL.includes('pos.independence')
);
ok(
	'both chronicle table alternatives gained an origins column',
	(CHRONICLE.match(/<th>\{t\('tbl\.origins'\)\}<\/th>/g) ?? []).length === 2 &&
		CHRONICLE.includes('pos.origins ?? pos.independence') &&
		CHRONICLE.includes('e.origins ?? e.independence')
);
for (const loc of ['en', 'fr', 'ar'] as const) {
	ok(
		`the origins pair resolves in ${loc}`,
		translate(loc, 'origins.count').includes('{n}') && translate(loc, 'origins.note') !== 'origins.note',
		translate(loc, 'origins.count')
	);
}

console.log('\n  ── Phase 8: review coverage is flags and denominators, not one bucket ──\n');

const ABOUT_PAGE = readFileSync(join(HERE, '..', 'src', 'routes', '(read)', 'about', '+page.svelte'), 'utf8');
const DATA_PAGE = readFileSync(join(HERE, '..', 'src', 'routes', '(read)', 'data', '+page.svelte'), 'utf8');
ok(
	'the about page reads overlapping flags, not the retired partition',
	ABOUT_PAGE.includes('figures.reviewFlags') && !ABOUT_PAGE.includes('meta.review.byRisk')
);
ok(
	'the data page shows a denominator for every claim kind',
	DATA_PAGE.includes('figures.review.byKind') && DATA_PAGE.includes('coverage.kind.')
);
ok(
	'the data page shows the overlapping risk flags with their denominators',
	DATA_PAGE.includes('figures.review.flags') && DATA_PAGE.includes("coverage.flagsNote") && !DATA_PAGE.includes('byRisk')
);
ok(
	'the independence limit is stated where the numbers are read',
	ABOUT_PAGE.includes("coverage.examinedNote") && DATA_PAGE.includes("coverage.examinedNote")
);
for (const loc of ['en', 'fr', 'ar'] as const) {
	ok(
		`the review coverage note resolves in ${loc}`,
		translate(loc, 'coverage.flagsNote') !== 'coverage.flagsNote' &&
			translate(loc, 'coverage.kind.relationship') !== 'coverage.kind.relationship' &&
			translate(loc, 'about.stat.checkedByPerson').includes('{human}') &&
				translate(loc, 'about.stat.checkedByAgent').includes('{agent}'),
		translate(loc, 'coverage.byKind')
	);
}
console.log('\n  ── Phase 10D: the H1 card carries both continuity tests ──\n');

const EVIDENCE_PAGE = readFileSync(join(HERE, '..', 'src', 'routes', '(instrument)', 'evidence', '+page.svelte'), 'utf8');
ok(
	'the H1 card renders the continuity table from the probe output',
	EVIDENCE_PAGE.includes('network-continuity.json') && EVIDENCE_PAGE.includes("ev.continuity.title")
);
ok(
	'the personnel snapshot and the network path are separate rows',
	EVIDENCE_PAGE.includes("ev.continuity.personnel") && EVIDENCE_PAGE.includes("ev.continuity.network")
);
ok(
	'the null-control comparison travels with the counts',
	EVIDENCE_PAGE.includes('nullControls.shuffledCohorts') &&
		EVIDENCE_PAGE.includes("ev.continuity.networkThreshold") &&
		EVIDENCE_PAGE.includes("ev.continuity.note")
);
for (const loc of ['en', 'fr', 'ar'] as const) {
	ok(
		`the continuity card resolves in ${loc}`,
		translate(loc, 'ev.continuity.title') !== 'ev.continuity.title' &&
			translate(loc, 'ev.continuity.networkThreshold').includes('{atLeastReal}'),
		translate(loc, 'ev.continuity.network')
	);
}

console.log('\n  ── Phase 10A: the rankings limitation banner ──\n');

const RANKINGS = readFileSync(join(HERE, '..', 'src', 'lib', 'components', 'Rankings.svelte'), 'utf8');
ok(
	'the rankings page fetches the published sensitivity summary',
	RANKINGS.includes("fetch('/sensitivity.json')") && RANKINGS.includes('thresholds')
);
ok(
	'the banner names both the sparse case and the unstable case',
	RANKINGS.includes('rankings.limit.title') &&
		RANKINGS.includes('rankings.limit.sparse') &&
		RANKINGS.includes('rankings.limit.unstable')
);
ok(
	'the banner links to the method and the raw data',
	RANKINGS.includes('rankings.limit.method') && RANKINGS.includes('href="/sensitivity.json"')
);
for (const loc of ['en', 'fr', 'ar'] as const) {
	ok(
		`the limitation copy resolves in ${loc}`,
		translate(loc, 'rankings.limit.title') !== 'rankings.limit.title' &&
			translate(loc, 'rankings.limit.sparse').includes('{scored}') &&
			translate(loc, 'rankings.limit.unstable').includes('{spearman}'),
		translate(loc, 'rankings.limit.title')
	);
}

console.log('\n  ── the survey runner: resume, re-entry, shared links, presence ──\n');

/*
 * The survey runner and the index page are browser code, so what is pinned here
 * is the source contracts a refactor could drop while every rendered page still
 * looked right: a save that overwrites the session it is about to restore, a
 * re-entered page that never renders its human check, a participation link that
 * drops the code it arrived with, and a presence block whose answers land on
 * the essentiality ratings they were asked beside.
 */
const PARTICIPATE = readFileSync(
	join(HERE, '..', 'src', 'routes', '(read)', 'research', '[slug]', 'participate', '+page.svelte'),
	'utf8'
);
const INDEX_STUDY = readFileSync(join(HERE, '..', 'src', 'lib', 'index-study', 'IndexStudy.svelte'), 'utf8');
const SHARE_MENU = readFileSync(join(HERE, '..', 'src', 'lib', 'ui', 'ShareMenu.svelte'), 'utf8');
const SHARE = readFileSync(join(HERE, '..', 'src', 'lib', 'share.ts'), 'utf8');
const SCORING = readFileSync(join(HERE, '..', 'community', 'research-scoring.ts'), 'utf8');
const CONTRACT = readFileSync(join(HERE, '..', 'community', 'research-contract.ts'), 'utf8');

// A shared link keeps its kind: one fixed list, one helper, every reader of it.
const RESEARCH_API = readFileSync(join(HERE, '..', 'community', 'research-api.ts'), 'utf8');
ok(
	'the channel is one of a fixed list, defined once in the shared engine',
	SCORING.includes("export const CHANNELS = ['reddit', 'youtube', 'instagram', 'facebook', 'x', 'direct', 'other'] as const") &&
		!SCORING.includes('CHANNEL_PATTERN') &&
		!CONTRACT.includes('CHANNEL_PATTERN') &&
		RESEARCH_API.includes('channelCode(String(payload.channel))'),
	'the server stores only a listed kind, never the raw ?src= value'
);
// What the privacy text says is what the code and the config do.
const INSTRUMENT_002 = readFileSync(join(HERE, '..', 'research', 'portal', 'study-002', 'instrument-v0.yaml'), 'utf8');
const WRANGLER = readFileSync(join(HERE, '..', 'wrangler.toml'), 'utf8');
const PAGE_EN = readFileSync(join(HERE, '..', 'src', 'content', 'police-index.en.md'), 'utf8');
const HUB = readFileSync(join(HERE, '..', 'src', 'routes', '(read)', 'research', '+page.svelte'), 'utf8');
ok(
	'the consent box names the one-word repeat mark and claims no absence of device information',
	INSTRUMENT_002.includes('No name, email, IP address or device identifier is kept with them. If this browser has already answered this month, one word saying so is kept') &&
		!INSTRUMENT_002.includes('device information')
);
// Bot Fight Mode stays on, and on the free plan its browser check comes with
// it: the consent box, the privacy sheet and the page all say so.
const I18N_SRC = readFileSync(join(HERE, '..', 'src', 'lib', 'i18n.ts'), 'utf8');
ok(
	'the Cloudflare security cookie is disclosed in the consent box, the privacy sheet and the page',
	INSTRUMENT_002.includes('Cloudflare, which protects the site, runs a check in my browser and sets a security cookie that holds none of my answers.') &&
		I18N_SRC.includes('Cloudflare, which protects the site, runs a check in your browser and sets a security cookie for up to a year; it holds none of your answers.') &&
		PAGE_EN.includes('it runs a short check in your browser on every visit and sets a security cookie that lasts up to a year') &&
		!PAGE_EN.includes('sets no tracking cookies')
);
ok(
	'request logs are off, as the page says',
	/\[observability\.logs\][^\[]*invocation_logs = false/.test(WRANGLER) &&
		PAGE_EN.includes('The server that receives your answers keeps no log of the requests it receives') &&
		!PAGE_EN.includes('one request in a hundred')
);
ok(
	'a fielding study with its gate closed reads as not collecting, on the page and in the hub',
	INDEX_STUDY.includes('{:else if open && floor && (accepting || floor.n > 0)}') &&
		HUB.includes("if (status === 'fielding') return accepting === false ? 'paused' : 'live';") &&
		HUB.includes('serverAccepting = { ...serverAccepting, [s.slug]: body.study.accepting }')
);
// A series that opened mid-month labels its first month as partial (index-spec §8).
ok(
	'the first month of a series opened mid-month is labelled partial, in the readout and the table',
	INDEX_STUDY.includes("{#if isPartial(month.period)}<span class=\"tag\">{partialLabel()}</span>{/if}") &&
		INDEX_STUDY.includes("{isPartial(m.period) ? ` · ${partialLabel()}` : ''}") &&
		INDEX_STUDY.includes('study.fielding_window?.start')
);
// No completion time is stated until a pretest has measured one.
ok('the study page states no completion time', !INDEX_STUDY.includes('estimatedMinutes'), 'the counts come from the instrument instead');
// Arrow keys select every value they pass; an arrow answer never moves on, and
// the mark lasts only for the key press that set it, so it cannot hold back a
// later click.
ok(
	'an arrow-key answer never advances the survey by itself, and its mark expires',
	PARTICIPATE.includes('if (onLast || byKey ||') &&
		PARTICIPATE.includes("if (e.key.startsWith('Arrow')) arrowAt = performance.now();") &&
		PARTICIPATE.includes('const byKey = performance.now() - arrowAt < ARROW_WINDOW_MS;') &&
		PARTICIPATE.includes('arrowAt = -Infinity;') &&
		(PARTICIPATE.match(/onkeydown=\{keyChoiceFrom\}/g) ?? []).length === 2,
	'the scale and the single choice both mark arrow choices'
);
ok(
	'the runner reads the code through the shared helper, with no regex of its own',
	PARTICIPATE.includes('channelCode(new URLSearchParams(location.search)') && !PARTICIPATE.includes('a-z0-9_-')
);
ok(
	'the index page hands its own code to the participation link',
	INDEX_STUDY.includes("channelCode(query().get('src')") &&
		// The page is prerendered: reading page.url.searchParams directly throws
		// at build time once the participation links render (a fielding study).
		!INDEX_STUDY.includes('page.url.searchParams') &&
		(INDEX_STUDY.match(/href=\{participate\}/g) ?? []).length === 2 &&
		!INDEX_STUDY.includes('href="/research/{study.slug}/participate"'),
	'the hero link and the closing link both carry it'
);

// Sharing the page is not recruiting through the sharer's campaign. The link
// is the study's own address, and the invitation copy is only used while the
// server says the study is taking answers.
ok(
	'the index shares its canonical page, not the address it was opened at',
	SHARE.includes('export function studyShareUrl') &&
		INDEX_STUDY.includes('url={OG_URL}') &&
		!INDEX_STUDY.includes('shareUrl()'),
	'a reader\'s ?src= code is not handed to strangers'
);
ok(
	'the share message is chosen from the server\'s accepting flag',
	INDEX_STUDY.includes('studyShareMessage(') &&
		INDEX_STUDY.includes('accepting,') &&
		INDEX_STUDY.includes("tf('index.share.invite'") &&
		INDEX_STUDY.includes("t('index.share.text')"),
	'both resolved strings are passed to the choice'
);
ok(
	'the invitation is used only while the study is accepting',
	studyShareMessage(true, 'invite', 'closed') === 'invite' &&
		studyShareMessage(false, 'invite', 'closed') === 'closed',
	'a design-stage reader gets the description, not an invitation'
);
ok(
	'the share panel can name a page and carry a message',
	SHARE_MENU.includes('heading?: string') &&
		SHARE_MENU.includes('platformShareUrls(url, title, text)') &&
		SHARE.includes('message = text ? `${text} ${url}` : url'),
	'WhatsApp receives the invitation, not a bare link'
);

// A re-entered survey still solves its human check.
ok(
	'an API already in the document marks the human check ready',
	PARTICIPATE.includes('if (turnstileApi()) {') && PARTICIPATE.includes('turnstileLoaded = true;'),
	'a page left and re-entered keeps the API it loaded'
);
ok(
	'a script still loading is waited on rather than appended twice',
	PARTICIPATE.includes("existing.addEventListener('load'")
);

// A reload restores the saved session instead of overwriting it.
ok(
	'nothing is saved until the saved session has been read',
	PARTICIPATE.includes('let restored = $state(false)') &&
		PARTICIPATE.includes('restored = true;') &&
		PARTICIPATE.includes('if (!instrument || !restored) return;'),
	'the save effect is gated on restoration'
);
ok(
	'the saved session carries the assignment it was given',
	PARTICIPATE.includes('savedAssignment') && PARTICIPATE.includes('savedAt: Date.now()'),
	'a resumed respondent keeps the arms they answered under'
);

ok(
	'nothing can be answered until the study read and the saved session are in',
	PARTICIPATE.includes('{:else if instrument && current && !restored}'),
	'the arms are fixed before the first screen'
);

// The saved progress expires, and can be dropped now.
ok(
	'saved progress is dropped on a visit more than a day after its last activity',
	PARTICIPATE.includes('const SESSION_MAX_AGE_MS =') && PARTICIPATE.includes('savedAt'),
	'24 hours'
);
ok(
	'the survey offers a control that clears the saved answers',
	PARTICIPATE.includes("t('research.participate.clearSaved')") &&
		PARTICIPATE.includes('localStorage.removeItem(sessionKey)') &&
		PARTICIPATE.includes('localStorage.removeItem(answeredKey)'),
	'both the session and the answered-month key'
);

// The presence block asks its own question and keeps its own answer key.
ok(
	'the presence block renders its own scale and wording, not the item\'s',
	PARTICIPATE.includes('const response = current.gap?.response ?? item.response') &&
		PARTICIPATE.includes('intro ?? presenceIntro')
);
ok(
	'the presence answers are keyed so the first rating survives',
	PARTICIPATE.includes('gapAnswerKey') && PARTICIPATE.includes('GAP_ANSWER_PREFIX')
);

// The disclosure the privacy text has to make, in all three languages.
for (const loc of ['en', 'fr', 'ar'] as const) {
	ok(
		`${loc} discloses the saved progress on the privacy sheet`,
		/unfinished|inachev|غير المكتملة/.test(translate(loc, 'research.store.device')) &&
			translate(loc, 'research.participate.clearSaved') !== 'research.participate.clearSaved',
		translate(loc, 'research.store.device').slice(0, 60)
	);
	const content = readFileSync(
		join(HERE, '..', 'src', 'content', `police-index.${loc}.md`),
		'utf8'
	);
	ok(
		`${loc} discloses the saved progress in the what-is-stored text`,
		content.includes('24') && /submit|envoy|إرسال/.test(content),
		'the browser copy states the expiry and that nothing is sent early'
	);
}


console.log('\n  ── D3: one component prints what a record rests on ──\n');

import { readdirSync } from 'node:fs';

const SRC = join(HERE, '..', 'src');
function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const full = join(dir, e.name);
		if (e.isDirectory()) return e.name === 'generated' ? [] : sourceFiles(full);
		return e.name.endsWith('.svelte') || e.name.endsWith('.ts') ? [full] : [];
	});
}

/* The only places a bare basis word may come from the dictionary: the one
   component, the dictionary itself, and two legends or totals that print a
   distribution rather than one record. */
const BARE_BASIS_ALLOWED = new Set([
	join(SRC, 'lib', 't.svelte.ts'),
	join(SRC, 'lib', 'ui', 'BasisLine.svelte'),
	join(SRC, 'lib', 'components', 'network', 'NetworkMatrix.svelte'),
	join(SRC, 'routes', '(read)', 'methodology', '+page.svelte')
]);
const ALL_SOURCES = sourceFiles(SRC);
const BARE_BASIS = ALL_SOURCES.filter(
	(f) => readFileSync(f, 'utf8').includes('basisLabel(') && !BARE_BASIS_ALLOWED.has(f)
);
const RECORD_BASIS = ALL_SOURCES.filter((f) => /<BasisLine\b|basisLineText\(/.test(readFileSync(f, 'utf8')));
const BASIS_LINE = readFileSync(join(SRC, 'lib', 'ui', 'BasisLine.svelte'), 'utf8');

ok(
	'basisLabel is called only inside the one component and in legends or totals',
	BARE_BASIS.length === 0,
	BARE_BASIS.map((f) => f.slice(SRC.length + 1)).join(', ') || `${ALL_SOURCES.length} source files`
);
ok(
	'every surface that prints one record uses BasisLine or its text helper',
	RECORD_BASIS.length >= 14,
	`${RECORD_BASIS.length} files`
);
ok(
	'the one component carries basis, grade and the origins note',
	BASIS_LINE.includes('record.confidence') &&
		BASIS_LINE.includes('restsOnNote') &&
		BASIS_LINE.includes('encyclopediaOnly') &&
		BASIS_LINE.includes('restsOnOrigins')
);

console.log('\n  ── D4: Archive reading typography stays proportional and legible ──\n');

const FISCAL_EXPERIENCE = readFileSync(join(SRC, 'lib', 'components', 'media', 'FiscalMachineExperience.svelte'), 'utf8');

ok(
	'tokens pair Libron reading prose with OpenMono display and mono',
	/--font-read:\s*'Libron'/.test(TOKENS_CSS) &&
		/--font-serif:\s*'Libron'/.test(TOKENS_CSS) &&
		/--font-display:\s*'OpenMono'/.test(TOKENS_CSS) &&
		/--font-mono:\s*'OpenMono'/.test(TOKENS_CSS) &&
		/\.research-type\s*\{[^}]*'Libron'/.test(TOKENS_CSS)
);
ok(
	'app prose uses fluid --step-0 reading size with scaled headings and without leaking Inter cv11/ss01 onto body',
	/\.prose\s*\{[^}]*font-family:\s*var\(--font-read\);[^}]*font-size:\s*var\(--step-0\);/.test(APP_CSS) &&
		/\.prose h2\s*\{[^}]*font-size:\s*var\(--step-2\);/.test(APP_CSS) &&
		/\.prose h3\s*\{[^}]*font-size:\s*var\(--step-1\);/.test(APP_CSS) &&
		!/html,\s*\r?\nbody\s*\{[^}]*cv11/.test(APP_CSS)
);
ok(
	'FiscalMachineExperience sets prose in --font-read at --step-0 and <= 56ch without duplicate OpenMono or Noto Kufi',
	/\.sec-p\s*\{[^}]*font-family:\s*var\(--font-read\);[^}]*font-size:\s*var\(--step-0\);[^}]*max-width:\s*56ch;[^}]*color:\s*var\(--text-secondary\);/.test(
		FISCAL_EXPERIENCE
	) &&
		!FISCAL_EXPERIENCE.includes('/media/the-fiscal-machine/fonts/openmono.css') &&
		!FISCAL_EXPERIENCE.includes('Noto Kufi Arabic')
);
const LANDING_HTML = readFileSync(join(HERE, '..', 'landing', 'index.html'), 'utf8');
ok(
	'landing pairs its OpenMono masthead and titles with Libron reading prose and a plain-language strapline',
	/--font-read:\s*'Libron'/.test(LANDING_HTML) &&
		/\.slide-lede\s*\{[^}]*font-family:\s*var\(--font-read\)/.test(LANDING_HTML) &&
		/\.sec-copy\s*\{[^}]*font-family:\s*var\(--font-read\)/.test(LANDING_HTML) &&
		/class="masthead-strap"[^>]*data-i18n="doc\.desc"/.test(LANDING_HTML) &&
		LANDING_HTML.includes('An open, source-backed public record of the people, institutions and networks that shape Tunisia, 1956 to 2026.')
);
ok(
	'landing feature deck is reader-driven with no timed advance or progress clock',
	!LANDING_HTML.includes('SLIDE_MS') &&
		!LANDING_HTML.includes('deck-pause') &&
		!LANDING_HTML.includes('tickDeck') &&
		LANDING_HTML.includes('id="deck-next"') &&
		LANDING_HTML.includes('id="deck-prev"')
);
ok(
	'landing and Fiscal Machine bring phone controls to the 44px touch floor',
	/\.topbar \.seg button,[\s\S]*?min-height:\s*44px/.test(LANDING_HTML) &&
		/\.c-btn,\s*\n\s*\.c-btn\.solid\s*\{\s*\n\s*min-height:\s*var\(--touch, 44px\);/.test(FISCAL_EXPERIENCE) &&
		/\.pill-row button\s*\{\s*min-height:\s*var\(--touch, 44px\);\s*\}/.test(FISCAL_EXPERIENCE)
);
console.log(`
   ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}
`);

console.log('\n  ── D5: Archive frame, wire column and Instrument chrome ──\n');

const readSrc = (rel: string) => readFileSync(join(HERE, '..', rel), 'utf8');
const ARCHIVE_PAGES = [
	'src/routes/(read)/guide/+page.svelte',
	'src/routes/(read)/methodology/+page.svelte',
	'src/routes/(read)/about/+page.svelte',
	'src/routes/(read)/colophon/+page.svelte',
	'src/routes/(read)/support/+page.svelte',
	'src/routes/(read)/corrections/+page.svelte',
	'src/routes/(read)/data/+page.svelte'
];
const ARCHIVE_FRAME = readSrc('src/app.css');
const FEED_SRC = readSrc('src/lib/components/Feed.svelte');
const BUTTON_SRC = readSrc('src/lib/ui/Button.svelte');
const SEGMENTED_SRC = readSrc('src/lib/ui/Segmented.svelte');
const ABOUT_VIEW_SRC = readSrc('src/lib/shell/AboutView.svelte');
const RESEARCH_HUB = readSrc('src/routes/(read)/research/+page.svelte');
const AGORA_PAGE = readSrc('src/routes/(instrument)/agora/+page.svelte');
const INVESTIGATE_PAGE = readSrc('src/routes/(instrument)/investigate/+page.svelte');
const NOW_SRC = readSrc('src/lib/components/Now.svelte');
const RECORD_CSS = readSrc('static/e/record.css');

ok(
	'the shared Archive frame pairs an OpenMono title with a Libron lede at one measure',
	/\.archive-sheet\s*\{[^}]*max-width:\s*var\(--measure\)/.test(ARCHIVE_FRAME) &&
		/\.archive-title\s*\{[^}]*font-family:\s*var\(--font-display\)/.test(ARCHIVE_FRAME) &&
		/\.archive-lede\s*\{[^}]*font-family:\s*var\(--font-read\)/.test(ARCHIVE_FRAME) &&
		/\.archive-head\s*\{[^}]*border-bottom:\s*1px solid var\(--border-default\)/.test(ARCHIVE_FRAME)
);
ok(
	'every remaining reading route adopts the shared Archive frame',
	ARCHIVE_PAGES.every((p) => {
		const s = readSrc(p);
		return (
			s.includes('archive-page') &&
			(s.includes('archive-sheet') || s.includes('data-sheet')) &&
			s.includes('archive-head') &&
			s.includes('archive-title')
		);
	}),
	`${ARCHIVE_PAGES.length} pages`
);
ok(
	'the Feed reads as one Libron wire column with mono chrome and 44px phone controls',
	/\.notice\s*\{[^}]*font-family:\s*var\(--font-read\)/.test(FEED_SRC) &&
		/\.title\s*\{[^}]*font-family:\s*var\(--font-read\)/.test(FEED_SRC) &&
		/\.items[^{]*\{[^}]*max-width:\s*860px/.test(FEED_SRC) &&
		/\.outlets button,[\s\S]*?min-height:\s*var\(--touch, 44px\)/.test(FEED_SRC)
);
ok(
	'shared Button, Segmented and AboutView controls share the phone touch floor',
	[BUTTON_SRC, SEGMENTED_SRC, ABOUT_VIEW_SRC].every(
		(s) => /@media \(max-width: 680px\), \(pointer: coarse\)/.test(s) && s.includes('min-height: var(--touch, 44px)')
	)
);
ok(
	'Instrument views raise their own chrome and labels without turning prose register',
	/\.legend-wrap summary\s*\{[^}]*min-height:\s*32px/.test(readSrc('src/lib/components/Rankings.svelte')) &&
		/\.toolbar\s*\{[^}]*position:\s*sticky/.test(INVESTIGATE_PAGE) &&
		/header h2\s*\{[^}]*font-family:\s*var\(--font-display\)/.test(NOW_SRC) &&
		/\.fam\s*\{[^}]*height:\s*var\(--touch, 44px\)/.test(NETWORK) &&
		/\.plate-tabs button,[\s\S]*?min-height:\s*var\(--touch, 44px\)/.test(readSrc('src/lib/components/Atlas.svelte'))
);
ok(
	'event and Agora states are quiet inset notices with touch-sized chips and controls',
	/\.chip\s*\{[^}]*padding:\s*4px 10px/.test(EVENTS_PAGE) &&
		/\.chip,\s*\n\s*\.thread-x\s*\{\s*\n\s*min-height:\s*var\(--touch, 44px\)/.test(EVENTS_PAGE) &&
		/\.error\s*\{[^}]*border-inline-start:\s*2px solid var\(--basis-unsubstantiated\)/.test(AGORA_PAGE) &&
		/\.soon\s*\{[^}]*border-inline-start:\s*2px solid var\(--accent\)/.test(AGORA_PAGE)
);
ok(
	'Research hub and record pages keep plate grounds and the reading face tokenized',
	!/background:\s*#000/.test(RESEARCH_HUB) &&
		/\.card-visual\s*\{[^}]*background:\s*var\(--plate-bg\)/.test(RESEARCH_HUB) &&
		!/#[0-9a-fA-F]{3,8}\b/.test(RECORD_CSS) &&
		!/font-size:\s*[0-9.]+px/.test(RECORD_CSS)
);

console.log(`
   ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}
`);
if (failures) process.exit(1);
