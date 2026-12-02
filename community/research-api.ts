/**
 * The research submission API.
 *
 * Handles everything under /api/studies (contract §4), routed here by api.ts
 * before that module's other branches. Reads — the registry, a study, an
 * instrument, a count — are unauthenticated and unlimited, for the same reason
 * the community reads are: throttling readers means identifying readers, and
 * what a person is willing to tell a survey about their politics is the most
 * sensitive thing they will hand this site.
 *
 * Submissions follow the refusal ladder in contract §4, in order: parse (capped)
 * → study exists → study fielding → submission gate → storage → honeypot → bot
 * challenge → rate limit → assignment → completion floor → validateSubmission →
 * receipt → insert. Each refusal is the honest one for its cause; the order
 * matters because a caller acts differently on "not open yet" than on "you
 * answered wrong". The gate is the master RESEARCH_OPEN and, when it is set,
 * the per-study allowlist RESEARCH_ACCEPT (see gateOpenFor).
 *
 * LOCAL DEVELOPMENT ONLY. RESEARCH_DEV_STUDY (read in community/server.ts) names
 * one study by slug or id: the API treats it as fielding and accepts its
 * submissions without a bot challenge, so the runner can be answered end to end
 * before the canonical registry leaves `design`. The Worker never reads the
 * variable, so production cannot take the branch. The response carries the
 * effective status and nothing else about the override.
 *
 * THE ADDRESS RULE. The client address reaches this module as an opaque string,
 * is used for exactly two things — the rate-limit bucket and the injected
 * verifier's argument — and is never logged, never stored, and never sent to the
 * Turnstile siteverify endpoint. Nothing in research-schema.sql could hold it.
 */
import type { Env } from './api.ts';
import type { Db } from './db.ts';
import type { LiveCache, LiveCacheEntry } from './live-cache.ts';
import { bucketKey, consume, RateLimitError, type BucketStore } from './ratelimit.ts';
import { checkHoneypot, AbuseError } from './abuse.ts';
import {
	validateSubmission,
	type RuntimeInstrument,
	type StudiesRegistry
} from './research-contract.ts';
import { aggregateResponses, aggregateSeries, applyExclusions, applyPublicationFloor, channelCode, hasScoringIndex, periodOf } from './research-scoring.ts';
import {
	commitMonth,
	periodStart,
	previousPeriod,
	releaseRow,
	type MonthCommitment,
	type Tally
} from './research-commitment.ts';

/** What the research handler needs from its caller, per request. */
export interface ResearchContext {
	/** Opaque client address; consumed by the rate limiter only. */
	clientAddress: string;
	/** Where rate-limit buckets live (the community DB). */
	bucketStore: BucketStore;
	now: number;
}

const MAX_BODY = 20_000;
const MAX_RECEIPT = 64;

class ResearchError extends Error {
	constructor(
		message: string,
		readonly status: number,
		/** Whole milliseconds a refused client should wait, when the refusal has a clock. */
		readonly retryAfterMs?: number
	) {
		super(message);
	}
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
	});

// ---------------------------------------------------------------------------
// Live results (study 002 runs fully live; index-spec §7).
//
// Aggregates only: no row, receipt, locale or timestamp finer than an hour
// leaves this function. The channels are read and never sent: they are counted
// into the three shares of the link check (research-scoring.ts) and stay here. Rows are read for the instrument hash the study
// currently fields, so a wave is exactly one instrument version. The bootstrap
// seed is fixed, so the same rows always give the same interval and a reader
// refreshing the page never sees the numbers jitter without new data.
//
// The computed payload is then shared rather than recomputed per request: one
// computation per study and instrument hash per LIVE_MAX_AGE_SECONDS, stored
// through the injected cache (community/live-cache.ts), and the stored body is
// served byte for byte so a cached read is the same response a computed one
// would have been.
// ---------------------------------------------------------------------------

const LIVE_STATUSES = new Set(['fielding', 'closed', 'analyzed', 'published']);
/**
 * How long one computed live payload is reused, in seconds, and the age the
 * response header advertises with it.
 *
 * Reading and scoring every response row for the current instrument hash is
 * the most expensive thing this API does, and the cost grows with the answers:
 * at thousands of rows a recompute is a fraction of a second, at tens of
 * thousands it spends a Worker's CPU limit and a share of the D1 daily read
 * quota, per request. Sharing the payload makes it one computation per study
 * per minute instead of one per reader, and a figure up to a minute old is
 * what a live page means here.
 */
const LIVE_MAX_AGE_SECONDS = 60;
const LIVE_SEED = 20261007;
const LIVE_RESAMPLES = 1000;
const HOUR_MS = 3_600_000;
const SERIES_HOURS = 72;

async function liveResults(db: Db, study: StudySummary, instrument: RuntimeInstrument, now: number) {
	const spec = instrument.scoring;
	if (!hasScoringIndex(spec)) throw new Error('live results require an index scoring block');
	const { results } = await db
		.prepare(
			`SELECT answers, completion_ms, submitted_at, channel, revision FROM research_responses
			 WHERE study_id = ? AND instrument_hash = ?`
		)
		.bind(study.id, instrument.hash)
		.all<{ answers: string; completion_ms: number; submitted_at: number; channel: string; revision: string | null }>();

	const conditions = Object.fromEntries(
		instrument.items.filter((item) => item.showIf !== undefined).map((item) => [item.id, item.showIf!])
	);
	const aggregate = { seed: LIVE_SEED, resamples: LIVE_RESAMPLES, conditions };
	const rows = (results ?? []).map((r) => ({
		answers: safeAnswers(r.answers),
		completionMs: r.completion_ms,
		submittedAt: r.submitted_at,
		// Read by the link check, which returns shares and never a code.
		channel: r.channel,
		// Read by the repeat check, which returns counts.
		revision: r.revision ?? null
	}));
	const { kept, exclusions } = applyExclusions(spec, rows);

	// Submissions per hour, every row (excluded ones too), so a flood is visible
	// to every reader whether or not the rules caught it.
	const firstHour = Math.floor(now / HOUR_MS) - (SERIES_HOURS - 1);
	const perHour = new Array<number>(SERIES_HOURS).fill(0);
	for (const row of rows) {
		const slot = Math.floor(row.submittedAt / HOUR_MS) - firstHour;
		if (slot >= 0 && slot < SERIES_HOURS) perHour[slot] += 1;
	}

	return {
		study: study.id,
		instrument: { id: instrument.id, version: instrument.version, hash: instrument.hash },
		generated_at: new Date(now).toISOString(),
		received: rows.length,
		exclusions,
		submissions_per_hour: { start: new Date(firstHour * HOUR_MS).toISOString(), counts: perHour },
		// The month's counters and fingerprint, and last month's final ones, as
		// the daily ledger records them (research-commitment.ts).
		commitments: await commitments(db, study, instrument, now),
		// Everything is computed, then the publication floor decides what leaves:
		// below it only counts do (research-scoring.ts, applyPublicationFloor).
		...applyPublicationFloor(
			spec,
			aggregateResponses(spec, kept, aggregate),
			// The monthly index: every month from the first month of fielding to
			// this one, each with its own figures and the filtered level.
			aggregateSeries(spec, kept, {
				...aggregate,
				now,
				firstPeriod: study.fielding_start ? study.fielding_start.slice(0, 7) : undefined
			})
		)
	};
}

/** The UTC offset a study counts its months in: the series' own, or Tunisia time. */
function tallyOffset(instrument: RuntimeInstrument | null | undefined): number {
	const scoring = instrument?.scoring;
	return (hasScoringIndex(scoring) ? scoring.series?.utc_offset_minutes : undefined) ?? 60;
}

/**
 * This month's commitment and last month's. Every stored row of the study in
 * those two months is read, whatever instrument version it answered, because
 * the fingerprint is over what the month holds, not over one wave. Last month is
 * closed, so its entry no longer changes: it is the one a release is checked
 * against.
 */
async function commitments(
	db: Db,
	study: StudySummary,
	instrument: RuntimeInstrument,
	now: number
): Promise<{ current: MonthCommitment; previous: MonthCommitment }> {
	const offset = tallyOffset(instrument);
	const current = periodOf(now, offset);
	const previous = previousPeriod(current);
	// The rows and the counters in ONE statement, so both are read from the same
	// moment: two queries would let a submission land between them and publish a
	// correct month as unbalanced, which the daily job would then record forever.
	const { results: both } = await db
		.prepare(
			`SELECT 'row' AS kind, answers, completion_ms, submitted_at, locale, instrument_hash, revision,
			        NULL AS period, NULL AS received, NULL AS withdrawn, NULL AS replaced
			   FROM research_responses WHERE study_id = ? AND submitted_at >= ?
			 UNION ALL
			 SELECT 'tally', NULL, NULL, NULL, NULL, NULL, NULL, period, received, withdrawn, replaced
			   FROM research_tally WHERE study_id = ? AND period IN (?, ?)`
		)
		.bind(study.id, periodStart(previous, offset), study.id, current, previous)
		.all<{
			kind: 'row' | 'tally';
			answers: string;
			completion_ms: number;
			submitted_at: number;
			locale: string;
			instrument_hash: string;
			revision: string | null;
			period: string;
			received: number;
			withdrawn: number;
			replaced: number;
		}>();
	const results = (both ?? []).filter((r) => r.kind === 'row');
	const tallies = { results: (both ?? []).filter((r) => r.kind === 'tally') };
	const byPeriod = new Map<string, ReturnType<typeof releaseRow>[]>([
		[current, []],
		[previous, []]
	]);
	for (const r of results ?? []) {
		const period = periodOf(r.submitted_at, offset);
		byPeriod.get(period)?.push(
			releaseRow(instrument.scoring, {
				period,
				instrument_hash: r.instrument_hash,
				locale: r.locale,
				revision: r.revision ?? null,
				completion_ms: r.completion_ms,
				answers: safeAnswers(r.answers)
			})
		);
	}
	const tallyOf = (period: string): Tally => {
		const row = (tallies.results ?? []).find((t) => t.period === period);
		return { received: row?.received ?? 0, withdrawn: row?.withdrawn ?? 0, replaced: row?.replaced ?? 0 };
	};
	return {
		current: await commitMonth(current, false, tallyOf(current), byPeriod.get(current)!),
		previous: await commitMonth(previous, true, tallyOf(previous), byPeriod.get(previous)!)
	};
}

/** One counter of a month's tally, raised by one. */
function bumpTally(db: Db, studyId: string, period: string, counter: 'received' | 'withdrawn' | 'replaced') {
	return db
		.prepare(
			`INSERT INTO research_tally (study_id, period, ${counter}) VALUES (?, ?, 1)
			 ON CONFLICT (study_id, period) DO UPDATE SET ${counter} = ${counter} + 1`
		)
		.bind(studyId, period);
}

/**
 * Raise a counter only if the row is still there, in the batch that deletes it
 * (and before the delete). A batch is one transaction, so of two overlapping
 * withdrawals or replacements of the same receipt only the first finds the row:
 * the second counts nothing and deletes nothing, and the month's sum holds.
 */
function bumpTallyIfStored(
	db: Db,
	studyId: string,
	period: string,
	counter: 'withdrawn' | 'replaced',
	receipt: string
) {
	return db
		.prepare(
			`INSERT INTO research_tally (study_id, period, ${counter})
			 SELECT ?, ?, 1 WHERE EXISTS (SELECT 1 FROM research_responses WHERE receipt = ? AND study_id = ?)
			 ON CONFLICT (study_id, period) DO UPDATE SET ${counter} = ${counter} + 1`
		)
		.bind(studyId, period, receipt, studyId);
}

/** A stored answers column that fails to parse counts as an empty response. */
function safeAnswers(raw: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(raw);
		return isRecord(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

/**
 * The live response, byte for byte: a computed body, or the cached one.
 *
 * The header carries the seconds the body may still be served for. An entry was
 * computed at most LIVE_MAX_AGE_SECONDS before, so advertising the whole
 * lifetime again would let a browser hold a figure it fetched just before the
 * entry expired for nearly twice as long as this endpoint promises: the
 * remaining lifetime is what is left, and never less than a second, so a body
 * that is about to be recomputed is still usable for a moment.
 */
const livePayload = (body: string, secondsLeft = LIVE_MAX_AGE_SECONDS) =>
	new Response(body, {
		status: 200,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': `public, max-age=${Math.max(1, Math.ceil(secondsLeft))}`
		}
	});

/**
 * The payload stored under a key, or null when nothing fresh is there.
 *
 * A cache that cannot be read counts as a cache with nothing in it: the
 * recompute that follows is what this endpoint did before the entry existed,
 * so a failing cache costs a read and never a wrong answer.
 */
async function cachedEntry(cache: LiveCache | undefined, key: string): Promise<LiveCacheEntry | null> {
	if (!cache) return null;
	try {
		return await cache.get(key);
	} catch {
		return null;
	}
}

/** Store one computed payload; a cache that refuses the write is left behind. */
async function storeEntry(cache: LiveCache | undefined, key: string, entry: LiveCacheEntry): Promise<void> {
	if (!cache) return;
	try {
		await cache.put(key, entry);
	} catch {
		// The next reader recomputes, exactly as every reader did before the
		// entry existed.
	}
}

/**
 * The computations running right now, by cache key, with the moment each began.
 *
 * Readers that miss the cache together would otherwise each read and score the
 * whole table before the first of them stored anything, which is the burst
 * this endpoint cannot afford. The first miss starts the work and the rest wait
 * on its promise, so one isolate computes a payload once per key. Across
 * instances the edge cache is what bounds it to one computation per instance
 * per minute, exactly as it already does for the stored entry.
 */
const liveInFlight = new Map<string, { started: number; pending: Promise<string> }>();

/**
 * How long a reader waits on a computation another request started, in
 * milliseconds, before running its own.
 *
 * The shared work belongs to the request that started it. When that request is
 * cancelled, because its reader closed the page, the runtime may drop the work,
 * and its promise then never settles and is never released: without a limit,
 * every later miss on the isolate would wait on it for as long as the isolate
 * lives. A computation takes a few seconds at most, so a reader stops waiting
 * once the shared one is ten seconds old and computes the payload itself,
 * and a computation already that old when a reader arrives is not waited on
 * at all.
 */
const LIVE_SHARED_WAIT_MS = 10_000;

/** The shared payload, or null once `ms` have passed without it. */
function waitFor(pending: Promise<string>, ms: number): Promise<string | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), ms);
	});
	return Promise.race([pending, deadline]).finally(() => clearTimeout(timer));
}

/**
 * The serialized payload for one cache key, computed once per burst of readers.
 *
 * The promise leaves the map as soon as it settles, so a reader arriving after
 * the work is done finds the stored entry rather than a finished promise, and a
 * computation that fails costs one recompute instead of wedging the key for the
 * rest of the minute. A computation that never settles costs a reader at most
 * `waitMs`: the reader that gives up on it takes the key over, so the readers
 * after it share the new computation instead of the lost one.
 */
export async function computeLive(
	key: string,
	compute: () => Promise<string>,
	waitMs = LIVE_SHARED_WAIT_MS
): Promise<string> {
	const running = liveInFlight.get(key);
	if (running) {
		const left = waitMs - (Date.now() - running.started);
		if (left > 0) {
			const shared = await waitFor(running.pending, left);
			if (shared !== null) return shared;
		}
	}
	const entry = { started: Date.now(), pending: compute() };
	const release = () => {
		if (liveInFlight.get(key) === entry) liveInFlight.delete(key);
	};
	// Both outcomes: a computation that fails releases its key as well, so the
	// next reader recomputes rather than waiting on a rejected promise. A lost
	// computation that settles after a reader took its key over releases
	// nothing, because the key is no longer its own.
	entry.pending.then(release, release);
	liveInFlight.set(key, entry);
	return entry.pending;
}

// ---------------------------------------------------------------------------
// Registry reading. The registry is build output (contract §3); these guards
// keep a malformed entry from reaching a respondent instead of assuming it.
// ---------------------------------------------------------------------------

interface StudySummary {
	id: string;
	slug: string;
	status: string;
	title_en: string;
	instrument_versions: Array<{ id: string; version: string }>;
	/** First day of fielding (YYYY-MM-DD), when the registry records one. */
	fielding_start: string | null;
}

function asStudy(value: unknown): StudySummary | null {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const s = value as Record<string, unknown>;
	if (typeof s.id !== 'string' || typeof s.slug !== 'string' || typeof s.status !== 'string') {
		return null;
	}
	const versions = Array.isArray(s.instrument_versions)
		? s.instrument_versions.filter(
				(v): v is { id: string; version: string } => {
					if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
					const r = v as Record<string, unknown>;
					return typeof r.id === 'string' && typeof r.version === 'string';
				}
			)
		: [];
	return {
		id: s.id,
		slug: s.slug,
		status: s.status,
		title_en: typeof s.title_en === 'string' ? s.title_en : s.id,
		instrument_versions: versions,
		fielding_start: fieldingStart(s.fielding_window)
	};
}

function fieldingStart(window: unknown): string | null {
	if (!window || typeof window !== 'object' || Array.isArray(window)) return null;
	const start = (window as Record<string, unknown>).start;
	if (start instanceof Date) return start.toISOString().slice(0, 10);
	return typeof start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : null;
}

function findStudy(registry: StudiesRegistry, slug: string): StudySummary | null {
	for (const entry of registry.studies) {
		const study = asStudy(entry);
		if (study && study.slug === slug) return study;
	}
	return null;
}

function instrumentFor(registry: StudiesRegistry, study: StudySummary): RuntimeInstrument | null {
	const first = study.instrument_versions[0];
	if (!first) return null;
	return registry.instruments[`${first.id}@${first.version}`] ?? null;
}

/**
 * Is the local dev fielding override pointed at this study?
 *
 * RESEARCH_DEV_STUDY is set only by the local server (community/server.ts),
 * which warns at startup; the Worker does not read it. Matching on slug or id
 * lets an operator name the study the same way the site or the registry does.
 */
function isDevFielding(env: Env, study: StudySummary): boolean {
	const dev = env.RESEARCH_DEV_STUDY;
	return Boolean(dev) && (dev === study.slug || dev === study.id);
}

/**
 * The status this API acts on. Normally the declared status; under the local
 * dev override, `fielding` for the one study named. The registry entry itself
 * is never rewritten, and no response says why the status differs.
 */
function effectiveStatus(env: Env, study: StudySummary): string {
	return isDevFielding(env, study) ? 'fielding' : study.status;
}

/**
 * The studies named by RESEARCH_ACCEPT, or null when the variable is unset.
 *
 * A set means submissions are open only for the studies it names, by slug or
 * by registry id. Unset, blank or absent keeps the behaviour every earlier
 * deploy had: with RESEARCH_OPEN=1, every fielding study accepts. That default
 * is deliberate. Deploying this code must not close the police study, and the
 * new variable is what turns one study on without touching another. A name
 * that matches no study simply admits nothing, which is the safe direction.
 */
function acceptedStudies(env: Env): Set<string> | null {
	const raw = env.RESEARCH_ACCEPT;
	if (typeof raw !== 'string') return null;
	const names = raw
		.split(',')
		.map((name) => name.trim())
		.filter((name) => name.length > 0);
	return names.length > 0 ? new Set(names) : null;
}

/**
 * Is the submission gate open for this study?
 *
 * RESEARCH_OPEN is the master switch: anything but '1' closes every study,
 * which is the emergency stop the deploy script already understands. Inside
 * that, RESEARCH_ACCEPT, when set, is the per-study allowlist: a fielding study
 * not named there does not accept, and naming one study never opens or closes
 * another. When it is unset the master alone decides, exactly as before, so a
 * deploy that does not set the new variable changes no study's answer.
 */
function gateOpenFor(env: Env, study: StudySummary): boolean {
	if (env.RESEARCH_OPEN !== '1') return false;
	const accepted = acceptedStudies(env);
	if (accepted === null) return true;
	return accepted.has(study.slug) || accepted.has(study.id);
}

/**
 * Is this study taking responses right now?
 *
 * The status a page shows and the gate a respondent meets are different facts:
 * a submission needs the study fielding, the submission gate open, and storage
 * to put the answer in. The registry carries only the first, so a paused or
 * unconfigured study reads as `fielding` and refuses the respondent only once
 * every question is answered. This is the flag the survey runner and the
 * participation links decide on instead, and it names no reason to anyone.
 */
function acceptingResponses(env: Env, study: StudySummary): boolean {
	return effectiveStatus(env, study) === 'fielding' && gateOpenFor(env, study) && env.RESEARCH_DB !== undefined;
}

/** Parse and cap the body once, for every route that takes one (contract §4). */
async function readBody(request: Request): Promise<Record<string, unknown>> {
	const tooLarge = () => new ResearchError(`the request body is larger than ${MAX_BODY} bytes`, 400);
	// A declared length over the cap is refused before a byte is read.
	const declared = Number(request.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > MAX_BODY) throw tooLarge();
	// The body is read in chunks and abandoned the moment it passes the cap, so
	// an unauthenticated caller cannot make the Worker hold a body of any size
	// (the length header is optional and can lie).
	const chunks: Uint8Array[] = [];
	let size = 0;
	const reader = request.body?.getReader();
	if (reader) {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > MAX_BODY) {
				await reader.cancel().catch(() => {});
				throw tooLarge();
			}
			chunks.push(value);
		}
	}
	const raw = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		raw.set(chunk, offset);
		offset += chunk.byteLength;
	}
	try {
		const parsed: unknown = JSON.parse(new TextDecoder().decode(raw));
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new Error('not an object');
		}
		return parsed as Record<string, unknown>;
	} catch {
		throw new ResearchError('the request body is not a JSON object', 400);
	}
}

/**
 * The bot challenge (contract §4).
 *
 * True = verified, false = failed, null = nothing configured. The injected
 * verifier (tests) receives the address because its contract says so; the real
 * siteverify call sends the token and the secret alone, so the address never
 * leaves this process either way.
 */
async function verifyHuman(env: Env, token: string, address: string): Promise<boolean | null> {
	if (env.TURNSTILE_VERIFY) return env.TURNSTILE_VERIFY(token, address);
	if (env.TURNSTILE_SECRET) {
		if (!token) return false;
		try {
			const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token })
			});
			const out = (await res.json()) as { success?: boolean };
			return out.success === true;
		} catch {
			return false;
		}
	}
	return null;
}

/**
 * The public Turnstile site key to hand the survey page, or null when the human
 * check is off. The switch is on only when BOTH the secret (which lets the
 * server verify a token) and this site key (which lets the page render the
 * widget) are set. A secret with no site key turns verification on while the page
 * still renders no widget, so every respondent is refused; that is why the secret
 * alone is not treated as "on", and why submit refuses rather than falls back to
 * the proof of work when only the secret is present.
 */
function turnstileSiteKey(env: Env): string | null {
	return env.TURNSTILE_SITEKEY && env.TURNSTILE_SECRET ? env.TURNSTILE_SITEKEY : null;
}

// ---------------------------------------------------------------------------
// The first-party bot check (contract §4)
//
// Study pages make no third-party requests (research/portal/README.md §8), so
// the default challenge is a hash puzzle the client solves in a worker rather
// than a CAPTCHA script fetched from another origin. Turnstile remains the path
// when a secret is configured (verifyHuman above); this is what runs when one
// is not. The puzzle costs a bot about 131k hashes per response, paid in
// advance of the request, and costs a human one solve in the background while
// they read the first question.
// ---------------------------------------------------------------------------

/**
 * The difficulty, in leading zero bits of `sha256(salt + ':' + nonce)`.
 *
 * 17 bits is 2^17 ≈ 131,000 hashes on average: roughly one to three seconds on
 * a mid-range phone, in a worker, while the respondent is still reading. The
 * number is a constant rather than configuration, because a difficulty knob is
 * a tool for turning the cost down to zero at exactly the moment it matters.
 */
const POW_DIFFICULTY = 17;
/** How long a challenge stays valid: long enough for the slowest reader. */
const POW_TTL_MS = 2 * 60 * 60 * 1000;
const POW_SALT_BYTES = 16;

/** A fresh random salt, hex, from the platform CSPRNG. */
function powSalt(): string {
	const bytes = new Uint8Array(POW_SALT_BYTES);
	crypto.getRandomValues(bytes);
	return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The number of leading zero bits in a digest: the proof-of-work score. */
function leadingZeroBits(bytes: Uint8Array): number {
	let bits = 0;
	for (const byte of bytes) {
		if (byte === 0) {
			bits += 8;
			continue;
		}
		bits += Math.clz32(byte) - 24;
		break;
	}
	return bits;
}

/**
 * Constant-time comparison of two hex strings.
 *
 * The signature is derived from a secret, so how many leading characters match
 * must not be readable through timing. The length check is not constant time
 * and does not need to be: the digest is always 64 hex characters, so a length
 * mismatch is a malformed value, never a near-miss.
 */
function constantTimeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

/**
 * Verify the proof of work and spend its salt.
 *
 * Every failure is the same 403 and the same sentence: a caller learns that the
 * check did not pass, never which of the checks noticed. The salt is inserted
 * in this same request, before the response row, so a spent challenge can never
 * back a second response; the primary key is what makes that atomic under
 * concurrent submissions.
 */
async function verifyProofOfWork(
	env: Env,
	study: StudySummary,
	value: unknown,
	db: Db,
	now: number
): Promise<void> {
	if (!isRecord(value)) throw new ResearchError('the bot check failed', 403);
	const { salt, difficulty, expires, sig, nonce } = value;
	if (
		typeof salt !== 'string' ||
		!/^[0-9a-f]{32}$/.test(salt) ||
		typeof difficulty !== 'number' ||
		!Number.isInteger(difficulty) ||
		typeof expires !== 'number' ||
		!Number.isFinite(expires) ||
		typeof sig !== 'string' ||
		typeof nonce !== 'number' ||
		!Number.isInteger(nonce) ||
		nonce < 0
	) {
		throw new ResearchError('the bot check failed', 403);
	}
	const expected = await hmacHex(
		env.ASSIGNMENT_SECRET ?? env.RATE_PEPPER,
		`${study.id}|${salt}|${difficulty}|${expires}`
	);
	if (!constantTimeEqual(sig, expected)) throw new ResearchError('the bot check failed', 403);
	if (!(expires > now)) throw new ResearchError('the bot check failed', 403);
	if (difficulty < POW_DIFFICULTY) throw new ResearchError('the bot check failed', 403);
	const digest = new Uint8Array(
		await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${nonce}`))
	);
	if (leadingZeroBits(digest) < difficulty) throw new ResearchError('the bot check failed', 403);
	// Expired salts are swept on the next insert, one cheap statement; the table
	// is a set of live challenges, not a log.
	await db.prepare('DELETE FROM research_pow_used WHERE expires < ?').bind(now).run();
	try {
		await db
			.prepare('INSERT INTO research_pow_used (salt, expires) VALUES (?, ?)')
			.bind(salt, expires)
			.run();
	} catch {
		// The salt's primary key already exists: this challenge has been spent.
		throw new ResearchError('the bot check failed', 403);
	}
}

// ---------------------------------------------------------------------------
// Arm assignment (contract §10)
//
// The instrument reads hand out the block order and scale direction with an
// HMAC token; submit echoes the token and both values, the server verifies
// them, and the row stores the arms. The client is never trusted to randomize:
// the assignment must be fixed before the respondent sees the first block, so
// assigning at submit time could not control presentation.
// ---------------------------------------------------------------------------

const BLOCK_ORDERS = ['core_first', 'extended_first'] as const;
const SCALE_DIRECTIONS = ['ascending', 'descending'] as const;

type BlockOrder = (typeof BLOCK_ORDERS)[number];
type ScaleDirection = (typeof SCALE_DIRECTIONS)[number];

/** What the runner receives at instrument fetch and sends back at submit. */
export interface RuntimeAssignment {
	blockOrder: BlockOrder;
	scaleDirection: ScaleDirection;
	token: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** HMAC-SHA256 hex over WebCrypto, so the same code runs on Workers and Node. */
async function hmacHex(secret: string, message: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
	return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** 50/50 via the platform CSPRNG; the low bit of one byte is a fair coin. */
function randomBit(): number {
	const bytes = new Uint8Array(1);
	crypto.getRandomValues(bytes);
	return bytes[0] & 1;
}

function assignmentToken(
	env: Env,
	study: StudySummary,
	blockOrder: BlockOrder,
	scaleDirection: ScaleDirection
): Promise<string> {
	return hmacHex(
		env.ASSIGNMENT_SECRET ?? env.RATE_PEPPER,
		`${study.id}|${blockOrder}|${scaleDirection}`
	);
}

/** A fresh assignment for an instrument read. */
async function makeAssignment(
	env: Env,
	study: StudySummary,
	instrument: RuntimeInstrument
): Promise<RuntimeAssignment> {
	// An arm is randomized only when the instrument declares that experiment.
	// Otherwise every respondent gets the control arm, which is what they are
	// actually shown, so the stored row never records an experiment that did
	// not run.
	const declares = (id: string) => instrument.experiments.some((e) => e.id === id);
	const blockOrder = declares('exp_block_order') ? BLOCK_ORDERS[randomBit()] : BLOCK_ORDERS[0];
	const scaleDirection = declares('exp_scale_direction') ? SCALE_DIRECTIONS[randomBit()] : SCALE_DIRECTIONS[0];
	return {
		blockOrder,
		scaleDirection,
		token: await assignmentToken(env, study, blockOrder, scaleDirection)
	};
}

/**
 * The arms a submission claims, verified against the token.
 *
 * Absent is a 400 in production and null arms on the local dev path. A supplied
 * assignment is verified either way: a value outside the two arms and a token
 * that does not match are both 400, because a client that picks its own arms is
 * exactly what the server-side assignment exists to prevent.
 */
async function verifyAssignment(
	env: Env,
	study: StudySummary,
	value: unknown
): Promise<{ blockOrder: string | null; scaleDirection: string | null }> {
	if (value === undefined) {
		if (!isDevFielding(env, study)) {
			throw new ResearchError('an assignment is required for this study', 400);
		}
		return { blockOrder: null, scaleDirection: null };
	}
	if (!isRecord(value)) throw new ResearchError('the assignment is malformed', 400);
	const blockOrder = value.blockOrder;
	const scaleDirection = value.scaleDirection;
	const token = value.token;
	if (
		typeof blockOrder !== 'string' ||
		!(BLOCK_ORDERS as readonly string[]).includes(blockOrder) ||
		typeof scaleDirection !== 'string' ||
		!(SCALE_DIRECTIONS as readonly string[]).includes(scaleDirection) ||
		typeof token !== 'string'
	) {
		throw new ResearchError('the assignment is malformed', 400);
	}
	const expected = await assignmentToken(
		env,
		study,
		blockOrder as BlockOrder,
		scaleDirection as ScaleDirection
	);
	if (token !== expected) throw new ResearchError('the assignment does not verify', 400);
	return { blockOrder, scaleDirection };
}

export async function handleResearch(
	request: Request,
	env: Env,
	ctx: ResearchContext
): Promise<Response> {
	const url = new URL(request.url);
	const path = url.pathname.replace(/\/+$/, '') || '/';
	const parts = path.split('/').filter(Boolean);
	// parts: ['api', 'studies'] | ['api', 'studies', slug] | ['api', 'studies', slug, action]
	const slug = parts.length > 2 ? parts[2] : null;
	const action = parts.length > 3 ? parts[3] : '';

	try {
		// ---- reads: unauthenticated, unlimited, nothing recorded -------------

		if (request.method === 'GET' && !slug) {
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const studies = env.STUDIES.studies.map(asStudy).filter((s): s is StudySummary => s !== null);
			return json({
				studies: studies.map((s) => ({ id: s.id, slug: s.slug, status: s.status, title_en: s.title_en }))
			});
		}

		if (request.method === 'GET' && slug && action === 'instrument') {
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const study = findStudy(env.STUDIES, slug);
			if (!study) throw new ResearchError('no such study', 404);
			const instrument = instrumentFor(env.STUDIES, study);
			if (!instrument) throw new ResearchError('no instrument is published for this study', 404);
			// The arms travel with the instrument: they must be fixed before the
			// respondent sees the first block, so the server assigns them here.
			return json({ instrument, assignment: await makeAssignment(env, study, instrument) });
		}

		if (request.method === 'GET' && slug && !action) {
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const study = findStudy(env.STUDIES, slug);
			if (!study) throw new ResearchError('no such study', 404);
			const instrument = instrumentFor(env.STUDIES, study);
			if (!instrument) throw new ResearchError('no instrument is published for this study', 404);
			// The raw entry goes back as it is, with one field replaced by the status
			// this API acts on and one added for whether it is taking responses.
			// findStudy and the lookup below share the same predicate, so the cast
			// is safe, and the registry object is never modified: a copy is what
			// goes out.
			const raw = env.STUDIES.studies.find((entry) => asStudy(entry)?.slug === slug) as
				| Record<string, unknown>
				| undefined;
			return json({
				study: raw ? { ...raw, status: effectiveStatus(env, study), accepting: acceptingResponses(env, study) } : null,
				instrument,
				assignment: await makeAssignment(env, study, instrument)
			});
		}

		if (request.method === 'GET' && slug && action === 'count') {
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const study = findStudy(env.STUDIES, slug);
			if (!study) throw new ResearchError('no such study', 404);
			if (!env.RESEARCH_DB) throw new ResearchError('research storage is not configured', 503);
			const row = await env.RESEARCH_DB.prepare(
				'SELECT COUNT(*) AS n FROM research_responses WHERE study_id = ?'
			)
				.bind(study.id)
				.first<{ n: number }>();
			return json({ count: row?.n ?? 0 });
		}

		if (request.method === 'GET' && slug && action === 'challenge') {
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const study = findStudy(env.STUDIES, slug);
			if (!study) throw new ResearchError('no such study', 404);
			// A puzzle is served only while the study accepts responses: work for
			// a closed study would be work for nothing.
			if (effectiveStatus(env, study) !== 'fielding') {
				throw new ResearchError('this study is not accepting responses', 409);
			}
			const salt = powSalt();
			const expires = ctx.now + POW_TTL_MS;
			const sig = await hmacHex(
				env.ASSIGNMENT_SECRET ?? env.RATE_PEPPER,
				`${study.id}|${salt}|${POW_DIFFICULTY}|${expires}`
			);
			// The human check, when the operator has flipped it on, is announced here:
			// the public site key rides the same challenge the runner already fetches,
			// so the page learns to render the widget with no second request. When the
			// check is off the field is absent and the runner contacts no other origin.
			const siteKey = turnstileSiteKey(env);
			return json({
				salt,
				difficulty: POW_DIFFICULTY,
				expires,
				sig,
				...(siteKey ? { turnstileSiteKey: siteKey } : {})
			});
		}

		if (request.method === 'GET' && slug && action === 'live') {
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const study = findStudy(env.STUDIES, slug);
			if (!study) throw new ResearchError('no such study', 404);
			const instrument = instrumentFor(env.STUDIES, study);
			if (!hasScoringIndex(instrument?.scoring)) throw new ResearchError('this study publishes no live results', 404);
			// Live results exist only once responses can exist: a study in design
			// has nothing real to show, and a dev override shows its test rows.
			const status = effectiveStatus(env, study);
			if (!LIVE_STATUSES.has(status)) throw new ResearchError('this study is not collecting responses', 409);
			if (!env.RESEARCH_DB) throw new ResearchError('research storage is not configured', 503);
			// One computation per study and instrument hash per LIVE_MAX_AGE_SECONDS,
			// so the rows are read once a minute rather than once per reader. The
			// key carries the study and the instrument hash, so one study is never
			// served another's figures and a new wave is never served the old
			// one's. Only a computed payload reaches this line, every refusal above
			// having been thrown, so no error and no "not open" answer is ever what
			// the next reader is served.
			//
			// A submission or a withdrawal leaves the entry alone: a figure up to
			// a minute old is fine, and an entry a write could bust is an entry
			// the cheapest write could use to rerun the most expensive read.
			//
			// Readers that miss together share the computation in flight, so a
			// burst arriving on an expired entry costs one read, not one per
			// reader, and none of them waits on it past LIVE_SHARED_WAIT_MS.
			const key = `${study.id}:${instrument.hash}`;
			const cached = await cachedEntry(env.LIVE_CACHE, key);
			if (cached && cached.expires_at > ctx.now) {
				return livePayload(cached.body, (cached.expires_at - ctx.now) / 1000);
			}
			const body = await computeLive(key, () =>
				liveResults(env.RESEARCH_DB, study, instrument, ctx.now).then((payload) => JSON.stringify(payload))
			);
			await storeEntry(env.LIVE_CACHE, key, { body, expires_at: ctx.now + LIVE_MAX_AGE_SECONDS * 1000 });
			return livePayload(body);
		}

		// ---- submissions ------------------------------------------------------

		if (request.method === 'POST' && slug && action === 'submit') {
			// 1. parse, capped at 20,000 bytes.
			const payload = await readBody(request);
			// 2. the study exists.
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const study = findStudy(env.STUDIES, slug);
			if (!study) throw new ResearchError('no such study', 404);
			// 3. the study is fielding. Under the local dev override the one study
			//    named is treated as fielding; the registry keeps its declared status.
			if (effectiveStatus(env, study) !== 'fielding') {
				throw new ResearchError('this study is not accepting responses', 409);
			}
			// 4. the submission gate is open for this study: the master switch,
			//    and the per-study allowlist when one is set. A study the allowlist
			//    does not name refuses here, and the message does not say which of
			//    the two closed it.
			if (!gateOpenFor(env, study)) {
				throw new ResearchError('submissions are closed', 403);
			}
			// 5. somewhere to put the response.
			const db: Db | undefined = env.RESEARCH_DB;
			if (!db) throw new ResearchError('research storage is not configured', 503);
			// 6. the honeypot: silent trap, and it costs a human nothing.
			try {
				checkHoneypot(payload);
			} catch (e) {
				if (e instanceof AbuseError) {
					throw new ResearchError('this submission looks automated', 400);
				}
				throw e;
			}
			// 7. the bot challenge. When Turnstile is configured its verifier runs
			//    exactly as before. Otherwise the first-party proof of work is
			//    required (portal README §8: a study page makes no third-party
			//    request), and the puzzle the runner solved in the background is
			//    spent here. The local dev path skips the check entirely: the
			//    runner has to be answerable without a challenge while the study
			//    is being fielded locally. The Worker does not read
			//    RESEARCH_DEV_STUDY, so this branch cannot exist in production,
			//    and every other check still runs.
			if (!isDevFielding(env, study)) {
				if (env.TURNSTILE_VERIFY || env.TURNSTILE_SECRET) {
					const token = typeof payload.turnstileToken === 'string' ? payload.turnstileToken : '';
					const human = await verifyHuman(env, token, ctx.clientAddress);
					if (human === null) {
						throw new ResearchError('the bot challenge is not configured', 503);
					}
					if (!human) throw new ResearchError('the bot challenge failed', 403);
				} else {
					await verifyProofOfWork(env, study, payload.pow, db, ctx.now);
				}
			}
			// 8. twenty responses an hour per address, counted from a salted hash.
			//    The bucket expires at the end of the clock hour, not an hour after
			//    this request: `now + 1 h` would be the stored row's submitted_at
			//    plus an hour, and would tie the answer to the hashed address.
			//    Expired buckets are deleted first, so none outlives its hour by
			//    more than the gap to the next submission.
			await ctx.bucketStore.sweep?.(ctx.now);
			const key = await bucketKey(ctx.clientAddress, env.RATE_PEPPER, ctx.now);
			await consume(ctx.bucketStore, key, 'response', ctx.now, { aligned: true });
			// 9. the compiled instrument, needed by the assignment and completion
			//    gates below and by validation after them.
			const instrument = instrumentFor(env.STUDIES, study);
			if (!instrument) throw new ResearchError('no instrument is published for this study', 404);
			// 10. the arm assignment (contract §10): signed at the instrument read,
			//     verified here, stored with the response. The dev override accepts an
			//     absent assignment with null arms; a supplied assignment is verified
			//     either way.
			const arms = await verifyAssignment(env, study, payload.assignment);
			// 11. minimum completion time: a floor against straight-through bots,
			//     not a data-quality rule. A study that pre-registers a speed
			//     exclusion (its scoring block) is refused at the door only below
			//     half of that threshold: a fast human who clears the door is kept
			//     and counted in the published exclusion instead of being shown an
			//     error after answering everything. Other studies keep the
			//     provisional 40% of the estimated completion until a pretest
			//     median exists. The dev override waives it because manual testing
			//     cannot spend minutes per submission.
			const completionMs = payload.completionMs;
			const speedRule = instrument.scoring?.exclusions?.min_completion_seconds;
			const minimumCompletion =
				typeof speedRule === 'number' ? speedRule * 0.5 * 1000 : instrument.estimatedMinutes * 0.4 * 60_000;
			if (
				!isDevFielding(env, study) &&
				typeof completionMs === 'number' &&
				Number.isFinite(completionMs) &&
				completionMs < minimumCompletion
			) {
				// The wait is the exact gap to the floor, rounded up to the next
				// whole millisecond: a retry at that point is at or above the
				// floor, so the client counts to zero and not to a guess.
				throw new ResearchError(
					'the completion time is below the study minimum',
					400,
					Math.ceil(minimumCompletion - completionMs)
				);
			}
			// 12. the payload against the compiled instrument. The local dev override
			//     also lets the named study omit its MaxDiff block while the design is
			//     `to-generate`; production passes false and stays strict.
			const result = validateSubmission(instrument, payload, {
				allowMissingMaxdiff: isDevFielding(env, study)
			});
			if (!result.ok) {
				// A design that was never generated is a study-state problem, not a
				// mistake the respondent could fix, so it is 409 (contract §4).
				if (result.code === 'maxdiff-not-generated') {
					throw new ResearchError(result.error, 409);
				}
				throw new ResearchError(`${result.code}: ${result.error}`, 400);
			}
			// 13. how this answer relates to an earlier one, as the respondent or
			//     their browser said. An update that brings the earlier receipt
			//     replaces that row in the same write, so the person counts once;
			//     a receipt that matches nothing in this study and this month is
			//     not an error the respondent could fix after answering everything,
			//     so the answer is kept and marked as an update without one.
			const period = periodOf(ctx.now, tallyOffset(instrument));
			let revision: 'replaced' | 'update' | 'same-device' | null = null;
			let replaces: string | null = null;
			if (payload.revision === 'update') {
				revision = 'update';
				const earlier = payload.replaces;
				if (typeof earlier === 'string' && earlier.trim().length > 0 && earlier.length <= MAX_RECEIPT) {
					const row = await db
						.prepare('SELECT submitted_at FROM research_responses WHERE receipt = ? AND study_id = ?')
						.bind(earlier.trim(), study.id)
						.first<{ submitted_at: number }>();
					if (row && periodOf(row.submitted_at, tallyOffset(instrument)) === period) {
						revision = 'replaced';
						replaces = earlier.trim();
					}
				}
			} else if (payload.revision === 'same-device') {
				revision = 'same-device';
			} else if (payload.revision !== undefined && payload.revision !== null) {
				throw new ResearchError('revision must be "update" or "same-device"', 400);
			}
			// 14. a receipt nobody chose, for a row that names nobody, written with
			//     the month's counters in one batch so they can never disagree.
			const receipt = crypto.randomUUID();
			try {
				const insert = db
					.prepare(
						`INSERT INTO research_responses
						 (receipt, study_id, instrument_id, instrument_version, instrument_hash,
						  locale, channel, consent_version, started_at, submitted_at, completion_ms,
						  block_order, scale_direction, answers, maxdiff, revision, created_at)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
					)
					.bind(
						receipt,
						study.id,
						instrument.id,
						instrument.version,
						instrument.hash,
						String(payload.locale),
						// One of CHANNELS: the kind of link, never the raw `?src=` value.
						channelCode(String(payload.channel)),
						// The consent version is the instrument's own (version and short
						// hash), which validation has already tied to this submission. The
						// client's string is checked but never stored: it is free text, and
						// a stored free-text field is a field that could hold a name.
						`${instrument.version}+${instrument.hash.slice(0, 12)}`,
						payload.startedAt,
						ctx.now,
						payload.completionMs,
						// The arms verified at step 10; null on the local dev path, where
						// an absent assignment is allowed, and never client-chosen in
						// production.
						arms.blockOrder,
						arms.scaleDirection,
						JSON.stringify(result.answers),
						result.maxdiff ? JSON.stringify(result.maxdiff) : null,
						revision,
						ctx.now
					);
				const statements = [insert, bumpTally(db, study.id, period, 'received')];
				if (replaces !== null) {
					statements.push(
						bumpTallyIfStored(db, study.id, period, 'replaced', replaces),
						db
							.prepare('DELETE FROM research_responses WHERE receipt = ? AND study_id = ?')
							.bind(replaces, study.id)
					);
				}
				await db.batch(statements);
			} catch (e) {
				console.error(`  research: insert failed — ${(e as Error).message}`);
				throw new ResearchError('the response could not be stored', 503);
			}
			return json({ receipt, ...(revision === 'update' || revision === 'replaced' ? { replaced: revision === 'replaced' } : {}) });
		}

		if (request.method === 'POST' && slug && action === 'withdraw') {
			const payload = await readBody(request);
			const receipt = payload.receipt;
			if (
				typeof receipt !== 'string' ||
				receipt.trim().length === 0 ||
				receipt.length > MAX_RECEIPT
			) {
				throw new ResearchError('a receipt code is required', 400);
			}
			if (!env.STUDIES) throw new ResearchError('the studies registry is not available', 503);
			const study = findStudy(env.STUDIES, slug);
			if (!study) throw new ResearchError('no such study', 404);
			// Deletion exists only while the study is open: after it closes the
			// dataset is frozen, and the consent text says exactly that. The local
			// dev override makes a study it names open here as well.
			if (effectiveStatus(env, study) !== 'fielding') {
				throw new ResearchError('this study is not open, so a response cannot be deleted', 409);
			}
			if (!env.RESEARCH_DB) throw new ResearchError('research storage is not configured', 503);
			// In a monthly series a month's index is published when the month
			// ends, and it never changes afterwards, so an answer can be deleted
			// only during the month it was given in. The consent text says so.
			const instrument = instrumentFor(env.STUDIES, study);
			const scoring = instrument?.scoring;
			const series = hasScoringIndex(scoring) ? scoring.series : undefined;
			if (series) {
				const row = await env.RESEARCH_DB.prepare(
					'SELECT submitted_at FROM research_responses WHERE receipt = ? AND study_id = ?'
				)
					.bind(receipt, study.id)
					.first<{ submitted_at: number }>();
				if (!row) return json({ deleted: false });
				const offset = series.utc_offset_minutes;
				if (periodOf(row.submitted_at, offset) !== periodOf(ctx.now, offset)) {
					throw new ResearchError('that month has closed, so its answers can no longer be deleted', 409);
				}
			}
			const found = await env.RESEARCH_DB.prepare(
				'SELECT submitted_at FROM research_responses WHERE receipt = ? AND study_id = ?'
			)
				.bind(receipt, study.id)
				.first<{ submitted_at: number }>();
			if (!found) return json({ deleted: false });
			// The deletion and its counter in one batch: the ledger's sum holds
			// because a withdrawal is never a row that simply went missing.
			const [, out] = (await env.RESEARCH_DB.batch([
				bumpTallyIfStored(
					env.RESEARCH_DB,
					study.id,
					periodOf(found.submitted_at, tallyOffset(instrument)),
					'withdrawn',
					receipt
				),
				env.RESEARCH_DB.prepare('DELETE FROM research_responses WHERE receipt = ? AND study_id = ?').bind(
					receipt,
					study.id
				)
			])) as { meta?: { changes?: number } }[];
			return json({ deleted: (out?.meta?.changes ?? 0) > 0 });
		}

		return json({ error: 'not found' }, 404);
	} catch (e) {
		if (e instanceof ResearchError) {
			// A refusal with a clock carries the wait in the same field the rate
			// limiter uses, so a client reads one shape for both.
			return json(
				e.retryAfterMs === undefined
					? { error: e.message }
					: { error: e.message, retry_after_ms: e.retryAfterMs },
				e.status
			);
		}
		if (e instanceof RateLimitError) {
			return json({ error: e.message, retry_after_ms: e.retryAfterMs }, 429);
		}
		if (e instanceof AbuseError) return json({ error: e.message }, 400);
		return json({ error: (e as Error).message }, 500);
	}
}
