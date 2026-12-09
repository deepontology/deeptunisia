/**
 * Independent-origin counting (Phase 7, V29) and origin-class resolution (D3).
 *
 * Re-exported from `deepepisteme/kernel` so the build and tests share one
 * implementation with the engine.
 */
export {
	normalisePublisher,
	originHost,
	countOrigins,
	ORIGIN_RULES,
	ORIGIN_CLASS,
	originOf,
	restsOn,
	type LineageStep,
	type EvidenceLike,
	type OriginClass,
	type OriginRule
} from 'deepepisteme/kernel';
