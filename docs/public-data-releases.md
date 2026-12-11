# Public data releases (file tier)

This document describes the citable file tier of the public data API: the
release tree a workflow builds from a tagged commit and later uploads
unchanged. It is the builder's contract, not a promise that the files are
hosted yet. Hosting, the DOI and the query tier are later steps, listed at
the end.

## Commands

```sh
npm run data
npm run release:tree -- --release 2026.12 --force
npm run release:verify -- release/v1/2026.12
npm run test   # includes scripts/test-release-tree.ts
```

`release:tree` is a thin DeepTunisia wrapper (`scripts/release-tree.ts`)
over the engine publisher (`engine.publish`): it converts the generated
dataset to the engine shape and passes DeepTunisia values (licence pin,
host, page host, changelog and licence files) as options. The tree itself
is engine-built and engine-verified (`release:verify` calls
`verifyReleaseTree` from `deepepisteme/publish`).

The wrapper reads `static/dataset.json` (the published copy of the
generated dataset), writes the tree under `release/v1/<release>/`, and
refuses to overwrite an existing tree unless `--force` is passed: a
published release is immutable and a correction ships in the next release.
Use `--out <dir>` for a scratch tree, `--previous-tree <dir>` to diff
record hashes against a built tree, and `--kinds a,b` to ship a subset of
kinds (default: every populated claim kind). When no previous tree is
named, the newest sibling tree under `v1/` is the diff base automatically
(pass `--no-previous` to skip). After writing, the engine refreshes
`release/releases.json` and `release/v1/latest.json` when the tree sits
under a `v1/` directory; those pointers live outside the immutable tree.

`release:verify` recomputes everything from the tree alone, with no network
and no dataset: record and envelope hashes, `records_root`, `SHA256SUMS`,
the manifest file list, source resolution, the index rows, both bulk files,
the evidence graph, every claim record's basis, and the absence of local
paths. It exits 0 only when the tree verifies clean.

## What stays DeepTunisia-side, and why

The publisher, verifier, schemas and CLI commands are engine code
(`deepepisteme/publish`, tests in the engine repo). What remains in this
repository is configuration and conversion, in `scripts/release-tree.ts`:

- The collection map: generated dataset keys (`people`, `worldClaims`,
  and so on) to engine kinds, with the dataset-computed fields stripped
  per kind before projection (timelines, role titles, succession
  derivations, and the like). Stripping is per kind because the same field
  name is derived on one kind and authored on another (`authority` on
  positions versus roles).
- The region kind: `region` is a DeepTunisia-local kind, declared as an
  extra kind on the one engine deployment (`scripts/engine.ts`) with its
  single schema definition in `scripts/vocabulary.ts`, so the publisher's
  allowlist and the data build validate against the same shape.
- Pinned values passed as options: base URL (the planned
  `https://data.deeptunisia.org`), page host, deployment id
  `deeptunisia`, jurisdiction `Tunisia`, and the CC BY 4.0 licence block
  with the DeepTunisia attribution line.
- File locations: `docs/api-changelog.md`, `LICENSE`, `data/LICENSE`, and
  the optional `ledger/corrections.jsonl` mirror source.

Known shape differences from the pre-dedupe local builder, all deliberate
and covered by the equivalence test:

- Events publish flat authored fields (`title_en`, `summary_fr`) instead
  of nested `title {en, fr, ar}` objects: content identical, event record
  hashes change. The test proves content equality by re-nesting.
- Envelope prose translations (`reasoning_fr` and siblings) travel in
  claim fields instead of optional envelope fields, so roughly 250
  position/relationship/person records hash differently with identical
  content.
- Only cited sources ship (the engine publisher ships the sources the
  shipped records cite), not the whole register: uncited sources are
  absent.
- Generic kinds (eras, roles, hypotheses) publish with a null envelope
  and ship since engine 2.1.1 fixed the verifier's generic-claim check.
  Questions stay excluded until the verifier's CSV basis check learns to
  scope itself to envelope records (see the kinds paragraph above).
- The wrapper `deployment.name` is the jurisdiction name the deployment
  object carries; record hashes are unaffected.

## Tree layout

```
manifest.json            release to commit to hash join (below)
SHA256SUMS               every other file, path order, computed last
CITATION.cff             dataset citation for this release
api-changelog.md         the schema changelog at build time
LICENSE                  code licence (MIT)
data/LICENSE             data licence (CC BY 4.0)
changes.jsonl            added/changed/removed ids vs the previous release
{kind}/index.json        id, record_hash, basis, confidence, label, url
{kind}/{id}.json         one record, full envelope
sources/{id}.json        one cited source, with cited_by
bulk/{kind}.jsonl.gz     same wrapper objects, one per line, sorted by id
bulk/{kind}.csv.gz       flattened records (below)
bulk/{kind}.csv-metadata.json   CSVW column types
bulk/dataset.json.gz     the canonical dataset.json of the build
bulk/evidence-graph.jsonl.gz    nodes and edges (engine graph export)
corrections.jsonl        only when the corrections register exists
```

Beside the trees (outside the checksums): `releases.json` (every release,
newest first) and `v1/latest.json` (`{"release": "..."}` pointer). A
citable URL always names a concrete release; the pointers only help a
reader find the newest one.

Kinds shipped by default: institutions, people, positions, relationships,
events, agreements, world-claims, companies, contracts, licences,
vacancies, declarations, education, regions and places carry the full
claim envelope. Eras, roles and hypotheses are generic kinds (null
envelope) and ship authored fields including envelope-named ones
(`sources`, `confidence`) in claim. Questions are excluded for now: the
engine verifier's CSV basis check rejects generic rows without an authored
basis, and questions carry one on only 6 of 26 records. The wrapper
refuses the segment by name until the engine fix ships. Kinds with zero
records are skipped rather than shipped empty.

Every record file carries the same wrapper: `schema`
(`deepepisteme.api/1.0`), `deployment`, `release` (id, dataset hash, commit,
DOI fields null until a deposit mints them), `license` with the attribution
line, and `data`. List-shaped files (the index) add a `page` block.

## Record shape

A claim record splits into three blocks that never mix:

- `claim`: what the record asserts, field for field from the authored
  record with authored field names (`title_en`, `summary_fr`, and so on).
  Dates keep their authored grammar (`~2018`, `<=2018-06`, `?`); nothing
  is rounded into a precise date.
- `envelope`: what the claim stands on. Basis (always present, closed enum;
  derived from confidence and verification when the record authors none),
  derived basis, confidence, verification, source relation, independence,
  attribution, reasoning, falsifier, review, disputes as authored, cited
  source ids, `source_exception`, evidence passages, and `support`: one
  entry per cited source, each `{source, state, method, actor, checked_at,
  evidence}`. Every entry is `unchecked` with null method, actor and date,
  because nobody has compared the claim with the source yet. A support
  state never changes basis, confidence or verification.
- `derived`: what the build computed and a reader may drop: the resolved
  interval as ISO dates with precision and status, `contested` (true when a
  dispute is open or carries no status, i.e. unresolved), the count of
  distinct origins the claim rests on, and `encyclopedia_only`.

Around those blocks: `record_hash`, `envelope_hash`, the citable `url`, the
site `page`, inline source summaries (id, title, publisher, tier, lang, url,
archive url, and the source's file url), translation tiers for translated
prose, and a `corrections` block (count, the register lines for this record
when a register exists, otherwise an empty list and a null register).

A source record carries its registry fields (title, publisher, date, tier,
lang, url, archive url, excerpt nested by language when present) and
`cited_by`: every shipped record that cites it. Only cited sources ship,
so every source id named in a record resolves to a file in the same
release.

Rules the engine publisher enforces by failing:

1. No claim row without a source (the kernel `missingSourceCitation`
   predicate, validator V12), unless a live exception names it.
2. Every cited source id resolves to a source file in the same release.
3. The basis is present and in the closed enum on every claim record, CSV
   included.
4. Per-kind allowlist from the kind's schema shape, deny by default.
5. Hashes recompute from the files (the verifier carries its own canonical
   implementation).

## Hashes

- `record_hash`: sha256 of the canonical JSON (deep key sort, arrays in
  emitted order) of `{kind, id, claim, envelope}`. It excludes `derived`,
  the inline source summaries, urls, translations and the corrections block,
  so a register line alone never moves it, matching the rule that a rejected
  correction never moves the dataset hash.
- `envelope_hash`: sha256 of the canonical JSON of `envelope` alone,
  including `support`.
- `records_root` (manifest): sha256 over the sorted lines
  `{kind}/{id} {record_hash}` for every record in the tree.
- `dataset_hash`: `meta.datasetHash` of the generated dataset, unchanged, so
  the hash ledger keeps its meaning.
- `SHA256SUMS`: sha256 of every file except itself, in path order, written
  last. The manifest lists every file except `manifest.json` and
  `SHA256SUMS`, since a file cannot contain its own hash.

## Bulk CSV

One row per record per kind, sorted by id. Columns: `kind`, `id`,
`record_hash`, the kind's claim columns (trilingual text in `_en`, `_fr`,
`_ar` columns, id lists joined with `|`, nested objects as JSON), then
`basis` and the other envelope columns readers filter on, `sources` (ids
joined with `|`), `source_count`, `evidence_count`, `dispute_count`,
`support_summary` (for example `unchecked:3`), `contested`,
`correction_count` and `url`. Long prose (reasoning, falsifier, dispute
text, evidence passages) stays in the JSONL only; the CSV row points at the
record through `url` rather than truncating a falsifier. The CSVW metadata
names the column types, the licence and the release.

`changes.jsonl` records, against the previous release, one line per added,
changed or removed record: `{id: "<kind>/<id>", change, old_record_hash?,
new_record_hash?}`, sorted by id. Only record hashes move it: a register
line alone never changes a hash, so a pure correction decision with no data
change produces no change line.

## Manifest

Fields per release: schema, release id, previous release, tag name
(`data-<release>`), the 40-hex commit the tree was built from, the dataset
cutoff, `dataset_hash`, `records_root`, the package-lock hash (`lock_hash`),
engine name and version, `kinds` shipped, counts, basis counts over the
shipped records, review counts (human and agent reviews counted apart over
the shipped records, plus the dataset's independent count), support counts,
dispute counts by status (a dispute with no status counts as open, since it
is unresolved), the corrections block or `null`, the graph file name or
`null`, the file list, DOI fields (null until a deposit), an empty
`hash_ledger_rows` list, and an empty `withdrawn` list.

## Corrections

The register `ledger/corrections.jsonl` does not exist at the commit this
slice was built from, so the manifest corrections block is `null` and each
record's corrections block is empty with a null register URL. That is the
specified fallback, not a silent omission. When the register exists, the
builder mirrors it byte for byte as `corrections.jsonl` in the tree, records
its sha256, line count, chain head (the sha256 of the last line, the value
the next line's `prev` carries) and outcome counts in the manifest, and
lists each record's lines (newest first) in its corrections block. The
builder never reads the Agora database: decisions reach the tree only as
merged register lines.

## Licence and access position

Data CC BY 4.0, code MIT, unchanged. Every wrapper names the licence and the
attribution line. Release URLs use the planned host
`https://data.deeptunisia.org/v1/<release>/...`; that host is not live yet
(see below), so the URLs are the names the files will be served under, not a
claim that they resolve today. Reading needs no key. Evidence passages quote
the cited sources; the data licence covers the project's selection,
arrangement, translations and framing, not the quoted material.

## What this slice does not do

- Hosting. No R2 bucket, custom domain or upload is part of this change,
  and no release workflow change: a `data-*` tag workflow belongs with the
  hosting prerequisites (bucket, domain, scoped token), which are owner
  steps. The tree is built and verified locally until they exist.
- DOI. No Zenodo deposit in this slice; the manifest DOI fields are null and
  `CITATION.cff` carries no DOI identifier.
- Query tier. No `/api/v1/` endpoint, no Worker change, no live exposure,
  not even behind an off flag: the Worker entry is live code, and an inert
  branch now would only rot until the real query phase lands with its
  storage binding. The generated `dataset.json` and the existing static
  exports stay the live shapes.
- Record page citation link. Record pages already carry a cite block linking
  the site's own JSON. The release-pinned link belongs with hosting: adding
  it before the files resolve would put dead links on live pages.
- Per-decision correction files. Later phases. The register mirror
  (`corrections.jsonl`) already ships when a register exists; today there
  is none, so the manifest block stays `null`.
