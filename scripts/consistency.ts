/**
 * Narrative-to-canonical consistency check (v0.1.3 plan, milestone M2).
 *
 * Re-exported from `deepepisteme/atlas` so the build and tests share one
 * implementation with the engine.
 */
export {
	checkNarrative,
	unreferencedCount,
	type NarrativeReference,
	type NarrativeClaim,
	type CanonicalPosition,
	type ConsistencyIssue,
	type ConsistencyReport
} from 'deepepisteme/atlas';
