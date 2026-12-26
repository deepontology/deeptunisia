![DeepTunisia](static/brand/wordmark-circle-dot.svg)

[![License: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Data: CC BY 4.0](https://img.shields.io/badge/data-CC%20BY%204.0-green.svg)](data/LICENSE)
[![Feed: every 4h](https://img.shields.io/badge/feed-4h-lightgrey.svg)](feed/feed.json)
[![Svelte 5](https://img.shields.io/badge/svelte-5-orange.svg)](https://svelte.dev)

# DeepTunisia

**deeptunisia.org** — an open-source public-interest research project documenting Tunisia's political, institutional, economic and historical power structures through verifiable evidence, 1956–2026.

It is **not** a website exposing a deep state. That framing presupposes its own conclusion, and a project that begins from a conclusion cannot be trusted to test it. The narrower question is answerable: which institutions, individuals and economic groups retain influence when the formal regime changes, and which relationships are genuinely continuous rather than reconstructed after each rupture. On the evidence page you can watch the data support that question and refuse it — two of six hypotheses currently come out badly, including the strong version of the deep state thesis.

The website is a window. **The knowledge graph is the project.**

## Run it

```bash
# Fresh clone, in this order:
npm ci --ignore-scripts
npm run build         # graph + landing page (the landing page is hash-tied to the dataset)
npx svelte-kit sync   # generate the $data alias the test suites import
npm run test          # all suites
npm run check         # svelte-check — must be 0 errors, 0 warnings

# Day to day:
npm run dev           # builds the graph, then starts the dev server on :5173
npm start             # atlas on :5173 AND the Agora API on :5200, one command
npm run build         # validates, exports, and produces a static site in build/
npm run smoke         # real browser, both themes, desktop AND phone — run it against `npm start`, not `npm run dev` (the Agora checks need the API; mode defaults to beta, override with VITE_COMMUNITY_MODE). SMOKE_CHROMIUM=/path/to/chromium names the browser. It is not part of `npm test`: CI runs it as its own job (`.github/workflows/smoke.yml`) on every pull request into `release/1.0` and nightly. A full run is 1,273 checks and takes about 15 minutes, and it is expected to finish with none failing
npm run measure:phone # load time of a route on a 390 wide throttled phone profile, against build/ or --url; reports a tap gate and a search gate apart, asserts nothing
npm run feed          # fetch news headlines into feed/ (also runs every 4h in CI)
npm run audit:probes  # reproduce the external code review's compiler probes
```

`npx svelte-kit sync` is required before `npm run test` on a fresh clone: the suites import the `$data` alias, which SvelteKit generates. `npm run build` is required too, because `landing/index.html` is hash-tied to the generated dataset and the drift gate fails otherwise. The `ci` workflow runs the same sequence on a clean runner.

The atlas itself needs no server, no database, no API and no accounts — the
static site ships as files. The discussion layer (Agora) is separate: a
community API with a D1 database and pseudonymous identity, **governed in
production by a server-enforced mode**. `COMMUNITY_MODE=beta` in `wrangler.toml`
serves the signed Agora API (research routes under `/api/studies/` have their
own closed-by-default gate); the interface only reports that state and cannot
open it, and the production build is compiled with the matching client
mode set to `beta`. `npm start` runs both halves of the dev loop as
`beta` too. The mode contract is `docs/agora-deployment.md`.

The complete graph is <!--stat:graphKB-->19800<!--/stat--> KB as the internal
bundle, and the public exports (dataset, CSVs, geographic layers, changelog)
ship at <!--stat:shippedKB-->27860<!--/stat--> KB — both are computed by the
build, and `npm run test` fails if the README ever disagrees with them.

## Reproducibility

Two builds from the same commit and the same `data/` produce the same graph.
The build validates and exports into staging directories (`src/generated.tmp/`
and `static.tmp/`), then promotes them file by file only after every check
passes. A failed build publishes nothing: not `dataset.json`, not the CSV
exports, not `editorial-queue.json`.

`meta.datasetHash` is a sha256 over the canonical projection of the graph:
object keys sorted, `meta.generated` replaced by a fixed placeholder, payload
sizes excluded, records in their emitted order. `npm run test` recomputes it
and fails if the emitted file disagrees with its own hash.

To compare two builds byte for byte:

```bash
DT_CANONICAL=1 npx tsx scripts/build-data.ts
```

Canonical bytes are identical for the same commit and the same data; release
metadata (`meta.generated`, `shippedKB`, `datasetKB`) is not. `stats.json`
publishes `datasetHash`, `lockHash` (the dependency lockfile), `node` (the
runtime) and `commitSha`, so a release can be identified without trusting the
clock. See `scripts/canonical.ts`.

## The views

The in-product orientation page — each view's one-sentence answer, when to use
it, and the four-basis legend — lives at **/guide** and is the maintained copy;
this table mirrors it and must be kept in step.

| View | What it answers |
| --- | --- |
| **Chronicle** | Who held which post, when, drawn to scale. Bar length is tenure, so continuity is visible without reading. |
| **Now** | Who holds which office today — split by how recently each was confirmed in post, and measured against that office's historical median tenure. |
| **Network** | Who connects to whom. Fixed lane per layer, so cross-layer bridges are literally the edges that cross lanes. |
| **Atlas** | Everything at once: structure per era as small multiples, a survival matrix of people against eras, an institution-crossing matrix, and median tenure per office. |
| **Rankings** | Six separate structural indices with reader-adjustable weights. Deliberately no single power score. |
| **Map / World** | Tunisian governorates and strategic assets with sourced coordinates; Tunisia's place among states and international organisations. |
| **Investigate** | Structured queries over the graph. *Computed by traversal, never generated by a language model.* |
| **Evidence** | Hypotheses with falsifiers, open questions, unresolved source contradictions, every citation. |
| **Research** | Open studies of Tunisian public opinion, with pre-registered methods and open data. |
| **Agora** | Discussion, proposed changes and reports — *open in beta under a server-enforced mode*. Everything here is unreviewed public text, deliberately rendered in a register no sourced claim ever wears. Posting budget and hold remain specified-not-wired. |

Plus `/methodology`, `/corrections` (every change to the dataset, generated from version control), `/about` (governance, funding transparency, honest status) and `/data` (the full graph, downloadable under **CC BY 4.0** — the code is MIT; see `LICENSE` and `data/LICENSE`). **Media** holds the in-house investigations and the third-party **Feed**; the feed carries its own notice that it is not DeepTunisia data.

## The rule that matters most

**An inference is never allowed to become a fact.** Every claim is filed under one of four bases, and they never render identically:

| Basis | Meaning | Rendering |
| --- | --- | --- |
| `documented` | An official record, decree or gazette entry states it | Solid |
| `reported` | Credible publications report it, with attribution | Dashed |
| `inferred` | Nobody states it; reasoned from documented structure | Dotted |
| `unsubstantiated` | Circulates without reliable evidence | Dot-dash, off by default |

The evidence dial sets the floor. Raising it to documented-only visibly dissolves much of the network, which is the most informative interaction on the site.

**Unsubstantiated claims are recorded, not deleted.** Deleting a widely-held claim does not make it go away; it means the map cannot show anyone *why* the popular account is wrong. Several on record here are contradicted by this project's own data — the claim that the army secretly governs Tunisia, for instance, sits next to the record of the tri-service command going unfilled for two decades.

Two obligations are enforced by the build, as hard failures:
- An `inferred` claim must state its **reasoning** and what would **falsify** it.
- A grade C/D claim must name **who is making it**.

There is no way to slip an unattributed insinuation into this dataset.

## How the data is modelled

```
data/
  sources.yaml        every citation, tiered 1-5, with archive lookups
  eras.yaml           seven periods, each with an explicit thesis
  institutions.yaml   the command tree, layered, incl. foreign actors
  roles.yaml          canonical offices + the published authority weight table
  people.yaml         names in three scripts, aliases, trajectories
  positions.yaml      (person x role x span) — the join that makes time-travel work
  relationships.yaml  typed, dated, based edges
  events.yaml         with competing framings and source disputes side by side
  questions.yaml      what is still unknown
  hypotheses.yaml     falsifiable claims with honest verdicts
```

Six decisions carry most of the weight:

**Positions are the join table.** A `Position` is `(role, holder, start, end)`. You cannot ask "who held power in 1994" from a list of people, only from a set of intervals.

**Dates are ranges, not points.** Four fields — earliest/latest start, earliest/latest end — plus a status (`ended`, `ongoing`, `last-verified`, `unknown`). The Chronicle draws the documented core solid and the uncertain envelope hatched. Grammar: `2018-06-01`, `2018-06`, `2018`, `~2017`, `<=2018-06`, `ongoing`, `verified:2025-12`, `?`. The `verified:` token is an interval status and says when the post was last confirmed; it is not the record's `verification` field, which is `unflagged` unless a person opened the source.

**Basis describes the claim, not its dates.** A position bundles two separable claims — "X held this post" and "between these dates" — which routinely have different standing. A security chief whose office is well reported but whose start date nobody published is a *reported* officeholding with an *inferred* span. `datesInferred` is a separate flag so imprecise dating never looks like speculation.

**Successions are derived, not asserted.** Computed from the position records, so a hole shows up as a hole: currently **<!--stat:successionGaps-->127<!--/stat--> gaps** and **<!--stat:successionOverlaps-->49<!--/stat--> overlapping tenures**, all published.

**Change is a record too.** The dataset is plain text under version control, so every factual change is a dated, attributable diff. `/corrections` publishes that history — generated, not curated, so nobody decides which changes are flattering enough to appear.

**Disagreement is a record, not a problem to resolve.** When sources conflict, both are stored with who holds each and whether it was adopted. Currently **<!--stat:contradictions-->108<!--/stat--> recorded contradictions**, including one where five different sentence lengths circulated across outlets for overlapping proceedings and the dataset declines to guess how many cases there were.

## The news feed is not the dataset

`/feed` shows headlines other people published. **It is not DeepTunisia data**, and the separation is structural rather than a disclaimer:

- The archive lives in `feed/`, never `data/`. The graph build does not read it.
- Items carry **no basis and no confidence field**. That is not an omission to fix later — giving an unread headline the vocabulary of an assessed claim would assert a judgement nobody made.
- Nothing in it is counted in any statistic this project publishes.
- Only headline, link, outlet, timestamp and language are stored. No body text.
- `npm run test` asserts all of the above, including that the fetcher touches exactly one path and never disables TLS verification.

Names in headlines are linked to graph entities by **deterministic string matching, never a language model**, so every link is explainable by the surface form that produced it. A highlight means the headline contains a name the graph knows — not that the article is about that person, and not that any of it is true.

Surname-only matches are refused. The matcher can only measure distinctiveness against the few hundred people recorded here, and Tunisia has around twelve million: on real headlines that rule linked a 2012 interim finance minister to a story about solar batteries. `scripts/test-match.ts` pins the decision with those fixtures.

## Media counts come from two populations

`/media` prints two sets of numbers for each investigation, and they count different things:

- **Research ledger**: `src/content/media/<slug>/research.yaml`, written during the research sweep. Sources consulted, claims extracted before any editorial cut, the sweep's own disputed and unresolved tallies.
- **Shipped index**: `src/generated/media/index.json`, counted at build time from the ledgers that ship: claims in `evidence.yaml`, sources cited in `sources.yaml`, disputed and unresolved among the shipped claims.

They are independent populations. Neither is derived from the other, they are never summed, and they are not expected to match: consultation counts what was opened, the index counts what survived curation. The investigation page keeps them apart for that reason, the evidence profile counting the shipped ledger and the research block counting the sweep. `scripts/build-media.ts` carries the same statement beside the code that emits the index.

Editorial state is separate from both counts. `status` and `reviewer` come from each investigation's `editorial.yaml`, checked against `meta.yaml` at build time, and rendered wherever the piece appears. A draft investigation is a live route, so the index card, the investigation page and the article header each say that it is a draft, in English, French and Arabic, and a piece with no reviewer reads "No reviewer recorded." rather than implying a review that did not happen. `npm run test:media` pins all of it, including the refusal to ship a status the vocabulary does not define.

## Adding to the dataset

1. Add the citation to `data/sources.yaml` first, with a tier. Tier 1 is a decree or gazette entry; tier 5 is a lead that needs corroborating and is never sufficient alone.
2. Add the claim, referencing that source id.
3. Grade it honestly. Single-outlet assessment → `C` + `attributed_to`. Reasoned estimate → `basis: inferred` + `reasoning` + `falsifiable_by`.
4. Run `npm run data`, then `npm run test`. Fix what they reject.
5. Leave `verification` out of a new record. `verified` is not typed by hand: it means a person opened the source and confirmed the claim, and from Release 1.0 the build refuses it unless the record carries a review whose `actor` is `human` and whose `method` is `source-check`.

Prefer gazette appointment decrees above everything else: they give exact dates, which is what the whole timeline depends on.

## Everyone gets the same standard

Bourguiba, Ben Ali, Saied, Ennahda, the opposition, the military, the police, the business families, the unions, the EU, France, Italy, Algeria, the US, Russia, the World Bank and international NGOs are all in the graph under identical rules. An atlas of Tunisian power containing only Tunisians reads as an indictment of Tunisians.

This is not neutrality for its own sake — it is the project's only real protection. Credibility that depends on people agreeing with the conclusions collapses the moment they don't. Credibility that depends on the evidence being accessible and reproducible does not.

## Known limits

- **<!--stat:reviewedHuman-->0<!--/stat--> of <!--stat:reviewable-->9007<!--/stat--> records have been checked by a person and <!--stat:reviewedAgent-->0<!--/stat--> by an agent; <!--stat:reviewedUnstated-->93<!--/stat--> carry a review note that does not say who read it, and independent human verification is <!--stat:independent-->0<!--/stat-->.** The stated architecture is that machines propose and humans verify; almost nothing has been through a second pair of eyes. The real numbers are published on `/about` because that is the only way the commitment means anything.
- **Defence intelligence (ANRSD) has no primary sourcing at all** — statute, appointment date, current status all unestablished. Largest hole in the security map.
- **Pre-2011 police chronology is the weakest area**, resting largely on secondary sources.
- **The 2014–2019 police succession does not fit its endpoints.** Three reported tenures cannot fit between two firmly dated ones; recorded as an unresolved contradiction rather than smoothed over.
- **`<=` bounds use an 8-year window.** Stated modelling assumption, not a fact.
- **UI is translated for chrome; long-form prose is mostly machine-assisted drafts.** Arabic, French and English navigation, controls and labels ship with RTL support, and entity names are trilingual and searchable in the data. Long-form French and Arabic pages currently carry `translated_by: machine` or `model-reviewed` frontmatter (no human review yet) and are reported separately on `/about` until human translation is completed.
- **<!--stat:needsPrimarySource-->530<!--/stat--> records await a primary source.** Listed in full on `/evidence`.
- **Human review is not merely thin, it is not independent.** Independent checks stand at <!--stat:independent-->0<!--/stat--> in every category, and the editorial notes that do exist are unevenly spread: <!--stat:reviewNotes-unsubstantiated-->18<!--/stat--> of <!--stat:reviewable-unsubstantiated-->23<!--/stat--> unsubstantiated claims, <!--stat:reviewNotes-attributed-->61<!--/stat--> of <!--stat:reviewable-attributed-->2856<!--/stat--> that name a source and <!--stat:reviewNotes-inferred-->2<!--/stat--> of <!--stat:reviewable-inferred-->157<!--/stat--> inferences carry one. The breakdown is on `/about`.
- **<!--stat:sourcesUncited-->265<!--/stat--> of <!--stat:sources-->4047<!--/stat--> sources back no claim.** Staged reading, kept in the file but excluded from the published count of <!--stat:sourcesCited-->3782<!--/stat--> — a bibliography entry that holds nothing up is not evidence.

## Deliberately not built yet

Unattended automated ingestion (discovery -> extraction -> entity resolution -> automatic merge without human review) is deliberately not built, because building synthetic volume before human verification capacity exists would reproduce the exact failure mode this project exists to correct. Candidate records drafted during daily sweeps are staged in `data/contrib/` and only enter the canonical graph after human review and a full compiler pass.

An LLM prose-generation layer over the graph is likewise excluded: `/investigate` already answers structured questions by traversing the graph and citing records directly, never by generating prose.

## Editorial position

A high brokerage score means the dataset records someone connecting otherwise separate networks. It is not evidence of wrongdoing, coordination or hidden control.

A prison sentence is a documented fact. The allegations behind it and the criticism of the proceedings are contested; both framings are stored with attribution rather than adjudicated.

Wealth is not corruption. The dataset distinguishes established business families from politically created ones, because collapsing that distinction is the most common error in popular accounts — the Mabrouk fortune predates Ben Ali; a marriage brought one branch inside the presidential family; the same person was later imprisoned by the successor state. All three facts have to survive contact with each other.

## License

Two products, two terms, one repository.

- **The code** — `src/`, `scripts/`, `community/`, `landing/`, build config —
  is **MIT**. See `LICENSE`.
- **The knowledge graph** — `data/*.yaml`, the generated bundle, and the
  public exports under `static/` — is **CC BY 4.0** (attribution only; reuse
  freely, including commercially, keep the credit). See `data/LICENSE`.

The underlying cited sources (gazette entries, articles, archives) remain
under their own terms; the data license covers the project's selection,
arrangement, translations and analytical framing — not the third-party
material the citations point to. Facts are not copyrightable, and every claim
in the dataset names the sources it rests on.

## Stack

SvelteKit (static adapter) · Svelte 5 runes · TypeScript · Zod-validated YAML → JSON at build time · D3 scales with hand-rolled SVG · graphology for centrality · MiniSearch.
