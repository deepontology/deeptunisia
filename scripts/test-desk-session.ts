/**
 * The desk's session: one branch, one line, one published figure.
 *
 * A ten-record session runs against a copy of `data/` inside a throwaway git
 * repository. "Finish session" commits the writes on `data/desk-<date>` and
 * appends one line to `research/desk/sessions.tsv`; the two publish commands are
 * returned and never run. The test then reads the line, checks the committed tree
 * against the schemas, and checks the figure the build publishes equals a median
 * computed here from the seconds the reviewer actually spent.
 */
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { createAdminServer } from './admin.ts';
import {
	SESSIONS_HEADER,
	changedFiles,
	configureDeskSchema,
	deskFigure,
	deskStatsText,
	parseSessions
} from './desk.ts';
import { rewriteClaimSurface } from './write-claims.ts';
import { PositionSchema, RelationshipSchema, EventSchema, verifiedGrounded } from './schema.ts';
import { VERIFIED_EXCEPTIONS } from './verified-exceptions.ts';
import { translate, type Locale } from '../src/lib/i18n.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

let failures = 0;
let checks = 0;

function ok(name: string, condition: boolean, detail = '') {
	checks++;
	if (condition) console.log(`  ok    ${name}${detail ? ` - ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
	}
}

const root = mkdtempSync(join(tmpdir(), 'dt-desk-session-'));
cpSync(join(ROOT, 'data'), join(root, 'data'), { recursive: true });
mkdirSync(join(root, 'src', 'generated'), { recursive: true });
cpSync(join(ROOT, 'src', 'generated', 'dataset.json'), join(root, 'src', 'generated', 'dataset.json'));
mkdirSync(join(root, 'research', 'study'), { recursive: true });
cpSync(join(ROOT, 'research', 'study', 'rubric-v2.md'), join(root, 'research', 'study', 'rubric-v2.md'));

const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
git(['init']);
git(['add', '-A']);
git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', 'commit', '-m', 'fixture data']);

let clock = Date.UTC(2026, 10, 12, 9, 0, 0);

/**
 * The refresh finish runs before it commits. The real one rebuilds the dataset,
 * rewrites the declared claim surfaces and the stat-tagged documents; here it
 * writes one tracked file, which is enough to prove the commit carries what the
 * refresh rewrote and that the answer lists it.
 */
const REFRESHED = 'src/generated/published-counts.json';
let refreshCalls = 0;
const refresh = (at: string) => {
	refreshCalls++;
	writeFileSync(join(at, REFRESHED), JSON.stringify({ reviewed: 6 }, null, 2) + '\n', 'utf8');
	return changedFiles(at);
};

const server = createAdminServer({ root, now: () => clock, refresh });
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as any).port}`;

console.log('\n  ── the claim surfaces refresh only their figure ──\n');

{
	const en = 'The worse number is the one that matters. <strong>All 52 review notes predate the actor field.</strong>';
	const out = rewriteClaimSurface(en, { id: 'review-editorial-notes', display: '58' }, '[Aa]ll (\\d+) review notes');
	ok('a stale figure is replaced', out.text.includes('All 58 review notes') && !out.text.includes('All 52'));
	ok('the sentence around it is untouched', out.text.replace('58', '52') === en);
	ok('the change records the figure before and after', out.changes[0]?.before === '52' && out.changes[0]?.after === '58');

	const fr = 'Les 52 notes de relecture sont antérieures au champ acteur.';
	const frOut = rewriteClaimSurface(fr, { id: 'review-editorial-notes', display: '58' }, 'Les (\\d+) notes de relecture');
	ok('a translated sentence keeps its translation', frOut.text === 'Les 58 notes de relecture sont antérieures au champ acteur.');

	const ar = 'ملاحظات المراجعة الـ52 تسبق حقل الفاعل.';
	const arOut = rewriteClaimSurface(ar, { id: 'review-editorial-notes', display: '58' }, 'ملاحظات المراجعة الـ(\\d+)');
	ok('an Arabic sentence keeps its text', arOut.text === 'ملاحظات المراجعة الـ58 تسبق حقل الفاعل.');

	const current = rewriteClaimSurface('All 58 review notes', { id: 'x', display: '58' }, '[Aa]ll (\\d+) review notes');
	ok('a surface that already agrees changes nothing', current.changes.length === 0 && current.text === 'All 58 review notes');

	const throws = (text: string, locator: string) => {
		try {
			rewriteClaimSurface(text, { id: 'x', display: '1' }, locator);
			return '';
		} catch (e) {
			return (e as Error).message;
		}
	};
	ok('a locator that no longer matches throws', /matches 0 times/.test(throws('nothing here', '[Aa]ll (\\d+) review notes')));
	ok('a locator that matches twice throws', /matches 2 times/.test(throws('All 1 review notes, all 2 review notes', '[Aa]ll (\\d+) review notes')));
}

console.log('\n  ── a ten-record session ──\n');

/**
 * The plan the reviewer follows, and the seconds each packet stays on screen.
 * The four verdict-1 packets are timed at 60, 120, 180 and 300 seconds, so the
 * median computed independently below is 150 seconds, or 2.5 minutes.
 */
const PLAN: { key: string; seconds: number }[] = [
	{ key: '1', seconds: 60 },
	{ key: '1', seconds: 120 },
	{ key: '1', seconds: 180 },
	{ key: '3', seconds: 240 },
	{ key: '4', seconds: 30 },
	{ key: '5', seconds: 45 },
	{ key: '2', seconds: 90 },
	{ key: '3', seconds: 150 },
	{ key: 's', seconds: 10 },
	{ key: '1', seconds: 300 }
];

/**
 * Records the plan's verdicts can validly write on, picked from the fixture
 * copy by the same envelope rules the schema enforces. The queue order shifts
 * whenever the dataset changes (a review added here moves a record out of the
 * unreviewed head), and a verdict the schema must refuse — a basis override
 * with no provenance, an inference with no falsifier — would fail the session
 * for data reasons that have nothing to do with the desk. Picking by validity
 * keeps the session about the desk.
 */
const blank = (v: unknown) => !v || !String(v).trim();
const STRENGTH: Record<string, number> = { unsubstantiated: 0, inferred: 1, reported: 2, documented: 3 };
const deriveFor = (conf: string, verif: string) =>
	conf === 'A' ? 'documented' : conf === 'D' ? 'unsubstantiated' : conf === 'C' && verif === 'needs-primary-source' ? 'inferred' : 'reported';
function verdictValid(r: any, kind: string, key: string): boolean {
	if (r.review || !r.id) return false;
	const conf = r.confidence ?? (kind === 'events' ? 'A' : 'B');
	if (key === '2' || key === '4' || key === 's') return true;
	const verif = key === '1' ? 'verified' : key === '5' ? 'disputed' : 'needs-primary-source';
	// Verdict 3 drops an authored "reported" basis on grade C (see desk.ts).
	const authored = key === '3' && conf === 'C' && r.basis === 'reported' ? undefined : r.basis;
	const derived = deriveFor(conf, verif);
	const effective = authored ?? derived;
	if (effective === 'inferred' && (blank(r.reasoning) || blank(r.falsifiable_by))) return false;
	if (authored && STRENGTH[authored] > STRENGTH[derived]) {
		if (blank(r.basis_override_reason) || String(r.basis_override_reason).trim().length < 10) return false;
		if (blank(r.reasoning)) return false;
		if ((authored === 'inferred' || derived === 'inferred') && blank(r.falsifiable_by)) return false;
	}
	return true;
}
const pool: { kind: string; id: string }[] = [];
for (const kind of ['positions', 'relationships', 'events'] as const) {
	const rows = parseYaml(readFileSync(join(root, 'data', `${kind}.yaml`), 'utf8')) as any[];
	for (const r of rows) pool.push({ kind, id: r.id, raw: r } as any);
}
const rawOf = new Map(pool.map((p: any) => [`${p.kind}/${p.id}`, p.raw]));
const taken = new Set<string>();
function pickFor(key: string): { kind: string; id: string } | undefined {
	const hit = pool.find((p: any) => !taken.has(`${p.kind}/${p.id}`) && verdictValid(p.raw, p.kind, key));
	if (hit) taken.add(`${hit.kind}/${hit.id}`);
	return hit;
}

const seen: string[] = [];
const refused: string[] = [];
for (const step of PLAN) {
	const cand = pickFor(step.key);
	if (!cand) {
		seen.push('');
		continue;
	}
	const out = await (await fetch(`${base}/api/packet?kind=${cand.kind}&id=${cand.id}`)).json();
	if (!out.packet) {
		seen.push('');
		continue;
	}
	const packet = out.packet;
	seen.push(`${packet.kind}/${packet.id}`);
	clock += step.seconds * 1000;

	if (step.key === 's') {
		await fetch(base + '/api/skip', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ kind: packet.kind, id: packet.id })
		});
		continue;
	}

	const body: Record<string, unknown> = {
		kind: packet.kind,
		id: packet.id,
		key: step.key,
		by: 'maintainer'
	};
	if (step.key === '2' || step.key === '3') body.note = 'the page does not settle this';
	if (step.key === '5') body.dispute = { claim: 'a competing version of the date', held_by: 'a second list' };
	const res = await fetch(base + '/api/verdict', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (res.status !== 200) {
		const error = await res.json();
		refused.push(`packet ${seen.length} (${step.key}): ${JSON.stringify(error)}`);
	}
}
ok('every verdict in the plan is accepted', refused.length === 0, refused.join(' | '));
ok('the session saw ten records', seen.length === 10 && seen.every((s) => s !== ''), seen.join(', '));

console.log('\n  ── finish refuses a tree the session did not make ──\n');

{
	const rubric = join(root, 'research', 'study', 'rubric-v2.md');
	writeFileSync(rubric, 'a local edit that is not part of the session\n', 'utf8');
	const out = await fetch(base + '/api/session/finish', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ by: 'maintainer' })
	});
	const body = await out.json();
	ok('a change the session did not make stops finish', out.status === 400 && /did not make/.test(body.error ?? ''), JSON.stringify(body));
	ok('the refusal names the file', /research\/study\/rubric-v2\.md/.test(body.error ?? ''), body.error);
	ok('the refusal creates no branch', !git(['branch', '--list']).includes('data/desk-2026-11-12'));
	git(['checkout', '--', 'research/study/rubric-v2.md']);
}

const finished = await (await fetch(base + '/api/session/finish', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ by: 'maintainer' })
})).json();

ok('finish reports the branch it committed on', finished.branch === 'data/desk-2026-11-12', JSON.stringify(finished.branch));
ok('finish reports a commit', /^[0-9a-f]{7,}$/.test(finished.sha ?? ''), JSON.stringify(finished.sha));
ok('finish ran the refresh before committing', refreshCalls === 1, String(refreshCalls));
ok(
	'finish lists every file it committed, including what the refresh rewrote',
	Array.isArray(finished.files) &&
		finished.files.includes('research/desk/sessions.tsv') &&
		finished.files.includes(REFRESHED) &&
		finished.files.some((f: string) => f.startsWith('data/')),
	JSON.stringify(finished.files)
);
ok(
	'finish shows the two publish commands and does not run them',
	typeof finished.commands?.push === 'string' &&
		typeof finished.commands?.pr === 'string' &&
		finished.commands.push.startsWith('git push -u origin data/desk-2026-11-12') &&
		finished.commands.pr.startsWith('gh pr create --head data/desk-2026-11-12')
);
ok('no remote was pushed to: the repository has none', git(['remote']).trim() === '', `remotes: ${git(['remote']).trim()}`);

console.log('\n  ── the branch ──\n');

{
	const branches = git(['branch', '--list']).split('\n').map((l) => l.replace('*', '').trim());
	ok('the branch exists locally', branches.includes('data/desk-2026-11-12'), branches.join(', '));
	ok('the session is the checked-out branch', git(['rev-parse', '--abbrev-ref', 'HEAD']).trim() === 'data/desk-2026-11-12');
	ok('the reported sha is the branch head', git(['rev-parse', '--short', 'HEAD']).trim() === finished.sha);

	const files = git(['show', '--name-only', '--pretty=format:', 'HEAD'])
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	ok(
		'the commit touches data files, the session file and what the refresh rewrote',
		files.every((f) => f.startsWith('data/') || f === 'research/desk/sessions.tsv' || f === REFRESHED),
		files.join(', ')
	);
	ok('the commit carries what the refresh rewrote', files.includes(REFRESHED));
	ok('the commit carries the session file', files.includes('research/desk/sessions.tsv'));
	ok('the working tree is clean after the commit', git(['status', '--porcelain']).trim() === '');
	ok('the commit subject names the desk', /^Desk: record a verification session/.test(git(['log', '-1', '--pretty=%s']).trim()));
}

console.log('\n  ── sessions.tsv gains one line ──\n');

const sessionsText = readFileSync(join(root, 'research', 'desk', 'sessions.tsv'), 'utf8');
const lines = sessionsText.split('\n').filter((l) => l.trim());
const parsed = parseSessions(sessionsText);

{
	ok('the file has the header and one session line', lines.length === 2 && lines[0] === SESSIONS_HEADER, `${lines.length} lines`);
	ok('the line parses as one session', parsed.length === 1);
	const line = parsed[0];
	ok('the line carries the date', line.date === '2026-11-12');
	ok('the line carries the records seen', line.seen === 10, String(line.seen));
	ok('the line carries each verdict count', line.verified === 4 && line.partly === 1 && line.notSaid === 2 && line.unreadable === 1 && line.contested === 1, JSON.stringify(line));
	ok('the line carries the skips', line.skipped === 1);
	ok('the line carries the median seconds per verified claim', line.medianSeconds === 150, String(line.medianSeconds));
	ok('the line is signed with a role label', line.by === 'maintainer');
	ok('no personal name appears in the session file', !/reviewer name|fixture/i.test(sessionsText));
}

console.log('\n  ── the committed tree passes the validators ──\n');

{
	configureDeskSchema(root, true);
	const read = (file: string) => parseYaml(readFileSync(join(root, 'data', file), 'utf8'));
	const position = z.array(PositionSchema).safeParse(read('positions.yaml'));
	const relationship = z.array(RelationshipSchema).safeParse(read('relationships.yaml'));
	const event = z.array(EventSchema).safeParse(read('events.yaml'));
	ok('positions.yaml passes its schema', position.success, position.success ? '' : position.error.issues[0]?.message);
	ok('relationships.yaml passes its schema', relationship.success, relationship.success ? '' : relationship.error.issues[0]?.message);
	ok('events.yaml passes its schema', event.success, event.success ? '' : event.error.issues[0]?.message);

	const legacy = new Set(VERIFIED_EXCEPTIONS.ids as string[]);
	const records = [
		...(position.success ? position.data : []),
		...(relationship.success ? relationship.data : []),
		...(event.success ? event.data : [])
	] as { id: string; verification?: string }[];
	const ungrounded = records.filter((r) => r.verification === 'verified' && !verifiedGrounded(r as any) && !legacy.has(r.id));
	ok('every newly verified record carries a human source-check', ungrounded.length === 0, ungrounded.slice(0, 3).map((r) => r.id).join(', '));
}

console.log('\n  ── the build reads the session and publishes the figure ──\n');

{
	// The real build, over the copy's data folder and the copy's session file.
	// Fixture mode keeps every write inside the temporary folders, and the run
	// fails on any validation error, so a green run is the committed tree passing
	// the build's own gates.
	const outDir = join(root, 'built-out');
	const staticDir = join(root, 'built-static');
	let buildError = '';
	try {
		execFileSync(process.execPath, ['--import', 'tsx', 'scripts/build-data.ts'], {
			cwd: ROOT,
			env: {
				...process.env,
				DT_DATA_DIR: join(root, 'data'),
				DT_OUT_DIR: outDir,
				DT_STATIC_DIR: staticDir
			},
			stdio: 'pipe'
		});
	} catch (e: any) {
		buildError = `${e.stdout ?? ''}${e.stderr ?? ''}`.split('\n').filter(Boolean).slice(-3).join(' | ');
	}
	ok('the build runs over the committed copy without a validation error', buildError === '', buildError);

	const emittedStats = JSON.parse(readFileSync(join(outDir, 'stats.json'), 'utf8'));
	ok(
		'the build publishes the copy median as minutes per verified claim',
		emittedStats.deskMinutes === '2.5' && emittedStats.deskClaims === '4' && emittedStats.deskSessions === '1',
		JSON.stringify([emittedStats.deskSessions, emittedStats.deskClaims, emittedStats.deskMinutes])
	);
}

console.log('\n  ── the /about figure equals a fresh median ──\n');

{
	// Computed here from the plan, not from the shared median function.
	const verifiedSeconds = PLAN.filter((p) => p.key === '1').map((p) => p.seconds).sort((a, b) => a - b);
	const freshMedian = (verifiedSeconds[1] + verifiedSeconds[2]) / 2;
	ok('the fresh median of the timed claims is 150 seconds', freshMedian === 150, String(freshMedian));

	const figure = deskFigure(parseSessions(sessionsText));
	ok('the desk figure is that median as minutes', figure.minutes === 2.5, JSON.stringify(figure));
	ok('the desk figure carries the claims behind it', figure.claims === 4 && figure.sessions === 1);

	// A skewed set of sessions separates a median from a mean: medians of 60, 120
	// and 600 seconds give 2.0 minutes; their mean would be 4.3.
	const skew = SESSIONS_HEADER + '\n'
		+ '2026-11-01\t10\t4\t0\t0\t0\t0\t0\t60\tmaintainer\n'
		+ '2026-11-02\t10\t2\t0\t0\t0\t0\t0\t120\tmaintainer\n'
		+ '2026-11-03\t10\t1\t0\t0\t0\t0\t0\t600\tmaintainer\n';
	ok('a skewed set of sessions yields the median, not the mean', deskFigure(parseSessions(skew)).minutes === 2, JSON.stringify(deskFigure(parseSessions(skew))));

	const copyStats = deskStatsText(sessionsText);
	ok('the build helper turns the line into the three published keys', copyStats.deskMinutes === '2.5' && copyStats.deskClaims === '4' && copyStats.deskSessions === '1', JSON.stringify(copyStats));

	// The emitted stats.json is what /about reads. With no session in the real
	// repository, it must say "not measured" rather than a number.
	const repoText = existsSync(join(ROOT, 'research', 'desk', 'sessions.tsv'))
		? readFileSync(join(ROOT, 'research', 'desk', 'sessions.tsv'), 'utf8')
		: '';
	const expected = deskStatsText(repoText);
	const emitted = JSON.parse(readFileSync(join(ROOT, 'src', 'generated', 'stats.json'), 'utf8'));
	ok(
		'the emitted stats match a fresh read of the repository session file',
		emitted.deskSessions === expected.deskSessions &&
			emitted.deskClaims === expected.deskClaims &&
			emitted.deskMinutes === expected.deskMinutes,
		JSON.stringify({ emitted: [emitted.deskSessions, emitted.deskClaims, emitted.deskMinutes], expected })
	);
	ok('with no session line the figure is empty, not zero', deskStatsText(SESSIONS_HEADER + '\n').deskMinutes === '' && deskStatsText(SESSIONS_HEADER + '\n').deskClaims === '0', JSON.stringify(deskStatsText(SESSIONS_HEADER + '\n')));
	ok('and the page has words for that in three languages', (['en', 'fr', 'ar'] as Locale[]).every((l) => translate(l, 'about.desk.notMeasured').length > 0));
}

console.log('\n  ── the page says it in three languages ──\n');

{
	const en = translate('en', 'about.desk.notMeasured');
	const fr = translate('fr', 'about.desk.notMeasured');
	const ar = translate('ar', 'about.desk.notMeasured');
	ok('the unmeasured label differs by language', fr !== en && ar !== en && ar !== fr, `${en} | ${fr} | ${ar}`);
	const labels = (['en', 'fr', 'ar'] as Locale[]).map((l) => translate(l, 'about.desk.perClaim'));
	ok('the per-claim label keeps its count in every language', labels.every((l) => l.includes('{claims}')), labels.join(' | '));
}

console.log('\n  ── a failed refresh leaves no branch and no second line ──\n');

{
	// A tree of its own: the successful session above has committed and its
	// branch exists, so a second finish here would be refused for the wrong
	// reason.
	const failRoot = mkdtempSync(join(tmpdir(), 'dt-desk-session-fail-'));
	cpSync(join(ROOT, 'data'), join(failRoot, 'data'), { recursive: true });
	mkdirSync(join(failRoot, 'src', 'generated'), { recursive: true });
	cpSync(join(ROOT, 'src', 'generated', 'dataset.json'), join(failRoot, 'src', 'generated', 'dataset.json'));
	mkdirSync(join(failRoot, 'research', 'study'), { recursive: true });
	cpSync(join(ROOT, 'research', 'study', 'rubric-v2.md'), join(failRoot, 'research', 'study', 'rubric-v2.md'));

	const g = (args: string[]) => execFileSync('git', args, { cwd: failRoot, encoding: 'utf8' });
	g(['init']);
	g(['add', '-A']);
	g(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', 'commit', '-m', 'fixture data']);

	const failing = createAdminServer({
		root: failRoot,
		now: () => Date.UTC(2026, 10, 12, 9, 0, 0),
		refresh: () => {
			throw new Error('the build failed on purpose');
		}
	});
	await new Promise<void>((resolve) => failing.listen(0, '127.0.0.1', resolve));
	const failBase = `http://127.0.0.1:${(failing.address() as any).port}`;

	const packet = (await (await fetch(failBase + '/api/packet')).json()).packet;
	await fetch(failBase + '/api/verdict', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ kind: packet.kind, id: packet.id, key: '1', by: 'maintainer' })
	});
	const out = await fetch(failBase + '/api/session/finish', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ by: 'maintainer' })
	});
	const body = await out.json();
	ok('a failed refresh fails the finish', out.status === 500 && /failed on purpose/.test(body.error ?? ''), JSON.stringify(body));
	ok('no branch was created', !g(['branch', '--list']).includes('data/desk-2026-11-12'), g(['branch', '--list']).trim());
	ok(
		'the session file was not left with a line',
		!existsSync(join(failRoot, 'research', 'desk', 'sessions.tsv')) ||
			readFileSync(join(failRoot, 'research', 'desk', 'sessions.tsv'), 'utf8').trim() === SESSIONS_HEADER
	);
	ok('the reviewer write is still in the tree', g(['diff', '--name-only', 'HEAD']).includes('data/positions.yaml'));

	failing.close();
	rmSync(failRoot, { recursive: true, force: true });
}

server.close();
rmSync(root, { recursive: true, force: true });

console.log(`\n${checks - failures}/${checks} checks passed\n`);
if (failures) process.exit(1);
