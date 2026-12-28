<script lang="ts">
	import AboutView from '$lib/shell/AboutView.svelte';
	import { app } from '$lib/state.svelte';
	import { applyEntityLink } from '$lib/deeplink.svelte';
	import Button from '$lib/ui/Button.svelte';
	import Tooltip from '$lib/ui/Tooltip.svelte';
	import Content from '$lib/ui/Content.svelte';
	import { format } from '$lib/i18n';
	import {
		CUTOFF,
		LAYER_COLOR,
		LAYERS,
		ds,
		institutionById,
		meetsBasis,
		overlaps,
		personById,
		roleById,
		type Basis,
		type Layer
	} from '$lib/model';
	import { t, durationLabel, layerLabel } from '$lib/t.svelte';
	import { nameOf } from '$lib/names.svelte';
	import { MIN_HOLDERS, tenureByRole } from '$lib/tenure';

	/**
	 * The Structural Atlas — four focused editorial plates sharing one hairline
	 * switcher strip so each compression gets the full viewport without stacking
	 * four heavy views on top of one another.
	 */

	type PlateId = 'eras' | 'survival' | 'crossings' | 'turnover';
	let activePlate = $state<PlateId>('eras');

	const eras = $derived(ds.eras);

	let deepLinked = false;
	$effect(() => {
		if (!deepLinked && applyEntityLink()) deepLinked = true;
	});

	const visiblePositions = $derived(
		ds.positions.filter(
			(p) =>
				meetsBasis(p.basis as Basis, app.basisFloor) &&
				app.activeLayers.has(p.layer as Layer)
		)
	);

	function eraSpan(era: (typeof ds.eras)[number]): string {
		const y0 = new Date(era.interval.startEarliest).getUTCFullYear();
		const y1 = new Date(era.interval.endLatest ?? CUTOFF).getUTCFullYear();
		return `${y0}–${y1}`;
	}

	// =========================================================================
	// 1. ERA SNAPSHOTS — institutions per era, fixed layer lanes + hub labels
	// =========================================================================

	const PANEL_W = 416;
	const PANEL_H = 210;
	const PAD_L = 138;
	const PAD_R = 14;
	const PAD_T = 16;
	const PAD_B = 14;

	const activeLanes = $derived(LAYERS.filter((l) => app.activeLayers.has(l)));

	const instLayout = $derived.by(() => {
		const lanes = activeLanes;
		const map = new Map<string, { x: number; y: number; layer: Layer; name: string; abbr: string }>();
		const byLayer = new Map<Layer, typeof ds.institutions>();
		for (const inst of ds.institutions) {
			const l = inst.layer as Layer;
			if (!lanes.includes(l)) continue;
			const list = byLayer.get(l) ?? [];
			list.push(inst);
			byLayer.set(l, list);
		}
		const innerW = PANEL_W - PAD_L - PAD_R;
		const bandH = (PANEL_H - PAD_T - PAD_B) / Math.max(1, lanes.length);
		lanes.forEach((layer, li) => {
			const list = (byLayer.get(layer) ?? []).sort((a, b) => a.order - b.order);
			const gap = innerW / (list.length + 1);
			list.forEach((inst, i) => {
				const full = nameOf(inst);
				map.set(inst.id, {
					x: PAD_L + gap * (i + 1),
					y: PAD_T + bandH * li + bandH / 2,
					layer,
					name: full,
					abbr: inst.abbr || (full.length > 20 ? full.slice(0, 19) + '…' : full)
				});
			});
		});
		return map;
	});

	const laneGuides = $derived.by(() => {
		const bandH = (PANEL_H - PAD_T - PAD_B) / Math.max(1, activeLanes.length);
		return activeLanes.map((layer, li) => ({
			layer,
			y: PAD_T + bandH * li + bandH / 2,
			label: layerLabel(layer).toUpperCase()
		}));
	});

	interface Panel {
		era: (typeof ds.eras)[number];
		nodes: { id: string; x: number; y: number; layer: Layer; r: number; holders: number; label: string; labelY: number; showLabel: boolean }[];
		links: { a: string; b: string; weight: number }[];
	}

	const panels = $derived.by((): Panel[] =>
		eras.map((era) => {
			const from = era.interval.startEarliest;
			const to = era.interval.endLatest ?? CUTOFF;
			const inEra = visiblePositions.filter((p) => overlaps(p.interval, from, to));

			const holdersByInst = new Map<string, Set<string>>();
			const instsByPerson = new Map<string, Set<string>>();
			for (const p of inEra) {
				if (!p.institution) continue;
				(holdersByInst.get(p.institution) ?? holdersByInst.set(p.institution, new Set()).get(p.institution)!).add(
					p.holder
				);
				(instsByPerson.get(p.holder) ?? instsByPerson.set(p.holder, new Set()).get(p.holder)!).add(
					p.institution
				);
			}

			const rawNodes = [];
			for (const [instId, holders] of holdersByInst) {
				const pos = instLayout.get(instId);
				if (!pos) continue;
				rawNodes.push({
					id: instId,
					x: pos.x,
					y: pos.y,
					layer: pos.layer,
					r: 2.5 + Math.min(6.5, Math.sqrt(holders.size) * 1.85),
					holders: holders.size,
					label: pos.abbr,
					showLabel: false
				});
			}

			// Label up to 3 top hub institutions per era with collision avoidance so tags never overlap.
			const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
			const sortedHubs = [...rawNodes].sort((a, b) => b.holders - a.holders);
			const chosen = new Map<string, number>();
			for (const h of sortedHubs) {
				if (chosen.size >= 3) break;
				const estW = Math.max(36, h.label.length * 4.8) + 8;
				const tries = [h.y - h.r - 4, h.y + h.r + 10];
				for (const ly of tries) {
					const bx = { x0: h.x - estW / 2, x1: h.x + estW / 2, y0: ly - 9, y1: ly + 2 };
					if (bx.x0 < PAD_L || bx.x1 > PANEL_W - 4 || bx.y0 < 2 || bx.y1 > PANEL_H - 2) continue;
					if (!placed.some((p) => bx.x0 < p.x1 && bx.x1 > p.x0 && bx.y0 < p.y1 && bx.y1 > p.y0)) {
						placed.push(bx);
						chosen.set(h.id, ly);
						break;
					}
				}
			}
			const nodes = rawNodes.map((n) => ({
				...n,
				labelY: chosen.get(n.id) ?? n.y - n.r - 4,
				showLabel: chosen.has(n.id)
			}));

			const linkCount = new Map<string, number>();
			for (const insts of instsByPerson.values()) {
				const arr = [...insts].sort();
				for (let i = 0; i < arr.length; i++) {
					for (let j = i + 1; j < arr.length; j++) {
						const key = `${arr[i]}|${arr[j]}`;
						linkCount.set(key, (linkCount.get(key) ?? 0) + 1);
					}
				}
			}
			const links = [...linkCount.entries()]
				.map(([key, weight]) => {
					const [a, b] = key.split('|');
					return { a, b, weight };
				})
				.filter((l) => instLayout.has(l.a) && instLayout.has(l.b));

			return { era, nodes, links };
		})
	);

	// =========================================================================
	// 2. SURVIVAL MATRIX — people against eras
	// =========================================================================

	interface SurvivalRow {
		id: string;
		name: string;
		layer: Layer;
		cells: { era: string; held: boolean; authority: number; roles: string[] }[];
		erasCount: number;
		years: number;
	}

	const survival = $derived.by((): SurvivalRow[] => {
		const byHolder = new Map<string, (typeof visiblePositions)[number][]>();
		for (const p of visiblePositions) {
			let list = byHolder.get(p.holder);
			if (!list) {
				list = [];
				byHolder.set(p.holder, list);
			}
			list.push(p);
		}
		const rows: SurvivalRow[] = [];
		for (const person of ds.people) {
			const held = byHolder.get(person.id);
			if (!held || held.length === 0) continue;
			const cells = eras.map((era) => {
				const from = era.interval.startEarliest;
				const to = era.interval.endLatest ?? CUTOFF;
				const inEra = held.filter((p) => overlaps(p.interval, from, to));
				return {
					era: era.id,
					held: inEra.length > 0,
					authority: inEra.reduce((m, p) => Math.max(m, p.authority), 0),
					roles: inEra.map((p) => nameOf(roleById.get(p.role)) || p.roleTitle)
				};
			});
			const erasCount = cells.filter((c) => c.held).length;
			rows.push({
				id: person.id,
				name: nameOf(person),
				layer: person.layers[0] as Layer,
				cells,
				erasCount,
				years: held.reduce((s, p) => s + p.years, 0)
			});
		}
		return rows.sort((a, b) => b.erasCount - a.erasCount || b.years - a.years);
	});

	const multiEraCount = $derived(survival.filter((r) => r.erasCount >= 2).length);
	let showAllSurvival = $state(false);
	const survivalShown = $derived(showAllSurvival ? survival : survival.slice(0, 32));

	// =========================================================================
	// 3. INSTITUTION CROSSING PIPELINES & MATRIX
	// =========================================================================

	const crossing = $derived.by(() => {
		const byPerson = new Map<string, Set<string>>();
		for (const p of visiblePositions) {
			if (!p.institution) continue;
			(byPerson.get(p.holder) ?? byPerson.set(p.holder, new Set()).get(p.holder)!).add(p.institution);
		}

		const counts = new Map<string, string[]>();
		const touched = new Set<string>();
		for (const [personId, set] of byPerson) {
			const arr = [...set];
			for (let i = 0; i < arr.length; i++) {
				for (let j = i + 1; j < arr.length; j++) {
					const key = [arr[i], arr[j]].sort().join('|');
					(counts.get(key) ?? counts.set(key, []).get(key)!).push(personId);
					touched.add(arr[i]);
					touched.add(arr[j]);
				}
			}
		}

		const insts = ds.institutions
			.filter((i) => app.activeLayers.has(i.layer as Layer) && touched.has(i.id))
			.sort((a, b) => a.order - b.order);

		const pipelines = [...counts.entries()]
			.map(([key, people]) => {
				const [a, b] = key.split('|');
				return { key, a, b, people };
			})
			.filter((p) => institutionById.has(p.a) && institutionById.has(p.b))
			.sort((x, y) => y.people.length - x.people.length);

		const max = Math.max(1, pipelines[0]?.people.length ?? 1);
		return { insts, counts, pipelines, max };
	});

	let selectedPair = $state<{ a: string; b: string; people: string[] } | null>(null);
	const activePair = $derived(
		selectedPair ??
			(crossing.pipelines[0]
				? { a: crossing.pipelines[0].a, b: crossing.pipelines[0].b, people: crossing.pipelines[0].people }
				: null)
	);

	function crossKey(a: string, b: string) {
		return [a, b].sort().join('|');
	}

	// =========================================================================
	// 4. TURNOVER BY OFFICE
	// =========================================================================

	const turnover = $derived(
		[...tenureByRole(visiblePositions).values()].sort((a, b) => a.median - b.median)
	);

	const turnoverMax = $derived(Math.max(1, ...turnover.map((r) => r.longest)));
	const turnoverTicks = $derived.by(() => {
		const step = turnoverMax > 25 ? 10 : turnoverMax > 12 ? 5 : 2;
		const out: number[] = [];
		for (let v = 0; v <= turnoverMax; v += step) out.push(v);
		return out;
	});
</script>

<div class="atlas">
	<div class="toolbar">
		<span class="eyebrow">{t('atlas.eyebrow')}</span>
		<div class="plate-tabs" role="tablist" aria-label={t('atlas.eyebrow')}>
			<button
				type="button"
				role="tab"
				aria-selected={activePlate === 'eras'}
				class:on={activePlate === 'eras'}
				onclick={() => (activePlate = 'eras')}
			>
				<span class="tab-n mono">01</span>
				<span class="tab-lbl">{t('atlas.byera')}</span>
				<span class="tab-v mono">{panels.length}</span>
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activePlate === 'survival'}
				class:on={activePlate === 'survival'}
				onclick={() => (activePlate = 'survival')}
			>
				<span class="tab-n mono">02</span>
				<span class="tab-lbl">{t('atlas.outlast')}</span>
				<span class="tab-v mono">{multiEraCount}</span>
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activePlate === 'crossings'}
				class:on={activePlate === 'crossings'}
				onclick={() => (activePlate = 'crossings')}
			>
				<span class="tab-n mono">03</span>
				<span class="tab-lbl">{t('atlas.crossings')}</span>
				<span class="tab-v mono">{crossing.pipelines.length}</span>
			</button>
			<button
				type="button"
				role="tab"
				aria-selected={activePlate === 'turnover'}
				class:on={activePlate === 'turnover'}
				onclick={() => (activePlate = 'turnover')}
			>
				<span class="tab-n mono">04</span>
				<span class="tab-lbl">{t('atlas.tenure')}</span>
				<span class="tab-v mono">{turnover.length}</span>
			</button>
		</div>
		<div class="toolbar-end">
			<AboutView hint={t('atlas.hint')} />
		</div>
	</div>

	<div class="scroll">
		{#if activePlate === 'eras'}
			<section class="plate-sec" aria-label={t('atlas.byera')}>
				<header class="plate-head">
					<h2>{t('atlas.byera')}</h2>
					<p>{t('atlas.byera.desc')}</p>
				</header>
				<div class="panels">
					{#each panels as panel, i (panel.era.id)}
						<figure class="era-card" style:--enter-delay={i * 55 + 'ms'}>
							<div class="era-head">
								<span class="cap-label" style:--c={panel.era.accent}>
									<i></i>{nameOf(panel.era)}
								</span>
								<span class="era-span mono">{eraSpan(panel.era)}</span>
							</div>
							<svg viewBox="0 0 {PANEL_W} {PANEL_H}" role="img" aria-label={nameOf(panel.era)}>
								{#each laneGuides as g (g.layer)}
									<line x1={PAD_L - 4} y1={g.y} x2={PANEL_W - PAD_R} y2={g.y} class="lane-guide" />
									<text x={PAD_L - 8} y={g.y + 3} class="lane-tag" text-anchor="end">{g.label}</text>
								{/each}
								{#each panel.links as l (l.a + l.b)}
									{@const a = instLayout.get(l.a)!}
									{@const b = instLayout.get(l.b)!}
									<line
										x1={a.x}
										y1={a.y}
										x2={b.x}
										y2={b.y}
										stroke={a.layer === b.layer ? LAYER_COLOR[a.layer] : 'var(--bridge)'}
										stroke-width={Math.min(2.2, 0.6 + l.weight * 0.45)}
										stroke-opacity={a.layer === b.layer ? 0.35 : 0.65}
									/>
								{/each}
								{#each panel.nodes as n (n.id)}
									<circle
										cx={n.x}
										cy={n.y}
										r={n.r}
										fill={LAYER_COLOR[n.layer]}
										fill-opacity="0.9"
										stroke="var(--surface-base)"
										stroke-width="1"
										class="pnode"
										role="button"
										tabindex="0"
										aria-label={format(app.locale, 'atlas.holders', { name: nameOf(institutionById.get(n.id)), n: n.holders })}
										onclick={() => app.select(n.id)}
										onkeydown={(e) => {
											if (e.key === 'Enter' || e.key === ' ') {
												e.preventDefault();
												app.select(n.id);
											}
										}}
									>
										<title>{format(app.locale, 'atlas.holders', { name: nameOf(institutionById.get(n.id)), n: n.holders })}</title>
									</circle>
									{#if n.showLabel}
										<text x={n.x} y={n.labelY} class="hub-tag" text-anchor="middle">{n.label}</text>
									{/if}
								{/each}
							</svg>
							<figcaption>
								<span class="cap-formula">{panel.era.formula ?? ''}</span>
								<span class="cap-count mono">{format(app.locale, 'atlas.capCount', { n: panel.nodes.length, m: panel.links.length })}</span>
							</figcaption>
						</figure>
					{/each}
				</div>
			</section>
		{:else if activePlate === 'survival'}
			<section class="plate-sec" aria-label={t('atlas.outlast')}>
				<header class="plate-head">
					<div class="head-row">
						<h2>{t('atlas.outlast')}</h2>
						{#if survival.length > 32}
							<Button variant="outline" size="xs" onclick={() => (showAllSurvival = !showAllSurvival)}>
								{showAllSurvival
									? t('atlas.showFewer')
									: format(app.locale, 'atlas.showAll', { n: survival.length })}
							</Button>
						{/if}
					</div>
					<Content view="atlas" section="outlast" />
				</header>

				<div class="matrix">
					<div class="m-head">
						<span class="m-name m-col-label">{t('rankings.person')}</span>
						{#each eras as era (era.id)}
							<Tooltip
								content={(era as unknown as Record<string, string>)[`thesis_${app.locale}`] || era.thesis}
							>
								<span class="m-col" style:--c={era.accent}>
									<span class="m-col-title">{nameOf(era)}</span>
									<span class="m-col-span mono">{eraSpan(era)}</span>
								</span>
							</Tooltip>
						{/each}
						<span class="m-num">{t('atlas.mEras')}</span>
						<span class="m-num">{t('atlas.mTenure')}</span>
					</div>
					{#each survivalShown as row, ri (row.id)}
						<button
							class="m-row"
							class:sel={app.selected === row.id}
							style:--enter-delay={Math.min(280, ri * 12) + 'ms'}
							onclick={() => app.select(row.id)}
							onmouseenter={() => (app.hovered = row.id)}
							onmouseleave={() => (app.hovered = null)}
						>
							<span class="m-name">
								<i style:background={LAYER_COLOR[row.layer]}></i>
								<span>{row.name}</span>
							</span>
							{#each row.cells as cell (cell.era)}
								{#if cell.held}
									<Tooltip content={cell.roles.join(', ')}>
										<span
											class="m-cell held"
											style:--a={cell.authority / 100}
											style:--c={LAYER_COLOR[row.layer]}
										></span>
									</Tooltip>
								{:else}
									<span class="m-cell"></span>
								{/if}
							{/each}
							<span class="m-num mono">{row.erasCount}</span>
							<span class="m-num mono">{durationLabel(row.years)}</span>
						</button>
					{/each}
				</div>
			</section>
		{:else if activePlate === 'crossings'}
			<section class="plate-sec" aria-label={t('atlas.crossings')}>
				<header class="plate-head">
					<h2>{t('atlas.crossings')}</h2>
					<Content view="atlas" section="crossings" />
				</header>

				<div class="cross-split">
					<!-- Ranked top pipelines list -->
					<div class="pipe-col">
						<ol class="pipelines">
							{#each crossing.pipelines.slice(0, 18) as pair (pair.key)}
								{@const instA = institutionById.get(pair.a)}
								{@const instB = institutionById.get(pair.b)}
								{@const isSel = activePair && crossKey(activePair.a, activePair.b) === pair.key}
								<li>
									<button
										type="button"
										class="pipe-btn"
										class:on={isSel}
										onclick={() => (selectedPair = { a: pair.a, b: pair.b, people: pair.people })}
									>
										<span class="pipe-names">
											<i style:background={LAYER_COLOR[(instA?.layer ?? 'political') as Layer]}></i>
											<span class="pn">{nameOf(instA)}</span>
											<span class="arrow">↔</span>
											<i style:background={LAYER_COLOR[(instB?.layer ?? 'political') as Layer]}></i>
											<span class="pn">{nameOf(instB)}</span>
										</span>
										<span class="pipe-bar-wrap">
											<span class="pipe-bar" style:width="{(pair.people.length / crossing.max) * 100}%"></span>
										</span>
										<span class="pipe-n mono">{pair.people.length}</span>
									</button>
								</li>
							{/each}
						</ol>

						{#if activePair}
							<div class="pair-detail">
								<div class="pair-head">
									<strong>{nameOf(institutionById.get(activePair.a))} ↔ {nameOf(institutionById.get(activePair.b))}</strong>
									<span class="mono">{activePair.people.length}</span>
								</div>
								<div class="pair-people">
									{#each activePair.people as pid (pid)}
										{@const per = personById.get(pid)}
										<button
											type="button"
											class="person-chip"
											class:sel={app.selected === pid}
											onclick={() => app.select(pid)}
										>
											<i style:background={LAYER_COLOR[(per?.layers[0] ?? 'political') as Layer]}></i>
											<span>{nameOf(per)}</span>
										</button>
									{/each}
								</div>
							</div>
						{/if}
					</div>

					<!-- Compact crossing matrix (only institutions with crossings > 0) -->
					<div class="cross-wrap">
						<table class="cross">
							<thead>
								<tr>
									<th class="corner"></th>
									{#each crossing.insts as inst (inst.id)}
										<th class="vert"><span>{inst.abbr ?? nameOf(inst)}</span></th>
									{/each}
								</tr>
							</thead>
							<tbody>
								{#each crossing.insts as rowInst (rowInst.id)}
									<tr>
										<th class="rowhead" style:--c={LAYER_COLOR[rowInst.layer as Layer]}>
											<i></i>{nameOf(rowInst)}
										</th>
										{#each crossing.insts as colInst (colInst.id)}
											{@const same = rowInst.id === colInst.id}
											{@const people = same ? [] : (crossing.counts.get(crossKey(rowInst.id, colInst.id)) ?? [])}
											{@const isSel = !same && activePair && crossKey(activePair.a, activePair.b) === crossKey(rowInst.id, colInst.id)}
											<td
												class:diag={same}
												class:filled={people.length > 0}
												class:sel={isSel}
												style:--v={people.length / crossing.max}
												style:--c={LAYER_COLOR[rowInst.layer as Layer]}
												onclick={() => {
													if (people.length) selectedPair = { a: rowInst.id, b: colInst.id, people };
												}}
											>
												{#if people.length}<span>{people.length}</span>{/if}
											</td>
										{/each}
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</div>
			</section>
		{:else}
			<section class="plate-sec" aria-label={t('atlas.tenure')}>
				<header class="plate-head">
					<h2>{t('atlas.tenure')}</h2>
					<p>{format(app.locale, 'atlas.tenure.desc', { count: turnover.length, min: MIN_HOLDERS })}</p>
				</header>

				{#if turnover.length === 0}
					<p class="empty-note">
						{format(app.locale, 'atlas.tenure.empty', { min: MIN_HOLDERS })}
					</p>
				{:else}
					<div class="turn-wrap">
						<div class="turn-axis">
							<span class="ta-lbl">{t('tbl.office')}</span>
							<span class="ta-num">#</span>
							<span class="ta-num">{t('atlas.mTenure')}</span>
							<div class="ta-scale">
								{#each turnoverTicks as tv (tv)}
									<span class="ta-tick mono" style:inset-inline-start="{(tv / turnoverMax) * 100}%">{tv}y</span>
								{/each}
							</div>
						</div>
						<ol class="turn">
							{#each turnover as r (r.role)}
								{@const localizedTitle = nameOf(roleById.get(r.role)) || r.title}
								<li>
									<span class="t-name" style:--c={LAYER_COLOR[r.layer]}><i></i>{localizedTitle}</span>
									<span class="t-n" title={format(app.locale, 'atlas.tenure.holdersTitle', { n: r.holders })}>
										{r.holders}{#if r.acting}<Tooltip content={format(app.locale, 'now.acting.who', { who: r.acting })}><em>*</em></Tooltip>{/if}
									</span>
									<span class="t-med">{durationLabel(r.median)}</span>
									<span
										class="t-bar"
										role="img"
										aria-label={format(app.locale, 'atlas.tenure.aria', {
											title: localizedTitle,
											holders: r.holders,
											median: durationLabel(r.median),
											shortest: durationLabel(r.shortest),
											longest: durationLabel(r.longest)
										})}
									>
										<span
											class="t-range"
											style:--start="{(r.shortest / turnoverMax) * 100}%"
											style:--width="{((r.longest - r.shortest) / turnoverMax) * 100}%"
											style:--c={LAYER_COLOR[r.layer]}
										></span>
										<span
											class="t-notch"
											style:--at="{(r.median / turnoverMax) * 100}%"
											style:--c={LAYER_COLOR[r.layer]}
										></span>
									</span>
								</li>
							{/each}
						</ol>
						<p class="turn-note">{t('atlas.tenure.note')}</p>
					</div>
				{/if}
			</section>
		{/if}
	</div>
</div>

<style>
	.atlas {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
	}
	.toolbar {
		display: flex;
		align-items: stretch;
		gap: var(--s-5);
		padding: 0 var(--s-6);
		border-bottom: 1px solid var(--border-default);
		background: var(--surface-base);
		min-height: 40px;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.toolbar::-webkit-scrollbar {
		display: none;
	}
	.toolbar > .eyebrow {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
	}
	.plate-tabs {
		display: flex;
		align-items: stretch;
		gap: 0;
		flex-shrink: 0;
	}
	.plate-tabs button {
		display: inline-flex;
		align-items: center;
		gap: var(--s-3);
		padding: 0 var(--s-5);
		border-inline-start: 1px solid var(--border-subtle);
		border-bottom: 2px solid transparent;
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		color: var(--text-muted);
		white-space: nowrap;
		transition: color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
	}
	.plate-tabs button:last-child {
		border-inline-end: 1px solid var(--border-subtle);
	}
	.plate-tabs button:hover {
		color: var(--text-primary);
		background: var(--surface-hover);
	}
	.plate-tabs button.on {
		color: var(--text-primary);
		font-weight: 700;
		border-bottom-color: var(--text-primary);
		background: var(--surface-raised);
	}
	.tab-n {
		font-size: var(--t-2xs);
		color: var(--text-faint);
	}
	.plate-tabs button.on .tab-n {
		color: var(--text-primary);
	}
	.tab-v {
		font-size: var(--t-2xs);
		color: var(--text-faint);
		padding: 1px 5px;
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-xs);
	}
	.toolbar-end {
		display: flex;
		align-items: center;
		margin-inline-start: auto;
		padding-inline-start: var(--s-4);
		flex-shrink: 0;
	}

	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--s-6) var(--s-6) var(--s-11);
	}

	.plate-sec {
		max-width: 1360px;
		margin-inline: auto;
	}
	.plate-head {
		max-width: 86ch;
		margin-bottom: var(--s-6);
		padding-bottom: var(--s-4);
		border-bottom: 1px solid var(--border-subtle);
	}
	.head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-4);
		flex-wrap: wrap;
	}
	.plate-head h2 {
		font-family: var(--font-display);
		font-size: var(--t-xl);
		font-weight: 700;
		letter-spacing: -0.025em;
		margin-bottom: var(--s-2);
	}
	.plate-head p {
		margin: 0;
		font-size: var(--t-sm);
		line-height: var(--lh-normal);
		color: var(--text-secondary);
	}

	/* --- Plate 01: Era Snapshots --- */
	.panels {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
		gap: 1px;
		background: var(--border-default);
		border: 1px solid var(--border-default);
	}
	.era-card {
		background: var(--surface-base);
		padding: var(--s-5);
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		animation: fig-fade var(--dur-slow) var(--ease-out) both;
		animation-delay: var(--enter-delay, 0ms);
	}
	@keyframes fig-fade {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.era-card {
			animation: none;
		}
	}
	.era-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--s-3);
		padding-bottom: var(--s-2);
		border-bottom: 1px solid var(--border-subtle);
	}
	.cap-label {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		font-family: var(--font-display);
		font-size: var(--t-base);
		font-weight: 700;
		color: var(--text-primary);
	}
	.cap-label i {
		width: 7px;
		height: 7px;
		background: var(--c);
		flex-shrink: 0;
	}
	.era-span {
		font-size: var(--t-2xs);
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
	.panels svg {
		width: 100%;
		height: auto;
		display: block;
		background: var(--surface-sunken);
		border: 1px solid var(--border-subtle);
	}
	.lane-guide {
		stroke: var(--border-subtle);
		stroke-width: 1;
	}
	.lane-tag {
		font-family: var(--font-mono);
		font-size: 7.5px;
		fill: var(--text-faint);
		letter-spacing: 0.06em;
	}
	.hub-tag {
		font-family: var(--font-mono);
		font-size: 7.5px;
		fill: var(--text-secondary);
		pointer-events: none;
		paint-order: stroke;
		stroke: var(--surface-sunken);
		stroke-width: 2.5px;
		stroke-linejoin: round;
	}
	.pnode {
		cursor: pointer;
		transition: stroke var(--dur-fast) var(--ease-out);
	}
	.pnode:hover {
		stroke: var(--text-primary);
		stroke-width: 1.8;
	}
	figcaption {
		display: flex;
		flex-direction: column;
		gap: var(--s-1);
		padding-top: var(--s-1);
	}
	.cap-formula {
		font-size: var(--t-xs);
		color: var(--text-secondary);
		font-family: var(--font-mono);
		line-height: var(--lh-snug);
	}
	.cap-count {
		font-size: var(--t-2xs);
		color: var(--text-faint);
		font-variant-numeric: tabular-nums;
	}

	/* --- Plate 02: Survival Matrix --- */
	.matrix {
		display: flex;
		flex-direction: column;
		border-top: 2px solid var(--border-strong);
		border-bottom: 1px solid var(--border-default);
		overflow-x: auto;
	}
	.m-head,
	.m-row {
		display: grid;
		grid-template-columns: minmax(210px, 1.8fr) repeat(7, minmax(72px, 1fr)) 52px 72px;
		align-items: stretch;
		min-width: 780px;
		width: 100%;
		text-align: start;
	}
	.m-head {
		background: var(--surface-raised);
		border-bottom: 1px solid var(--border-default);
	}
	.m-col-label {
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--text-muted);
	}
	.m-col {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 11px;
		font-family: var(--font-mono);
		color: var(--text-secondary);
		padding: 7px 6px;
		border-inline-start: 1px solid var(--border-subtle);
		border-top: 2px solid var(--c);
		line-height: 1.2;
		cursor: help;
	}
	.m-col-title {
		font-weight: 600;
		color: var(--text-primary);
	}
	.m-col-span {
		font-size: 10px;
		color: var(--text-faint);
	}
	.m-num {
		font-size: 10px;
		font-family: var(--font-mono);
		color: var(--text-faint);
		padding: 7px 7px;
		border-inline-start: 1px solid var(--border-subtle);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		text-align: end;
		display: flex;
		align-items: center;
		justify-content: flex-end;
	}
	.m-row {
		border-bottom: 1px solid var(--border-subtle);
		animation: row-fade var(--dur-normal) var(--ease-out) both;
		animation-delay: var(--enter-delay, 0ms);
	}
	@keyframes row-fade {
		from {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.m-row {
			animation: none;
		}
	}
	.m-row:hover {
		background: var(--surface-hover);
	}
	.m-row.sel {
		background: var(--surface-active);
	}
	.m-name {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--t-sm);
		padding: 6px 10px;
		min-width: 0;
	}
	.m-name span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.m-name i {
		width: 6px;
		height: 6px;
		flex-shrink: 0;
	}
	.m-cell {
		display: block;
		width: 100%;
		height: 100%;
		border-inline-start: 1px solid var(--border-subtle);
		background: transparent;
	}
	.m-cell.held {
		background: color-mix(in oklch, var(--c) calc(24% + var(--a) * 62%), transparent);
	}
	.m-row:hover .m-cell.held {
		background: color-mix(in oklch, var(--c) calc(38% + var(--a) * 60%), transparent);
	}
	.m-row .m-num {
		font-size: var(--t-xs);
		color: var(--text-secondary);
		text-transform: none;
	}

	/* --- Plate 03: Crossings Split --- */
	.cross-split {
		display: grid;
		grid-template-columns: minmax(320px, 460px) minmax(0, 1fr);
		gap: var(--s-7);
		align-items: start;
	}
	@media (max-width: 1024px) {
		.cross-split {
			grid-template-columns: 1fr;
		}
	}
	.pipe-col {
		display: flex;
		flex-direction: column;
		gap: var(--s-5);
	}
	.pipelines {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: 2px solid var(--border-strong);
	}
	.pipelines li {
		border-bottom: 1px solid var(--border-subtle);
	}
	.pipe-btn {
		width: 100%;
		display: grid;
		grid-template-columns: 1fr 64px 28px;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-3) var(--s-2);
		text-align: start;
		transition: background var(--dur-fast) var(--ease-out);
	}
	.pipe-btn:hover {
		background: var(--surface-hover);
	}
	.pipe-btn.on {
		background: var(--surface-raised);
		box-shadow: inset 2px 0 0 var(--text-primary);
	}
	.pipe-names {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
		font-size: var(--t-xs);
		color: var(--text-primary);
	}
	.pipe-names i {
		width: 6px;
		height: 6px;
		flex-shrink: 0;
	}
	.pipe-names .pn {
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		line-height: 1.3;
	}
	.pipe-names .arrow {
		color: var(--text-faint);
		flex-shrink: 0;
	}
	.pipe-bar-wrap {
		height: 6px;
		background: var(--surface-sunken);
		border: 1px solid var(--border-subtle);
	}
	.pipe-bar {
		display: block;
		height: 100%;
		background: var(--text-primary);
	}
	.pipe-n {
		font-size: var(--t-xs);
		color: var(--text-secondary);
		text-align: end;
	}

	.pair-detail {
		border: 1px solid var(--border-default);
		background: var(--surface-raised);
		padding: var(--s-5);
	}
	.pair-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: var(--s-3);
		padding-bottom: var(--s-3);
		margin-bottom: var(--s-3);
		border-bottom: 1px solid var(--border-subtle);
		font-size: var(--t-sm);
	}
	.pair-people {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.person-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 3px 8px;
		border: 1px solid var(--border-default);
		background: var(--surface-base);
		font-size: var(--t-xs);
		color: var(--text-secondary);
		transition: border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}
	.person-chip:hover,
	.person-chip.sel {
		border-color: var(--text-primary);
		color: var(--text-primary);
	}
	.person-chip i {
		width: 5px;
		height: 5px;
		flex-shrink: 0;
	}

	.cross-wrap {
		overflow-x: auto;
		scrollbar-width: thin;
		border: 1px solid var(--border-default);
	}
	table.cross {
		border-collapse: separate;
		border-spacing: 0;
		font-size: 10.5px;
	}
	.cross th,
	.cross td {
		border-right: 1px solid var(--border-subtle);
		border-bottom: 1px solid var(--border-subtle);
	}
	.cross .corner {
		min-width: 170px;
		position: sticky;
		left: 0;
		top: 0;
		z-index: 4;
		background: var(--surface-raised);
	}
	.cross th.vert {
		height: 148px;
		width: 26px;
		padding: 0;
		vertical-align: bottom;
		position: sticky;
		top: 0;
		z-index: 2;
		background: var(--surface-raised);
	}
	.cross th.vert span {
		display: block;
		writing-mode: vertical-rl;
		transform: rotate(180deg);
		font-family: var(--font-mono);
		font-weight: 400;
		font-size: 10px;
		color: var(--text-secondary);
		padding: 5px 0;
		white-space: nowrap;
		max-height: 140px;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.cross th.rowhead {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-weight: 400;
		font-size: var(--t-xs);
		color: var(--text-secondary);
		text-align: start;
		padding: 3px var(--s-4);
		white-space: nowrap;
		position: sticky;
		left: 0;
		z-index: 3;
		background: var(--surface-base);
		border-right: 1px solid var(--border-default);
	}
	.cross th.rowhead i {
		width: 6px;
		height: 6px;
		background: var(--c);
		flex-shrink: 0;
	}
	.cross td {
		width: 24px;
		height: 24px;
		text-align: center;
		font-family: var(--font-mono);
		color: var(--text-faint);
	}
	.cross td.diag {
		background: repeating-linear-gradient(
			45deg,
			transparent,
			transparent 2px,
			var(--border-subtle) 2px,
			var(--border-subtle) 3px
		);
	}
	.cross td.filled {
		background: color-mix(in oklch, var(--c) calc(22% + var(--v) * 68%), transparent);
		color: var(--text-primary);
		font-weight: 600;
		cursor: pointer;
	}
	.cross td.sel {
		outline: 2px solid var(--text-primary);
		outline-offset: -2px;
	}

	/* --- Plate 04: Office Turnover --- */
	.turn-wrap {
		max-width: 1360px;
	}
	.turn-axis {
		display: grid;
		grid-template-columns: minmax(180px, 268px) 40px 76px 1fr;
		align-items: end;
		gap: var(--s-4);
		padding-bottom: var(--s-3);
		border-bottom: 2px solid var(--border-strong);
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-faint);
	}
	.ta-num {
		text-align: end;
	}
	.ta-scale {
		position: relative;
		height: 14px;
	}
	.ta-tick {
		position: absolute;
		bottom: 0;
		transform: translateX(-50%);
		font-size: 10px;
		text-transform: none;
		color: var(--text-faint);
	}
	.ta-tick:first-child {
		transform: none;
	}
	.turn {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.turn li {
		display: grid;
		grid-template-columns: minmax(180px, 268px) 40px 76px 1fr;
		align-items: center;
		gap: var(--s-4);
		padding-block: 6px;
		border-bottom: 1px solid var(--border-subtle);
	}
	.turn li:hover {
		background: var(--surface-hover);
	}
	.t-name {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		font-size: var(--t-xs);
		color: var(--text-primary);
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.t-name i {
		inline-size: 6px;
		block-size: 6px;
		background: var(--c);
		flex-shrink: 0;
	}
	.t-n,
	.t-med {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-size: var(--t-xs);
		color: var(--text-faint);
		text-align: end;
		white-space: nowrap;
	}
	.t-med {
		color: var(--text-primary);
		font-weight: 600;
	}
	.t-n em {
		font-style: normal;
		color: var(--basis-inferred);
	}
	.t-bar {
		position: relative;
		block-size: 12px;
		background: var(--surface-sunken);
		border: 1px solid var(--border-subtle);
	}
	.t-range {
		position: absolute;
		inset-block: 1px;
		inset-inline-start: var(--start);
		inline-size: var(--width);
		min-inline-size: 2px;
		background: color-mix(in oklch, var(--c) 45%, transparent);
	}
	.t-notch {
		position: absolute;
		inset-block: -2px;
		inset-inline-start: var(--at);
		inline-size: 3px;
		background: var(--c);
		box-shadow: 0 0 0 1.5px var(--surface-base);
	}
	.turn-note,
	.empty-note {
		max-width: 82ch;
		margin-block-start: var(--s-5);
		font-size: var(--t-xs);
		line-height: 1.65;
		color: var(--text-muted);
	}

	@media (max-width: 680px), (pointer: coarse) {
		.plate-tabs button,
		.person-chip {
			min-height: var(--touch, 44px);
		}
		.person-chip {
			padding-inline: 10px;
		}
		.cross td {
			width: 32px;
			height: 32px;
		}
	}
</style>
