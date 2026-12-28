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

<div class="page archive-page">
	<div class="archive-sheet">
		<header class="archive-head">
			<span class="archive-eyebrow">{t('support.eyebrow')}</span>
			<h1 class="archive-title">{t('support.title')}</h1>
			<div class="archive-lede"><Content view="support" section="intro" /></div>
		</header>

		<div class="prose">
			<Content view="support" section="survival" />
			<Content view="support" section="priorities" />
			<Content view="support" section="not-funded" />
			<Content view="support" section="agora" />
			<Content view="support" section="contact" />
		</div>
	</div>
</div>

<style>
	.prose {
		max-width: none;
	}
</style>
