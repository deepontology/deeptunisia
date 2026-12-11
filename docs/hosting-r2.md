# Hosting the release trees on R2

Runbook for publishing a built release tree to the files tier at
`https://data.deeptunisia.org`. The upload tooling is
`scripts/upload-release.ts` (npm script `release:upload`); this document
is the operator sequence around it. Nothing in the repository holds
credentials, and this runbook never asks you to paste a secret into a file.

## What exists (created 2026-12-11 by Justice)

- R2 bucket: `deeptunisia-releases` (Cloudflare R2).
- Custom domain: `data.deeptunisia.org` attached to the bucket and
  answering HTTPS.
- Zone: `deeptunisia.org` (the existing Cloudflare zone for the site).
- No objects are published by the tooling change itself. The first upload
  is a separate owner-approved step using this runbook.

Release URLs look like
`https://data.deeptunisia.org/v1/2026.12/events/independence.json`.
A release id in the path is permanent: published trees are immutable.

## One-time setup (owner, in the Cloudflare dashboard)

1. Go to the Cloudflare dashboard, open R2 Object Storage, select the
   `deeptunisia-releases` bucket.
2. In the bucket Settings, find API Tokens and create a new token:
   - Name it something recognisable, for example `deeptunisia-releases-upload`.
   - Permission: Object Read & Write.
   - Scope it to this single bucket only (`deeptunisia-releases`).
   - Do not grant account-wide or multi-bucket access.
3. Copy the three values the dashboard shows (account id, access key id,
   secret access key). They go into your shell environment only, never
   into a file in this repository:

```sh
export R2_ACCOUNT_ID='...'
export R2_ACCESS_KEY_ID='...'
export R2_SECRET_ACCESS_KEY='...'
```

`R2_ENDPOINT` is optional: when unset, the uploader derives
`https://<account-id>.r2.cloudflarestorage.com` from `R2_ACCOUNT_ID`.
Set `R2_ENDPOINT` only if you need to point at a different S3-compatible
endpoint.

## Uploading a release

Build the tree locally first, then dry-run, then upload:

```sh
npm run data
npm run release:tree -- --release 2026.12 --force
npm run release:verify -- release/v1/2026.12

# Plan only: no network calls at all, no credentials needed.
npm run release:upload -- --tree release/v1/2026.12 --dry-run

# Real upload (environment variables from the setup section required).
npm run release:upload -- --tree release/v1/2026.12
```

What the uploader guarantees, in order:

1. The tree must verify clean through the engine verifier
   (`verifyReleaseTree`). An invalid tree is refused before any network
   call.
2. Credentials must be present in the environment. Missing variables fail
   closed by name (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY`); secrets are never logged.
3. The target prefix (`v1/<release>/` by default, `--prefix` to override)
   must be empty. The uploader lists it first and aborts if anything is
   already there. There is no overwrite mode: a correction is a new
   release id.
4. Files upload at bounded concurrency (8 by default, `--concurrency N`),
   with content types by extension (`.json` application/json, `.gz`
   application/gzip, `.md` text/markdown, `.cff` text/yaml, plain text
   for `SHA256SUMS` and `LICENSE`).
5. After uploading, the prefix is listed again and the full key+size set
   is compared against the manifest (plus `manifest.json` and
   `SHA256SUMS` themselves). Any missing, extra or resized object exits
   non-zero.

Exit codes: 0 success, 1 refusal / verification failure / post-upload
mismatch, 2 usage error or missing environment.

## Verifying the live tree (curl)

After a real upload, check the hosted copy against the local tree:

```sh
# Manifest should be byte-identical to the local one.
curl -sf https://data.deeptunisia.org/v1/2026.12/manifest.json | sha256sum
sha256sum release/v1/2026.12/manifest.json

# Every file's sha256 from SHA256SUMS must match the hosted bytes.
cd release/v1/2026.12 && sha256sum -c SHA256SUMS

# Or spot-check one hosted file against its SHA256SUMS line:
grep ' events/independence.json' release/v1/2026.12/SHA256SUMS
curl -sf https://data.deeptunisia.org/v1/2026.12/events/independence.json | sha256sum

# A record must carry its basis and at least one source:
curl -sf https://data.deeptunisia.org/v1/2026.12/events/independence.json \
  | jq -e '.data.envelope.basis and (.data.envelope.sources | length > 0)'
```

The local `sha256sum -c SHA256SUMS` check proves the built tree; the
curl checks prove the hosted bytes start from the same tree. For a full
hosted re-verification, download the tree (`aws s3 sync` or the
dashboard) into a scratch directory and run `npm run release:verify`
against it.

## Rollback guidance

Published releases are immutable. There is exactly one exception, and it
expires at announcement:

- Before any public announcement of a release: if the upload was wrong
  (wrong tree, wrong release id), delete the whole prefix in the R2
  dashboard (bucket objects, select the `v1/<release>/` prefix, delete),
  fix the cause, and re-run the upload. A prefix nobody has cited yet can
  be removed and rebuilt safely.
- After public announcement: never delete or rewrite a published prefix.
  A correction ships as a new release id (`YYYY.MM` monthly, `YYYY.MM.N`
  for a patch); the old tree stays as the citable record of what was
  published, and `changes.jsonl` in the new release names what moved.
  Legal or privacy withdrawal follows the tombstone procedure in the API
  specification, not a silent delete.

If an upload fails midway (network, credentials revoked mid-run), the
prefix is left partial. Because the uploader refuses any non-empty
prefix, clean it up the same way: delete the partial prefix in the
dashboard (this is safe at any time for a prefix that never completed,
and therefore was never announced or citable), then re-run.

## Follow-up: record page cite links

Once the first tree is live and verified by curl, a follow-up change adds
the release-pinned link to the existing "Cite this record" block on
record pages, pointing at
`https://data.deeptunisia.org/v1/<release>/<kind>/<id>.json`. That change
is deliberately separate from the upload tooling: the link must never
ship before the files resolve.
