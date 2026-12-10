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
