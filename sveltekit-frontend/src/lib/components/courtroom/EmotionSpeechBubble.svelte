<!--
  EmotionSpeechBubble — anime-style expression portrait + manga speech bubble.
  Current driver: offline deterministic `readTextEmotion()` lexicon (animation proposal only).

  Future opt-in lane (NOT wired yet): WebRTC + OpenCV.js alignment -> VLM reactions.
  - Requires explicit user camera consent; capture stays local in a Web Worker.
  - OpenCV.js handles client-side face/landmark/head-pose alignment only (no raw video upload by default).
  - Optional VLM reaction classification emits bounded `PROPOSAL_ONLY` animation cues (emotion + confidence)
    to drive authentic expression/pose transitions here and in `JesterCompanionViewport.svelte`.
  - Never treat detected facial/affect cues as legal evidence, credibility, deception, or user truth.
  - Never persist raw webcam frames, `hiddenThoughts`, `chainOfThought`, `kv_cache`, or `tensor`.
  - Live VLM calls remain gated behind explicit authorization and GPU VRAM preflight.
-->
<script lang="ts">
	import { readTextEmotion } from '$lib/courtroom/text-emotion-v1.js';
	import type { CourtroomEmotion } from '$lib/courtroom/courtroom-types.js';

	interface Props {
		text: string;
		speaker?: string;
		emotion?: CourtroomEmotion;
		variant?: 'auto' | 'speech' | 'shout' | 'thought';
		size?: 'sm' | 'md';
	}

	let {
		text,
		speaker = 'Counsel AI',
		emotion,
		variant = 'auto',
		size = 'md'
	}: Props = $props();

	const detected = $derived(readTextEmotion(text));
	const activeEmotion = $derived<CourtroomEmotion>(emotion ?? detected.emotion);

	const activeVariant = $derived<'speech' | 'shout' | 'thought'>(
		variant !== 'auto'
			? variant
			: activeEmotion === 'angry' || activeEmotion === 'surprise'
				? 'shout'
				: activeEmotion === 'fear'
					? 'thought'
					: 'speech'
	);

	const meta: Record<CourtroomEmotion, { label: string; accent: string; callout: string }> = {
		neutral: { label: 'Calm', accent: '#8a704d', callout: '' },
		happy: { label: 'Confident', accent: '#166534', callout: '♪' },
		sad: { label: 'Sympathetic', accent: '#245f9e', callout: '…' },
		angry: { label: 'Objection!', accent: '#991b1b', callout: '!' },
		fear: { label: 'Nervous', accent: '#7c2d12', callout: '?!' },
		surprise: { label: 'Shocked!', accent: '#9a3412', callout: '!!' },
		disgust: { label: 'Skeptical', accent: '#5b21b6', callout: '×' }
	};

	const info = $derived(meta[activeEmotion] ?? meta.neutral);
</script>

<div class="esb-root size-{size} emotion-{activeEmotion} variant-{activeVariant}" style="--esb-accent: {info.accent}">
	<div class="esb-face-frame" title="Animation cue: {activeEmotion} ({Math.round(detected.confidence * 100)}%)">
		<svg viewBox="0 0 64 64" class="esb-face" aria-label="{activeEmotion} anime expression">
			<!-- Hair silhouette -->
			<path d="M12 28 C10 10, 54 10, 52 28 L54 40 C50 36, 48 26, 46 22 C38 20, 26 20, 18 22 C16 26, 14 36, 10 40 Z" fill="#1e2230" />
			<!-- Face -->
			<path d="M16 24 C16 14, 48 14, 48 24 L47 40 C47 50, 38 56, 32 56 C26 56, 17 50, 17 40 Z" fill="#fde2c7" stroke="#1e2230" stroke-width="2" />
			<!-- Bangs -->
			<path d="M15 24 L22 18 L27 25 L32 16 L37 25 L43 18 L49 24 L47 16 C40 11, 24 11, 17 16 Z" fill="#1e2230" />

			{#if activeEmotion === 'happy'}
				<path d="M22 33 Q25 29 28 33" fill="none" stroke="#1e2230" stroke-width="2.4" stroke-linecap="round" />
				<path d="M36 33 Q39 29 42 33" fill="none" stroke="#1e2230" stroke-width="2.4" stroke-linecap="round" />
				<ellipse cx="20" cy="39" rx="3.5" ry="2" fill="#f472b6" opacity="0.45" />
				<ellipse cx="44" cy="39" rx="3.5" ry="2" fill="#f472b6" opacity="0.45" />
				<path d="M25 43 Q32 51 39 43 Z" fill="#b91c1c" stroke="#1e2230" stroke-width="1.6" />
			{:else if activeEmotion === 'angry'}
				<line x1="20" y1="27" x2="29" y2="31" stroke="#1e2230" stroke-width="2.5" stroke-linecap="round" />
				<line x1="44" y1="27" x2="35" y2="31" stroke="#1e2230" stroke-width="2.5" stroke-linecap="round" />
				<circle cx="25" cy="34" r="2.6" fill="#1e2230" />
				<circle cx="39" cy="34" r="2.6" fill="#1e2230" />
				<circle cx="24" cy="33" r="0.9" fill="#ffffff" />
				<circle cx="38" cy="33" r="0.9" fill="#ffffff" />
				<path d="M25 47 L28 43 L36 43 L39 47 Z" fill="#991b1b" stroke="#1e2230" stroke-width="1.8" />
				<!-- Comic anger mark -->
				<path d="M48 14 L51 17 M54 14 L51 17 M48 20 L51 17 M54 20 L51 17" stroke="#dc2626" stroke-width="1.8" stroke-linecap="round" />
			{:else if activeEmotion === 'surprise'}
				<path d="M20 26 Q25 22 29 26" fill="none" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<path d="M35 26 Q39 22 44 26" fill="none" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<ellipse cx="25" cy="34" rx="3.4" ry="4" fill="#ffffff" stroke="#1e2230" stroke-width="1.8" />
				<ellipse cx="39" cy="34" rx="3.4" ry="4" fill="#ffffff" stroke="#1e2230" stroke-width="1.8" />
				<circle cx="25" cy="34" r="1.4" fill="#1e2230" />
				<circle cx="39" cy="34" r="1.4" fill="#1e2230" />
				<ellipse cx="32" cy="46" rx="4" ry="5" fill="#991b1b" stroke="#1e2230" stroke-width="1.8" />
			{:else if activeEmotion === 'sad'}
				<line x1="20" y1="30" x2="28" y2="27" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<line x1="44" y1="30" x2="36" y2="27" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<ellipse cx="25" cy="35" rx="2.8" ry="3.2" fill="#1e2230" />
				<ellipse cx="39" cy="35" rx="2.8" ry="3.2" fill="#1e2230" />
				<circle cx="24" cy="34" r="1" fill="#ffffff" />
				<circle cx="38" cy="34" r="1" fill="#ffffff" />
				<path d="M26 47 Q32 42 38 47" fill="none" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<!-- Sweat/tear drop -->
				<path d="M46 28 Q49 34 46 37 Q43 34 46 28 Z" fill="#60a5fa" />
			{:else if activeEmotion === 'fear'}
				<line x1="20" y1="29" x2="28" y2="26" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<line x1="44" y1="29" x2="36" y2="26" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<ellipse cx="25" cy="34" rx="3.2" ry="3.4" fill="#ffffff" stroke="#1e2230" stroke-width="1.6" />
				<ellipse cx="39" cy="34" rx="3.2" ry="3.4" fill="#ffffff" stroke="#1e2230" stroke-width="1.6" />
				<circle cx="25" cy="35" r="1" fill="#1e2230" />
				<circle cx="39" cy="35" r="1" fill="#1e2230" />
				<path d="M25 46 Q28 43 32 46 Q36 49 39 46" fill="none" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<path d="M47 20 Q50 25 47 28 Q44 25 47 20 Z" fill="#93c5fd" />
			{:else if activeEmotion === 'disgust'}
				<line x1="20" y1="29" x2="29" y2="30" stroke="#1e2230" stroke-width="2.2" stroke-linecap="round" />
				<line x1="44" y1="28" x2="35" y2="31" stroke="#1e2230" stroke-width="2.2" stroke-linecap="round" />
				<path d="M21 34 L29 34" stroke="#1e2230" stroke-width="2.2" stroke-linecap="round" />
				<ellipse cx="39" cy="34" rx="2.5" ry="1.8" fill="#1e2230" />
				<path d="M26 46 Q32 44 38 47" fill="none" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
			{:else}
				<line x1="21" y1="29" x2="28" y2="29" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<line x1="36" y1="29" x2="43" y2="29" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
				<ellipse cx="25" cy="34" rx="2.6" ry="3" fill="#1e2230" />
				<ellipse cx="39" cy="34" rx="2.6" ry="3" fill="#1e2230" />
				<circle cx="24" cy="33" r="0.95" fill="#ffffff" />
				<circle cx="38" cy="33" r="0.95" fill="#ffffff" />
				<path d="M27 45 Q32 47 37 45" fill="none" stroke="#1e2230" stroke-width="2" stroke-linecap="round" />
			{/if}
		</svg>
		{#if info.callout}
			<span class="esb-callout" aria-hidden="true">{info.callout}</span>
		{/if}
		<span class="esb-mood">{info.label}</span>
	</div>

	<div class="esb-bubble">
		<div class="esb-speaker">
			<span class="esb-name">{speaker}</span>
			<span class="esb-tag">{activeEmotion.toUpperCase()}</span>
		</div>
		<p class="esb-text">{text}</p>
	</div>
</div>

<style>
	.esb-root {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		font-family: system-ui, -apple-system, sans-serif;
	}

	.esb-face-frame {
		position: relative;
		flex-shrink: 0;
		width: 72px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.25rem;
	}

	.size-sm .esb-face-frame {
		width: 48px;
	}

	.esb-face {
		width: 100%;
		height: auto;
		border-radius: 12px;
		background: #faf6f0;
		border: 2px solid var(--esb-accent);
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
	}

	.esb-callout {
		position: absolute;
		top: -6px;
		right: -6px;
		min-width: 20px;
		height: 20px;
		padding: 0 4px;
		border-radius: 999px;
		background: var(--esb-accent);
		color: #fffaf2;
		font-size: 0.7rem;
		font-weight: 800;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
	}

	.esb-mood {
		font-size: 0.72rem;
		font-weight: 700;
		color: #f5ebd6;
		background: var(--esb-accent);
		padding: 0.12rem 0.5rem;
		border-radius: 999px;
		letter-spacing: 0.02em;
		white-space: nowrap;
	}

	.esb-bubble {
		position: relative;
		flex: 1;
		min-width: 0;
		padding: 0.75rem 0.95rem;
		border-radius: 14px;
		background: #faf6f0;
		color: #1c1814;
		border: 2px solid var(--esb-accent);
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
	}

	.esb-bubble::before {
		content: '';
		position: absolute;
		left: -9px;
		top: 18px;
		width: 14px;
		height: 14px;
		background: #faf6f0;
		border-left: 2px solid var(--esb-accent);
		border-bottom: 2px solid var(--esb-accent);
		transform: rotate(45deg);
	}

	.variant-shout .esb-bubble {
		background: #fff8f3;
		box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.16), 0 4px 16px rgba(0, 0, 0, 0.28);
	}

	.variant-thought .esb-bubble {
		border-style: dashed;
		border-radius: 20px;
	}

	.variant-thought .esb-bubble::before {
		border-radius: 999px;
		width: 10px;
		height: 10px;
		left: -10px;
		top: 22px;
		border: 2px solid var(--esb-accent);
	}

	.esb-speaker {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.3rem;
	}

	.esb-name {
		font-size: 0.88rem;
		font-weight: 700;
		color: var(--esb-accent);
		letter-spacing: 0.02em;
	}

	.esb-tag {
		font-size: 0.68rem;
		font-family: ui-monospace, SFMono-Regular, monospace;
		font-weight: 700;
		color: var(--esb-accent);
		background: color-mix(in srgb, var(--esb-accent) 12%, transparent);
		padding: 0.1rem 0.45rem;
		border-radius: 999px;
	}

	.esb-text {
		margin: 0;
		font-size: 1.02rem;
		line-height: 1.58;
		color: #1c1814;
		white-space: pre-wrap;
	}
</style>
