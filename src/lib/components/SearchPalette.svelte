<script lang="ts">
	import { app } from '$lib/state.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import { LAYER_COLOR } from '$lib/vocab';
	import { formatDate, t, tf } from '$lib/t.svelte';
	import { loadSearch, search, searchError, searchStatus, type Hit } from '$lib/search.svelte';
	import { isReadingPath } from '$lib/shell/reading';

	let query = $state(app.searchQuery);
	let cursor = $state(0);
	let dialog: HTMLDialogElement;
	let inputEl: HTMLInputElement;
	let list: HTMLUListElement;

	/*
	 * Two modes, one verdict per page.
	 *
	 * A reading page fetches the small index file: it holds the three kinds that
	 * page can open and costs no graph. An instrument page already holds the graph,
	 * so there the full index is loaded on demand and can also find connections,
	 * contracts, licences, declarations, education records, places and regions. The
	 * import is dynamic so a page of prose never follows this edge.
	 */
	const reading = isReadingPath(page.url.pathname);
	type RichSearch = typeof import('$lib/search-graph');
	let rich = $state<RichSearch | null>(null);
	let richError = $state('');

	const status = $derived(
		reading ? searchStatus() : rich ? 'ready' : richError ? 'error' : 'loading'
	);
	const results = $derived(
		reading
			? search(query, { limit: query.trim() ? 24 : 9 })
			: rich
				? rich.searchGraph(query, { limit: query.trim() ? 24 : 9 })
				: []
	);

	onMount(() => {
		dialog.showModal();
		inputEl.focus();
		if (app.searchQuery) {
			query = app.searchQuery;
			app.searchQuery = '';
		}
		if (reading) {
			void loadSearch();
			return;
		}
		void import('$lib/search-graph')
			.then(async (m) => {
				await m.buildGraphIndex();
				rich = m;
			})
			.catch((err) => (richError = err instanceof Error ? err.message : String(err)));
	});

	$effect(() => {
		void query;
		cursor = 0;
		if (list) list.scrollTop = 0;
	});

	function choose(r: Hit) {
		/* A reading page has no Inspector, so a hit opens the record's own page
		   there. An instrument page keeps the panel and the timeline. */
		if (isReadingPath(page.url.pathname)) {
			if (r.kind === 'relationship') {
				void goto(`/network?rel=${encodeURIComponent(r.id)}`);
			} else if (r.kind === 'place' || r.kind === 'region') {
				void goto(r.id.startsWith('gov-') ? `/world?region=${encodeURIComponent(r.id)}` : '/world?at=tunisia');
			} else {
				void goto(`/e/${encodeURIComponent(r.id)}`);
			}
			app.searchOpen = false;
			return;
		}
		if (r.kind === 'event') {
			// Jump the timeline to the event AND open its card. The date travels
			// with the hit, so this needs no graph lookup.
			if (r.date !== undefined) {
				app.playing = false;
				app.setDate(r.date);
			}
			app.selected = r.id;
		} else if (r.kind === 'relationship') {
			// A connection is not an entity, so there is nothing to select - it lives on
			// the map. Same route the entity panel's rows use.
			void goto(`/network?rel=${encodeURIComponent(r.id)}`);
		} else if (r.kind === 'place' || r.kind === 'region') {
			// Geographic records live on the map, not in the entity panel: a
			// governorate opens its card, anything else lands at country scale.
			void goto(r.id.startsWith('gov-') ? `/world?region=${encodeURIComponent(r.id)}` : '/world?at=tunisia');
		} else {
			// People, institutions, and the v0.0.2 records (contracts, licences,
			// declarations, education) all open their card in the Inspector.
			app.selected = r.id;
		}
		app.searchOpen = false;
	}

	async function onKey(e: KeyboardEvent) {
		if (e.isComposing || !results.length) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			cursor = Math.min(results.length - 1, cursor + 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			cursor = Math.max(0, cursor - 1);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			choose(results[cursor]);
			return;
		} else return;
		await tick();
		list?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
	}
</script>

<dialog
	bind:this={dialog}
	class="palette"
	aria-label={t('ctl.search')}
	closedby="any"
	onclose={() => (app.searchOpen = false)}
>
	<header>
		<input
			bind:this={inputEl}
			bind:value={query}
			onkeydown={onKey}
			placeholder={t('search.placeholder')}
			aria-label={t('search.query')}
			autocomplete="off"
			spellcheck="false"
		/>
		<button type="button" class="close" aria-label={t('ctl.close')} onclick={() => dialog.close()}>
			<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
				<path d="M3 3l10 10M3 13L13 3" fill="none" stroke="currentColor" stroke-width="1.5" />
			</svg>
		</button>
	</header>
	<ul bind:this={list}>
		{#each results as r, i (r.id)}
			<li>
				<button
					class:active={i === cursor}
					aria-current={i === cursor ? 'true' : undefined}
					onclick={() => choose(r)}
					onpointermove={() => (cursor = i)}
				>
					<i class="dot" style:background={LAYER_COLOR[r.layer]}></i>
					<span class="name" dir="auto">{r.name}</span>
					<!-- An event's date is re-formatted in the reader's language. The
					     file carries a timestamp, not a rendered date. -->
					<span class="detail" dir="auto">{r.date ? formatDate(r.date, 'month') : r.detail}</span>
					<span class="kind">{t(r.kind === 'region' ? 'map.region' : `coverage.kind.${r.kind}`)}</span>
				</button>
			</li>
		{/each}
		{#if results.length === 0}
			<li class="empty" class:error={status === 'error'}>
				<span role="status">
					{#if status === 'error'}
						{tf('search.unavailable', { error: (reading ? searchError() : richError) ?? '' })}
					{:else if status !== 'ready'}
						{t('search.loading')}
					{:else}
						{t('search.empty')}
					{/if}
				</span>
			</li>
		{/if}
	</ul>
	<footer>
		<span><kbd>↑</kbd><kbd>↓</kbd> {t('search.navigate')}</span>
		<span><kbd>enter</kbd> {t('search.open')}</span>
		<span><kbd>esc</kbd> {t('search.dismiss')}</span>
	</footer>
</dialog>

<style>
	.palette::backdrop {
		background: color-mix(in srgb, var(--plate-bg) 55%, transparent);
	}
	.palette {
		inset-block-start: 10dvh;
		margin-block: 0;
		margin-inline: auto;
		width: min(var(--measure), calc(100% - 2 * var(--s-6)));
		max-height: 80dvh;
		padding: 0;
		background: var(--surface-panel);
		color: var(--text-primary);
		border: 1px solid var(--border-strong);
		border-radius: var(--r-md);
		box-shadow: var(--elev-3);
	}
	header {
		display: flex;
		align-items: center;
		border-block-end: 1px solid var(--border-default);
	}
	header:focus-within {
		border-color: var(--accent);
	}
	input {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		color: inherit;
		font-size: var(--step-0);
		padding: var(--s-6);
		text-overflow: ellipsis;
	}
	input:focus { outline: none; }
	input::placeholder { color: var(--text-muted); }
	.close {
		display: grid;
		place-items: center;
		min-inline-size: var(--touch);
		min-block-size: var(--touch);
		margin-inline-end: var(--s-2);
		color: var(--text-secondary);
	}
	.close:hover { background: var(--surface-hover); }
	ul {
		list-style: none;
		margin: 0;
		padding: var(--s-3);
		max-height: 55dvh;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	li button {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--s-1) var(--s-5);
		width: 100%;
		min-block-size: var(--touch);
		text-align: start;
		padding: var(--s-4) var(--s-5);
		border-inline-start: var(--s-1) solid transparent;
		border-radius: var(--r-sm);
		font-size: var(--t-md);
	}
	li button.active {
		background: var(--accent-muted);
		border-inline-start-color: var(--accent);
	}
	.dot {
		inline-size: var(--s-4);
		block-size: var(--s-4);
		border-radius: var(--r-xs);
	}
	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.detail {
		grid-column: 2 / -1;
		color: var(--text-secondary);
		font-size: var(--t-base);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.detail:empty { display: none; }
	.kind {
		grid-column: 3;
		grid-row: 1;
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		text-transform: uppercase;
		letter-spacing: var(--track-caps);
		color: var(--text-muted);
	}
	.empty {
		padding: var(--s-6);
		background: var(--surface-sunken);
		border: 1px dashed var(--border-strong);
		font-size: var(--t-md);
		line-height: var(--lh-snug);
		color: var(--text-secondary);
		overflow-wrap: anywhere;
	}
	.error { border-inline-start: var(--s-1) solid var(--basis-unsubstantiated); }
	footer {
		display: flex;
		gap: var(--s-6);
		padding: var(--s-4) var(--s-6);
		border-block-start: var(--rule);
		font-size: var(--t-sm);
		color: var(--text-muted);
	}
	kbd {
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		border: 1px solid var(--border-default);
		border-radius: var(--r-xs);
		padding-inline: var(--s-2);
		margin-inline-end: var(--s-2);
	}
	@media (max-width: 680px), (pointer: coarse) {
		.palette { inset-block-start: max(var(--s-6), var(--safe-t)); }
		footer { display: none; }
	}
</style>
