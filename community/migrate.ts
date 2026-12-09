/**
 * Additive migrations for databases that already exist.
 *
 * `schema.sql` is all `CREATE TABLE IF NOT EXISTS`, which is what lets it run on
 * every start — but it means a column added to that file never reaches a database
 * created before the column existed. On a local prototype that shows up as
 * "no such column"; on D1 after launch it would show up as an outage.
 *
 * SQLite has no `ADD COLUMN IF NOT EXISTS`, so each step asks the table what it has.
 * `PRAGMA table_info` works on both node:sqlite and D1, which keeps this file inside
 * the rule the rest of the layer follows: the code under test is the code deployed.
 *
 * Additive only, by design. A migration here may add a column or an index and may
 * never drop or rewrite one — this database holds text people wrote under a law that
 * imprisons them for it, and a destructive step that runs automatically on boot is
 * not something anyone should be able to trigger by deploying.
 */
import type { Db } from './db.ts';

interface Step {
	table: string;
	column: string;
	/** SQL type and constraints. Must be nullable or carry a default: the rows exist. */
	definition: string;
	why: string;
}

const STEPS: Step[] = [
	{
		table: 'identities',
		column: 'self_description',
		definition: 'TEXT',
		why: 'self-declared standing — "journalist", "worked there until 2014"'
	},
	{
		table: 'posts',
		column: 'author_name',
		definition: 'TEXT',
		why: 'the name as it stood when the post was written'
	},
	{ table: 'posts', column: 'author_note', definition: 'TEXT', why: 'ditto, for the description' },
	{ table: 'threads', column: 'author_name', definition: 'TEXT', why: 'as for posts' },
	{ table: 'threads', column: 'author_note', definition: 'TEXT', why: 'as for posts' },
	{ table: 'prs', column: 'author_name', definition: 'TEXT', why: 'as for posts' },
	{ table: 'prs', column: 'author_note', definition: 'TEXT', why: 'as for posts' },
	{ table: 'identities', column: 'banned', definition: 'INTEGER NOT NULL DEFAULT 0', why: 'moderator ban flag enforced on every write' },
	{ table: 'prs', column: 'intent', definition: 'TEXT', why: 'typed proposal intent from deepepisteme/agora' },
	{ table: 'prs', column: 'proposed_tier', definition: 'INTEGER', why: 'tier of the proposed source, 1 strongest' },
	{ table: 'prs', column: 'existing_tier', definition: 'INTEGER', why: 'strongest tier the record already rests on' },
	{ table: 'prs', column: 'source_conflict', definition: 'TEXT', why: 'supersede or dispute outcome of classifySourceConflict' }
];

async function columns(db: Db, table: string): Promise<Set<string>> {
	try {
		const rows = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
		return new Set(rows.results.map((r) => r.name));
	} catch {
		// The table does not exist yet, which means schema.sql is about to create it
		// with the column already present. Nothing to do.
		return new Set();
	}
}

/** The research store's steps, run after `research-schema.sql`. */
const RESEARCH_STEPS: Step[] = [
	{
		table: 'research_responses',
		column: 'revision',
		definition: "TEXT CHECK (revision IS NULL OR revision IN ('replaced', 'update', 'same-device'))",
		why: 'whether an answer updates or may repeat an earlier one (index-spec.md §6)'
	}
];

/** Run after `schema.sql`. Returns what it changed, so a caller can log it. */
export function migrate(db: Db): Promise<string[]> {
	return applySteps(db, STEPS);
}

/** Run after `research-schema.sql`. */
export function migrateResearch(db: Db): Promise<string[]> {
	return applySteps(db, RESEARCH_STEPS);
}

async function applySteps(db: Db, steps: Step[]): Promise<string[]> {
	const applied: string[] = [];
	const seen = new Map<string, Set<string>>();

	for (const step of steps) {
		if (!seen.has(step.table)) seen.set(step.table, await columns(db, step.table));
		const have = seen.get(step.table)!;
		if (have.size === 0 || have.has(step.column)) continue;

		await db.exec(`ALTER TABLE ${step.table} ADD COLUMN ${step.column} ${step.definition}`);
		have.add(step.column);
		applied.push(`${step.table}.${step.column}`);
	}
	return applied;
}
