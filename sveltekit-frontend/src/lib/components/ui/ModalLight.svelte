<script lang="ts">
  import { Dialog } from 'bits-ui';
  import type { Snippet } from 'svelte';

  interface Props {
    open?: boolean;
    title?: string;
    subtitle?: string;
    description?: string;
    icon?: 'celestial' | 'scales' | 'compass' | 'constellation' | 'none';
    coordBadge?: string;
    size?: 'sm' | 'md' | 'lg' | 'xl' | 'full' | 'fullscreen';
    closeOnOutsideClick?: boolean;
    closeOnOverlayClick?: boolean;
    closeOnEscape?: boolean;
    showCloseButton?: boolean;
    class?: string;
    onclose?: () => void;
    onClose?: () => void;
    children?: Snippet;
    footer?: Snippet;
    header?: Snippet;
  }

  let {
    open = $bindable(false),
    title = '',
    subtitle = '',
    description = '',
    icon = 'celestial',
    coordBadge = '',
    size = 'md',
    closeOnOutsideClick = true,
    closeOnOverlayClick = true,
    closeOnEscape = true,
    showCloseButton = true,
    class: className = '',
    onclose,
    onClose,
    children,
    footer,
    header,
  }: Props = $props();

  function handleClose() {
    open = false;
    onclose?.();
    onClose?.();
  }

  const subText = $derived(subtitle || description);
  const outsideClickAllowed = $derived(closeOnOutsideClick && closeOnOverlayClick);

  const sizeClasses = $derived.by(() => {
    switch (size) {
      case 'sm':
        return 'w-[min(28rem,calc(100vw-2rem))]';
      case 'md':
        return 'w-[min(38rem,calc(100vw-2rem))]';
      case 'lg':
        return 'w-[min(54rem,calc(100vw-2rem))]';
      case 'xl':
        return 'w-[min(70rem,calc(100vw-2rem))]';
      case 'full':
        return 'w-[min(90rem,calc(100vw-2rem))]';
      case 'fullscreen':
        return 'w-[calc(100vw-2rem)] h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)]';
      default:
        return 'w-[min(38rem,calc(100vw-2rem))]';
    }
  });
</script>

<Dialog.Root
  bind:open
  onOpenChange={(nextOpen) => {
    if (!nextOpen) {
      handleClose();
    }
  }}
>
  <Dialog.Portal>
    <!-- Darkened blurred scrim backdrop to make ivory/light modal pop in 3D contrast -->
    <Dialog.Overlay class="modal-light-backdrop" />
    <Dialog.Content
      class="modal-light-content {sizeClasses} {className}"
      interactOutsideBehavior={outsideClickAllowed ? 'close' : 'ignore'}
      escapeKeydownBehavior={closeOnEscape ? 'close' : 'ignore'}
    >
      <!-- Flat 1px top accent rule (sharp editorial style, no glowing star/notches) -->
      <div class="pointer-events-none absolute inset-x-0 top-0 h-px bg-[#1a1917]/15 z-10" aria-hidden="true"></div>

      <!-- Header Section -->
      {#if header}
        <div class="modal-light-header">
          {@render header()}
          {#if showCloseButton}
            <Dialog.Close class="modal-light-close" onclick={handleClose} aria-label="Close modal">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" class="w-4 h-4">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </Dialog.Close>
          {/if}
        </div>
      {:else if title}
        <div class="modal-light-header">
          <div class="flex items-center gap-3 min-w-0">
            {#if icon !== 'none'}
              <div class="modal-light-icon">
                {#if icon === 'celestial'}
                  <!-- Celestial Law Astrolabe: 4-Point Star + Compass Ring + Balance Scales -->
                  <svg class="w-5 h-5 text-[#c59e2b]" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="9.5" stroke="#c59e2b" stroke-width="1" stroke-dasharray="2 3" class="opacity-70" />
                    <circle cx="12" cy="12" r="5" stroke="#a17a26" stroke-width="0.8" class="opacity-40" />
                    <!-- 4-point radiant diamond star -->
                    <path d="M12 2 L13.6 9.4 L21 11 L13.6 12.6 L12 20 L10.4 12.6 L3 11 L10.4 9.4 Z" fill="#c59e2b" stroke="#8c6a23" stroke-width="0.75" />
                    <!-- Scales balance crossbar -->
                    <line x1="6.5" y1="16.5" x2="17.5" y2="16.5" stroke="#785918" stroke-width="1.2" stroke-linecap="round" />
                    <circle cx="6.5" cy="16.5" r="1" fill="#785918" />
                    <circle cx="17.5" cy="16.5" r="1" fill="#785918" />
                  </svg>
                {:else if icon === 'compass' || icon === 'constellation'}
                  <!-- Celestial Constellation Compass -->
                  <svg class="w-5 h-5 text-[#c59e2b]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <circle cx="12" cy="12" r="9" stroke-dasharray="1.5 2" />
                    <path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3z" fill="#dfb847" fill-opacity="0.25" />
                    <circle cx="12" cy="12" r="2" fill="#c59e2b" />
                  </svg>
                {:else}
                  <!-- Classic Scales of Justice -->
                  <svg class="w-4 h-4 text-[#a17a26]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/>
                    <path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/>
                    <path d="M7 21h10"/>
                    <path d="M12 3v18"/>
                    <path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>
                  </svg>
                {/if}
              </div>
            {/if}
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <Dialog.Title class="modal-light-title">
                  {title}
                </Dialog.Title>
                {#if coordBadge}
                  <span class="modal-light-coord-badge">{coordBadge}</span>
                {/if}
              </div>
              {#if subText}
                <Dialog.Description class="modal-light-subtitle">
                  <span class="text-[#c59e2b] opacity-80 mr-1">✦</span>{subText}
                </Dialog.Description>
              {/if}
            </div>
          </div>
          {#if showCloseButton}
            <Dialog.Close class="modal-light-close" onclick={handleClose} aria-label="Close modal">
              <span class="text-[13px] leading-none text-slate-600 group-hover:text-amber-950 font-bold">✕</span>
            </Dialog.Close>
          {/if}
        </div>
      {/if}

      <!-- Body Section -->
      <div class="modal-light-body">
        {#if children}
          {@render children()}
        {/if}
      </div>

      <!-- Footer Section -->
      {#if footer}
        <div class="modal-light-footer">
          {@render footer()}
        </div>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.modal-light-backdrop) {
    position: fixed;
    inset: 0;
    z-index: 9990;
    background: rgba(15, 23, 42, 0.65);
    backdrop-filter: blur(12px) saturate(1.1);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    animation: lightFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  }

  :global(.modal-light-content) {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 9991;
    background: #faf8f3;
    border-radius: 2px;
    border: 1px solid #1a1917;
    box-shadow: 0 18px 44px -12px rgba(20, 19, 18, 0.34);
    max-height: 90vh;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    color: #141312;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    animation: lightScaleIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    outline: none;
  }

  /* Header */
  .modal-light-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.9rem 1.25rem;
    border-bottom: 1px solid #1a1917;
    background: #f4f1ea;
    position: relative;
    flex-shrink: 0;
  }

  .modal-light-icon {
    width: 30px;
    height: 30px;
    border-radius: 2px;
    background: #faf8f3;
    border: 1px solid #1a1917;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  :global(.modal-light-title) {
    font-size: 0.9rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #141312;
    line-height: 1.2;
    margin: 0;
  }

  :global(.modal-light-coord-badge) {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.1rem 0.4rem;
    border-radius: 2px;
    background: #faf8f3;
    border: 1px solid #1a1917;
    color: #141312;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.6rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  :global(.modal-light-subtitle) {
    font-size: 0.66rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #483d36;
    margin: 0.2rem 0 0 0;
  }

  :global(.modal-light-close) {
    width: 28px;
    height: 28px;
    border-radius: 2px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #141312;
    background: #faf8f3;
    border: 1px solid #1a1917;
    transition: background 0.12s ease;
    cursor: pointer;
    flex-shrink: 0;
    outline: none;
  }

  :global(.modal-light-close:hover) {
    color: #141312;
    background: #ebe6da;
    border-color: #141312;
  }

  /* Body */
  .modal-light-body {
    padding: 1.25rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    flex: 1;
    min-height: 0;
    min-width: 0;
    color: #141312;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.92rem;
    line-height: 1.65;
  }

  .modal-light-body::-webkit-scrollbar {
    width: 6px;
  }
  .modal-light-body::-webkit-scrollbar-track {
    background: transparent;
  }
  .modal-light-body::-webkit-scrollbar-thumb {
    background: #d8cdb8;
    border-radius: 3px;
  }
  .modal-light-body::-webkit-scrollbar-thumb:hover {
    background: #c5b89e;
  }

  /* Footer */
  .modal-light-footer {
    padding: 0.85rem 1.25rem;
    border-top: 1px solid #1a1917;
    background: #f4f1ea;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.75rem;
    flex-shrink: 0;
  }

  @keyframes lightFadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes lightScaleIn {
    from {
      opacity: 0;
      transform: translate(-50%, -48%) scale(0.96);
    }
    to {
      opacity: 1;
      transform: translate(-50%, -50%) scale(1);
    }
  }
</style>
