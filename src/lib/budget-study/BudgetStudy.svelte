<script lang="ts">
	import { onMount } from 'svelte';
	import { app } from '$lib/state.svelte';
	import { query } from '$lib/query.svelte';
	import { channelCode, DIRECT_CHANNEL } from '../../../community/research-scoring.ts';
	import Ruler from '$lib/index-study/Ruler.svelte';
	import { FIGURES, HISTORY, type FigureRow } from './figures';
	import { REVENUE } from './revenue';
	import { cellCheck, checkPhrase } from './verification';
	import { linesFrom, LINE_ROWS, type LineId } from '$lib/budget-game/lines';
	import { copyFor } from '$lib/budget-game/copy';
	import { boardCopyFor } from '$lib/budget-game/board-copy';
	import * as B from '$lib/budget-game/board';
	import { fmtMd, signed } from '$lib/budget-game/SystemRow.svelte';
	import EnvelopeField from './EnvelopeField.svelte';
	import TryBoard from './TryBoard.svelte';
	import {
		countBadgeFor,
		countNoteFor,
		landingCopy,
		type FactKey,
		type LandingSection,
		type LandingState
	} from './landing-copy';
	import ShareMenu from '$lib/ui/ShareMenu.svelte';
	import type { RuntimeInstrument } from '$lib/research';

	/**
	 * The landing page of the citizen budget study, built to the police index
	 * bar: an ink plate whose artwork is the budget itself (every dot is money,
	 * every block a line, touchable), a count strip, numbered sections, a scroll
	 * ruler, a playable piece of the board, a worked example, the figures with
	 * their status, and the study's honest states.
	 *
	 * Every amount is computed from the figures file; the copy carries words only.
	 */
	let { study, instrument }: { study: { slug: string; title_en: string; population_statement: string | null; status: string }; instrument: Pick<RuntimeInstrument, 'id' | 'version' | 'items'> | null } = $props();

	/** Every displayed question, in instrument order, in the reader's language (English when a translation is still pending). */
	const questions = $derived(
		(instrument?.items ?? [])
			.filter((i) => i.displayed)
			.map((i) => {
				const own = i.text[lang] ?? null;
				const labels = i.optionLabels?.[lang] ?? i.optionLabels?.en;
				const options = i.response === 'single_choice' && i.options && i.options.length <= 5 ? i.options.map((o) => labels?.[o] ?? o) : [];
				return { id: i.id, text: own ?? i.text.en ?? i.id, pending: own === null, kind: copy.answerKinds[i.response] ?? i.response, required: i.required, options };
			})
	);

	const lang = $derived<'en' | 'fr' | 'ar'>(app.locale === 'fr' || app.locale === 'ar' ? app.locale : 'en');
	const copy = $derived(landingCopy[lang]);
	const names = $derived(copyFor(lang));
	const bc = $derived(boardCopyFor(lang));

	const LANDING_URL = 'https://deeptunisia.org/research/citizen-budget';
	/**
	 * The board link carries the channel this reader arrived through, exactly as
	 * the police index does. The board stores what its own URL says, so a link
	 * that dropped ?src= would file every social referral under direct.
	 */
	const srcCode = $derived(channelCode(query().get('src') ?? ''));
	const boardUrl = $derived(
		`/research/citizen-budget/participate${srcCode === DIRECT_CHANNEL ? '' : `?src=${srcCode}`}`
	);

	const sections = $derived(copy.sections.map((s) => ({ id: `sec-${s.id}`, num: s.num, label: s.label })));
	let currentId = $state('sec-question');
	const current = $derived(sections.find((s) => s.id === currentId) ?? sections[0]);
	let scrollEl = $state<HTMLElement | null>(null);

	$effect(() => {
		const el = scrollEl;
		if (!el) return;
		let frame = 0;
		const update = () => {
			frame = 0;
			const line = el.getBoundingClientRect().top + el.clientHeight * 0.33;
			let id = sections[0]?.id ?? currentId;
			for (const s of sections) {
				const node = el.querySelector<HTMLElement>(`#${s.id}`);
				if (node && node.getBoundingClientRect().top <= line) id = s.id;
			}
			currentId = id;
		};
		const onScroll = () => {
			if (!frame) frame = requestAnimationFrame(update);
		};
		el.addEventListener('scroll', onScroll, { passive: true });
		update();
		return () => {
			cancelAnimationFrame(frame);
			el.removeEventListener('scroll', onScroll);
		};
	});

	const lines = linesFrom(FIGURES.rows);
	const lockedTotal = lines.locked.reduce((s, l) => s + l.draft, 0);
	const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });
	const lineOf = (id: LineId) => [...lines.movable, ...lines.locked].find((l) => l.id === id)!;

	/** The field: locked lines first, then every movable line, largest first. */
	let fieldActive = $state<string | null>(null);
	const blocks = $derived([
		...lines.locked.map((l) => ({ id: l.id, name: names.lines[l.id].name, md: l.draft, locked: true })),
		...[...lines.movable].sort((a, b) => b.draft - a.draft).map((l) => ({ id: l.id, name: names.lines[l.id].name, md: l.draft, locked: false }))
	]);

	const tally = $derived([
		{ value: fmt(lines.total), unit: copy.unit, label: copy.tally.total },
		{ value: fmt(lockedTotal), unit: copy.unit, label: copy.tally.locked },
		{ value: fmt(lines.envelope), unit: copy.unit, label: copy.tally.movable },
		{ value: String(lines.movable.length), unit: '', label: copy.tally.systems }
	]);

	const top4 = [...lines.movable].sort((a, b) => b.draft - a.draft).slice(0, 4);
	const top4Share = (top4.reduce((s, l) => s + l.draft, 0) / lines.envelope) * 100;
	const FACT_VALUE: Record<FactKey, { value: string; unit: string }> = {
		locked: { value: fmt(lockedTotal), unit: 'MD' },
		subsidies: {
			// The enacted memo total: fuel and food board lines plus the transport
			// subsidy memo row, which sits inside the transport board line.
			value: fmt(
				FIGURES.rows
					.filter((r) => r.id === 'subsidies_energy_2027' || r.id === 'subsidies_food_2027' || r.id === 'subsidies_transport_2027')
					.reduce((s, r) => s + r.amount_md, 0)
			),
			unit: 'MD'
		},
		largest: { value: top4Share.toFixed(0), unit: '%' },
		zero: { value: '+100 −100', unit: '' }
	};

	/** The worked example: from the plan, Defence dragged onto Health three times. */
	const example = $derived.by(() => {
		const board: B.Board = { lines };
		let s = B.startBoard(board, 'draft', 'coin');
		for (let i = 0; i < 3; i++) s = B.transfer(board, s, 'army', 'health');
		const alloc = B.toAllocation(board, s);
		return (['army', 'health'] as LineId[]).map((id) => {
			const plan = lineOf(id).draft;
			const yours = B.heldMd(board, s, id);
			return { id, plan, yours, md: yours - plan, pct: ((yours - plan) / plan) * 100, bp: alloc[id] as number };
		});
	});

	const demoLines = lines.movable.filter((l) => l.id === 'education' || l.id === 'health' || l.id === 'army');

	/** The figures: each board line, what it is made of, and its weakest status. */
	const rowById = new Map(FIGURES.rows.map((r) => [r.id, r]));
	const STATUS_RANK: FigureRow['status'][] = ['adopted-lf', 'draft-plf', 'draft-press', 'draft-derived'];
	const figureLines = $derived(
		[...lines.movable, ...lines.locked].map((l) => {
			const made = LINE_ROWS[l.id];
			const parts = [...made.plus, ...(made.minus ?? [])].map((id) => rowById.get(id)!);
			const status = parts.reduce<FigureRow['status']>((w, r) => (STATUS_RANK.indexOf(r.status) > STATUS_RANK.indexOf(w) ? r.status : w), 'adopted-lf');
			const madeOf =
				made.plus.length > 1 || made.minus
					? `${made.plus.map((id) => rowById.get(id)!.label_en).join(' + ')}${made.minus ? ` ${copy.figures.less} ${made.minus.map((id) => rowById.get(id)!.label_en).join(', ')}` : ''}`
					: '';
			return { id: l.id, name: names.lines[l.id].name, md: l.draft, locked: l.locked, status, madeOf };
		})
	);

	/** The hover text of one adopted cell: its amount, then its page and audit status. */
	function cellTitle(year: number, id: LineId, amount: number): string {
		const check = cellCheck(year, id);
		if (!check) return `${fmtMd(amount)} ${copy.unit}`;
		return `${fmtMd(amount)} ${copy.unit} · ${checkPhrase(check, bc)}`;
	}

	/** The preview card built by scripts/build-og-images.ts, like the police index's. */
	const OG_IMAGE = 'https://deeptunisia.org/og/citizen-budget.png';

	/**
	 * The live state of the study. The page is prerendered with the registry, so
	 * it can say "in design" with no API; the server's answer replaces that when
	 * it arrives, and the count is the one figure the page takes from the server.
	 * The count is a public read and names nobody.
	 */
	let liveStatus = $state<string | null>(null);
	let liveAccepting = $state<boolean | null>(null);
	let count = $state<number | null>(null);
	const pageStatus = $derived(liveStatus ?? study.status);
	const accepting = $derived(liveAccepting ?? pageStatus === 'fielding');
	const pageState = $derived<LandingState>(
		pageStatus === 'fielding' ? (accepting ? 'accepting' : 'paused') : 'design'
	);
	const sec = $derived(
		Object.fromEntries(
			copy.sections.map((s) => {
				if (pageState === 'design') return [s.id, s];
				const over = s.id === 'take' && pageState === 'paused' ? copy.live.takePaused : copy.live.sections[s.id];
				return [s.id, over ? { ...s, ...over } : s];
			})
		) as Record<LandingSection['id'], LandingSection>
	);
	const recordFacts = $derived(pageState === 'design' ? copy.recordFacts : copy.live.recordFacts);
	const withdrawalBody = $derived(pageState === 'design' ? copy.withdrawal.body : copy.live.withdrawal);
	const shareText = $derived(pageState === 'design' ? copy.share.text : copy.live.share);
	const statusLabel = $derived(
		pageState === 'accepting' ? copy.statusLive : pageState === 'paused' ? copy.statusPaused : copy.status
	);
	const countBadge = $derived(countBadgeFor(copy, count));
	const stripNote = $derived(countNoteFor(copy, pageState, count));
	const ctaNote = $derived(pageState === 'design' ? copy.ctaNote : copy.ctaNoteLive);

	onMount(() => {
		void fetch('/api/studies/citizen-budget')
			.then((r) => (r.ok ? r.json() : null))
			.then((body) => {
				if (body?.study?.status) liveStatus = body.study.status;
				if (typeof body?.study?.accepting === 'boolean') liveAccepting = body.study.accepting;
			})
			.catch(() => {});
		void fetch('/api/studies/citizen-budget/count')
			.then((r) => (r.ok ? r.json() : null))
			.then((body) => {
				if (typeof body?.count === 'number') count = body.count;
			})
			.catch(() => {});
	});
</script>

<svelte:head>
	<!-- The same preview tags as the police index, so a shared link arrives as a card. -->
	<title>{copy.title} · DeepTunisia</title>
	<meta name="description" content={copy.cover} />
	<link rel="canonical" href={LANDING_URL} />
	<meta property="og:type" content="article" />
	<meta property="og:site_name" content="DeepTunisia" />
	<meta property="og:title" content={`${copy.title} · DeepTunisia`} />
	<meta property="og:description" content={copy.cover} />
	<meta property="og:url" content={LANDING_URL} />
	<meta property="og:image" content={OG_IMAGE} />
	<meta property="og:image:alt" content="Citizen Budget 2027, a DeepTunisia research study." />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={`${copy.title} · DeepTunisia`} />
	<meta name="twitter:description" content={copy.cover} />
	<meta name="twitter:image" content={OG_IMAGE} />
	<meta name="twitter:image:alt" content="Citizen Budget 2027, a DeepTunisia research study." />
</svelte:head>

<div class="frame research-type" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
	<div class="scroll" bind:this={scrollEl}>
		<div class="secbar mono">
			<span class="secbar-now" aria-live="polite">
				<span class="sec-num">{current?.num}</span><span class="sec-slash">/</span>{current?.label}
			</span>
			<span class="secbar-end">
				<span class="secbar-status">CB · {statusLabel}</span>
				<!-- Share the page, never the current location, as on the police index. -->
				<ShareMenu url={LANDING_URL} title={copy.title} text={shareText} heading={copy.share.heading} label={copy.share.heading} />
			</span>
		</div>

		<article>
			<!-- The plate: the budget itself is the artwork. -->
			<header class="plate hero">
				<div class="hero-inner">
					<div class="cover">
						<p class="kicker mono">{copy.kicker}</p>
						<h1 class="title">{copy.title}</h1>
						<p class="hook">{copy.hook}</p>
						<p class="cover-line">{copy.cover}</p>
						<p class="meta">
							<span class="tag mono"><span class="dot" aria-hidden="true"></span>{statusLabel}</span>
							<a class="cta" href={boardUrl} data-sveltekit-reload>{copy.ctaBoard}</a>
						</p>
					</div>
					<div class="hero-field">
						<EnvelopeField
							{blocks}
							total={lines.total}
							bind:active={fieldActive}
							words={{ ...copy.field, unit: copy.unit }}
						/>
					</div>
				</div>
			</header>

			<!-- The count strip. -->
			<section class="strip" aria-label={statusLabel}>
				<dl class="tally">
					{#each tally as item (item.label)}
						<div>
							<dd class="mono"><bdi>{item.value}</bdi>{#if item.unit}<small>{item.unit}</small>{/if}</dd>
							<dt>{item.label}</dt>
						</div>
					{/each}
				</dl>
				<p class="strip-note">{#if countBadge}<span class="mono zero">{countBadge.label} {countBadge.noun}</span>{/if} {stripNote}</p>
			</section>

			<div class="body">
				<!-- 01 -->
				<section id="sec-question" class="sec">
					<p class="sec-kicker mono">{sec.question.num} / {sec.question.label}</p>
					<h2>{sec.question.heading}</h2>
					{#each sec.question.body as p, i (i)}<p>{p}</p>{/each}

					<h3 class="facts-heading">{copy.facts.heading}</h3>
					<ol class="facts">
						{#each copy.facts.items as f (f.key)}
							<li>
								<p class="fact-value mono"><bdi>{FACT_VALUE[f.key].value}</bdi>{#if FACT_VALUE[f.key].unit}<small>{FACT_VALUE[f.key].unit === 'MD' ? copy.unit : FACT_VALUE[f.key].unit}</small>{/if}</p>
								<p class="fact-title">{f.title}</p>
								<p class="fact-body">{f.body}</p>
							</li>
						{/each}
					</ol>
				</section>

				<!-- 02 -->
				<section id="sec-board" class="sec">
					<p class="sec-kicker mono">{sec.board.num} / {sec.board.label}</p>
					<h2>{sec.board.heading}</h2>
					{#each sec.board.body as p, i (i)}<p>{p}</p>{/each}

					<div class="wide">
						<h3>{copy.demo.title}</h3>
						<p class="note">{copy.demo.body}</p>
						<TryBoard
							lines={demoLines}
							names={Object.fromEntries(demoLines.map((l) => [l.id, names.lines[l.id].name]))}
							words={{ ...copy.demo, plan: bc.plan, yours: bc.yours, more: bc.more, less: bc.less, same: bc.same, legendPlan: bc.legendPlan, legendYours: bc.legendYours, unit: copy.unit, took: bc.took, gave: bc.gave, moved: bc.moved }}
						/>
						<p><a class="cta" href={boardUrl} data-sveltekit-reload>{copy.demo.fullBoard}</a> <span class="note">{ctaNote}</span></p>
					</div>

					<div class="example">
						<h3>{copy.example.title}</h3>
						<p>{copy.example.intro}</p>
						<div class="table-scroll">
							<table>
								<thead>
									<tr>
										<th scope="col">{copy.example.head.system}</th>
										<th scope="col">{copy.example.head.plan}</th>
										<th scope="col">{copy.example.head.yours}</th>
										<th scope="col">{copy.example.head.change}</th>
										<th scope="col">{copy.example.head.storedAs}</th>
									</tr>
								</thead>
								<tbody>
									{#each example as r (r.id)}
										<tr>
											<th scope="row">{names.lines[r.id].name}</th>
											<td>{fmtMd(r.plan)}</td>
											<td>{fmtMd(r.yours)}</td>
											<td><bdi>{signed(r.md)} · {signed(r.pct, 1)}%</bdi></td>
											<td>{r.bp.toLocaleString('en-US')}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
						<p class="note">{copy.example.stored} {copy.example.note}</p>
					</div>
				</section>

				<!-- 03 -->
				<section id="sec-figures" class="sec">
					<p class="sec-kicker mono">{sec.figures.num} / {sec.figures.label}</p>
					<h2>{sec.figures.heading}</h2>
					{#each sec.figures.body as p, i (i)}<p>{p}</p>{/each}
					<p class="note figures-legend">{copy.figures.auditLegend}</p>
					<div class="table-scroll wide">
						<table class="figures">
							<caption>{copy.figures.pastHeading}</caption>
							<colgroup>
								<col class="c-name" />
								{#each HISTORY as h (h.year)}<col class="c-year" />{/each}
								<col class="c-draft" />
								<col class="c-status" />
							</colgroup>
							<thead>
								<tr>
									<th scope="col">{copy.figures.system}</th>
									{#each HISTORY as h (h.year)}<th scope="col" class="past">{copy.figures.adopted(String(h.year))}</th>{/each}
									<th scope="col">{copy.figures.draft}</th>
									<th scope="col" class="status-col past">{copy.figures.status}</th>
								</tr>
							</thead>
							<tbody>
								{#each figureLines as f (f.id)}
									<tr class:locked={f.locked}>
										<th scope="row">
											{f.name}
											{#if f.madeOf && lang === 'en'}<span class="made" lang="en" dir="ltr">{copy.figures.madeOf}: {f.madeOf}</span>{/if}
											{#if f.locked}<span class="made">{copy.figures.locked}</span>{/if}
											<span class="chip status-mobile" data-status={f.status}>{copy.figures.chip[f.status]}</span>
										</th>
										{#each HISTORY as h (h.year)}
											{@const check = cellCheck(h.year, f.id)}
											<td class="past" data-check={check?.status ?? 'none'} title={cellTitle(h.year, f.id, h.lines[f.id])}>
												{fmtMd(h.lines[f.id])}{#if check?.status === 'derived'}<sup class="ck" aria-hidden="true">d</sup>{:else if check?.status === 'single'}<sup class="ck ck-single" aria-hidden="true">1</sup>{/if}
											</td>
										{/each}
										<td>{fmtMd(f.md)}</td>
										<td class="status-col"><span class="chip" data-status={f.status}>{copy.figures.chip[f.status]}</span></td>
									</tr>
								{/each}
							</tbody>
							<tfoot>
								<tr><th scope="row">{copy.figures.total}</th>{#each HISTORY as h (h.year)}<td class="past">{fmtMd(h.total_md)}</td>{/each}<td>{fmtMd(lines.total)}</td><td></td></tr>
							</tfoot>
						</table>
					</div>
					{#if lang !== 'en'}<p class="note">{copy.figures.madeOfNote}</p>{/if}
					<p class="note">{copy.draftNotice}</p>
					<p class="note">{copy.figures.historyNote}</p>
					<p class="note">{copy.verification.note}</p>
					<details class="sources">
						<summary>{copy.figures.sources}</summary>
						<ul>
							{#each FIGURES.rows as r (r.id)}
								<li lang="en" dir="ltr">
									<span class="src-name">{r.label_en}</span>
									<span class="mono">{fmtMd(r.amount_md)} {copy.unit}</span>
									<span class="src">{#if r.url}<a href={r.url} rel="noopener noreferrer">{r.source}</a>{:else}{r.source}{/if}</span>
								</li>
							{/each}
						</ul>
					</details>
					<details class="sources">
						<summary>{copy.figures.historySources}</summary>
						<ul>
							{#each HISTORY as h (h.year)}
								<li lang="fr" dir="ltr">
									<span class="src-name">{h.year}</span>
									<span class="mono">{fmtMd(h.total_md)} {copy.unit}</span>
									<span class="src"><a href={h.url} rel="noopener noreferrer">{h.document}</a>. {h.source}, pages {Math.min(...Object.values(h.missions).map((m) => m.page))} à {Math.max(...Object.values(h.missions).map((m) => m.page))}.</span>
								</li>
							{/each}
						</ul>
					</details>
					{#if study.population_statement}<p class="note">{study.population_statement}</p>{/if}

					<div class="revenue">
						<h3>{copy.revenue.heading}</h3>
						<p>{copy.revenue.intro}</p>
						<dl class="ratios">
							<div>
								<dt>{copy.revenue.per100.label}</dt>
								<dd>{copy.revenue.per100.text}</dd>
							</div>
							<div>
								<dt>{copy.revenue.covered.label}</dt>
								<dd>{copy.revenue.covered.text}</dd>
							</div>
						</dl>
						<div class="table-scroll wide">
							<table class="revenue-table">
								<caption>{copy.revenue.caption}</caption>
								<thead>
									<tr>
										<th scope="col">{copy.revenue.th.year}</th>
										<th scope="col">{copy.revenue.th.per100}</th>
										<th scope="col">{copy.revenue.th.covered}</th>
										<th scope="col">{copy.revenue.th.spending}</th>
										<th scope="col">{copy.revenue.th.tax}</th>
										<th scope="col">{copy.revenue.th.own}</th>
									</tr>
								</thead>
								<tbody>
									{#each REVENUE as r (r.year)}
										<tr>
											<th scope="row">{r.year}<span class="rev-page">{copy.revenue.th.page} {r.page}</span></th>
											<td>{r.tax_per_100.toFixed(1)}</td>
											<td>{r.covered_pct.toFixed(1)}</td>
											<td>{fmtMd(r.spending_md)}</td>
											<td>{fmtMd(r.tax_md)}</td>
											<td>{fmtMd(r.own_md)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
						<p class="note">{copy.revenue.note}</p>
						<p class="note">{copy.revenue.leftOut}</p>
						<details class="sources">
							<summary>{copy.revenue.sources}</summary>
							<ul>
								{#each REVENUE as r (r.year)}
									<li lang="fr" dir="ltr">
										<span class="src-name">{r.year}</span>
										<span class="mono">{fmtMd(r.tax_md)} / {fmtMd(r.own_md)} {copy.unit}</span>
										<span class="src"><a href={r.url} rel="noopener noreferrer">{r.document}</a>. {r.source}. Tableau A, page {r.tableau_a_page}. Recadrage : {r.crop} ; recadrage du tableau A : {r.tableau_a_crop}.</span>
									</li>
								{/each}
							</ul>
						</details>
					</div>
				</section>

				<!-- 04 -->
				<section id="sec-method" class="sec">
					<p class="sec-kicker mono">{sec.method.num} / {sec.method.label}</p>
					<h2>{sec.method.heading}</h2>
					{#each sec.method.body as p, i (i)}<p>{p}</p>{/each}
					{#if instrument}<p class="note mono">{instrument.id} · {instrument.version}</p>{/if}
				</section>

				<!-- 05: every question, as the police index publishes its own -->
				<section id="sec-questions" class="sec">
					<p class="sec-kicker mono">{sec.questions.num} / {sec.questions.label}</p>
					<h2>{sec.questions.heading}</h2>
					{#each sec.questions.body as p, i (i)}<p>{p}</p>{/each}
					{#if questions.some((q) => q.pending)}<p class="note">{copy.questionsPending}</p>{/if}
					<ol class="q-list">
						{#each questions as q (q.id)}
							<li>
								<p class="q-text" lang={q.pending ? 'en' : undefined} dir={q.pending ? 'ltr' : undefined}>{q.text}</p>
								{#if q.options.length}<p class="q-options">{q.options.join(' · ')}</p>{/if}
								<p class="q-kind mono">{q.kind}{#if !q.required}{` · ${copy.optional}`}{/if}</p>
							</li>
						{/each}
					</ol>
				</section>

				<!-- 06 -->
				<section id="sec-stored" class="sec">
					<p class="sec-kicker mono">{sec.stored.num} / {sec.stored.label}</p>
					<h2>{sec.stored.heading}</h2>
					{#each sec.stored.body as p, i (i)}<p>{p}</p>{/each}
					<h3 id="withdrawal">{copy.withdrawal.heading}</h3>
					<p>{withdrawalBody}</p>
				</section>

				<!-- 07 -->
				<section id="sec-cannot" class="sec">
					<p class="sec-kicker mono">{sec.cannot.num} / {sec.cannot.label}</p>
					<h2>{sec.cannot.heading}</h2>
					{#each sec.cannot.body as p, i (i)}<p>{p}</p>{/each}
					<ul class="cannot">
						{#each copy.cannotSay as item, i (i)}<li>{item}</li>{/each}
					</ul>
				</section>

				<!-- 08 -->
				<section id="sec-record" class="sec">
					<p class="sec-kicker mono">{sec.record.num} / {sec.record.label}</p>
					<h2>{sec.record.heading}</h2>
					{#each sec.record.body as p, i (i)}<p>{p}</p>{/each}
					<dl class="record">
						{#each recordFacts as fact (fact.label)}
							<div><dt class="mono">{fact.label}</dt><dd>{fact.value}</dd></div>
						{/each}
					</dl>
					{#if copy.interimNotice}<p class="note">{copy.interimNotice}</p>{/if}
				</section>
			</div>

			<!-- 08: the closing plate. -->
			<section id="sec-take" class="plate closing">
				<div class="closing-inner">
					<p class="sec-kicker mono">{sec.take.num} / {sec.take.label}</p>
					<p class="closing-line">{copy.closing[0]}<br />{copy.closing[1]}</p>
					<h2>{sec.take.heading}</h2>
					{#each sec.take.body as p, i (i)}<p>{p}</p>{/each}
					<p><a class="cta" href={boardUrl} data-sveltekit-reload>{copy.ctaBoard}</a></p>
					<p class="mono small">{ctaNote}</p>
				</div>
			</section>
		</article>
	</div>
	<div class="rail-slot">
		<Ruler scroller={scrollEl} {sections} label={copy.title} />
	</div>
</div>

<style>
	/*
	 * Archive register: Libron for reading, mono for figures and labels, one
	 * accent. Two ink plates (the opening field and the closing line) hold the
	 * page; between them a reading column with wider inserts for the board,
	 * the example and the figures.
	 */
	.frame {
		--ruler: 3.5rem;
		--col: 44rem;
		--wide: 60rem;
		display: grid;
		grid-template-columns: minmax(0, 1fr) var(--ruler);
		block-size: 100%;
		min-block-size: 0;
		color: var(--text-primary);
		background: var(--surface-base);
	}
	.scroll {
		overflow-y: auto;
		min-block-size: 0;
		container-type: inline-size;
	}
	.mono {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
	}

	/* Questions: the instrument as it will be asked */
	.q-list {
		margin: var(--s-6) 0 0;
		padding: 0;
		list-style: none;
		counter-reset: q;
		border-block-start: var(--rule);
	}
	.q-list li {
		counter-increment: q;
		display: grid;
		grid-template-columns: 3ch minmax(0, 1fr);
		column-gap: var(--s-4);
		padding-block: var(--s-4);
		border-block-end: var(--rule);
	}
	.q-list li::before {
		content: counter(q, decimal-leading-zero);
		grid-row: span 3;
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		color: var(--text-muted);
		padding-block-start: 0.3em;
	}
	.q-list p {
		grid-column: 2;
		margin: 0;
	}
	.q-options {
		margin-block-start: var(--s-1) !important;
		color: var(--text-secondary);
		font-size: var(--t-sm);
	}
	.q-kind {
		margin-block-start: var(--s-2) !important;
		font-size: var(--t-xs);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	/* Section bar */
	.secbar {
		position: sticky;
		inset-block-start: 0;
		z-index: 4;
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: var(--s-3) var(--s-6);
		padding: var(--s-2) var(--s-6);
		font-size: var(--t-xs);
		color: var(--text-muted);
		background: var(--surface-base);
		border-block-end: var(--rule);
	}
	.secbar-now {
		display: inline-flex;
		align-items: baseline;
		gap: var(--s-2);
		min-inline-size: 0;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.sec-num {
		color: var(--text-primary);
		font-weight: 700;
	}
	.secbar-end {
		display: inline-flex;
		align-items: center;
		gap: var(--s-4);
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.cta:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	/* Plates */
	.plate {
		background: var(--plate-bg);
		color: var(--plate-ink);
	}
	.hero-inner {
		display: grid;
		grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
		gap: var(--s-11);
		align-items: end;
		max-inline-size: 84rem;
		margin-inline: auto;
		padding: var(--s-12) var(--s-10) var(--s-10);
	}
	.kicker {
		margin: 0 0 var(--s-5);
		font-size: var(--t-xs);
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.title {
		margin: 0 0 var(--s-7);
		font-family: var(--font-read);
		font-size: clamp(2.6rem, 6.4cqi, 5.4rem);
		font-weight: 700;
		line-height: 0.92;
		letter-spacing: -0.015em;
		text-transform: uppercase;
		text-wrap: balance;
	}
	.hook {
		margin: 0 0 var(--s-5);
		max-inline-size: 34rem;
		font-family: var(--font-read);
		font-size: var(--step-1);
		line-height: 1.35;
	}
	.cover-line {
		margin: 0 0 var(--s-8);
		max-inline-size: 34rem;
		font-size: var(--step-0);
		line-height: 1.5;
		opacity: 0.78;
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-5);
		margin: 0;
	}
	.tag {
		display: inline-flex;
		align-items: center;
		gap: var(--s-3);
		min-block-size: var(--touch);
		padding-inline: var(--s-5);
		border: 1px solid oklch(100% 0 0 / 0.28);
		font-size: var(--t-xs);
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
	.dot {
		inline-size: var(--s-3);
		block-size: var(--s-3);
		border-radius: var(--r-full);
		border: 1px solid currentColor;
	}
	.cta {
		display: inline-flex;
		align-items: center;
		min-block-size: var(--touch);
		padding-inline: var(--s-7);
		border-radius: var(--r-md);
		background: var(--accent);
		color: var(--accent-text);
		font-weight: 700;
		text-decoration: none;
	}
	.hero-field {
		min-inline-size: 0;
	}

	/* Count strip */
	.strip {
		padding: var(--s-9) var(--s-10);
		background: var(--surface-raised);
		border-block-end: var(--rule);
	}
	.tally {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--s-6) var(--s-8);
		max-inline-size: 84rem;
		margin: 0 auto var(--s-6);
	}
	.tally div {
		display: grid;
		gap: var(--s-2);
		padding-block-start: var(--s-4);
		border-block-start: 2px solid var(--text-primary);
	}
	.tally dd {
		margin: 0;
		font-size: var(--t-3xl);
		font-weight: 600;
		letter-spacing: -0.02em;
	}
	.tally small,
	.fact-value small {
		margin-inline-start: var(--s-3);
		font-size: var(--t-md);
		font-weight: 500;
		color: var(--text-muted);
	}
	.tally dt {
		font-size: var(--t-sm);
		color: var(--text-secondary);
	}
	.strip-note {
		max-inline-size: 84rem;
		margin: 0 auto;
		font-size: var(--t-base);
		color: var(--text-secondary);
	}
	.zero {
		margin-inline-end: var(--s-4);
		padding: var(--s-1) var(--s-4);
		border: 1px solid var(--border-strong);
		border-radius: var(--r-full);
		color: var(--text-primary);
	}

	/* Reading column */
	.body {
		padding: var(--s-11) var(--s-10) var(--s-12);
	}
	.sec {
		max-inline-size: var(--col);
		margin-inline: auto;
		margin-block-end: var(--s-12);
		font-family: var(--font-read);
		font-size: var(--step-0);
		line-height: 1.6;
	}
	.sec-kicker {
		margin: 0 0 var(--s-4);
		font-size: var(--t-xs);
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	h2 {
		margin: 0 0 var(--s-6);
		font-family: var(--font-read);
		font-size: var(--step-3);
		line-height: 1.12;
		text-wrap: balance;
	}
	h3 {
		margin: var(--s-9) 0 var(--s-4);
		font-family: var(--font-read);
		font-size: var(--step-1);
		line-height: 1.25;
	}
	.sec p {
		margin: 0 0 var(--s-5);
	}
	.note {
		font-size: var(--t-base);
		color: var(--text-muted);
	}
	.figures-legend {
		margin-block: var(--s-4) var(--s-2);
		font-size: var(--t-sm);
		line-height: 1.5;
	}
	/* The revenue block sits inside the figures section: same subject, second table. */
	.revenue {
		display: grid;
		gap: var(--s-4);
		margin-block-start: var(--s-10);
		padding-block-start: var(--s-6);
		border-block-start: var(--rule);
	}
	.revenue h3 {
		margin: 0;
		font-size: var(--step-1);
		line-height: 1.2;
	}
	.revenue p {
		margin: 0;
	}
	.ratios {
		display: grid;
		gap: var(--s-4);
		margin: 0;
	}
	.ratios > div {
		display: grid;
		gap: var(--s-1);
		padding-inline-start: var(--s-4);
		border-inline-start: 2px solid var(--accent-muted);
	}
	.ratios dt {
		font-weight: 600;
		color: var(--text-primary);
	}
	.ratios dd {
		margin: 0;
		font-size: var(--t-md);
		line-height: 1.45;
		color: var(--text-secondary);
	}
	.revenue-table {
		min-inline-size: 30rem;
		font-size: var(--t-sm);
	}
	.revenue-table th,
	.revenue-table td {
		padding-inline: var(--s-2);
	}
	.rev-page {
		display: block;
		white-space: nowrap;
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		font-weight: 400;
		color: var(--text-muted);
	}
	.ck {
		margin-inline-start: 1px;
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		color: var(--text-muted);
		text-decoration: none;
	}
	.ck-single {
		color: var(--text-secondary);
		font-weight: 600;
	}
	.revenue-table caption {
		caption-side: top;
		padding-block-end: var(--s-2);
		text-align: start;
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.wide {
		inline-size: min(var(--wide), calc(100cqi - 2 * var(--s-10)));
		margin-inline: calc((var(--col) - min(var(--wide), calc(100cqi - 2 * var(--s-10)))) / 2);
	}

	/* Facts */
	.facts {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-8) var(--s-9);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.facts li {
		padding-block-start: var(--s-4);
		border-block-start: var(--rule);
	}
	.facts p {
		margin: 0;
	}
	.fact-value {
		font-size: var(--t-3xl);
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.1;
	}
	.fact-title {
		margin-block: var(--s-3) var(--s-2) !important;
		font-weight: 700;
	}
	.fact-body {
		font-size: var(--t-md);
		line-height: 1.5;
		color: var(--text-secondary);
	}

	/* Tables */
	.table-scroll {
		overflow-x: auto;
	}
	table {
		inline-size: 100%;
		border-collapse: collapse;
		font-family: var(--font-sans);
		font-size: var(--t-md);
	}
	th,
	td {
		padding: var(--s-4) var(--s-4);
		border-block-end: var(--rule);
		text-align: end;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		vertical-align: top;
	}
	th[scope='row'],
	thead th:first-child,
	tfoot th {
		text-align: start;
		font-family: var(--font-read);
		font-weight: 600;
	}
	thead th {
		font-size: var(--t-xs);
		font-weight: 500;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	tfoot th,
	tfoot td {
		border-block-end: none;
		font-weight: 700;
	}
	.made {
		display: block;
		margin-block-start: var(--s-1);
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		font-weight: 400;
		color: var(--text-muted);
	}
	tr.locked th,
	/* Past years read as context: lighter than the 2027 draft the board starts from. */
	td.past,
	th.past {
		color: var(--text-muted);
		white-space: nowrap;
	}
	.figures {
		table-layout: fixed;
		inline-size: 100%;
		font-size: var(--t-sm);
	}
	.figures caption {
		caption-side: top;
		padding-block-end: var(--s-2);
		text-align: start;
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.figures th,
	.figures td {
		padding: var(--s-2);
	}
	.figures .c-name {
		inline-size: 28%;
	}
	.figures .c-year {
		inline-size: 8%;
	}
	.figures .c-draft {
		inline-size: 10%;
	}
	.figures .c-status {
		inline-size: 14%;
	}
	.figures td.past,
	.figures th.past {
		font-size: var(--t-xs);
	}
	.figures th[scope='row'] {
		overflow-wrap: anywhere;
	}
	.status-mobile {
		display: none;
	}
	@media (max-width: 640px) {
		td.past,
		th.past,
		.status-col {
			display: none;
		}
		.status-mobile {
			display: inline-block;
			margin-block-start: var(--s-1);
		}
		.figures {
			table-layout: auto;
			inline-size: 100%;
		}
		.figures colgroup {
			display: none;
		}
		.figures .c-name {
			inline-size: auto;
		}
		.figures th,
		.figures td {
			padding: var(--s-2);
		}
	}
	tr.locked td {
		color: var(--text-muted);
	}
	.chip {
		display: inline-block;
		padding: var(--s-1) var(--s-4);
		border: 1px dashed var(--border-strong);
		border-radius: var(--r-full);
		font-size: var(--t-xs);
		white-space: nowrap;
		color: var(--text-secondary);
	}
	/* The draft status is a sentence now, not a two-word tag: let it wrap in the
	   narrow status column and in the phone row header instead of overflowing. */
	.status-col .chip,
	.chip.status-mobile {
		white-space: normal;
		line-height: 1.25;
	}
	.example {
		margin-block-start: var(--s-9);
		padding: var(--s-7);
		border-inline-start: 3px solid var(--accent);
		background: var(--surface-raised);
	}
	.example h3 {
		margin-block-start: 0;
	}
	.sources summary {
		min-block-size: var(--touch);
		display: flex;
		align-items: center;
		cursor: pointer;
		font-family: var(--font-mono);
		font-size: var(--t-sm);
	}
	.sources ul {
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--t-sm);
	}
	.sources li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: var(--s-1) var(--s-5);
		padding-block: var(--s-3);
		border-block-end: var(--rule);
	}
	.src {
		grid-column: 1 / -1;
		color: var(--text-muted);
		font-size: var(--t-sm);
	}
	.src a {
		color: inherit;
	}
	.cannot {
		padding-inline-start: var(--s-7);
	}
	.cannot li {
		margin-block-end: var(--s-3);
	}
	.record {
		display: grid;
		margin: 0;
	}
	.record div {
		display: grid;
		grid-template-columns: 14rem minmax(0, 1fr);
		gap: var(--s-5);
		padding-block: var(--s-3);
		border-block-end: var(--rule);
	}
	.record dt {
		font-size: var(--t-xs);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-muted);
		padding-block-start: var(--s-1);
	}
	.record dd {
		margin: 0;
	}

	/* Closing plate */
	.closing {
		font-family: var(--font-read);
	}
	.closing-inner {
		max-inline-size: var(--col);
		margin-inline: auto;
		padding: var(--s-12) var(--s-10);
		font-size: var(--step-0);
		line-height: 1.6;
	}
	.closing .sec-kicker {
		color: var(--accent);
	}
	.closing-line {
		margin: 0 0 var(--s-9);
		font-size: var(--step-4);
		line-height: 1.1;
		font-weight: 700;
	}
	.closing h2 {
		font-size: var(--step-2);
	}
	.closing p {
		margin: 0 0 var(--s-5);
	}
	.small {
		font-size: var(--t-xs);
		opacity: 0.7;
	}

	.rail-slot {
		min-block-size: 0;
	}

	@container (max-width: 60rem) {
		.hero-inner {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--s-9);
			padding: var(--s-10) var(--s-6) var(--s-8);
		}
		.strip {
			padding: var(--s-8) var(--s-6);
		}
		.tally {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.body {
			padding: var(--s-10) var(--s-6) var(--s-11);
		}
		.wide {
			inline-size: auto;
			margin-inline: 0;
		}
		.closing-inner {
			padding: var(--s-11) var(--s-6);
		}
	}
	@container (max-width: 34rem) {
		.facts {
			grid-template-columns: minmax(0, 1fr);
		}
		.tally dd,
		.fact-value {
			font-size: var(--t-2xl);
		}
		.record div {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--s-1);
		}
		.example {
			padding: var(--s-5);
		}
		th,
		td {
			padding: var(--s-3) var(--s-2);
			font-size: var(--t-sm);
		}
		.secbar-status {
			display: none;
		}
	}
	@media (max-width: 720px) {
		.frame {
			grid-template-columns: minmax(0, 1fr);
		}
		.rail-slot {
			display: none;
		}
	}
</style>
