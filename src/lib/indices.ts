import {
	CUTOFF,
	ds,
	meetsBasis,
	personById,
	possiblyActive,
	relKind,
	resolveEntity,
	type Basis,
	type Layer
} from './model';
import { DEFAULT_WEIGHTS, INDEX_KEYS, type IndexKey } from './vocab';

export { DEFAULT_WEIGHTS, INDEX_KEYS, type IndexKey };

/**
 * Structural power indices.
 *
 * There is deliberately no single "power score". Any one number would be read as
 * truth, and it would not be: the research this dataset comes from is explicit
 * that a ranking of institutional significance is not a ranking of who secretly
 * runs the country.
 *
 * So six indices are computed separately and shown side by side. Four are pure
 * functions of the data; one (formal authority) derives from a published, openly
 * editable weight table; one (evidenced influence) derives from basis-discounted
 * influence edges. The reader can combine them with their own weights, and
 * in doing so discovers that "most powerful" is a function of what you decide to
 * measure. That discovery is the actual argument.
 */

export interface IndexScores {
	personId: string;
	/** Highest formal authority weight of any post held, from the published table. */
	authority: number;
	/** Inverse graph distance to the presidency through institutional edges only. */
	proximity: number;
	/** Years in senior post, plus a bonus per regime rupture survived. */
	survival: number;
	/** Betweenness centrality: how much this person connects otherwise separate parts. */
	brokerage: number;
	/** How many analytical layers the person touches. */
	reach: number;
	/** Evidenced influence: weighted, basis-discounted influence edges (spec §10). */
	influence: number;
	/** Supporting detail so every score can be interrogated rather than trusted. */
	detail: {
		topRole: string | null;
		topRoleId: string | null;
		hops: number | null;
		years: number;
		rupturesSurvived: number;
		layers: Layer[];
		bridgePaths: number;
	};
}

export interface IndexOptions {
	t: number;
	basisFloor: Basis;
	layers: Set<Layer>;
	/** When true, indices reflect the whole timeline rather than one instant. */
	allTime?: boolean;
}

const RUPTURES = ds.events.filter((e) => e.rupture).map((e) => e.interval.startEarliest);

/**
 * Compact undirected simple graph in compressed sparse row (CSR) layout.
 * Integer node indices let BFS and Brandes betweenness run over flat typed
 * arrays without per-step string hashing or heap allocations.
 */
interface CompactGraph {
	order: number;
	nodeIds: string[];
	nodeIndex: Map<string, number>;
	offsets: Int32Array;
	adj: Int32Array;
}

const EDGE_STRIDE = 16777216; // 2^24; a * EDGE_STRIDE + b stays exact up to 2^29 nodes

function buildGraphs(opts: IndexOptions): { documented: CompactGraph; full: CompactGraph } {
	const nodeIndex = new Map<string, number>();
	const nodeIds: string[] = [];
	const docNodeIndex = new Map<string, number>();
	const docNodeIds: string[] = [];

	const fullEdgeSet = new Set<number>();
	const fullFrom: number[] = [];
	const fullTo: number[] = [];

	const docEdgeSet = new Set<number>();
	const docFrom: number[] = [];
	const docTo: number[] = [];

	const addFullNode = (id: string): number => {
		let idx = nodeIndex.get(id);
		if (idx === undefined) {
			idx = nodeIds.length;
			nodeIndex.set(id, idx);
			nodeIds.push(id);
		}
		return idx;
	};

	const addDocNode = (id: string): number => {
		let idx = docNodeIndex.get(id);
		if (idx === undefined) {
			idx = docNodeIds.length;
			docNodeIndex.set(id, idx);
			docNodeIds.push(id);
		}
		return idx;
	};

	const addFullEdge = (aId: string, bId: string) => {
		const u = addFullNode(aId);
		const v = addFullNode(bId);
		if (u === v) return;
		const key = u < v ? u * EDGE_STRIDE + v : v * EDGE_STRIDE + u;
		if (fullEdgeSet.has(key)) return;
		fullEdgeSet.add(key);
		fullFrom.push(u);
		fullTo.push(v);
	};

	const addDocEdge = (aId: string, bId: string) => {
		const u = addDocNode(aId);
		const v = addDocNode(bId);
		if (u === v) return;
		const key = u < v ? u * EDGE_STRIDE + v : v * EDGE_STRIDE + u;
		if (docEdgeSet.has(key)) return;
		docEdgeSet.add(key);
		docFrom.push(u);
		docTo.push(v);
	};

	const addBothEdge = (aId: string, bId: string) => {
		addDocEdge(aId, bId);
		addFullEdge(aId, bId);
	};

	// Institutional edges: a person is connected to every institution they served.
	for (const pos of ds.positions) {
		if (!meetsBasis(pos.basis as Basis, opts.basisFloor)) continue;
		if (!opts.layers.has(pos.layer as Layer)) continue;
		if (!opts.allTime && !possiblyActive(pos.interval, opts.t)) continue;
		if (!pos.institution) continue;
		addBothEdge(pos.holder, pos.institution);
	}

	// Explicit relationships.
	for (const rel of ds.relationships) {
		if (!meetsBasis(rel.basis as Basis, opts.basisFloor)) continue;
		const a = resolveEntity(rel.from);
		const b = resolveEntity(rel.to);
		if (!a || !b) continue;
		if (!a.layers.some((l) => opts.layers.has(l)) || !b.layers.some((l) => opts.layers.has(l))) continue;
		if (!opts.allTime && rel.interval.raw.start !== null && !possiblyActive(rel.interval, opts.t)) continue;
		if (relKind(rel.type) === 'documented') {
			addBothEdge(rel.from, rel.to);
		} else {
			addFullEdge(rel.from, rel.to);
		}
	}

	// Institutional hierarchy, so proximity can travel up a command chain.
	const instById = new Map<string, (typeof ds.institutions)[number]>();
	for (const inst of ds.institutions) instById.set(inst.id, inst);
	for (const inst of ds.institutions) {
		if (!inst.parent) continue;
		if (!opts.layers.has(inst.layer as Layer)) continue;
		const parent = instById.get(inst.parent);
		if (!parent || !opts.layers.has(parent.layer as Layer)) continue;
		addBothEdge(inst.id, parent.id);
	}

	return {
		documented: packCSR(docNodeIds, docNodeIndex, docFrom, docTo),
		full: packCSR(nodeIds, nodeIndex, fullFrom, fullTo)
	};
}

function packCSR(
	nodeIds: string[],
	nodeIndex: Map<string, number>,
	from: number[],
	to: number[]
): CompactGraph {
	const n = nodeIds.length;
	const m = from.length;
	const deg = new Int32Array(n);
	for (let i = 0; i < m; i++) {
		deg[from[i]]++;
		deg[to[i]]++;
	}
	const offsets = new Int32Array(n + 1);
	for (let i = 0; i < n; i++) {
		offsets[i + 1] = offsets[i] + deg[i];
	}
	const adj = new Int32Array(m * 2);
	const cursor = new Int32Array(offsets);
	for (let i = 0; i < m; i++) {
		const u = from[i];
		const v = to[i];
		adj[cursor[u]++] = v;
		adj[cursor[v]++] = u;
	}
	return { order: n, nodeIds, nodeIndex, offsets, adj };
}

/** BFS hop counts from a source node over CSR adjacency arrays. */
function hopsFrom(g: CompactGraph, startId: string): Map<string, number> {
	const result = new Map<string, number>();
	const start = g.nodeIndex.get(startId);
	if (start === undefined) return result;
	const n = g.order;
	const dist = new Int32Array(n);
	dist.fill(-1);
	const queue = new Int32Array(n);
	let head = 0;
	let tail = 0;
	dist[start] = 0;
	queue[tail++] = start;
	const { offsets, adj, nodeIds } = g;
	while (head < tail) {
		const u = queue[head++];
		const d = dist[u];
		result.set(nodeIds[u], d);
		const end = offsets[u + 1];
		for (let e = offsets[u]; e < end; e++) {
			const v = adj[e];
			if (dist[v] === -1) {
				dist[v] = d + 1;
				queue[tail++] = v;
			}
		}
	}
	return result;
}

/**
 * Exact normalized unweighted undirected Brandes betweenness centrality.
 *
 * Uses flat CSR adjacency arrays, reverse-BFS distance matching
 * (`dist[v] === dist[w] - 1`) to avoid per-node predecessor arrays, and exact
 * false-twin equivalence-class contraction: non-adjacent vertices with the
 * identical neighbor set share isomorphic shortest-path DAGs (including all
 * degree-1 leaves sharing a neighbor). Collapsing each twin class into one
 * weighted super-node reduces BFS sources from ~2,700 to ~550 with exact
 * Brandes values.
 */
function brandesNormalized(g: CompactGraph): Float64Array {
	const n = g.order;
	const cb = new Float64Array(n);
	if (n <= 2) return cb;

	const { offsets, adj } = g;

	// Group vertices by sorted neighbor list (false-twin equivalence classes).
	// Two vertices with identical neighbor lists are never adjacent to each
	// other (simple graph, no self-loops).
	const classOf = new Int32Array(n);
	classOf.fill(-1);
	const classMembers: number[][] = [];
	const sigToClass = new Map<string, number>();

	for (let u = 0; u < n; u++) {
		const start = offsets[u];
		const end = offsets[u + 1];
		if (start === end) continue;
		const deg = end - start;
		let sig: string;
		if (deg === 1) {
			sig = String(adj[start]);
		} else {
			const nbrs = Array.from(adj.subarray(start, end));
			nbrs.sort((a, b) => a - b);
			sig = nbrs.join(',');
		}
		let c = sigToClass.get(sig);
		if (c === undefined) {
			c = classMembers.length;
			sigToClass.set(sig, c);
			classMembers.push([u]);
		} else {
			classMembers[c].push(u);
		}
		classOf[u] = c;
	}

	const cn = classMembers.length;
	if (cn === 0) return cb;

	const mult = new Int32Array(cn);
	for (let c = 0; c < cn; c++) mult[c] = classMembers[c].length;

	// Build quotient CSR adjacency over twin classes (deduplicating edges
	// between classes).
	const qOffsets = new Int32Array(cn + 1);
	const qLists: number[][] = new Array(cn);
	const seen = new Int32Array(cn);
	seen.fill(-1);
	let totalEdges = 0;

	for (let c = 0; c < cn; c++) {
		const rep = classMembers[c][0];
		const start = offsets[rep];
		const end = offsets[rep + 1];
		const list: number[] = [];
		for (let e = start; e < end; e++) {
			const nc = classOf[adj[e]];
			if (nc >= 0 && seen[nc] !== c) {
				seen[nc] = c;
				list.push(nc);
			}
		}
		qLists[c] = list;
		totalEdges += list.length;
		qOffsets[c + 1] = totalEdges;
	}

	const qAdj = new Int32Array(totalEdges);
	for (let c = 0; c < cn; c++) {
		const list = qLists[c];
		let pos = qOffsets[c];
		for (let i = 0; i < list.length; i++) qAdj[pos++] = list[i];
	}

	const qCb = new Float64Array(cn);
	const dist = new Int32Array(cn);
	dist.fill(-1);
	const queue = new Int32Array(cn);
	const sigma = new Float64Array(cn);
	const delta = new Float64Array(cn);

	for (let s = 0; s < cn; s++) {
		const sStart = qOffsets[s];
		const sEnd = qOffsets[s + 1];
		if (sStart === sEnd) continue;

		dist[s] = 0;
		sigma[s] = 1;

		let head = 0;
		let tail = 0;
		queue[tail++] = s;

		while (head < tail) {
			const v = queue[head++];
			const nextD = dist[v] + 1;
			// Source s represents one active starting vertex; every other class
			// v provides mult[v] parallel shortest-path channels.
			const outSigma = v === s ? 1 : mult[v] * sigma[v];
			const end = qOffsets[v + 1];
			for (let e = qOffsets[v]; e < end; e++) {
				const w = qAdj[e];
				const dw = dist[w];
				if (dw < 0) {
					dist[w] = nextD;
					sigma[w] = outSigma;
					queue[tail++] = w;
				} else if (dw === nextD) {
					sigma[w] += outSigma;
				}
			}
		}

		const ms = mult[s];

		// Sibling twins of source s (the other ms - 1 copies) sit at distance 2
		// via all neighbors of s, adding (ms - 1) / totalNbrs to each neighbor's
		// single-copy delta.
		if (ms > 1) {
			let totalNbrs = 0;
			for (let e = sStart; e < sEnd; e++) totalNbrs += mult[qAdj[e]];
			const sibShare = (ms - 1) / totalNbrs;
			for (let e = sStart; e < sEnd; e++) delta[qAdj[e]] += sibShare;
		}

		for (let i = tail - 1; i > 0; i--) {
			const w = queue[i];
			const dw = delta[w];
			const targetD = dist[w] - 1;
			const coeff = (mult[w] * (1 + dw)) / sigma[w];
			const end = qOffsets[w + 1];
			for (let e = qOffsets[w]; e < end; e++) {
				const v = qAdj[e];
				if (dist[v] === targetD) {
					delta[v] += sigma[v] * coeff;
				}
			}
			qCb[w] += ms * dw;
		}

		for (let i = 0; i < tail; i++) {
			const v = queue[i];
			dist[v] = -1;
			sigma[v] = 0;
			delta[v] = 0;
		}
	}

	// Undirected Brandes counts each unordered pair twice; normalization by
	// (n - 1)(n - 2) / 2 cancels the factor of 2.
	const scale = 1 / ((n - 1) * (n - 2));
	for (let c = 0; c < cn; c++) {
		const val = qCb[c] * scale;
		const members = classMembers[c];
		for (let i = 0; i < members.length; i++) cb[members[i]] = val;
	}
	return cb;
}

/**
 * The six structural indices, memoised (spec §14.3).
 *
 * Rankings calls this from a `$derived`, which already recomputes only when its
 * reactive dependencies change — but toggling a layer off and back on, or
 * switching between snapshot and all-time, re-runs the whole pipeline unless
 * recent keys stay cached. The result is returned by reference and callers must
 * treat it as read-only.
 */
const MAX_MEMO = 8;
const _memo = new Map<string, IndexScores[]>();

export function computeIndices(opts: IndexOptions): IndexScores[] {
	const key = [opts.t, opts.basisFloor, opts.allTime ? 1 : 0, [...opts.layers].sort().join(',')].join('|');
	const hit = _memo.get(key);
	if (hit) return hit;
	const result = computeIndicesUncached(opts);
	if (_memo.size >= MAX_MEMO) {
		const oldest = _memo.keys().next().value;
		if (oldest !== undefined) _memo.delete(oldest);
	}
	_memo.set(key, result);
	return result;
}

/**
 * Drop the memoised result. The memo key deliberately excludes the basis
 * discount (it is a property of the parameters, not of the view), so an
 * audit that perturbs `index.discount` in memory must reset the memo between
 * runs or it would keep returning the baseline. The sensitivity harness
 * (scripts/sensitivity.ts, roadmap M3) is the only caller.
 */
export function clearIndicesMemo() {
	_memo.clear();
}

function computeIndicesUncached(opts: IndexOptions): IndexScores[] {
	const { documented: documentedGraph, full: fullGraph } = buildGraphs(opts);

	const distToPresidency = hopsFrom(documentedGraph, 'presidency');
	const central = brandesNormalized(fullGraph);

	let maxBetween = 0.0001;
	for (let i = 0; i < central.length; i++) {
		if (central[i] > maxBetween) maxBetween = central[i];
	}

	// Group filtered positions by holder once in O(P) instead of scanning
	// ds.positions for every person (O(N * P)). Built locally so in-memory
	// perturbations of ds.positions (sensitivity.ts) are reflected.
	type Pos = (typeof ds.positions)[number];
	const heldByPerson = new Map<string, Pos[]>();
	for (const p of ds.positions) {
		if (!meetsBasis(p.basis as Basis, opts.basisFloor)) continue;
		if (!opts.layers.has(p.layer as Layer)) continue;
		let list = heldByPerson.get(p.holder);
		if (!list) {
			list = [];
			heldByPerson.set(p.holder, list);
		}
		list.push(p);
	}

	// Accumulate influence-family edge sums once in O(R) instead of O(N * R).
	const influenceSum = new Map<string, number>();
	for (const rel of ds.relationships) {
		if (!INFLUENCE_FAMILY.has(rel.type as string)) continue;
		const strength = (rel as { influence?: { strength?: number } }).influence?.strength;
		if (!strength) continue;
		const contrib = strength * basisDiscount(rel.basis as Basis) * 0.35;
		influenceSum.set(rel.from, (influenceSum.get(rel.from) ?? 0) + contrib);
		if (rel.to !== rel.from) {
			influenceSum.set(rel.to, (influenceSum.get(rel.to) ?? 0) + contrib);
		}
	}

	const scores: IndexScores[] = [];
	const { nodeIndex: fullNodeIndex, nodeIds: fullNodeIds, offsets: fullOffsets, adj: fullAdj } = fullGraph;

	for (const person of ds.people) {
		const layers = person.layers as Layer[];
		if (!layers.some((l) => opts.layers.has(l))) continue;

		const held = heldByPerson.get(person.id) ?? [];
		const relevant = opts.allTime ? held : held.filter((p) => possiblyActive(p.interval, opts.t));

		// A person with no post at this instant is not on the board. Their history
		// still exists and is reachable, but a snapshot ranking should reflect the
		// snapshot.
		if (relevant.length === 0 && !opts.allTime) continue;

		let authority = 0;
		let topRole: { authority: number; title: string; id: string } | null = null;
		for (const p of relevant) {
			if (p.authority > authority) authority = p.authority;
			if (!topRole || p.authority > topRole.authority) {
				topRole = { authority: p.authority, title: p.roleTitle, id: p.role };
			}
		}

		const hops = distToPresidency.get(person.id) ?? null;
		const proximity = hops === null ? 0 : Math.max(0, 100 - (hops - 1) * 28);

		let years = 0;
		let spanStart = CUTOFF;
		for (const p of held) {
			years += p.years;
			if (p.interval.startEarliest < spanStart) spanStart = p.interval.startEarliest;
		}
		let spanEnd = spanStart;
		for (const p of held) {
			const end = p.interval.endLatest ?? CUTOFF;
			if (end > spanEnd) spanEnd = end;
		}
		let rupturesSurvived = 0;
		for (const r of RUPTURES) {
			if (r > spanStart && r < spanEnd) rupturesSurvived++;
		}
		const survival = Math.min(100, years * 3.2 + rupturesSurvived * 12);

		const fullIdx = fullNodeIndex.get(person.id);
		const brokerage = ((fullIdx !== undefined ? central[fullIdx] : 0) / maxBetween) * 100;

		// Denominator is the number of layers currently ENABLED, not a fixed constant.
		// It was hard-coded to 4 when the model had four layers; judicial, civil and
		// foreign were added later and this was never updated, so reach was scored
		// against a range 43% smaller than the real one. Nobody saturated (the widest
		// trajectory in the dataset touches three layers) but every score was inflated —
		// three spheres read as 75/100 instead of 43/100 — which silently over-weighted
		// reach against the other four indices in the composite.
		//
		// Deriving it from the active filter also keeps the score meaningful when the
		// reader narrows the layer set, where the maximum achievable reach is however
		// many layers they left on.
		const distinctLayers = layers.filter((l) => opts.layers.has(l));
		const reach = (distinctLayers.length / Math.max(1, opts.layers.size)) * 100;

		// How many of this person's edges cross a layer boundary. This is the
		// concrete evidence behind a brokerage score.
		let bridgePaths = 0;
		if (fullIdx !== undefined) {
			const end = fullOffsets[fullIdx + 1];
			for (let e = fullOffsets[fullIdx]; e < end; e++) {
				const other = resolveEntity(fullNodeIds[fullAdj[e]]);
				if (!other) continue;
				if (!other.layers.some((l) => distinctLayers.includes(l))) bridgePaths++;
			}
		}

		// Influence (spec §10): the sum of this person's influence-family edges
		// (influence, reported-influence, advisory), each weighted by its authored
		// strength and discounted by how well-evidenced its basis is. Unsubstantiated
		// edges weigh nothing — an influence index computed from documented evidence
		// is the only kind that is honest to publish.
		const influence = Math.min(100, 100 * (influenceSum.get(person.id) ?? 0));

		scores.push({
			personId: person.id,
			authority,
			proximity,
			survival,
			brokerage,
			reach: Math.min(100, reach),
			influence,
			detail: {
				topRole: topRole?.title ?? null,
				topRoleId: topRole?.id ?? null,
				hops,
				years: Math.round(years * 10) / 10,
				rupturesSurvived,
				layers: distinctLayers,
				bridgePaths
			}
		});
	}

	return scores;
}

export const INFLUENCE_FAMILY = new Set(['influence', 'reported-influence', 'advisory']);

/** Basis discount for the influence index: unsubstantiated weighs nothing. */
export const INFLUENCE_BASIS_WEIGHT: Record<Basis, number> = {
	documented: 1,
	reported: 0.55,
	inferred: 0.2,
	unsubstantiated: 0
};

/**
 * The live discount, read from the emitted jurisdiction parameters
 * (dataset.json meta.parameters.index.discount). The exported constant above is
 * the fallback for callers outside the built graph — the shipped values are
 * identical, so behaviour only changes when a fork edits data/parameters.yaml,
 * which is exactly the point: the client and the build can never disagree
 * about what a documented edge weighs.
 */
export function basisDiscount(b: Basis): number {
	const params = ds.meta.parameters;
	const discount = params?.index?.discount;
	return discount ? discount[b] : INFLUENCE_BASIS_WEIGHT[b];
}

export const INDEX_META: Record<IndexKey, { label: string; short: string; blurb: string; derived: string }> = {
	authority: {
		label: 'Formal authority',
		short: 'Authority',
		blurb: 'The constitutional and command weight of the most senior post held.',
		derived: 'From a published, editable weight table. An editorial judgement, openly stated.'
	},
	proximity: {
		label: 'Proximity to the executive',
		short: 'Proximity',
		blurb: 'How few institutional steps separate this person from the presidency.',
		derived: 'Computed: shortest path to the presidency node over documented edges only.'
	},
	survival: {
		label: 'Tenure and survival',
		short: 'Survival',
		blurb: 'Years in senior post, weighted by how many regime ruptures were survived in office.',
		derived: 'Computed purely from position intervals. The most defensible index here.'
	},
	brokerage: {
		label: 'Brokerage',
		short: 'Brokerage',
		blurb: 'How much this person connects parts of the network that would otherwise be separate.',
		derived: 'Computed: normalised betweenness centrality. Surfaces intermediaries over headline names.'
	},
	reach: {
		label: 'Cross-layer reach',
		short: 'Reach',
		blurb: 'How many of the analytical layers — security, political, economic, media, judicial, civil society, foreign — the person operates in.',
		derived:
			'Computed from layer membership, as a share of the layers currently enabled. Narrowing the layer filter changes the denominator.'
	},
	influence: {
		label: 'Evidenced influence',
		short: 'Influence',
		blurb: 'How many evidenced routes of influence connect to this person, weighted by strength and basis.',
		derived:
			'Computed from documented influence edges in the graph. Reads: how many evidenced routes. Not a judgement of who truly runs the country.'
	}
};

export function composite(score: IndexScores, weights: Record<IndexKey, number>): number {
	let total = 0;
	let sum = 0;
	for (const key of INDEX_KEYS) {
		total += score[key] * weights[key];
		sum += weights[key];
	}
	return sum === 0 ? 0 : total / sum;
}

export function personName(id: string): string {
	return personById.get(id)?.name_en ?? id;
}
