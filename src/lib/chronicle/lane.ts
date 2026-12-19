/**
 * Pointer-picking geometry for the Chronicle's events lane.
 *
 * The lane draws every mark with `pointer-events: none` and owns picking on its
 * background rect. That only works if the picker measures against the same
 * screen positions the lane actually paints: clusters sit at the mean of their
 * members, clamped inside the plot, and a badge is an opaque chip wider than a
 * point. Scoring every item by its raw anchor let a nearby rupture diamond win
 * over the badge the reader had clicked, and made edge-clamped badges
 * unclickable. Shared here so the render and the picker cannot drift apart.
 *
 * Pure by construction: no Svelte, no dataset import.
 */

/** Anchors closer than this on screen collapse into one cluster badge. */
export const CLUSTER_PX = 14;

export type LanePickItem =
	| { kind: 'mark'; x: number }
	| { kind: 'cluster'; x: number; members: readonly unknown[] }
	| { kind: 'span'; x0: number; x1: number };

/** Badge width for a cluster of `count` events. */
export function clusterWidth(count: number): number {
	return Math.max(18, Math.min(36, 14 + String(count).length * 7));
}

/** Badge centre x, clamped inside the plot the same way the lane draws it. */
export function clusterX(x: number, count: number, plotW: number): number {
	const w = clusterWidth(count);
	return Math.max(w / 2 + 6, Math.min(plotW - w / 2 - 8, x));
}

/** Point or diamond centre x, clamped inside the plot the same way the lane draws it. */
export function markX(x: number, plotW: number): number {
	return Math.max(6, Math.min(plotW - 6, x));
}

/**
 * Resolve a pointer press in lane-local coordinates to the item the reader
 * meant. Badges are opaque and drawn over the marks, so a press inside one
 * opens that cluster. Otherwise the nearest item within `pickR` wins, with
 * spans exact-hit on their own thin track and every anchor taken from its drawn
 * position.
 */
export function pickLane<T extends LanePickItem>(
	items: readonly T[],
	px: number,
	py: number,
	plotW: number,
	pointMid: number,
	spanMid: number,
	pickR: number
): T | null {
	let badge: T | null = null;
	let badgeD = Infinity;
	for (const it of items) {
		if (it.kind !== 'cluster') continue;
		const count = it.members.length;
		const w = clusterWidth(count);
		const cx = clusterX(it.x, count, plotW);
		if (px >= cx - w / 2 && px <= cx + w / 2 && py >= pointMid - 8 && py <= pointMid + 8) {
			const d = Math.abs(px - cx);
			if (d < badgeD) {
				badgeD = d;
				badge = it;
			}
		}
	}
	if (badge) return badge;

	let best: T | null = null;
	let bestD = Infinity;
	for (const it of items) {
		if (it.kind === 'span') {
			// In its own thin band and within its body: exact hit.
			if (py >= spanMid - 7 && py <= spanMid + 7 && px >= it.x0 - 4 && px <= it.x1 + 4) return it;
			const cx = Math.max(it.x0, Math.min(px, it.x1));
			const d = Math.hypot(px - cx, py - spanMid);
			if (d < bestD) {
				bestD = d;
				best = it;
			}
		} else {
			const ax = it.kind === 'cluster' ? clusterX(it.x, it.members.length, plotW) : markX(it.x, plotW);
			const d = Math.hypot(px - ax, py - pointMid);
			if (d < bestD) {
				bestD = d;
				best = it;
			}
		}
	}
	return bestD <= pickR ? best : null;
}
