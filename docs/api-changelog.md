# Public data API changelog

The schema id is `deepepisteme.api/1.0`. Additive changes within the `v1/`
path move the minor version only. Removing or renaming a field, changing a
field type or meaning, adding a basis, changing a hash definition or changing
the URL shape is a new major. Clients must ignore unknown fields and treat an
unknown support state as `unchecked`.

## 1.0, release 2026.12 (first file tier slice, events only)

- Per-record files for events and for the sources events cite, under
  `v1/2026.12/events/` and `v1/2026.12/sources/`.
- Each record splits into `claim`, `envelope` and `derived`, and carries
  `record_hash` and `envelope_hash`.
- `envelope.support` holds one entry per cited source. Every entry is
  `unchecked` in this release: nobody has compared a claim with its source
  yet, and the field says so instead of implying a check happened.
- Bulk `events.jsonl.gz` and `events.csv.gz` with a CSVW description,
  `manifest.json`, `SHA256SUMS` and `CITATION.cff`.
- The corrections register is absent at this commit, so the manifest says
  `"corrections": null` and records carry an empty corrections block. When
  the register exists, releases mirror it byte for byte.

Not in this release: other record kinds, a DOI, hosted files, and the query
tier. See `docs/public-data-releases.md`.

## 1.0 additive, next release (every kind)

- Per-record files for every populated kind: institutions, people,
  positions, relationships, events, agreements, world-claims, companies,
  contracts, licences, vacancies, declarations, education, regions, places,
  eras, roles, questions and hypotheses. Claim kinds carry the full
  envelope; eras, roles, questions and hypotheses publish authored fields
  with a null envelope.
- Every source in the register ships under `sources/`, cited or not, with
  `cited_by` recomputed over all shipped records.
- `bulk/dataset.json.gz` carries the canonical dataset of the build.
- `changes.jsonl` lists added, changed and removed record ids against the
  previous release when a previous tree is supplied (--previous-tree, or
  the newest sibling tree under `v1/`).
- `releases.json` and `v1/latest.json` sit beside the release trees as
  pointers. They are outside the immutable tree and its checksums.
- Envelope reasoning and falsifier translations ship as optional envelope
  fields (`reasoning_fr`, `reasoning_ar`, `falsifiable_by_fr`,
  `falsifiable_by_ar`) when a record carries them.

Still not in any release: a DOI, hosted files, and the query tier.
