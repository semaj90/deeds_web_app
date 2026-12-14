<script lang="ts">
	import StarterKit from '@tiptap/starter-kit';
	import { Editor } from '@tiptap/core';

	interface Props {
		content?: string;
		placeholder?: string;
		onChange?: (html: string) => void;
		disabled?: boolean;
	}

	let {
		content = '',
		placeholder = 'Write your report...',
		onChange,
		disabled = false
	}: Props = $props();

	let editorContainer = $state<HTMLDivElement | null>(null);
	let editor = $state<Editor | null>(null);
	let wordCount = $state(0);
	let charCount = $state(0);

	function refreshCounts(ed: Editor) {
		const text = ed.getText().trim();
		charCount = text.length;
		wordCount = text ? text.split(/\s+/).length : 0;
	}

	$effect(() => {
		if (!editorContainer) return;

		const instance = new Editor({
			element: editorContainer,
			extensions: [StarterKit],
			content: content || '',
			editable: !disabled,
			onUpdate: ({ editor: ed }) => {
				refreshCounts(ed);
				const html = ed.getHTML();
				onChange?.(html);
			},
			editorProps: {
				attributes: {
					class: 'prose prose-invert max-w-none w-full focus:outline-none text-neutral-100 px-6 py-5 leading-relaxed'
				}
			}
		});

		editor = instance;
		refreshCounts(instance);

		return () => {
			instance.destroy();
			editor = null;
		};
	});

	$effect(() => {
		if (editor && content && editor.getHTML() !== content) {
			editor.commands.setContent(content);
		}
	});

	$effect(() => {
		if (editor) {
			editor.setEditable(!disabled);
		}
	});
</script>

<div class="tiptap-editor border border-neutral-800/90 rounded-xl overflow-hidden bg-neutral-950/95 shadow-lg transition-colors focus-within:border-sky-500/60 focus-within:ring-1 focus-within:ring-sky-500/25">
	<!-- Toolbar -->
	<div class="flex items-center justify-between gap-2 border-b border-neutral-800/80 bg-neutral-900/75 px-3 py-2 flex-wrap backdrop-blur-sm">
		<div class="flex items-center gap-1 flex-wrap">
			<button
				type="button"
				title="Bold (Ctrl+B)"
				aria-pressed={editor?.isActive('bold') ?? false}
				onclick={() => editor?.chain().focus().toggleBold().run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('bold')
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				<strong>B</strong>
			</button>

			<button
				type="button"
				title="Italic (Ctrl+I)"
				aria-pressed={editor?.isActive('italic') ?? false}
				onclick={() => editor?.chain().focus().toggleItalic().run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('italic')
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				<em>I</em>
			</button>

			<button
				type="button"
				title="Strikethrough"
				aria-pressed={editor?.isActive('strike') ?? false}
				onclick={() => editor?.chain().focus().toggleStrike().run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('strike')
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				<s>S</s>
			</button>

			<div class="w-px h-5 bg-neutral-700/80 mx-1"></div>

			<button
				type="button"
				title="Heading 1"
				aria-pressed={editor?.isActive('heading', { level: 1 }) ?? false}
				onclick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('heading', { level: 1 })
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				H1
			</button>

			<button
				type="button"
				title="Heading 2"
				aria-pressed={editor?.isActive('heading', { level: 2 }) ?? false}
				onclick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('heading', { level: 2 })
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				H2
			</button>

			<button
				type="button"
				title="Bullet List"
				aria-pressed={editor?.isActive('bulletList') ?? false}
				onclick={() => editor?.chain().focus().toggleBulletList().run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('bulletList')
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				• List
			</button>

			<button
				type="button"
				title="Numbered List"
				aria-pressed={editor?.isActive('orderedList') ?? false}
				onclick={() => editor?.chain().focus().toggleOrderedList().run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('orderedList')
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				1. List
			</button>

			<button
				type="button"
				title="Block Quote"
				aria-pressed={editor?.isActive('blockquote') ?? false}
				onclick={() => editor?.chain().focus().toggleBlockquote().run()}
				class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors {editor?.isActive('blockquote')
					? 'bg-sky-600/90 text-white shadow-sm'
					: 'bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 hover:text-white'}"
				{disabled}
			>
				Cite
			</button>

			<div class="w-px h-5 bg-neutral-700/80 mx-1"></div>

			<button
				type="button"
				title="Undo (Ctrl+Z)"
				onclick={() => editor?.chain().focus().undo().run()}
				disabled={disabled || !(editor?.can().undo() ?? false)}
				class="px-2 py-1 rounded-md text-xs font-medium bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 disabled:opacity-40 transition-colors"
			>
				↺
			</button>
			<button
				type="button"
				title="Redo (Ctrl+Y)"
				onclick={() => editor?.chain().focus().redo().run()}
				disabled={disabled || !(editor?.can().redo() ?? false)}
				class="px-2 py-1 rounded-md text-xs font-medium bg-neutral-800/80 text-neutral-300 hover:bg-neutral-700/80 disabled:opacity-40 transition-colors"
			>
				↻
			</button>
		</div>

		<button
			type="button"
			title="Clear Formatting"
			onclick={() => editor?.chain().focus().clearNodes().run()}
			class="px-2.5 py-1 rounded-md text-xs font-medium bg-neutral-800/70 text-neutral-400 hover:bg-neutral-700/80 hover:text-neutral-200 transition-colors"
			{disabled}
		>
			Clear
		</button>
	</div>

	<!-- Editor container mounted directly by @tiptap/core -->
	<div bind:this={editorContainer}></div>

	<!-- Status bar -->
	<div class="flex items-center justify-between px-4 py-1.5 border-t border-neutral-800/70 bg-neutral-900/50 text-[11px] text-neutral-400">
		<span>{disabled ? 'Read-only' : 'Ready'}</span>
		<span>{wordCount} {wordCount === 1 ? 'word' : 'words'} · {charCount} chars</span>
	</div>
</div>

<style>
	:global(.tiptap-editor .ProseMirror) {
		min-height: 400px;
		max-height: 600px;
		overflow-y: auto;
	}

	:global(.tiptap-editor .ProseMirror:focus) {
		outline: none;
	}

	:global(.tiptap-editor .ProseMirror p.is-editor-empty:first-child::before) {
		color: #6b7280;
		content: attr(data-placeholder);
		float: left;
		height: 0;
		pointer-events: none;
	}
</style>
