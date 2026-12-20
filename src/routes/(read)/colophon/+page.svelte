<script lang="ts">
	import { t } from '$lib/t.svelte';
	import Content from '$lib/ui/Content.svelte';
</script>

<svelte:head>
	<title>{t('colophon.title')} · DeepTunisia</title>
	<meta
		name="description"
		content="How DeepTunisia was built: one maintainer directing parallel AI assistants, self-hosted OpenMono typography, zero cross-origin requests, and the compiler-enforced evidence gate."
	/>
</svelte:head>

<div class="page">
	<header class="page-head">
		<span class="eyebrow">{t('colophon.eyebrow')}</span>
		<h1>{t('colophon.title')}</h1>
		<div class="lede"><Content view="colophon" section="intro" /></div>
	</header>

	<div class="prose">
		<Content view="colophon" section="what" />
		<Content view="colophon" section="type" />
		<Content view="colophon" section="paper" />
		<Content view="colophon" section="not" />
		<Content view="colophon" section="review" />
		<Content view="colophon" section="why" />
		<Content view="colophon" section="how" />
	</div>
</div>

<style>
	.page {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}
	.page-head {
		max-width: 68ch;
		margin-inline: auto;
		padding: var(--s-10) var(--s-6) var(--s-6);
		border-bottom: 2px solid var(--border-strong);
	}
	.page-head .eyebrow {
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--accent);
	}
	.page-head h1 {
		margin: var(--s-4) 0 var(--s-5);
		font-family: var(--font-display);
		font-size: var(--step-4);
		font-weight: 700;
		letter-spacing: -0.03em;
		color: var(--text-primary);
	}
	.page-head :global(.lede p) {
		margin: 0;
		font-family: var(--font-read);
		font-size: var(--step-1);
		line-height: 1.65;
		color: var(--text-secondary);
	}
	.prose {
		max-width: 68ch;
		margin-inline: auto;
		padding: var(--s-7) var(--s-6) var(--s-12);
	}
</style>
