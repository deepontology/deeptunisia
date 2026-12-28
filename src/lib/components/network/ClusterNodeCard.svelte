<script lang="ts">
	import { app } from '$lib/state.svelte';
	import { t, tf, layerLabel, relLabel } from '$lib/t.svelte';
	import { entityName, nameOf } from '$lib/names.svelte';
	import {
		BASIS_COLOR,
		BASIS_OPACITY,
		BASIS_ORDER,
		describeInterval,
		LAYER_COLOR,
		roleById,
		type Basis
	} from '$lib/model';
	import { clusterWord, instTypeLabel } from '$lib/network/clusters-words';
	import BasisLine from '$lib/ui/BasisLine.svelte';
	import Chip from '$lib/ui/Chip.svelte';
	import type { Tie } from '$lib/network/scene';
	import type { CardPost, CardRosterEntry, CardTier, ClusterCardData } from '$lib/network/cluster-cards';

	/**
	 * Progressive Continuous UI node card for DeepTunisia's Clusters view.
	 *
	 * One screen-space container (`container-type: size; container-name: node`)
	 * morphs continuously through three tiers as the reader zooms or focuses:
	 *   T1 — Compact tag (name + count or mini chamber bar)
	 *   T2 — Summary card (layer, basis line, role/tenure or chamber seats,
	 *        real authored-tie basis breakdown)
	 *   T3 — Interactive dossier (scrollable posts/roster, provenance counts,
	 *        clickable tie-peer jumps, separate measured flows, Full record link)
	 *
	 * Every figure comes straight from `ds` / `Scene`. Zero synthetic scores.
	 */

	let {
		card,
		w,
		h,
		sx,
		sy,
		tier,
		focal = false,
		pinned = false,
		selected = false,
		rtl = false,
		onhover,
		onleave,
		onpin,
		onjump,
		oninspecttie,
		onopenrecord,
		onclose
	}: {
		card: ClusterCardData;
		w: number;
		h: number;
		sx: number;
		sy: number;
		tier: CardTier;
		focal?: boolean;
		pinned?: boolean;
		selected?: boolean;
		rtl?: boolean;
		onhover: (id: string) => void;
		onleave: (id: string) => void;
		onpin: (id: string) => void;
		onjump: (peerId: string) => void;
		oninspecttie: (tie: Tie, ev?: MouseEvent) => void;
		onopenrecord: (id: string) => void;
		onclose: () => void;
	} = $props();

	let bodyEl = $state<HTMLDivElement | null>(null);

	const cw = (key: string, params?: Record<string, string | number>) => clusterWord(app.locale, key, params);

	function localizedRole(p: CardPost | CardRosterEntry): string {
		const role = roleById.get(p.roleId);
		return (role ? nameOf(role) : '') || p.roleTitle;
	}

	function localizedConstituency(p: CardPost): string {
		if (app.locale === 'ar' && p.constituencyAr) return p.constituencyAr;
		if (app.locale === 'fr' && p.constituencyFr) return p.constituencyFr;
		return p.constituencyEn ?? '';
	}

	function verLabel(v: ClusterCardData['verification']): string {
		if (v === 'verified') return cw('network.cl.card.ver.verified');
		if (v === 'disputed') return cw('network.cl.card.ver.disputed');
		if (v === 'needs-primary-source') return cw('network.cl.card.ver.needs');
		return '';
	}

	function onDossierKeydown(e: KeyboardEvent) {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const target = e.target as HTMLElement | null;
		const list = target?.closest('.cn-list');
		if (!list) return;
		const items = Array.from(list.querySelectorAll<HTMLButtonElement>('.cn-tie-jump, .cn-row'));
		const idx = items.indexOf(target as HTMLButtonElement);
		if (idx < 0 || items.length < 2) return;
		e.preventDefault();
		const next = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
		items[next]?.focus();
	}

	function verTitle(v: ClusterCardData['verification']): string {
		if (v === 'needs-primary-source') return t('verification.needsPrimarySource');
		return t('verification.' + v);
	}

	function basisCountTotal(): number {
		return BASIS_ORDER.reduce((sum, b) => sum + card.basisCounts[b], 0);
	}

	function formatFlow(val: number, label: string): string {
		if (!val) return label;
		const num = Number.isFinite(val) ? val.toLocaleString(app.locale, { maximumFractionDigits: 1 }) : String(val);
		return label ? `${num} · ${label}` : num;
	}

	const primaryPost = $derived(card.posts.find((p) => p.primary) ?? card.posts[0] ?? null);
	const arrowOut = $derived(rtl ? '←' : '→');
	const arrowIn = $derived(rtl ? '→' : '←');
	const basisSum = $derived(basisCountTotal());
	const title = $derived(entityName(card.id));

	function handleWheel(e: WheelEvent) {
		if (tier >= 3 && bodyEl && bodyEl.scrollHeight > bodyEl.clientHeight + 2) {
			const atTop = bodyEl.scrollTop <= 0 && e.deltaY < 0;
			const atBot = bodyEl.scrollTop + bodyEl.clientHeight >= bodyEl.scrollHeight - 1 && e.deltaY > 0;
			if (!atTop && !atBot) e.stopPropagation();
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<article
	class="cn-card b-{card.basis}"
	class:outside={card.outside}
	class:focal
	class:pinned
	class:selected
	class:rtl
	data-node-id={card.id}
	data-tier={tier}
	data-no-pan={pinned || tier >= 3 ? '' : undefined}
	style:transform="translate3d({(sx - w / 2).toFixed(2)}px, {(sy - h / 2).toFixed(2)}px, 0)"
	style:width="{w}px"
	style:height="{h}px"
	style:--c={LAYER_COLOR[card.layer]}
	style:z-index={pinned ? 40 : focal ? 35 : selected ? 28 : 10 + tier * 4}
	aria-label="{title} — {layerLabel(card.layer)}"
	onpointerenter={(ev) => {
		if (ev.pointerType === 'touch') return;
		onhover(card.id);
	}}
	onpointerleave={(ev) => {
		if (ev.pointerType === 'touch') return;
		onleave(card.id);
	}}
	onwheel={handleWheel}
	onclick={(e) => e.stopPropagation()}
>
	<!-- T1: Compact tag (always light; visible when height < 60px) -->
	<button
		type="button"
		class="cn-tag"
		onclick={() => onpin(card.id)}
		title={title}
	>
		<i class="cn-dot" class:inst={card.kind === 'institution' && !card.chamber} class:chamber={!!card.chamber}></i>
		<span class="cn-tag-name">{title}</span>
		{#if card.chamber}
			<span class="cn-mini-seats" aria-hidden="true">
				{#each card.chamber.groups as g (g.id || 'none')}
					<i style:flex-grow={g.n} style:background={g.color}></i>
				{/each}
			</span>
			<span class="cn-tag-ct mono">{card.chamber.named}/{card.chamber.seats}</span>
		{:else if card.kind === 'institution'}
			<span class="cn-tag-ct mono">{card.peopleCount > 0 ? card.peopleCount : card.tieTotal || 0}</span>
		{:else if card.tieTotal > 0}
			<span class="cn-tag-ct mono">{card.tieTotal}</span>
		{:else if card.outside}
			<span class="cn-tag-ct mono cn-muted">{t('network.outside')}</span>
		{/if}
	</button>

	<!-- T2+: Summary card and scrollable T3 dossier -->
	{#if tier >= 2}
		<div class="cn-full">
			<header class="cn-head">
				<div class="cn-head-l">
					<i class="cn-dot" class:inst={card.kind === 'institution' && !card.chamber} class:chamber={!!card.chamber}></i>
					<span class="cn-layer mono">{layerLabel(card.layer)}</span>
					{#if card.outside}
						<span class="cn-pill-muted mono">{t('network.outside')}</span>
					{/if}
				</div>
				<div class="cn-head-r">
					<BasisLine record={{ basis: card.basis }} />
					{#if pinned}
						<button type="button" class="cn-close mono" onclick={onclose} aria-label={cw('network.cl.card.backfield')}>
							×
						</button>
					{/if}
				</div>
			</header>

			<div class="cn-scroll" bind:this={bodyEl}>
				<div class="cn-title-row">
					<h4 class="cn-title">{title}</h4>
					{#if card.abbr && card.abbr !== title}
						<span class="cn-abbr mono">{card.abbr}</span>
					{/if}
				</div>

				<!-- Real role / structure line -->
				{#if card.kind === 'person'}
					{#if primaryPost}
						<p class="cn-role">
							<span>{localizedRole(primaryPost)}</span>
							{#if primaryPost.acting}
								<span class="cn-tag-sm mono">{cw('network.cl.card.acting')}</span>
							{/if}
							<span class="cn-sub"> · {entityName(primaryPost.instId)}</span>
						</p>
						<p class="cn-meta mono">{describeInterval(primaryPost.interval, app.locale)}</p>
					{:else}
						<p class="cn-role cn-muted">
							{t('network.outside')}
							{#if card.historicalPosts > 0}
								· {cw('network.cl.card.histposts', { n: card.historicalPosts })}
							{/if}
							{#if card.seniorYears > 0}
								· {cw('network.cl.card.senioryears', { n: Math.round(card.seniorYears) })}
							{/if}
						</p>
					{/if}
				{:else if card.chamber}
					<div class="cn-seat-block">
						<div class="cn-seat-bar" role="img" aria-label="{card.chamber.named}/{card.chamber.seats}">
							{#each card.chamber.groups as g (g.id || 'none')}
								<i style:flex-grow={g.n} style:background={g.color} title="{g.id ? entityName(g.id) : t('network.group.other')}: {g.n}"></i>
							{/each}
						</div>
						<p class="cn-meta mono">
							{card.chamber.named}/{card.chamber.seats}
							{#if card.chamber.withheld > 0}
								· {cw('network.cl.card.withheld', { n: card.chamber.withheld })}
							{/if}
							{#if card.chamber.uncertain > 0}
								· {cw('network.cl.card.uncertain', { n: card.chamber.uncertain })}
							{/if}
						</p>
					</div>
				{:else}
					<p class="cn-role">
						<span class="cn-type">{instTypeLabel(app.locale, card.instType)}</span>
						{#if card.peopleCount > 0}
							<span class="cn-sub"> · {cw(card.peopleCount === 1 ? 'network.cl.people.one' : 'network.cl.people.count', { n: card.peopleCount })}</span>
						{/if}
						{#if card.roster.length > 0}
							<span class="cn-sub"> · {entityName(card.roster[0].personId)}</span>
						{/if}
					</p>
					{#if card.instInterval}
						<p class="cn-meta mono">{describeInterval(card.instInterval, app.locale)}</p>
					{/if}
				{/if}

				<!-- Real authored ties by epistemic basis (kept separate from measured flows) -->
				<div class="cn-basis-strip">
					<div class="cn-sec-head mono">
						<span>{cw('network.cl.card.basis')}</span>
						<span>{card.tieTotal > 0 ? `${arrowIn}${card.inCount} · ${card.outCount}${arrowOut}` : '0'}</span>
					</div>
					{#if basisSum > 0}
						<div class="cn-bbar" aria-hidden="true">
							{#each BASIS_ORDER as b (b)}
								{#if card.basisCounts[b] > 0}
									<i
										class="seg seg-{b}"
										style:flex-grow={card.basisCounts[b]}
										style:background={BASIS_COLOR[b]}
										style:opacity={BASIS_OPACITY[b]}
										title="{t('basis.' + b)}: {card.basisCounts[b]}"
									></i>
								{/if}
							{/each}
						</div>
						<div class="cn-blegend mono">
							{#each BASIS_ORDER as b (b)}
								{#if card.basisCounts[b] > 0}
									<span>{card.basisCounts[b]} {t('basis.' + b).toLowerCase()}</span>
								{/if}
							{/each}
						</div>
					{/if}
					{#if card.flows.length > 0}
						<div class="cn-flow-note mono">
							{cw('network.cl.bundle.flows', { n: card.flows.length })}
						</div>
					{/if}
				</div>

				<!-- T3: Interactive dossier sections -->
				{#if tier >= 3}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div class="cn-dossier" onkeydown={onDossierKeydown}>
						<!-- Provenance -->
						<div class="cn-prov mono">
							<span>{cw(card.sourcesCount === 1 ? 'network.cl.card.sources.one' : 'network.cl.card.sources', { n: card.sourcesCount })}</span>
							{#if card.restsOnOrigins > 0}
								<span>· {cw(card.restsOnOrigins === 1 ? 'network.cl.card.origins.one' : 'network.cl.card.origins', { n: card.restsOnOrigins })}</span>
							{/if}
							{#if card.verification !== 'unflagged'}
								<Chip variant="outline" size="xs" tint={card.verification === 'disputed' ? 'var(--basis-unsubstantiated)' : card.verification === 'verified' ? 'var(--basis-documented)' : 'var(--basis-reported)'}>
									<span title={verTitle(card.verification)}>{verLabel(card.verification)}</span>
								</Chip>
							{/if}
						</div>

						<!-- Posts (person) or Roster / Seat groups (institution) -->
						{#if card.kind === 'person' && card.posts.length > 1}
							<section class="cn-sec">
								<div class="cn-sec-head mono">
									<span>{cw('network.cl.card.posts')}</span>
									<span>{card.posts.length}</span>
								</div>
								<div class="cn-list">
									{#each card.posts.slice(0, 5) as post (post.id)}
										<button type="button" class="cn-row" onclick={() => onjump(post.instId)}>
											<span class="cn-row-main">
												<span class="cn-row-title">{localizedRole(post)}</span>
												<span class="cn-row-sub">
													{entityName(post.instId)}
													{#if localizedConstituency(post)} · {localizedConstituency(post)}{/if}
												</span>
											</span>
											<span class="cn-row-meta mono">{describeInterval(post.interval, app.locale)}</span>
										</button>
									{/each}
								</div>
							</section>
						{:else if card.kind === 'institution' && card.roster.length > 0}
							<section class="cn-sec">
								<div class="cn-sec-head mono">
									<span>{cw('network.cl.card.roster')}</span>
									<span>{card.roster.length}</span>
								</div>
								<div class="cn-list">
									{#each card.roster.slice(0, 6) as entry (entry.personId + ':' + entry.roleTitle)}
										<button type="button" class="cn-row" onclick={() => onjump(entry.personId)}>
											<span class="cn-row-main">
												<span class="cn-row-title">{entityName(entry.personId)}</span>
												<span class="cn-row-sub">{localizedRole(entry)}</span>
											</span>
											<span class="cn-row-meta mono">{arrowOut}</span>
										</button>
									{/each}
								</div>
							</section>
						{/if}

						<!-- Authored Ties (clickable jump to peer + Inspect action for ConnectionCard) -->
						{#if card.ties.length > 0}
							<section class="cn-sec">
								<div class="cn-sec-head mono">
									<span>{cw('network.cl.card.ties')}</span>
									<span>{card.ties.length}</span>
								</div>
								<div class="cn-list">
									{#each card.ties.slice(0, 8) as tr (tr.id)}
										<div class="cn-tie-row">
											<button type="button" class="cn-tie-jump" onclick={() => onjump(tr.peerId)}>
												<span class="cn-tie-top">
													<span class="cn-verb mono">{tr.dir === 'out' ? `${arrowOut} ${relLabel(tr.relType)}` : `${arrowIn} ${relLabel(tr.relType)}`}</span>
													{#if tr.bundle}
														<span class="cn-bundle-ct mono">×{tr.bundle}</span>
													{/if}
												</span>
												<span class="cn-peer">{entityName(tr.peerId)}</span>
												<span class="cn-tie-basis">
													<BasisLine record={{ basis: tr.basis }} />
													{#if tr.crossLayer}
														<span class="cn-bridge mono">{t('network.legend.crosses')}</span>
													{/if}
												</span>
											</button>
											<button
												type="button"
												class="cn-inspect mono"
												title={t('network.clickopen')}
												onclick={(ev) => oninspecttie(tr.tie, ev)}
											>
												{cw('network.cl.card.inspect')}
											</button>
										</div>
									{/each}
								</div>
							</section>
						{/if}

						<!-- Separate Measured Flows block -->
						{#if card.flows.length > 0}
							<section class="cn-sec">
								<div class="cn-sec-head mono">
									<span>{cw('network.cl.card.flows')}</span>
									<span>{card.flows.length}</span>
								</div>
								<div class="cn-list">
									{#each card.flows.slice(0, 4) as fl (fl.id)}
										<button type="button" class="cn-row" onclick={() => onjump(fl.peerId)}>
											<span class="cn-row-main">
												<span class="cn-row-title">{fl.dir === 'out' ? arrowOut : arrowIn} {entityName(fl.peerId)}</span>
											</span>
											<span class="cn-row-meta mono">{formatFlow(fl.flowValue, fl.label || relLabel(fl.relType))}</span>
										</button>
									{/each}
								</div>
							</section>
						{/if}
					</div>
				{/if}
			</div>

			{#if tier >= 3}
				<footer class="cn-foot">
					<button type="button" class="cn-action mono" onclick={() => onopenrecord(card.id)}>
						{cw('network.cl.card.fullrecord')} {arrowOut}
					</button>
					<button type="button" class="cn-action ghost mono" onclick={onclose}>
						{arrowIn} {cw('network.cl.card.backfield')}
					</button>
				</footer>
			{:else}
				<button type="button" class="cn-pin-overlay" onclick={() => onpin(card.id)} aria-label={title}></button>
			{/if}
		</div>
	{/if}
</article>

<style>
	.cn-card {
		position: absolute;
		top: 0;
		left: 0;
		overflow: hidden;
		contain: layout style size;
		container-type: size;
		container-name: node;
		border-radius: var(--r-md);
		background: var(--surface-overlay);
		border: 1px solid color-mix(in oklch, var(--c) 45%, var(--border-default));
		border-inline-start: 2px solid var(--c);
		box-shadow: var(--elev-2);
		color: var(--text-primary);
		font-family: var(--font-sans);
		pointer-events: auto;
		display: flex;
		flex-direction: column;
		will-change: transform;
		transition: border-color var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out);
	}
	.cn-card[data-tier='2'],
	.cn-card[data-tier='3'] {
		animation: cn-bloom var(--dur-fast) var(--ease-out);
	}
	@keyframes cn-bloom {
		from {
			opacity: 0;
			scale: 0.94;
		}
		to {
			opacity: 1;
			scale: 1;
		}
	}
	.cn-card.rtl {
		direction: rtl;
	}
	.cn-card.b-reported {
		border-style: dashed;
		border-inline-start-style: solid;
	}
	.cn-card.b-inferred {
		border-style: dotted;
		border-inline-start-style: solid;
	}
	.cn-card.b-unsubstantiated {
		border-style: double;
		border-width: 2px;
	}
	.cn-card.outside {
		border-color: var(--border-strong);
		border-style: dashed;
		border-inline-start-color: var(--text-muted);
	}
	.cn-card.focal,
	.cn-card.pinned,
	.cn-card.selected {
		border-color: var(--accent);
		box-shadow: var(--elev-3);
	}

	.cn-dot {
		width: var(--s-3);
		height: var(--s-3);
		border-radius: 50%;
		background: var(--c);
		border: 1.5px solid var(--c);
		flex: none;
	}
	.cn-dot.inst {
		border-radius: var(--r-xs);
	}
	.cn-dot.chamber {
		background: var(--surface-raised);
		border-width: 2px;
	}
	.cn-card.outside .cn-dot {
		background: var(--surface-base);
		border-color: var(--text-muted);
	}
	.cn-card.b-reported .cn-dot,
	.cn-card.b-inferred .cn-dot,
	.cn-card.b-unsubstantiated .cn-dot {
		background: var(--surface-base);
	}
	.cn-card.b-reported .cn-dot {
		border-style: dashed;
	}
	.cn-card.b-inferred .cn-dot {
		border-style: dotted;
	}
	.cn-card.b-unsubstantiated .cn-dot {
		border-style: double;
		border-width: 2.5px;
	}

	/* T1 compact tag */
	.cn-tag {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		width: 100%;
		height: 100%;
		padding-inline: var(--s-3);
		background: none;
		border: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
		text-align: start;
		min-width: 0;
	}
	.cn-tag-name {
		flex: 1;
		min-width: 0;
		font-size: var(--t-xs);
		font-weight: 600;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.cn-tag-ct {
		flex: none;
		font-size: var(--t-2xs);
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
	.cn-mini-seats {
		display: inline-flex;
		width: 24px;
		height: 5px;
		border-radius: var(--r-xs);
		overflow: hidden;
		gap: 1px;
		flex: none;
		background: var(--surface-sunken);
	}
	.cn-mini-seats i {
		display: block;
		height: 100%;
	}

	/* T2+ container */
	.cn-full {
		display: none;
		position: relative;
		flex-direction: column;
		min-height: 0;
		flex: 1;
	}
	.cn-pin-overlay {
		position: absolute;
		inset: 0;
		background: transparent;
		border: none;
		padding: 0;
		cursor: pointer;
	}
	.cn-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		padding: var(--s-2) var(--s-4);
		border-bottom: 1px solid var(--border-subtle);
		background: var(--surface-raised);
		flex: none;
	}
	.cn-head-l,
	.cn-head-r {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		min-width: 0;
	}
	.cn-layer {
		font-size: var(--t-2xs);
		text-transform: uppercase;
		letter-spacing: var(--track-wide);
		color: var(--text-secondary);
		white-space: nowrap;
	}
	.cn-pill-muted {
		font-size: var(--t-2xs);
		color: var(--text-muted);
		border: 1px dashed var(--border-strong);
		padding: 0 var(--s-2);
		border-radius: var(--r-sm);
		white-space: nowrap;
	}
	.cn-close {
		background: transparent;
		border: 1px solid var(--border-default);
		border-radius: var(--r-sm);
		color: var(--text-secondary);
		width: 20px;
		height: 20px;
		line-height: 1;
		display: inline-grid;
		place-items: center;
		cursor: pointer;
		font-size: var(--t-sm);
		padding: 0;
	}
	.cn-close:hover {
		background: var(--surface-hover);
		color: var(--text-primary);
	}

	.cn-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--s-3) var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.cn-title-row {
		display: flex;
		align-items: baseline;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.cn-title {
		margin: 0;
		font-size: var(--t-md);
		font-weight: 600;
		line-height: var(--lh-tight);
		color: var(--text-primary);
	}
	.cn-abbr {
		font-size: var(--t-2xs);
		color: var(--text-muted);
		border: 1px solid var(--border-subtle);
		padding: 0 var(--s-1);
		border-radius: var(--r-xs);
	}
	.cn-role {
		margin: 0;
		font-size: var(--t-xs);
		color: var(--text-primary);
		line-height: 1.3;
	}
	.cn-type {
		text-transform: capitalize;
	}
	.cn-sub,
	.cn-muted {
		color: var(--text-secondary);
	}
	.cn-tag-sm {
		display: inline-block;
		margin-inline-start: var(--s-1);
		font-size: var(--t-2xs);
		color: var(--text-muted);
		border: 1px solid var(--border-default);
		border-radius: var(--r-xs);
		padding: 0 var(--s-1);
	}
	.cn-meta {
		margin: 0;
		font-size: var(--t-2xs);
		color: var(--text-muted);
	}

	.cn-seat-block {
		display: flex;
		flex-direction: column;
		gap: var(--s-1);
	}
	.cn-seat-bar {
		display: flex;
		width: 100%;
		height: 7px;
		gap: 1px;
		border-radius: var(--r-xs);
		overflow: hidden;
		background: var(--surface-sunken);
	}
	.cn-seat-bar i {
		display: block;
		height: 100%;
	}

	.cn-basis-strip {
		display: none;
		flex-direction: column;
		gap: var(--s-1);
		padding-top: var(--s-2);
		border-top: 1px solid var(--border-subtle);
	}
	.cn-sec-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		font-size: var(--t-2xs);
		text-transform: uppercase;
		letter-spacing: var(--track-wide);
		color: var(--text-muted);
	}
	.cn-bbar {
		display: flex;
		width: 100%;
		height: 6px;
		gap: 2px;
		border-radius: var(--r-xs);
		overflow: hidden;
		background: var(--surface-sunken);
	}
	.cn-bbar .seg {
		display: block;
		height: 100%;
	}
	.cn-bbar .seg-reported {
		background-image: repeating-linear-gradient(90deg, transparent 0 4px, var(--surface-overlay) 4px 6px);
	}
	.cn-bbar .seg-inferred {
		background-image: repeating-linear-gradient(90deg, transparent 0 2px, var(--surface-overlay) 2px 4px);
	}
	.cn-bbar .seg-unsubstantiated {
		outline: 1px dashed var(--text-muted);
		outline-offset: -1px;
	}
	.cn-blegend {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-1) var(--s-3);
		font-size: var(--t-2xs);
		color: var(--text-secondary);
	}
	.cn-flow-note {
		font-size: var(--t-2xs);
		color: var(--text-muted);
	}

	/* T3 dossier */
	.cn-dossier {
		display: none;
		flex-direction: column;
		gap: var(--s-3);
		padding-top: var(--s-2);
		border-top: 1px solid var(--border-subtle);
	}
	.cn-prov {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
		font-size: var(--t-2xs);
		color: var(--text-secondary);
	}
	.cn-sec {
		display: flex;
		flex-direction: column;
		gap: var(--s-1);
	}
	.cn-list {
		display: flex;
		flex-direction: column;
		gap: var(--s-1);
	}
	.cn-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		width: 100%;
		padding: var(--s-2);
		border-radius: var(--r-sm);
		border: 1px solid var(--border-subtle);
		background: var(--surface-raised);
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.cn-row:hover {
		background: var(--surface-hover);
		border-color: var(--border-strong);
	}
	.cn-row-main {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
	.cn-row-title {
		font-size: var(--t-xs);
		font-weight: 600;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.cn-row-sub {
		font-size: var(--t-2xs);
		color: var(--text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.cn-row-meta {
		flex: none;
		font-size: var(--t-2xs);
		color: var(--text-muted);
	}

	.cn-tie-row {
		display: flex;
		align-items: stretch;
		gap: var(--s-1);
	}
	.cn-tie-jump {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: var(--s-2);
		border-radius: var(--r-sm);
		border: 1px solid var(--border-subtle);
		background: var(--surface-raised);
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.cn-tie-jump:hover {
		background: var(--surface-hover);
		border-color: var(--accent-border);
	}
	.cn-tie-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.cn-verb {
		font-size: var(--t-2xs);
		color: var(--text-muted);
		text-transform: uppercase;
		letter-spacing: var(--track-wide);
	}
	.cn-bundle-ct {
		font-size: var(--t-2xs);
		color: var(--text-secondary);
	}
	.cn-peer {
		font-size: var(--t-xs);
		font-weight: 600;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.cn-tie-basis {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	.cn-bridge {
		font-size: var(--t-2xs);
		color: var(--bridge);
	}
	.cn-inspect {
		flex: none;
		padding-inline: var(--s-2);
		border-radius: var(--r-sm);
		border: 1px solid var(--border-subtle);
		background: var(--surface-base);
		color: var(--text-secondary);
		font-size: var(--t-2xs);
		cursor: pointer;
	}
	.cn-inspect:hover {
		background: var(--surface-hover);
		border-color: var(--border-strong);
		color: var(--text-primary);
	}

	.cn-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		padding: var(--s-2) var(--s-4);
		border-top: 1px solid var(--border-subtle);
		background: var(--surface-raised);
		flex: none;
	}
	.cn-action {
		padding: var(--s-1) var(--s-3);
		border-radius: var(--r-sm);
		border: 1px solid var(--accent-border);
		background: var(--accent-muted);
		color: var(--text-primary);
		font-size: var(--t-2xs);
		font-weight: 600;
		cursor: pointer;
	}
	.cn-action:hover {
		background: var(--surface-active);
	}
	.cn-action.ghost {
		border-color: var(--border-default);
		background: transparent;
		color: var(--text-secondary);
		font-weight: 500;
	}

	/* --- @container semantic-zoom breakpoints ------------------------------ */

	@container node (min-width: 172px) and (min-height: 72px) {
		.cn-tag {
			display: none;
		}
		.cn-full {
			display: flex;
		}
	}
	@container node (min-width: 172px) and (min-height: 112px) {
		.cn-basis-strip {
			display: flex;
		}
	}
	@container node (min-width: 248px) and (min-height: 184px) {
		.cn-dossier {
			display: flex;
		}
	}

	.cn-card:focus-visible,
	.cn-tag:focus-visible,
	.cn-row:focus-visible,
	.cn-tie-jump:focus-visible,
	.cn-inspect:focus-visible,
	.cn-action:focus-visible,
	.cn-close:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	@media (max-width: 900px) {
		.cn-action,
		.cn-inspect,
		.cn-close {
			min-height: 36px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.cn-card {
			transition: none;
		}
	}
</style>
