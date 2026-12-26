---
name: bits-ui-svelte5
description: Use when implementing Svelte 5 UI components with Bits UI v2 primitives. Covers runes-only patterns, the `child` snippet, common Bits UI components, and the SSR-safety rules specific to this project.
---

# Bits UI + Svelte 5

This project is Svelte 5 runes only and Bits UI v2.16.2 only. Old
patterns from Svelte 4 / Bits UI v1 will fail svelte-check or break
SSR silently. Always use the patterns below.

## Runes-only

| Old (Svelte 4) | New (Svelte 5) |
|----------------|----------------|
| `export let x` | `let { x } = $props()` |
| `$: doubled = x * 2` | `let doubled = $derived(x * 2)` |
| `$: { sideEffect() }` | `$effect(() => { sideEffect() })` |
| `on:click={fn}` | `onclick={fn}` |
| `<slot>` | `{#snippet children()}{/snippet}` + `{@render children()}` |
| `writable()` store in `.svelte` | `$state(...)` directly |

`$derived(() => ...)` returns a function — for blocks use `$derived.by(() => { ...; return result })`.

## Bits UI v2 essentials

```svelte
<script lang="ts">
  import { Dialog, ScrollArea, Select } from 'bits-ui';
  let open = $state(false);
</script>

<Dialog.Root bind:open>
  <Dialog.Trigger>Open</Dialog.Trigger>
  <Dialog.Portal>
    <Dialog.Overlay />
    <Dialog.Content>
      <Dialog.Title>Title</Dialog.Title>
      <Dialog.Description>Description</Dialog.Description>
      <Dialog.Close>Close</Dialog.Close>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
```

Transitions use `forceMount` + `child` snippet:

```svelte
<Dialog.Overlay forceMount>
  {#snippet child({ props, open })}
    {#if open}<div {...props} transition:fade>overlay</div>{/if}
  {/snippet}
</Dialog.Overlay>
```

Other v1 → v2 changes:
- `multiple={true}` → `type="multiple"`
- `el` → `ref`
- `asChild` → `child` snippet (spread `{...props}` onto your element)
- `let:` directives → `{#snippet child({ props, open })}`

## SSR landmines

- **bits-ui Dialog SSR TDZ**: bits-ui v2.16.2 Dialog uses `let props = $props()` which triggers TDZ in Svelte 5.46.0 SSR. Routes that render `<Dialog>` at SSR time need `export const ssr = false`.
- **Browser-only APIs** (`window`, `document`, `localStorage`, IndexedDB) need `onMount(() => {...})` or `typeof window !== 'undefined'` guards in mixed routes.
- **Global `$state` in `.svelte.ts`** persists across SSR requests on the server — use `event.locals` for per-request state, never a module-level singleton with user data.

## Project-specific rules

- `import Button from '$lib/components/ui/Button.svelte'` — default import, not named.
- Icons: `import Icon from '$lib/components/ui/Icon.svelte'` + `<Icon name="kebab-name" />` (UnoCSS `i-lucide-*` under the hood). `@lucide/svelte` was removed.
- `{@const}` placement: must be a **direct child** of `{#if}` / `{:else if}` / `{#each}` — putting it inside a `<div>` is a parse error.
- Form handling: superforms v2 + Zod. `import { superValidate, fail } from 'sveltekit-superforms'` (NOT `@sveltejs/kit`).

## Anti-patterns

- Using `melt-ui` builders directly — use bits-ui's wrapped components.
- Hand-rolling accessibility primitives that Bits UI already implements.
- Mutating props inside a child component — use callback props or `$bindable()`.
- Mixing UnoCSS utility classes with raw Tailwind classes — pick one (this project uses UnoCSS).

## Related skills

- [uno-css-design-system](../uno-css-design-system/SKILL.md) for styling conventions.
- [trace-mcp-tooling](../trace-mcp-tooling/SKILL.md) when wiring components to backend data via MCP.

## Bits UI v2.16.2 Import Patterns

```typescript
// Namespace imports from main entry
import { Accordion, Dialog, Select, Checkbox, ScrollArea } from "bits-ui";

// Dialog (full pattern with Portal + Overlay)
<Dialog.Root bind:open={isOpen}>
  <Dialog.Trigger>Open</Dialog.Trigger>
  <Dialog.Portal>
    <Dialog.Overlay />
    <Dialog.Content>
      <Dialog.Title>Title</Dialog.Title>
      <Dialog.Description>Description</Dialog.Description>
      <Dialog.Close>Close</Dialog.Close>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

// Dialog with transitions (forceMount + child snippet)
<Dialog.Overlay forceMount>
  {#snippet child({ props, open })}
    {#if open}
      <div {...props} transition:fade>overlay</div>
    {/if}
  {/snippet}
</Dialog.Overlay>

// ScrollArea
<ScrollArea.Root type="hover">
  <ScrollArea.Viewport><!-- content --></ScrollArea.Viewport>
  <ScrollArea.Scrollbar orientation="vertical">
    <ScrollArea.Thumb />
  </ScrollArea.Scrollbar>
  <ScrollArea.Corner />
</ScrollArea.Root>
```

**Key v1 → v2 changes:**
- Transition props removed — use `forceMount` + `child` snippet with Svelte 5 transitions
- `let:` directives → `{#snippet child({ props, open })}` for data exposure
- `multiple={true}` → `type="multiple"` (Accordion/Select)
- `el` → `ref` for element binding
- `asChild` → `child` snippet (spread `{...props}` on your element)
- Local wrapper components are obsolete — import bits-ui directly
- Use bits-ui component API, NOT melt-ui builders directly
- `onOpenChange` callback available on Root components
- Keep the app on Svelte 5 runes; do not enable global `compilerOptions.compatibility.componentApi: 4` in `svelte.config.js`. It applies the legacy Svelte 4 component-instance API to every component and has been reported to break Bits UI transition completion callbacks with `onOpenChangeComplete.current is not a function` ([upstream Bits UI discussion #1302](https://github.com/huntabyte/bits-ui/discussions/1302)).
- The app's `dynamicCompileOptions` exception is scoped to `lucide-svelte`, the only dependency currently identified as needing Svelte 4 `$$props` behavior. Do not use a broad `node_modules` condition; keep Bits UI, `svelte-sonner`, SvelteKit internals, and other Svelte 5 dependencies on runes.
- Do not spread an unvalidated caller prop named `onOpenChangeComplete` into Bits UI roots. Prefer `bind:open` / `onOpenChange`; validate completion callbacks as functions when a wrapper intentionally exposes one. Do not add a no-op callback as a workaround for a compiler-mode conflict.
- Keep `src/lib/config/svelte-compile-options.spec.ts` covering both the absence of global `componentApi: 4` and the runes-mode exceptions. Run it after compiler-config changes.
- Svelte compiler config changes require a SvelteKit/Vite restart: an already-running server or optimized `bits-ui` dependency can retain the old compiled callback shape. If the error remains after restart, inspect the effective config and optimized Bits UI bundle before editing individual dialog call sites.

### Legal AI theme and icon assets

- The dossier theme stylesheet is `sveltekit-frontend/src/lib/styles/dossier-global.css`; the evidence document modal has a separate imported stylesheet at `sveltekit-frontend/src/lib/styles/evidence-document-modal.css`.
- Prefer the existing legal/Celestial icon pack in `sveltekit-frontend/src/lib/icons/yorha/` through `sveltekit-frontend/src/lib/components/ui/Icon.svelte` names such as `yorha-ai-assistant`, `yorha-law-book`, `yorha-citation`, and `yorha-evidence`. Other names use UnoCSS `i-lucide-*` icons. Keep icons on this Svelte 5 component path; do not broaden legacy compiler settings to change icon appearance.

**Button**: Default import: `import Button from '$lib/components/ui/Button.svelte'`

---

