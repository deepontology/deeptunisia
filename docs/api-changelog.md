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

## 1.0 additive, engine publisher (every claim kind)

- Per-record files for every populated claim kind (institutions, people,
  positions, relationships, events, agreements, world-claims, companies,
  contracts, licences, vacancies, declarations, education, regions,
  places), each with the full envelope. The tree is built by the engine
  publisher; this deployment supplies conversion and pinned values.
- Events publish flat authored fields (`title_en`, `summary_fr`); the
  earlier local builder nested them. Content is unchanged; event record
  hashes differ from that builder's by representation only.
- Only cited sources ship. Bulk dataset, changes file against the previous
  release, evidence graph, and release pointers beside the trees.
- Generic kinds (eras, roles, questions, hypotheses) publish with a null
  envelope; questions ship again since engine 2.1.2 scoped the CSV basis check
  to envelope records (see `docs/public-data-releases.md`).

Still not in any release: a DOI, hosted files, and the query tier.
