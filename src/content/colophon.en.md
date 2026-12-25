---
translated_by: human
---

{#intro}

DeepTunisia is built by one maintainer working alongside a coordinated swarm of AI assistants. That fact belongs in the open, stated plainly, because how an archive is built determines how a reader should audit it.

## One maintainer, parallel models {#what}

The application, build pipeline, validation compiler, temporal renderers, and research infrastructure were written by one human directing parallel frontier language models through OpenCode. Across any active week, multiple assistants draft, cross-check, test, and revise the same codebase in parallel.

That leverage explains the scope: one person cannot otherwise maintain a source-backed historical graph, a trilingual temporal interface, live pre-registered studies, and a strict validation compiler. Editorial control stays singular. No model watches the news autonomously, merges a claim on its own, or publishes a build.

## Typography, design, and privacy {#type}

The interface is set in **OpenMono**—Anomaly's open-source monospaced typeface built on Iosevka—paired with **IBM Plex Sans Arabic** for Arabic script and **Inter** inside dense graph canvases where tight proportional packing prevents label collisions.

Every typeface, map topology, icon, and dataset file is **self-hosted**. The site makes zero cross-origin requests: no remote font hosts, no third-party asset CDNs, no analytics beacons, and no third-party scripts. Our host (Cloudflare) runs a security check that sets one cookie, disclosed on [/introduction](/introduction); a reader's reading path is never disclosed to an outside analytics provider.

The visual system runs in three broadsheet editions—Full B&W Dark (`Eclipse`), Warm Newsprint (`Paper`), and Pure B&W Light (`Daylight`)—following the reader's operating system by default. Across every edition, institutional layer hues and the four epistemic stroke styles (solid, dashed, dotted, long-broken) stay fixed so presentation never recolours evidence.

## The compiler is the epistemology {#paper}

The underlying contract is set out in the [systems paper](/deeptunisia-release-paper-v1.0.pdf) and the [release paper, V1.0.0](/deeptunisia-release-paper-v1.0.0.pdf): *The Epistemology Is the Compiler*.

Asking editors to remember an evidence standard fails under pressure. DeepTunisia compiles the standard into the build gate instead. Every claim carries its source, provenance, and basis (`documented`, `reported`, `inferred`, or `unsubstantiated`). The build fails immediately on any violation:

- a claim without a source
- an inference without explicit reasoning and a stated falsifier
- a low-confidence claim without naming who makes it
- an impossible or inverted date interval
- an influence claim that fails to anchor to anything documented

The dataset can still be factually incomplete or wrong where its sources are wrong, but it cannot silently break its own declared evidentiary rules. For how claims are filed, see [/methodology](/methodology); for live review coverage, see [/about](/about).

## What models do not do {#not}

No claim enters the published graph because a model generated it. [/investigate](/investigate) traverses the graph and cites records directly without generating prose. The external news feed links headlines to entities through deterministic string matching, never a language model.

Models touch three bounded surfaces, and every one is labelled:

- **Translation drafts.** Text marked `translated_by: machine` or `model-reviewed` was drafted by a model without human review. Only `human` means a fluent person read and approved it. Counts by tier are reported separately on [/about](/about) and never summed.
- **Research proposals.** Candidate records staged in `data/contrib/` may be drafted with model assistance. They stay outside the canonical graph until a human checks the cited source and merges them through the full compiler gate.
- **Code and scaffolding.** The web application and build tools are co-authored under the MIT license; cited primary and secondary sources remain under their own terms.

## AI-assisted human review {#review}

A human reviewer may use models to locate gazette numbers, spot date contradictions, or compare an assertion against a decree. Responsibility never transfers to the tool. A record earns `verified` status only when a human actor opens the cited source under `source-check`. Public records store role labels rather than personal names; full audit history lives in version control.

## Why the numbers stay unflattering {#why}

Machines propose; humans verify. The second half is the work that matters, and almost none of the archive has passed an independent second pair of eyes yet. The default record state is `unflagged`, independent checks stand at zero, and long-form analytical prose is deliberately held back from silent machine translation so fluency never masquerades as verification. See [/support](/support) for the five verification priorities that close that gap.

## How to inspect everything {#how}

- Every content page declares its `translated_by` provenance tier in frontmatter.
- Every graph record displays its `basis`, citations, and—for `inferred` claims—its falsifier.
- Every factual edit appears automatically on [/corrections](/corrections) from version control.

If you reuse the graph, keep the `basis` attached to every claim. Stripping an inference's falsifier or rendering an unsubstantiated rumour with the weight of a decree misrepresents the archive.
