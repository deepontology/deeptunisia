# Agora corrections, disputes and community data: specification

**Status:** specification, 2026-12-02. Nothing here is built. No route, table, endpoint or page described below exists until a phase in §16 ships it.
**Scope:** how a reader proposes a correction or a new claim, how it is graded and decided, how a disagreement between sources is published, who decides, and how the outcome reaches the dataset and its public history.
**Binding context:** `README.md` (the four bases, the build gate), `DESIGN.md` (registers, honest states, zero cross-origin requests), `docs/agora-deployment.md` (the mode contract), `docs/posting-limits.md` (specified, not wired), `docs/agora-gaps.md`, `community/schema.sql`, `community/api.ts`, `scripts/apply-proposals.ts`, the release paper §5.9.

The posting budget, the ten-minute hold and petitions stay **specified and not wired**. Nothing in this document wires them, and no surface built from it may say they are enforced.

---

## 0. The decisions in brief

1. **Only the compiler changes the graph.** A decision in the Agora never edits `data/`. An accepted proposal reaches `data/*.yaml` through the emitter, in a pull request, behind the same build gate as every other edit.
2. **Seven intents, one object.** Every request to change the record is a *proposal* with one intent: `erratum`, `supersede`, `dispute`, `add-source`, `regrade`, `add-record`, `resolve-dispute` (§5.1).
3. **A weaker source never overwrites a stronger one.** If the new source is weaker than what the record rests on, the proposal becomes a dispute: both readings are published and the adopted value stays (§5.3).
4. **Nothing decided is erased.** A replaced reading stays on the record as a rejected dispute entry. A rejected proposal stays in the public register with its reason.
5. **One public register.** `ledger/corrections.jsonl`, append-only and hash-chained, records every decision on the evidence: applied, rejected, dispute recorded, dispute resolved, removed by the project. It sits outside `data/`, so a rejection never moves the dataset hash (§9.4).
6. **Screened, then public.** A proposal is visible to its author and the reviewers until a reviewer screens it for conduct and a resolvable source. Screening is not a judgement on merit (§8.2).
7. **Counts never decide.** Proposals carry no votes. Agreement is expressed by attaching a source, not by clicking.
8. **Reviewers are an office.** Decisions are signed with a role label (`maintainer`, `reviewer-N`), the same labels the kernel's review schema accepts. A reviewer cannot decide their own proposal.
9. **The process is public, the person is not.** The git register never carries a contributor handle, key, email or name. The live Agora shows the pseudonymous handle while the identity exists.
10. **The smallest useful slice needs no Agora at all.** Phase 1 is the register, the per-record correction history and an email intake, with `COMMUNITY_MODE` still `off` in production (§16).
11. **Proposals are not charged against the posting budget**, as `docs/posting-limits.md` §8 recommends. The budget is unwired either way.

---

## 1. Words used here

| Word | Meaning |
| --- | --- |
| **record** | One entry in `data/*.yaml`, addressed by kind and id (`position/…`, `event/…`). |
| **claim** | What a record asserts, with its `confidence`, `basis`, `verification`, `sources`, `disputes` and `review`. |
| **proposal** | A structured request to change the record: one target, one intent, one or more field changes, sources, a reason. Successor of the `prs` rows in `community/schema.sql`. |
| **intent** | What kind of change a proposal asks for (§5.1). |
| **correction** | A proposal whose outcome changed an existing claim (`erratum`, `supersede`, `regrade`, `resolve-dispute`). Distinct from a **post erratum** below. |
| **post erratum** | The free, once-only note an author appends under their own Agora post (`docs/posting-limits.md` §6, which calls it a "correction"). Renamed here so the two never share a word. It does not touch the graph. |
| **dispute** | A second sourced reading of the same fact, stored in the record's `disputes` list (kernel `DisputeSchema`), with status `open`, `adopted` or `rejected`. |
| **contested** | A record with at least one `open` dispute. Derived at build time, never typed. |
| **register** | `ledger/corrections.jsonl`, the public, append-only list of decisions (§9.3). |
| **screening** | A reviewer's check that a filed proposal is in good faith, in scope and carries a resolvable source, before it becomes public. |
| **reviewer** | A key in the `REVIEWERS` list. Screens and decides proposals. |
| **moderator** | A key in the `MODERATORS` list. Acts on conduct: posts, threads, reports, bans. |
| **operator** | Whoever holds the deployment, the secrets and merges to `main`. |
| **bridge** | The local tool that turns accepted proposals into a data pull request and records the result (successor of `scripts/apply-proposals.ts`). |

---

## 2. What exists today

### 2.1 Built

| Piece | Where | State |
| --- | --- | --- |
| Mode gate `off` / `read-only` / `beta` | `community/mode.ts`, `community/api.ts` `handle()` | Enforced. Production runs `off`. |
| Pseudonymous Ed25519 identity, derived handles, trust levels 0 to 3 | `community/identity.ts` | Built. Level 3 is never automatic. |
| Proposals (`prs`, `pr_changes`, `pr_sources`, `pr_reviews`) | `community/schema.sql`, `/api/pr*` | Built, reachable only in `beta`. Filing needs trust level 2. |
| Accepting a proposal requires at least one source | `/api/pr/review` | Enforced. |
| Bridge from accepted proposal to YAML, with an old-value check and the build gate before commit | `scripts/apply-proposals.ts`, `scripts/proposal-edit.ts`, `scripts/emit.ts` | Built. Commits on the local branch. |
| Reports, moderation queue by distinct reporters, append-only `moderation_actions` | `community/schema.sql`, `/api/report`, `/api/moderate` | Built for posts and threads. |
| Rate limits on a rotating salted address hash, honeypot, duplicate and interval checks | `community/ratelimit.ts`, `community/abuse.ts` | Built. `LIMITS.pr` is 10 a day. |
| Disputes on records, with `held_by`, `source`, `assessment`, `status` | kernel `DisputeSchema`; `data/events.yaml`, `data/positions.yaml` and six other files | Built and rendered on record pages (`scripts/records/page.ts` `disputesBlock`). The build counts them as recorded contradictions. |
| Review provenance on records (`by` role label, `date`, `method`, `actor`) and V33 (`verified` needs a human `source-check`) | kernel `createReviewSchema`, `scripts/schema.ts` | Enforced by the build. |
| `/corrections` | `scripts/build-data.ts` `readChangelog()`, `src/routes/(read)/corrections` | Built. Commit-level: each data commit classed as expansion, revision or retraction by line counts. |
| Hash ledger | `docs/hash-ledger.tsv`, `scripts/test-hash-ledger.ts` | Enforced. Records deliberate dataset-hash moves made by code changes. |
| Research storage | `community/research-schema.sql`, `RESEARCH_DB` | Separate database and binding. Never joined with Agora tables. |

### 2.2 Missing

- **No record-level correction history.** `/corrections` says a commit touched `data/positions.yaml`; it cannot say "the start date of this position was corrected on this date, from this to that, on this source", and it says nothing about proposals that were refused.
- **No rejected-proposal record outside the Agora database.** If the D1 database is lost, every refusal and its reasoning goes with it.
- **No dispute path for contributors.** A proposal can `append-to-list`, but the emitter cannot append an object to `disputes`, and nothing maps "two sources disagree" to a dispute entry.
- **No screening.** A pending proposal is public on filing, including any text about a named person, with a link.
- **No intake while the Agora is closed.** Production runs `off`, so a reader who finds an error today has no path that the site describes.

### 2.3 Defects in the existing proposal code that this spec relies on fixing

1. `/api/pr/review` accepts any decision from any status except `applied`: a `withdrawn` or `rejected` proposal can be moved to `accepted` with no appeal record. §7 replaces this with an explicit transition table.
2. `/api/pr/review` does not stop a reviewer deciding their own proposal.
3. `scripts/apply-proposals.ts` commits on the current local branch and records that commit's sha as `applied_sha`. A squash merge produces a different commit on `main`, so the recorded sha never appears in the public history. §11 records the sha only after the merge.
4. `/api/moderate` lists `ban` and `unban` in the audit vocabulary but implements only `remove`, `restore` and `resolve`. A ban cannot be issued today.
5. `threads.kind` includes `correction`, and `docs/posting-limits.md` §6 uses "correction" for a post erratum. Two meanings, one word; §1 separates them.

---

## 3. Principles

These bind every phase. A phase that cannot meet one stops and reports.

- **P1. Only the compiler changes the graph.** No Agora action writes `data/`. The bridge writes, the build gate decides, a merge publishes.
- **P2. A weaker source never overwrites a stronger one.** It can only dispute it (§5.3).
- **P3. Nothing decided is erased.** A replaced reading becomes a rejected dispute entry; a rejected proposal becomes a register line. Screening declines are not decisions on evidence and are purged (§13.3).
- **P4. Counts never decide.** No vote, report count or proposal count accepts, rejects, hides or ranks a proposal.
- **P5. The process is public, the person is not.** What is changed, on what evidence, why, and by which office is public. Who asked is a pseudonym in the live Agora and an origin class in git.
- **P6. The community database holds no project data.** It holds the process. The register in git holds decisions. `data/` holds the record. `scripts/test-community.ts` keeps asserting the separation.
- **P7. Honest states.** Screening, waiting, lapsed, stale, single-reviewer and "commit not resolvable in this build" are written out, never implied.
- **P8. Specified is not wired.** Every public surface describing a mechanism from this spec says whether it is live.

---

## 4. The reader's path

### 4.1 Phase 1 (Agora closed)

1. **See the record.** On `/e/<id>` and in the instrument's record panel, a new section *Corrections* sits after *Disputes*. It lists every register line for that record, newest first: date, intent in words, what changed (old and new), sources by name, the decision's reason, the deciding office, and the commit. A record with none says so: "No correction to this record has been decided."
2. **Report an error.** A link under the section, "Report an error in this record", opens a `mailto:` to the project's contact address with the record's kind and id in the subject and a short template in the body (what is wrong, the source, where in the source). The page says, beside the link: what happens next, that the reader's address and name are never published, that the decision is published on this record whether accepted or not, and the target times from §18 Q3.
3. **The decision.** A maintainer decides under §5 and writes the register line in the same pull request as the data change (or alone, for a rejection). The reply email gives the register id.
4. **The outcome.** After the merge and the next deploy, the line appears on the record and in `/corrections` under *Decisions*.

### 4.2 Phase 2 and later (Agora in `beta`)

1. **See the record.** As in phase 1, plus a count of public pending proposals on the record when the mode is not `off` (fetched by the instrument's record panel only; the static `/e/` page stays free of scripts and links to the Agora instead).
2. **Propose.** "Propose a correction" opens the Agora composer with the record preselected. The reader answers one question, *What is wrong?*, whose answers map to intents:

   | Reader's answer | Intent filed |
   | --- | --- |
   | The record says something its own source does not say | `erratum` |
   | I have a source that says otherwise | `supersede` (the reviewer may reclassify to `dispute`, §5.3) |
   | Sources disagree about this, and both should be shown | `dispute` |
   | I have another source for what the record says | `add-source` |
   | Something is missing from the atlas | `add-record` (trust level 2, §8.4) |

   `regrade` and `resolve-dispute` are offered only at trust level 2 and above, under "More".
3. **Attach sources.** At least one, each either an existing source (picked from the same index the ⌘K palette uses) or a new citation: URL, title, publisher, date, an archive snapshot URL if the reader has one, and where in the source the claim is (page, paragraph, article number) with a short excerpt. The form fills `old_value` from the record the reader is looking at, never from memory, as `ProposalForm.svelte` already does.
4. **Declare an interest.** One required choice (§8.5).
5. **File.** The proposal is signed and enters `screening`. The author sees it under *My proposals* with the state written out: "Waiting for screening. Only you and the reviewers can see it."
6. **Follow it.** Every state change is shown to the author with its reason. While it is `needs-evidence`, the author can add sources. After a rejection the author can appeal once (§8.7).
7. **See the outcome and the history.** Applied, rejected and dispute decisions reach the record's *Corrections* section and the register exactly as in phase 1. There are no email or push notifications: a notification needs a stored address, and the identity model stores none.

---

## 5. The evidence model

### 5.1 Intents

| Intent | Asks for | Evidence required to file | Evidence required to accept | Who may file |
| --- | --- | --- | --- | --- |
| `erratum` | A field that disagrees with the record's own cited source to be set to what that source says | A locator in a source the record already cites | The reviewer finds the corrected value at that locator | any non-banned identity |
| `supersede` | A field to be replaced on a new source | At least one source | Tier rule §5.3 holds; the new source states the value | any non-banned identity |
| `dispute` | A second reading of the same fact to be shown beside the adopted one | At least one source stating the second reading | The source states it and the holder is named (§6.2) | any non-banned identity |
| `add-source` | A further source for what the record already says | At least one source | The source states the claim | any non-banned identity |
| `regrade` | `confidence` (and the fields a grade requires) to change | Reasoning; sources if the grade rises | Grade rules of the build (C/D need `attributed_to`, `inferred` needs `reasoning` and `falsifiable_by`, basis upgrades follow V27) | trust level 2 |
| `add-record` | A new record | Required fields of the kind and at least one source | Build rules for that kind | trust level 2 |
| `resolve-dispute` | An open dispute to be marked `adopted` or `rejected` | A source or reasoning that settles it | §6.4 | trust level 2 |

Intent replaces the API's raw `operation` as the thing a reader chooses. The bridge maps intent to emitter operations (§11.2). The reviewer may change the intent of a proposal before deciding it; that is a logged `reclassify` event, never a silent edit.

### 5.2 Grading at acceptance

The proposer may suggest a tier for a new source and a grade for a new claim. Only the reviewer assigns them, at acceptance, in a structured form that becomes the `proposal_grades` row (§9.2):

- **Source tier**, 1 to 5, for every new source, by the rules in `README.md` "Adding to the dataset" (tier 1 is a decree or gazette entry; tier 5 is a lead never sufficient alone).
- **Archive capture.** A new source carries a `web.archive.org` snapshot URL with its full timestamp, or a dated promise to capture (V29). The reviewer makes the capture if the proposer did not.
- **Confidence** of the resulting claim, A to D, with `attributed_to` for C and D.
- **Basis** is never typed by the reviewer. It is derived by the kernel's `deriveBasis` from confidence and verification. An authored basis stronger than the derived one needs the V27 provenance and is out of scope for community proposals.
- **Verification.** The reviewer ticks "I opened the cited source and it states this" or does not. Ticked, the record's `review` is `{ by: <label>, date, method: source-check, actor: human }` and `verification` may be `verified` (V33). Not ticked, the review method is `accept-reject` and `verification` is `unflagged`.
- **Review replacement.** A check of the old value is not a check of the new value. When a field changes, the record's previous `review` is replaced by the new one, and the old review survives in git history and in the register line's `changes`.

### 5.3 The tier rule

For `supersede`, compare the strongest (lowest-numbered) tier among the new sources with the strongest tier among the sources the record cites for the claim being changed.

| New source compared with existing | Outcome |
| --- | --- |
| Stronger (lower tier number) | `supersede` stands: the value changes, the old reading becomes a rejected dispute entry. |
| Equal | Reclassified to `dispute`: both readings published, adopted value unchanged, status `open`. The reviewer may adopt the new reading only through a later `resolve-dispute` with a reason that is not the tier (a later document, an official correction, a retraction by the first source). |
| Weaker | Reclassified to `dispute`. |

The reviewer applies the rule when deciding; the bridge checks it again against the graph before writing and refuses a `supersede` that breaks it (§11.3). An `erratum` is exempt: the record is being made to agree with its own source, so no new source is weighed.

### 5.4 How a proposal becomes canonical

| Intent | Effect on `data/*.yaml` | Register outcome |
| --- | --- | --- |
| `erratum` | Field set to the corrected value. Review replaced (§5.2). No dispute entry: the old value was a transcription error, not a reading anyone held. | `applied` |
| `supersede` | Field set; new sources added to `sources.yaml` and to the record's `sources`; the old reading appended to `disputes` as `{ claim, held_by: <publisher of the old source>, source: <old source id>, assessment: <decision reason>, status: rejected, resolved_by: <label>, resolved_at: <date> }`. The old source stays in `sources` unless the proposal removes it. | `applied` |
| `dispute` | A `disputes` entry appended with `status: open` (§6). Adopted value unchanged. | `dispute-recorded` |
| `add-source` | Source added to `sources.yaml` and the record. Confidence unchanged unless the proposal is also a `regrade`. | `applied` |
| `regrade` | `confidence` and dependent fields set; basis follows by derivation. | `applied` |
| `add-record` | New record appended. | `applied` |
| `resolve-dispute` | The dispute's `status`, `resolved_by`, `resolved_at` set. If `adopted`, the record's value takes the dispute's reading and the previous adopted reading is appended as a `rejected` dispute entry: the swap keeps both. | `dispute-resolved` |

A proposal is canonical when the commit carrying its data change is on `main`. It is *published* when a deploy built from that commit or a later one is live; the record page shows the line from that build on.

### 5.5 How a rejection is recorded

- The proposal's row stays in D1 with status `rejected-final` and the full event history.
- A register line is written with `outcome: rejected`, the proposed changes, the sources by name or URL, and the reason. It lands in a pull request on its own (no data change) and appears on the record's *Corrections* section as "Proposed and not adopted", in the same typography as an applied line.
- The rejected value does **not** become a dispute entry. A dispute entry is a sourced reading the project publishes beside the record; a rejection is a decision that the evidence did not support a change. If a rejected proposal did carry a sourced reading worth showing, the right decision was `dispute`, not `reject`.
- A reviewer may redact the proposal's free-text reason when it is abusive or names a private person. The decision, the changes and the sources stay; the redaction is an event with its own reason.

---

## 6. Disputes

### 6.1 The model

A dispute is the kernel's `DisputeSchema`, unchanged: `claim`, `held_by`, optional `source`, optional `assessment`, `status` (`open`, `adopted`, `rejected`), `resolved_by`, `resolved_at`. Nothing new is added to the record schema. The build already collects every record with disputes into its contradictions list and the record page already renders them.

### 6.2 Rules for a dispute filed through the Agora

Stricter than the schema, enforced at review and by the bridge:

1. **A source is required.** The schema allows a dispute without one; a contributed dispute does not. A reader's own unsourced account is a thread, not a dispute.
2. **`held_by` names who holds the reading**: the publisher, office or person whose statement the source carries. Never the contributor's handle. When the subject of a record files a reading about themselves, `held_by` names the subject and the source is their public statement (§8.5).
3. **`claim` states the reading in the record's terms**, e.g. "The appointment took effect on 2014-03-01", not an argument.
4. **`assessment` is the reviewer's**, written at acceptance: what each source is, why the adopted reading stays, what would settle it.

### 6.3 Visibility

- **On the record.** The record page shows a *Contested* line in the standing block whenever a dispute is `open`, derived at build time from the disputes list. Today the standing line keys off `verification: disputed`, which four records carry while many more have open disputes; the derived marker replaces that dependency. `verification: disputed` stays a pipeline status and phase 3 adds a check that it is set only on a record with an open dispute.
- **In the register.** `dispute-recorded` and `dispute-resolved` lines carry both readings.
- **In the counts.** Recorded contradictions are already counted by the build. No new statistic is added; `/corrections` shows how many register lines are disputes.

### 6.4 Resolving a dispute

A dispute is resolved only by a `resolve-dispute` proposal (from a trust level 2 identity or a reviewer) decided by a reviewer, on a ground stated in the assessment: a later or primary document, an official correction, a retraction by the source, or a gazette entry. Time alone never resolves a dispute. A resolution never deletes the losing reading (§5.4 swap).

---

## 7. The proposal state machine

### 7.1 States

| State | Public | Meaning |
| --- | --- | --- |
| `screening` | no (author and reviewers) | Filed, waiting for a reviewer to screen it. |
| `declined` | no | Failed screening, with a decline code (§8.2). Purged after the retention window. |
| `open` | yes | Screened, waiting for a decision. |
| `needs-evidence` | yes | A reviewer asked for more; the author may add sources. |
| `lapsed` | yes | `needs-evidence` for 30 days with no author action. Terminal. The author may file a new proposal. |
| `accepted` | yes | Decided for, graded, waiting for the bridge. |
| `queued` | yes | In an open data pull request. |
| `applied` | yes | The data change is on `main`. Terminal. |
| `stale` | yes | The record moved after the decision (old value no longer matches). Needs re-review. |
| `rejected` | yes | Decided against; appealable for 30 days. |
| `appealed` | yes | The author appealed; waiting for a second decision. |
| `rejected-final` | yes | Rejected with no appeal left. Terminal. |
| `withdrawn` | yes, if it had been public | The author withdrew it. Terminal. |
| `duplicate` | yes | Merged into an earlier proposal; its sources were copied there as supporting. Terminal. |

Removal by a moderator for conduct is not a state. It is an overlay (`removed_at`, `removed_reason`) that hides the free text from public reads, as for posts, reversible and logged. The decision, if any, stays visible.

### 7.2 Transitions

| From | Event | Actor | Guard | To |
| --- | --- | --- | --- | --- |
| (none) | `file` | author | mode `beta`; signed; capability for the intent (§8.4); honeypot; rate limits and caps (§8.6); target not cooling (§8.8); evidence to file (§5.1) | `screening` |
| `screening` | `screen-pass` | reviewer | reviewer is not the author | `open` |
| `screening` | `screen-decline` | reviewer | decline code from §8.2 | `declined` |
| `screening` | `withdraw` | author | none | (rows deleted, nothing kept) |
| `open` | `request-evidence` | reviewer | reason | `needs-evidence` |
| `needs-evidence` | `add-evidence` | author | at least one new source, or amended reason | `open` |
| `needs-evidence` | `lapse` | system | 30 days since entering the state | `lapsed` |
| `open` | `accept` | reviewer | not the author; at least one source; grading complete (§5.2); tier rule (§5.3); concurrence when required (§8.3) | `accepted` |
| `open` | `reject` | reviewer | not the author; reason | `rejected` |
| `open` | `mark-duplicate` | reviewer | the earlier proposal has the same target and field and is not in a terminal state | `duplicate` |
| `open` | `reclassify` | reviewer | new intent permitted for the target | `open` (intent changes) |
| `open`, `needs-evidence` | `withdraw` | author | none | `withdrawn` |
| `accepted` | `queue` | bridge | data pull request opened | `queued` |
| `accepted`, `queued` | `mark-stale` | bridge | an old value no longer matches the record | `stale` |
| `accepted`, `queued` | `build-refused` | bridge | the build gate failed on the change | `needs-evidence` (reason is the build's message) |
| `queued` | `unqueue` | bridge | the data pull request was closed unmerged | `accepted` |
| `queued` | `apply` | bridge | the change is on `main`; commit resolved (§11.4) | `applied` |
| `stale` | `rebase` | reviewer or author | old values refreshed from the current record | `open` |
| `rejected` | `appeal` | author | within 30 days; once per proposal; at least one new source or 200 characters of new argument | `appealed` |
| `rejected` | `close` | system | 30 days with no appeal | `rejected-final` |
| `appealed` | `accept` | reviewer | as `open` → `accept`, and a different reviewer from the first decision when the roster has two or more | `accepted` |
| `appealed` | `reject` | reviewer | same reviewer rule | `rejected-final` |

Any transition not in this table is refused with `409` and the message names the current state.

### 7.3 Invariants

- Every transition writes one `proposal_events` row in the same `batch()` as the status update. A status without its event cannot exist.
- `system` transitions (`lapse`, `close`) run in the write-path sweep, the same place `sweep()` already expires nonces. Nothing is scheduled; a quiet database only catches up on the next write, and reads present a `needs-evidence` proposal older than 30 days as lapsed.
- A register line is written for `applied`, `dispute-recorded`, `dispute-resolved` and `rejected-final` outcomes, and for a project removal (§8.9). No other state reaches the register.

---

## 8. Moderation and abuse

### 8.1 Roles and powers

| Office | Held by | May | May not |
| --- | --- | --- | --- |
| **operator** | the project | Set the `REVIEWERS` and `MODERATORS` secrets; run the bridge; merge data pull requests; remove a record for a legal or safety reason (§8.9) | Decide a proposal without holding a reviewer key |
| **reviewer** | keys in `REVIEWERS` (`label:pubkey` pairs) | Screen; request evidence; reclassify; mark duplicate; accept; reject; decide appeals; redact a proposal's free text with a reason | Decide their own proposal; decide an appeal of their own decision when another reviewer exists; remove posts; ban |
| **moderator** | keys in `MODERATORS` | Remove and restore threads, posts and proposal text; resolve reports and flags; ban and unban | Decide a proposal |
| **bridge** | a reviewer key used by the local tool | `queue`, `unqueue`, `mark-stale`, `build-refused`, `apply` | Any reviewer decision |

- One person may hold keys in both lists. The register and every public read show the role label only. Labels follow the kernel's reviewer pattern: `maintainer` for the operator's own key, `reviewer-N` for anyone else. A personal name never appears anywhere.
- `/about` lists the current labels, which office each holds, and whether the label is the operator. The pubkeys stay in the secret.
- Moderation is never a database flag (the existing rule for `MODERATORS`), and neither is reviewing.

### 8.2 Screening

Screening asks four things and nothing else:

1. Is it about a record and a claim, in scope for the atlas?
2. Does it carry a source that resolves: an existing source id, or an `http`/`https` address that loads or has an archive capture?
3. Is it free of harassment, hate, threats and personal information beyond the record's scope?
4. Is it new: not the same change on the same evidence as a decided proposal?

Screening is not a decision on merit. A wrong but sourced, civil proposal passes screening and is rejected in review, publicly.

Decline codes: `no-source`, `source-unresolvable`, `out-of-scope`, `private-information`, `conduct`, `repeat-of-decided`, `legal-risk`, `spam`. `legal-risk` is the operator's call under counsel guidance and is counted separately on `/corrections` so its use can be watched.

### 8.3 Concurrence

When the roster holds two or more reviewers, a `supersede`, `regrade` or `resolve-dispute` on a record that names a person needs `accept` events from two distinct reviewers. A record names a person when it is a `person`, `position` or `relationship` record, or an event whose actors include a person. The dataset has no reliable date-of-death field, so the rule does not try to tell the living from the dead. The first `accept` leaves the proposal `open` with "one of two reviewers has accepted" shown. With one reviewer on the roster, the register line carries `reviewers: 1`, and the record's *Corrections* line says "decided by one reviewer".

### 8.4 Who may file what

- `erratum`, `supersede`, `dispute`, `add-source`: any identity that is not banned, from trust level 0. These intents are narrow and source-bound, screening stands between them and the public, and a first-time visitor carrying a decree number is the contributor this path exists for.
- `add-record`, `regrade`, `resolve-dispute`: trust level 2, as `createPr` requires today.
- Level 3 stays unreachable automatically.

### 8.5 Conflicts of interest

**Contributors** choose one, required, stored on the proposal and shown publicly after screening:

| Value | Shown as |
| --- | --- |
| `none` | no connection stated |
| `subject` | says they are the subject of this record |
| `connected` | says they work or worked with the subject, or are related to them |
| `represents` | says they represent the subject (lawyer, press office) |
| `adversary` | says they are in a dispute with the subject or a rival of theirs |
| `undisclosed` | chose not to say |

No free text: a description like "worked in the ministry until 2014" is the identity's `self_description`, already handled as a claim and snapshotted. An interest never blocks a proposal and never changes the evidence bar. It tells the reader and the reviewer how to weigh the framing.

**Subjects.** A person or office named in a record files through the same path with `interest: subject`. If they cite their own public statement, the outcome is a dispute held by them (§6.2). Disagreement by a subject is never grounds for removal; §8.9 covers the narrow legal and safety cases.

**Reviewers.** A reviewer must not decide a proposal they filed (server-enforced) and must recuse from a target where they have a connection. Recusal is declared to the operator and enforced by a `REVIEWER_RECUSALS` secret (`label:target_type/target_id` pairs), so the declared connection is never published, only its effect: the register says who decided, and that the decision was made without a declared conflict.

### 8.6 Rate limits and caps

All derived from rows that already exist; no table gains a column recording when an identity last acted (Finding 4 of the anonymity audit, as for the budget).

| Limit | Value | Where |
| --- | --- | --- |
| Filings per address bucket | 10 a day | `LIMITS.pr`, unchanged |
| Filings per identity, trust 0 to 1 | 3 in the last 24 hours | count of `proposals.created_at` for the identity |
| Proposals in `screening` or `open` per identity | 2 at trust 0 to 1; 10 at trust 2 and above | count by status |
| Sources per proposal | 10 | request validation |
| Changes per proposal | 5 (down from 20) | request validation |
| Free text | reason 2,000 characters; excerpt 1,000; appeal argument 2,000 | request validation |
| Supporting sources added to someone else's proposal | 5 a day per identity, trust 1 and above | count of `proposal_sources.created_at` by identity |

The posting budget is not applied to proposals (`docs/posting-limits.md` §8), and it remains unwired.

### 8.7 Appeal

One appeal per proposal, by its author, within 30 days of `rejected`, carrying at least one new source or 200 characters of new argument. Decided by a different reviewer when the roster has two or more; with one, decided by the same reviewer no sooner than 7 days after the appeal, and the register line says so. The second decision is final. A new proposal for the same change with no new evidence is declined at screening as `repeat-of-decided`, with a link to the earlier decision.

### 8.8 Spam and brigading

- **No votes on proposals.** A second person who agrees attaches a supporting source; that is the only form agreement takes.
- **Duplicates.** Same target, same field, same new value: the reviewer marks the later one `duplicate` and its sources join the earlier one as supporting.
- **Cooling.** When a target has five or more proposals from four or more distinct identities filed in the last 7 days and still in `screening` or `open`, new filings on that target from trust 0 to 1 are refused for 7 days with a plain message: "This record is receiving many proposals. Reviewers are working through them; you can add a source to an existing one." Derived from the proposals table at filing time; nothing is stored.
- **Flags.** Any identity may flag a public proposal once (`spam`, `harassment`, `private-information`, `defamation-risk`, `manipulation`, `other`). Flags enter the moderation queue ordered by distinct flaggers, exactly as reports do. They never hide anything by count.
- **No automatic decisions.** No count of anything moves a proposal between states.

### 8.9 Removal by the project

A record or a proposal text may have to come down for a legal or safety reason (a private individual's personal data, a court order, a credible threat to someone). That is an operator action, not a proposal outcome. It writes a register line with `outcome: removed-by-project` and a reason from a fixed list (`personal-data`, `legal-order`, `safety`), and nothing that repeats the removed content. The record page, if it still exists, says that material was removed and why in those words.

### 8.10 Audit trail

- `proposal_events` is append-only: one row per transition and per redaction, flag resolution and reclassification, with the actor's office label and reason. Application code never issues `UPDATE` or `DELETE` on it, except the retention purge in §13.3, which deletes a purged proposal together with all its rows.
- `moderation_actions` keeps covering posts, threads and bans, and gains the proposal-text overlay actions.
- The register is the durable copy of every decision on evidence (§9.3).

---

## 9. Data model

### 9.1 Where each thing lives

| Store | Holds | Read by | Written by |
| --- | --- | --- | --- |
| `data/*.yaml` | The record, including `disputes` and `review` | the build | the bridge, through the emitter, in a pull request |
| `ledger/corrections.jsonl` | One line per decision on evidence | the build (record pages, `/corrections`, the export) | `scripts/corrections.ts append`, in a pull request |
| D1 `DB` (community) | Identities, posts, proposals and their process | the Worker | the Worker |
| D1 `RESEARCH_DB` | Survey responses | the Worker's research routes | the Worker's research routes |

The graph build never reads D1 and the Worker never reads `data/` (P6). The register is read by the build but is not graph data: it is not part of `dataset.json` and not counted in any graph statistic.

### 9.2 New D1 tables

New tables rather than altered ones: `community/migrate.ts` is additive only, and SQLite cannot extend the `prs.status` CHECK constraint without rebuilding the table. The `prs*` tables stay, read-only, until phase 2 confirms the production database holds no rows in them; then they are left in place and unused (additive rule) and their endpoints are removed.

```sql
CREATE TABLE IF NOT EXISTS proposals (
  id               TEXT PRIMARY KEY,               -- random UUID
  created_by       TEXT NOT NULL REFERENCES identities(pubkey),
  author_name      TEXT,                           -- snapshot, as posts
  author_note      TEXT,                           -- snapshot, as posts
  interest         TEXT NOT NULL CHECK (interest IN ('none','subject','connected','represents','adversary','undisclosed')),
  target_type      TEXT NOT NULL,                  -- the API's TARGET_TYPES
  target_id        TEXT,                           -- not a foreign key, as threads
  intent           TEXT NOT NULL CHECK (intent IN ('erratum','supersede','dispute','add-source','regrade','add-record','resolve-dispute')),
  reason           TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('screening','declined','open','needs-evidence','lapsed','accepted','queued','applied','stale','rejected','appealed','rejected-final','withdrawn','duplicate')),
  status_at        INTEGER NOT NULL,               -- when the current status began
  created_at       INTEGER NOT NULL,
  seen_commit      TEXT,                           -- commitSha of the build the reader saw (stats.json)
  seen_hash        TEXT,                           -- meta.datasetHash of that build
  decline_code     TEXT,
  appeal_used      INTEGER NOT NULL DEFAULT 0,
  duplicate_of     TEXT REFERENCES proposals(id),
  from_thread      TEXT REFERENCES threads(id),
  data_pr          INTEGER,                        -- pull request number once queued
  applied_commit   TEXT,                           -- the commit on main, once applied
  register_id      TEXT,                           -- the register line, once written
  removed_at       INTEGER,
  removed_by       TEXT,
  removed_reason   TEXT
);
CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals (status, status_at);
CREATE INDEX IF NOT EXISTS idx_proposals_target ON proposals (target_type, target_id, status);
CREATE INDEX IF NOT EXISTS idx_proposals_author ON proposals (created_by, status);

CREATE TABLE IF NOT EXISTS proposal_changes (
  id           TEXT PRIMARY KEY,
  proposal_id  TEXT NOT NULL REFERENCES proposals(id),
  position     INTEGER NOT NULL,                   -- order of application
  field        TEXT NOT NULL,                      -- dotted path for nested fields, e.g. disputes.2.status
  old_value    TEXT,                               -- filled by the client from the record, never typed
  new_value    TEXT
);

CREATE TABLE IF NOT EXISTS proposal_sources (
  id              TEXT PRIMARY KEY,
  proposal_id     TEXT NOT NULL REFERENCES proposals(id),
  added_by        TEXT NOT NULL CHECK (added_by IN ('author','supporter','reviewer')),
  added_by_key    TEXT REFERENCES identities(pubkey),  -- null for reviewer additions
  source_id       TEXT,                            -- an existing sources.yaml id
  url             TEXT,                            -- http or https only
  title           TEXT,
  publisher       TEXT,
  published       TEXT,                            -- date token
  archive_url     TEXT,                            -- web.archive.org snapshot with timestamp
  locator         TEXT,                            -- page, paragraph, article
  excerpt         TEXT,
  tier_suggested  INTEGER CHECK (tier_suggested BETWEEN 1 AND 5),
  tier_assigned   INTEGER CHECK (tier_assigned BETWEEN 1 AND 5),
  created_at      INTEGER NOT NULL,
  CHECK (source_id IS NOT NULL OR url IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_proposal_sources ON proposal_sources (proposal_id);

-- One row, written with the accept event: what the reviewer decided the claim is.
CREATE TABLE IF NOT EXISTS proposal_grades (
  proposal_id     TEXT PRIMARY KEY REFERENCES proposals(id),
  confidence      TEXT CHECK (confidence IN ('A','B','C','D')),
  attributed_to   TEXT,
  reasoning       TEXT,
  falsifiable_by  TEXT,
  held_by         TEXT,                            -- dispute intents
  assessment      TEXT,                            -- dispute intents and supersede
  method          TEXT NOT NULL CHECK (method IN ('source-check','accept-reject')),
  reviewer_label  TEXT NOT NULL,
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS proposal_events (
  id            TEXT PRIMARY KEY,
  proposal_id   TEXT NOT NULL REFERENCES proposals(id),
  at            INTEGER NOT NULL,
  actor_kind    TEXT NOT NULL CHECK (actor_kind IN ('author','reviewer','moderator','bridge','system')),
  actor         TEXT,                              -- pubkey; null for system; never returned by a public read
  actor_label   TEXT NOT NULL,                     -- 'author', 'maintainer', 'reviewer-2', 'system'
  event         TEXT NOT NULL CHECK (event IN ('file','screen-pass','screen-decline','request-evidence','add-evidence','lapse','accept','reject','mark-duplicate','reclassify','withdraw','queue','unqueue','mark-stale','build-refused','apply','rebase','appeal','close','redact','remove','restore','support')),
  from_status   TEXT,
  to_status     TEXT,
  reason_code   TEXT,
  reason        TEXT,
  detail        TEXT                               -- JSON: reclassify from/to, data_pr, commit
);
CREATE INDEX IF NOT EXISTS idx_proposal_events ON proposal_events (proposal_id, at);

CREATE TABLE IF NOT EXISTS proposal_flags (
  proposal_id  TEXT NOT NULL REFERENCES proposals(id),
  flagger      TEXT NOT NULL REFERENCES identities(pubkey),
  reason       TEXT NOT NULL CHECK (reason IN ('spam','harassment','private-information','defamation-risk','manipulation','other')),
  details      TEXT,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','upheld','rejected')),
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (proposal_id, flagger)
);
```

`identities` gains one additive column, `deleted_at INTEGER`, for §13.4. `prs_accepted` keeps counting, now incremented on `apply` (not on `accept`: an acceptance that never reaches the graph is not yet credit).

### 9.3 The register: `ledger/corrections.jsonl`

One JSON object per line, UTF-8, LF, appended only. Field order as below; the tool writes it, nobody types it.

| Field | Type | Notes |
| --- | --- | --- |
| `v` | `1` | Format version. A new version adds a value here; old lines are never rewritten. |
| `id` | string | `cr-YYYYMMDD-xxxx`, date of decision and four random hex digits. Stable across rebases. |
| `decided` | `YYYY-MM-DD` | Date of the decision. |
| `origin` | enum | `reader-agora`, `reader-email`, `reader-github`, `subject`, `maintainer`, `research-pass`. Never a handle. |
| `proposal` | string or null | The D1 proposal id when the origin is `reader-agora`. |
| `target` | `{kind, id}` | Record kind and id. |
| `intent` | enum | §5.1, after any reclassification. |
| `outcome` | enum | `applied`, `rejected`, `dispute-recorded`, `dispute-resolved`, `removed-by-project`. |
| `changes` | list of `{field, old, new}` | As decided; empty for `removed-by-project`. |
| `sources` | list | Source ids for sources in `sources.yaml`; `{url, title, publisher, date}` for cited sources that never entered it (rejections). |
| `reason` | string | The decision's reason, as published. |
| `decided_by` | string | Reviewer label (`maintainer`, `reviewer-N`). |
| `reviewers` | 1 or 2 | Number of distinct reviewers who accepted. |
| `appeal` | object or null | `{decided, decided_by, outcome}` when an appeal was decided. |
| `interest` | enum | The contributor's declared interest (§8.5), or `none` for maintainer origins. |
| `prev` | 64 hex | SHA-256 of the previous line's bytes without its newline; 64 zeros on the first line. |

Rules:

- The data change and its register line land in the **same commit** (one pull request, squash-merged). For a rejection there is no data change and the line lands alone.
- The line carries no commit sha: it cannot know the sha of the squash commit that carries it. The build derives it with `git log -S '"id":"cr-…"' --format=%H -- ledger/corrections.jsonl` and shows "commit not resolvable in this build" when history is too shallow, the same degradation `/corrections` already handles with `changelog-synthetic.json`.
- Two pull requests appending at once will conflict at the end of the file. The second is rebased and `scripts/corrections.ts append --rechain` recomputes `prev` for its own unmerged lines only. Merged lines are never rewritten.
- A later decision about the same proposal (an appeal) is a new line that names the first in `appeal`; the first is not edited.

### 9.4 Relation to the rest of the repository

| Thing | Relation |
| --- | --- |
| `data/*.yaml` | Changed only by applied proposals and other edits, through the emitter. The register never lives here. |
| `meta.datasetHash` | Moves with an applied correction, as with any data commit. A rejected proposal, a declined screening or a register line alone must not move it; `scripts/test-corrections-register.ts` builds with and without a synthetic rejection line and asserts equal hashes. |
| `docs/hash-ledger.tsv` | Unchanged role: deliberate hash moves made by code changes. Data commits, including corrections, move the hash with no line, which is the ledger's existing rule. |
| `/corrections` and `changelog.json` | Keep the commit-level history. Gain a *Decisions* list built from the register, which is the record-level history. |
| `/e/<id>` record pages | Gain a *Corrections* section from the register, after *Disputes*. |
| Exports | `static/corrections.json`: the register as one JSON array with derived `commit` per line, under CC BY 4.0 with the dataset. Not inside `dataset.json`. |
| `data/contrib/` | Unchanged. Agent outboxes are proposals by the research passes and keep their own merge path. A correction a research pass makes to an existing claim writes a register line with `origin: research-pass` (§18 Q2). |
| Research schema and `RESEARCH_DB` | Untouched. Studies' errata use the register with `target.kind: study` and `origin: maintainer`; no public proposal may target a study in any phase of this spec. No query ever joins Agora and research tables. |
| Kernel (`deepepisteme`) | No schema change. The emitter (`scripts/emit.ts`) gains two operations: `append-object-to-list` (a dispute entry) and `set-in-list-item` (a dispute's status). |

### 9.5 Versioning

- A proposal pins `seen_commit` and `seen_hash` from the build the reader was looking at, and every change pins `old_value`. The bridge compares `old_value` with the record at apply time; a mismatch is `stale`, never an overwrite (the rule `apply-proposals.ts` already keeps).
- The API is versioned by path only if a breaking change comes; additions are additive fields.
- The register is versioned by `v` per line.

---

## 10. API

All routes under `/api/`, served by `handle()` after the mode gate. Writes are signed exactly as today (signature covers `{path, data}`, nonce, timestamp). Public reads are unauthenticated, unmeasured and unlimited.

| Method and path | Who | Modes | Body or query | Returns |
| --- | --- | --- | --- | --- |
| `GET /api/proposals` | anyone | read-only, beta | `target_type`, `target_id`, `status` (public states only), `intent`, `cursor` | Page of 50 public proposals, newest first, `next_cursor` |
| `GET /api/proposal` | anyone | read-only, beta | `id` | One public proposal with changes, sources, grade, events (labels only). `404` for a non-public state, the same body as a missing id. |
| `POST /api/proposals/mine` | author (signed) | beta | none | The caller's proposals in every state, including `screening` and `declined` |
| `POST /api/proposal` | any non-banned identity, per intent | beta | `target_type`, `target_id`, `intent`, `interest`, `reason`, `changes[]`, `sources[]`, `seen_commit`, `seen_hash`, honeypot fields | `{id, status: 'screening'}` |
| `POST /api/proposal/source` | author while `open` or `needs-evidence`; others as supporter on `open` (trust 1+) | beta | `proposal_id`, one source | `{ok}` |
| `POST /api/proposal/withdraw` | author | beta | `proposal_id` | `{ok, status}` |
| `POST /api/proposal/appeal` | author | beta | `proposal_id`, `argument`, `sources[]` | `{ok, status: 'appealed'}` |
| `POST /api/proposal/flag` | any non-banned identity | beta | `proposal_id`, `reason`, `details` | `{ok}` |
| `POST /api/proposal/screen` | reviewer | beta | `proposal_id`, `decision: pass or decline`, `code`, `reason` | `{ok, status}` |
| `POST /api/proposal/review` | reviewer | beta | `proposal_id`, `decision` (`accept`, `reject`, `request-evidence`, `mark-duplicate`, `reclassify`, `redact`), `reason`, `grade` (with `accept`), `tiers` per source, `duplicate_of`, `intent` | `{ok, status}` |
| `POST /api/proposal/bridge` | reviewer key used by the bridge | beta | `proposal_id`, `event` (`queue`, `unqueue`, `mark-stale`, `build-refused`, `apply`), `data_pr`, `commit`, `register_id`, `reason` | `{ok, status}` |
| `GET /api/review-queue` | anyone | read-only, beta | none | Counts by state and the public proposals waiting, oldest first. Screening items appear as a count only. |
| `GET /api/reviewers` | anyone | read-only, beta | none | Role labels and offices, no keys |

- `PUBLIC_READ_ROUTES` in `community/mode.ts` gains `/api/proposals`, `/api/proposal`, `/api/review-queue`, `/api/reviewers`. `POST /api/proposals/mine` is a signed read and is refused in `read-only` like every other `POST`.
- Errors keep the existing shapes: `400` validation, `401` identity, `403` capability, `404` missing or not public, `409` refused transition or stale record, `429` rate, cap or cooling (with `retry_after_ms` where a time applies).
- Public reads never return a pubkey. Authors appear as the derived handle plus snapshot name and note; reviewers, the bridge and moderators appear as their labels.
- The `prs` routes are removed in phase 2 after the row check in §16.

---

## 11. The bridge

### 11.1 What changes from `apply-proposals.ts`

The bridge keeps the two rules that make the existing tool safe (the record must still say what the proposal said it said; the build gate runs before the commit) and changes how the result reaches `main`:

1. Fetch accepted proposals from `GET /api/proposals?status=accepted`.
2. On a new branch from `origin/main`, for each proposal: check old values, check the tier rule (§11.3), apply the emitter edits (§11.2), append the register line with `scripts/corrections.ts append`.
3. Run the build gate after each proposal; on failure, restore the file, send `build-refused` with the build's first error, and continue with the next.
4. Commit once per proposal, authored as the organisation, message `Correction: <intent> on <record name>` with the register id in the body. No contributor handle in the message.
5. Push the branch and open one pull request for the batch. Send `queue` with its number for each included proposal.
6. After the merge (by the operator, with approval), fetch `main`, resolve each line's commit with `git log -S`, and send `apply` with the commit and register id. A closed, unmerged pull request sends `unqueue`.

### 11.2 Intent to emitter edits

| Intent | Edits |
| --- | --- |
| `erratum`, `regrade` | `set` per field; `set` `review` |
| `supersede` | `set` per field; `append-to-list` `sources`; `append-record` in `sources.yaml` for each new source; `append-object-to-list` `disputes` (old reading, `rejected`); `set` `review` |
| `dispute` | `append-record` in `sources.yaml` for new sources; `append-object-to-list` `disputes` (`open`) |
| `add-source` | `append-record` in `sources.yaml`; `append-to-list` `sources` |
| `add-record` | `append-record` in the kind's file; `append-record` in `sources.yaml` for new sources |
| `resolve-dispute` | `set-in-list-item` on the dispute; for `adopted`, `set` per field and `append-object-to-list` for the displaced reading |

### 11.3 Checks the bridge makes before writing

- Every `old_value` matches the record; otherwise `mark-stale`.
- For `supersede`, the tier rule in §5.3 against the record's current sources; otherwise `build-refused` with "a weaker or equal source can only dispute this record".
- Every new source has an archive capture or a dated capture promise (V29).
- The data file has no uncommitted changes.

### 11.4 Why the sha is recorded after the merge

The repository squash-merges. A commit made on the branch never appears on `main`, so a sha recorded before the merge points at nothing a reader can find (defect 3 in §2.3). The register line is the stable anchor; the commit is derived from it once `main` has it.

---

## 12. The community layer

### 12.1 Modes

| Surface | `off` (production today) | `read-only` | `beta` |
| --- | --- | --- | --- |
| Register on record pages and `/corrections` | shown (static, from git) | shown | shown |
| "Report an error" email link | shown | shown | shown, beside "Propose a correction" |
| Proposal reads (`GET /api/proposals`, `/api/proposal`, `/api/review-queue`, `/api/reviewers`) | uniform `404` | served | served |
| Filing, sources, appeals, flags, *My proposals* | uniform `404` | uniform `404` | served |
| Screening, review, bridge | uniform `404` | uniform `404` | served |
| Record panel pending-proposal count | hidden | shown | shown |

The register works in every mode because it is files. `off` stays a complete answer: the static pages never call the API.

### 12.2 Fit with the existing pieces

- **Threads.** A thread of kind `correction` may be converted into a proposal (`from_thread`), as today. The thread stays discussion; only the proposal can change anything.
- **Trust levels.** Unchanged thresholds. §8.4 lowers the level needed for four intents only. `prs_accepted` feeds promotion as today, counted on `apply`.
- **Budget.** Proposals are not charged. The budget, hold and petitions stay specified and unwired; no proposal surface mentions them as live.
- **Identity.** Unchanged. A proposal snapshots the author's name and note at filing, like posts.
- **`ENTITY_IDS`.** Still absent on the Worker. Proposal targets are accepted by format; screening and the bridge check that the record exists. No surface may say the Worker validates targets.

---

## 13. Privacy and safety

### 13.1 What is stored about a contributor

| Stored | Where | Public |
| --- | --- | --- |
| Public key, creation time, trust level, counters | `identities` (existing) | the derived handle only |
| Name and self-description at filing | `proposals.author_name`, `author_note` | yes, after screening |
| Declared interest category | `proposals.interest` | yes, after screening |
| Proposal text, changes, sources | `proposals`, `proposal_changes`, `proposal_sources` | yes, after screening |
| Who filed each event | `proposal_events.actor` | no; label only |

### 13.2 Never stored

IP address, user agent, device or browser fingerprint, email address, last-seen time, free-text conflict description, the reader's reading history. The rate limiter keeps its rotating salted hash. Phase 1 email intake happens in the operator's mailbox; the register never carries an address or a name, and the email itself is kept no longer than the decision needs (§13.3).

### 13.3 Retention

| Item | Kept |
| --- | --- |
| Proposal withdrawn during screening | Deleted at once, with its rows. Nothing kept. |
| `declined` proposal | 90 days, then deleted with its rows. A monthly count per decline code is kept and published. |
| `lapsed`, `withdrawn` after screening, `duplicate` | Kept with changes and sources; free-text reason deleted after 1 year. |
| `applied`, `rejected-final`, dispute outcomes | Kept. The register line is permanent. |
| Phase 1 intake email | Deleted 90 days after the register line lands or the intake is closed. |
| Rate buckets, nonces | As today: expiring rows, not a log. |

### 13.4 Deleting an identity

A new signed `POST /api/identity/delete` sets `identities.deleted_at`, clears `display_name` and `self_description`, and bans further use of the key. Then:

- proposals in non-terminal states are withdrawn and their free text deleted;
- proposals in terminal decided states (`applied`, `rejected-final`) stay, shown as by "a deleted identity", because they are part of a published decision;
- snapshot names on those proposals are cleared.

The register is unaffected: it never held anything about the person.

### 13.5 Political-data exposure

People filing here write about named Tunisian officials under Decree-Law 2022-54, which the study legal brief (`research/portal/study-001/legal-brief.md` §5) and the release paper §5.9 record as carrying severe criminal exposure. Proposals are lower-risk than open discussion because they are bound to sources and screened, but a proposal that adds a claim of conduct is still speech by a person. The design answers with minimisation, not promises:

- nothing identifying is stored or published beyond the pseudonymous handle (§13.1, §13.2);
- nothing is public before screening, and screening declines `legal-risk` and `private-information`;
- the git register, which is permanent and mirrored, carries no contributor handle at all;
- the Agora database and the research database are never joined, so a respondent's survey receipt and a contributor's key can never be linked by the project;
- the interface uses the wording the anonymity audit allows and never "anonymous" or "absolute".

**Gate.** Any phase that opens a write route in production waits for the same counsel review that holds the budget and the hold, plus the open storage-jurisdiction question the research portal already records (`research/portal/README.md` §14 item 1). Phase 1 opens no write route.

---

## 14. Interface

- **Record page `/e/<id>` (static, Archive register).** *Corrections* section after *Disputes*: one entry per register line in the reader's locale for chrome; reasons in the language they were written in, never machine-translated. Outcome words, not codes: "Corrected", "Source added", "Second reading recorded", "Dispute settled", "Proposed and not adopted", "Removed by the project". Old and new values side by side. Sources as named marks, like the rest of the page. *Contested* line in the standing block (§6.3). The "Report an error" link (phase 1) and, from phase 2 when the mode is not `off`, "Propose a correction".
- **Record panel (instrument).** The same section, compact, plus the pending count from §12.1.
- **Agora.** The proposal composer (§4.2), *My proposals*, the public proposal view with its full event history, and the reviewer queue. Proposal text renders in the unreviewed-text register the Agora already uses for posts, never in the register of a sourced claim.
- **`/corrections`.** A *Decisions* list beside the commit history, filterable by outcome, with counts, median days from filing to decision (phase 2 on), and the monthly screening-decline counts by code.
- **DESIGN rules that bite here:** no raw ids shown (names, from `ds`); every state written out; no colour-only distinction between outcomes; logical properties for RTL; zero cross-origin requests (the `mailto:` link is not a request); chrome strings in en, fr and ar.

---

## 15. What CI must assert

**Phase 1**

1. Every register line parses against the §9.3 schema; `prev` chains from 64 zeros; ids are unique.
2. Every `target` resolves to a record in the current graph, or the line's outcome is `removed-by-project`.
3. Warning, not failure: an `applied` or `dispute-*` line whose `changes[].new` no longer matches the current record, with no later line on the same target. Later edits are allowed; the warning shows where the per-record history has a gap.
4. A synthetic `rejected` line does not change `meta.datasetHash`.
5. No register line contains a handle (`anon-…`), an email address, or an identifier from the maintainer's local pattern file (`scripts/test-tree-hygiene.ts` rule 3 already scans tracked files).
6. Record pages render the *Corrections* section for a record with lines and the empty sentence for one without; the export `static/corrections.json` equals the register plus derived commits.

**Phase 2**

7. Every transition in §7.2 succeeds with its guard met and every other pair returns `409`.
8. A reviewer cannot screen, accept, reject or decide the appeal of their own proposal.
9. A proposal in `screening` or `declined` is absent from every public read and indistinguishable from a missing id.
10. Every status change writes exactly one `proposal_events` row in the same batch; no code path issues `UPDATE` or `DELETE` against `proposal_events` outside the retention purge.
11. Caps and cooling refuse with `429` and the message names the cap; no table gains a last-acted column (assert the schema, as the never-store list is asserted).
12. Withdrawal during screening leaves no row in any proposal table.
13. The bridge refuses a `supersede` that breaks the tier rule, marks a moved record `stale`, and never sends `apply` without a commit resolved on `main`.
14. In `off`, every new route returns the uniform `404`; in `read-only`, exactly the four public reads are served.
15. Public reads never contain a pubkey.

**Phase 3**

16. Concurrence: with two reviewers on the roster, a `supersede` on a person record stays `open` after one `accept`.
17. `verification: disputed` appears only on records with an open dispute.
18. Identity deletion produces the §13.4 effects and nothing more.

---

## 16. Phased delivery

### Phase 1: the register (smallest useful and safe slice)

- **Ships:** `ledger/corrections.jsonl` (empty, with a README section); `scripts/corrections.ts` (`append`, `--rechain`, `check`); `scripts/test-corrections-register.ts` (assertions 1 to 6); the build reads the register into record pages, the record panel, `/corrections` *Decisions* and `static/corrections.json`; the derived *Contested* line; the "Report an error" email link with its explanatory text in three locales.
- **Does not ship:** any D1 table, any Worker route, any change to `COMMUNITY_MODE`.
- **Why it is useful:** a reader can report an error today through a path the site describes, and every decision, including a refusal, becomes visible on the record it concerns. Maintainer and research-pass corrections of existing claims gain the same per-record history.
- **Why it is safe:** no new write surface on the server, no identity, no stored personal data beyond the operator's mailbox, nothing that waits on counsel.
- **Done when:** the phase 1 assertions pass in CI, a fixture register renders on a record page in both themes and on a phone, and `npm run data && npm run test && npm run check` is green.

### Phase 2: screened proposals in `beta`

- **Precondition:** a read-only count of rows in the production `prs` table (expected zero); counsel review of the write path (§13.5); the operator's answers to §18.
- **Ships:** the §9.2 tables and migration; the §10 routes; the §7 state machine; screening and review in the Agora; the bridge (§11); emitter operations `append-object-to-list` and `set-in-list-item`; removal of the `prs` routes; assertions 7 to 15.
- **Runs** locally and against a distinct non-production database only. Production stays `off` until the operator decides otherwise. There is no staging environment today (`docs/agora-deployment.md` §4); one returns only with its own database.

### Phase 3: disputes in full, appeals, two reviewers

- **Ships:** `resolve-dispute`, concurrence (§8.3), appeals with the different-reviewer rule, proposal flags, cooling, identity deletion, recusals, the `verification: disputed` consistency check; assertions 16 to 18.
- **Precondition:** at least one reviewer besides the operator for concurrence to mean anything; without one, phase 3 ships with the single-reviewer labelling.

### Phase 4: opening

- **Decided later, on evidence from phases 1 to 3:** whether trust level 2 proposals may be public on filing; whether the mode may be raised in production; external reviewers. Each is its own decision with its own approval.

---

## 17. Not in scope

- Petitions, signature counts, or any headcount (`docs/agora-gaps.md` §4 governs).
- Wiring the posting budget, the hold or the post erratum.
- Votes, likes or scores on proposals.
- Any automatic acceptance, rejection, hiding or ranking by count.
- Language-model drafting, summarising, grading or relevance-checking of proposals.
- Public proposals against study data or survey responses.
- Email, push or any notification that needs a stored address.
- Real-name verification of contributors or reviewers.
- Editing a published post.
- Wiring `ENTITY_IDS` on the Worker.
- Opening the Agora in production. That remains the operator's separate decision under `docs/agora-deployment.md`.

---

## 18. Decisions for the operator

Each has a recommended default. The spec is buildable on the defaults; a different answer changes only the section named.

| # | Question | Recommended default | Changes |
| --- | --- | --- | --- |
| Q1 | Phase 1 intake: email only, or email and public issues on the code host? | Both, with email recommended on the page and a plain warning that an issue on the code host is public and tied to an account. | §4.1, §9.3 `origin` |
| Q2 | Must maintainer and research-pass corrections of existing claims also write register lines, so each record's history is complete? | Yes, for any change to an existing claim's value, grade or sources; additions are exempt. Enforced by review in phase 1 and by a CI ratchet in phase 2. | §9.4, §15 |
| Q3 | Who holds reviewer keys at first, and what response targets does the site publish? | The operator alone, as `maintainer`. Targets: 14 days to screening, 30 days to a decision, published as targets, not promises. | §8.1, §4.1 |
| Q4 | Lowest trust level allowed to file `erratum`, `supersede`, `dispute` and `add-source`? | Level 0, because screening stands in front of them. The other three intents stay at level 2. | §8.4 |
| Q5 | Public on filing, or screened first? | Screened first for every proposal in phases 2 and 3. Revisit for trust level 2 in phase 4. | §7.1, §8.2 |
| Q6 | When an identity is deleted, do its decided proposals stay? | Yes, as by "a deleted identity", with the snapshot name cleared. Undecided ones are withdrawn and their text deleted. | §13.4 |
| Q7 | Should the git register credit contributors by handle? | No. Origin class only; the live Agora shows the handle while the identity exists. Credit can be added later as an opt-in field; it cannot be removed from git once written. | §9.3, §13.5 |
| Q8 | Two-reviewer concurrence: for which changes? | `supersede`, `regrade` and `resolve-dispute` on records that name a person (§8.3), once a second reviewer exists; until then the line says "decided by one reviewer". | §8.3 |
| Q9 | Does phase 2 wait for counsel review, like the budget and the hold? | Yes. Phase 2 runs locally and against a non-production database until counsel answers; production stays `off`. | §13.5, §16 |
| Q10 | Retention of declined proposals and of intake email? | 90 days, then deleted; monthly counts by decline code published. | §13.3 |
| Q11 | Should a subject's own office be able to file under its institutional name? | No separate channel or badge. It files like anyone, with `interest: subject` or `represents`; its public statement becomes a dispute held by it. Disagreement is never grounds for removal. | §8.5, §8.9 |
