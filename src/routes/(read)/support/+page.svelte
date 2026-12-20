<script lang="ts">
	import { t } from '$lib/t.svelte';
	import Content from '$lib/ui/Content.svelte';
</script>

<svelte:head>
	<title>{t('support.title')} · DeepTunisia</title>
	<meta
		name="description"
		content="How DeepTunisia is built to survive its authors: five verification priorities, static plain-text architecture, Agora design, and funding governance."
	/>
</svelte:head>

<div class="page">
	<header class="page-head">
		<span class="eyebrow">{t('support.eyebrow')}</span>
		<h1>{t('support.title')}</h1>
		<div class="lede"><Content view="support" section="intro" /></div>
	</header>

	<div class="prose">
		<Content view="support" section="survival" />
		<Content view="support" section="priorities" />
		<Content view="support" section="not-funded" />
		<Content view="support" section="agora" />
		<Content view="support" section="contact" />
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
