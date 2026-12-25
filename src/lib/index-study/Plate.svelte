<script lang="ts">
	import type { Snippet } from 'svelte';
	import { browser } from '$app/environment';
	import { prefersReducedMotion } from 'svelte/motion';

	/**
	 * A full-width plate: one of the study's own artworks, edge to edge.
	 *
	 * The artwork is shipped exactly as it was made. The source GIFs are 1-bit
	 * and every frame is kept, pixel for pixel, as lossless animated WebP
	 * (static/research/media/). Nothing here redraws, tints or resamples it
	 * beyond the browser fitting it to the screen.
	 *
	 * First paint always uses the 5-17 KB first-frame still (`-still.webp`) so
	 * LCP lands immediately without blocking on a multi-megabyte animated asset.
	 * Once the plate enters the viewport (and the reader has not asked for
	 * reduced motion), the animated WebP is preloaded off-DOM and swapped in
	 * seamlessly after decode, preserving strict CSP (`media-src 'none'`).
	 *
	 * The plate is decorative, so its alt text is empty.
	 */
	let {
		name,
		width,
		height,
		/** object-position, for where the crop holds on narrow screens. */
		focus = '50% 50%',
		eager = false,
		children,
		class: klass = ''
	}: {
		name: string;
		width: number;
		height: number;
		focus?: string;
		eager?: boolean;
		children?: Snippet;
		class?: string;
	} = $props();

	let frameEl = $state<HTMLDivElement | null>(null);
	let animReady = $state(false);
	let loadedFor = '';

	const stillSrc = $derived(`/research/media/${name}-still.webp`);
	const animSrc = $derived(`/research/media/${name}.webp`);

	$effect(() => {
		if (!browser || prefersReducedMotion.current || !frameEl) {
			animReady = false;
			return;
		}
		const target = animSrc;
		if (loadedFor === target) {
			animReady = true;
			return;
		}
		animReady = false;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;

		const startLoad = () => {
			if (cancelled) return;
			const loader = new Image();
			loader.decoding = 'async';
			const commit = () => {
				if (cancelled) return;
				loadedFor = target;
				animReady = true;
			};
			loader.onload = () => {
				if (typeof loader.decode === 'function') {
					loader.decode().then(commit, commit);
				} else {
					commit();
				}
			};
			loader.src = target;
		};

		const schedule = () => {
			// Let the lightweight still paint first so LCP commits immediately.
			if (typeof requestIdleCallback === 'function') {
				const id = requestIdleCallback(() => startLoad(), { timeout: 600 });
				return () => cancelIdleCallback(id);
			}
			timer = setTimeout(startLoad, 120);
			return () => clearTimeout(timer);
		};

		let cancelSched: (() => void) | null = null;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					io.disconnect();
					cancelSched = schedule();
				}
			},
			{ rootMargin: '200px 0px' }
		);
		io.observe(frameEl);

		return () => {
			cancelled = true;
			io.disconnect();
			cancelSched?.();
			clearTimeout(timer);
		};
	});
</script>

<figure class="plate {klass}">
	<div class="plate-frame" bind:this={frameEl}>
		<img
			src={animReady && !prefersReducedMotion.current ? animSrc : stillSrc}
			alt=""
			{width}
			{height}
			loading={eager ? 'eager' : 'lazy'}
			fetchpriority={eager ? 'high' : 'auto'}
			decoding="async"
			style:object-position="var(--plate-focus, {focus})"
		/>
		{#if children}<div class="plate-over">{@render children()}</div>{/if}
	</div>
</figure>

<style>
	.plate {
		margin: 0;
		/* Edge to edge of the reading area, whatever column it sits in. The
		   scroll container is the size container (IndexStudy .scroll). */
		width: 100cqw;
		margin-inline: calc(50% - 50cqw);
	}
	.plate-frame {
		position: relative;
		height: var(--plate-h, 60vh);
		/* With --plate-h: auto, the plate takes the artwork's own proportions,
		   so the whole scene shows; a parent sets --plate-ar to match it. */
		aspect-ratio: var(--plate-ar, auto);
		background: #000;
		overflow: hidden;
	}
	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.plate-over {
		position: absolute;
		inset: 0;
	}
</style>
