<script lang="ts">
    import { ChatSession } from '$lib/models/ChatSession.svelte.js';
    import CitationHighlighter from '$lib/components/legal-ai/CitationHighlighter.svelte';

    const room = new ChatSession('case-101');
    room.loadHistory();

    // ?local=1 forces local ONNX, ?server=1 forces server SSE (dev verification)
    const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const forceLocal = urlParams?.get('local') === '1';
    const forceServer = urlParams?.get('server') === '1';
    const showDebug = urlParams?.get('debug') === '1';

    let citations = $state<Array<{ text: string; startIndex: number; endIndex: number; summary?: string; confidence?: number }>>([]);

    function handleSaveCitation(citation: { text: string; startIndex: number; endIndex: number; summary?: string }) {
        citations = [...citations, citation];
    }

    function handleRemoveCitation(citation: { text: string; startIndex: number; endIndex: number }) {
        citations = citations.filter((c) => c.startIndex !== citation.startIndex || c.endIndex !== citation.endIndex);
    }
</script>

<svelte:head>
    <title>Chat | Legal AI</title>
</svelte:head>

<!-- Messages container with test selectors -->
<div class="chat-window" data-testid="chat-window" data-role="chat-messages">
    {#each room.messages as msg, i (i)}
        <div
            class="msg {msg.role}"
            data-testid="chat-message"
            data-role={msg.role}
            data-author={msg.role}
        >
            <strong>{msg.role}:</strong>
            {#if msg.source}
                <span
                    class="source-badge {msg.source === 'local-onnx' ? 'source-local' : 'source-server'}"
                    data-testid="answer-source"
                    data-source={msg.source}
                >
                    {msg.source === 'local-onnx' ? 'LOCAL' : 'SERVER'}
                </span>
            {/if}

            {#if msg.role === 'assistant'}
                <CitationHighlighter
                    content={msg.content}
                    {citations}
                    onsave={handleSaveCitation}
                    onremove={handleRemoveCitation}
                />
            {:else}
                {msg.content}
            {/if}

            {#if msg.metadata?.confidence !== undefined}
                <span class="confidence" data-testid="confidence">
                    Confidence: {(msg.metadata.confidence * 100).toFixed(0)}%
                </span>
            {/if}

            {#if msg.metadata?.citations?.length}
                <div class="citations" data-testid="citations">
                    <strong>Sources:</strong>
                    {#each msg.metadata.citations as citation}
                        <span class="citation">{citation}</span>
                    {/each}
                </div>
            {/if}

            {#if msg.metadata?.warnings?.length}
                <div class="warning" data-testid="warning">
                    {msg.metadata.warnings.join(', ')}
                </div>
            {/if}
        </div>
    {/each}

    {#if room.status === 'thinking'}
        <p class="loading" data-testid="loading" data-role="chat-streaming">
            AI is reviewing case context...
        </p>
    {/if}
</div>

<!-- Input form with test selectors -->
<form onsubmit={(e) => {
    e.preventDefault();
    const input = document.querySelector('input[name="message"]') as HTMLInputElement;
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    input.focus();
    room.sendMessage(text, { forceLocal, forceServer });
}}>
    <input
        type="text"
        name="message"
        placeholder="Ask about the liability clause..."
        data-testid="chat-input"
        data-role="chat-input"
        autocomplete="off"
    />
    <button
        type="submit"
        data-testid="chat-send"
        data-role="chat-send"
        disabled={room.status === 'thinking' || room.status === 'streaming'}
    >
        {room.status === 'thinking' ? 'Thinking...' : room.status === 'streaming' ? 'Streaming...' : 'Send'}
    </button>
</form>

{#if showDebug}
<div class="debug-overlay" data-testid="debug-overlay">
    <strong>Dev Metrics</strong>
    <div>Source: {room.lastSource}</div>
    <div>Provider: {room.debugInfo.provider}</div>
    <div>Latency: {room.debugInfo.latencyMs}ms</div>
    <div>Cache: {room.debugInfo.cacheHit}</div>
    <div>Router: {room.debugInfo.reason || '—'}</div>
    <div>Confidence: {(room.lastConfidence * 100).toFixed(0)}%</div>
    <div>Status: {room.status}</div>
</div>
{/if}

<style>
    .chat-window {
        border: 1px solid var(--t-border, #ccc);
        color: var(--t-text, inherit);
        padding: 1rem;
        height: 300px;
        overflow-y: auto;
        margin-bottom: 1rem;
    }
    .msg {
        margin-bottom: 0.5rem;
        padding: 0.5rem;
        border-radius: 4px;
    }
    .msg.user {
        background-color: var(--t-accent-soft, #e0f7fa);
        text-align: right;
    }
    .msg.assistant {
        background-color: var(--t-panel, #f1f8e9);
        text-align: left;
    }
    .loading {
        font-style: italic;
        color: var(--t-text-muted, #666);
    }
    .confidence {
        display: block;
        font-size: 0.8em;
        color: var(--t-text-muted, #666);
        margin-top: 5px;
    }
    .citations {
        font-size: 0.85em;
        margin-top: 8px;
        padding: 5px;
        background: var(--t-panel-soft, #f5f5f5);
        border-radius: 4px;
    }
    .citation {
        display: inline-block;
        margin: 2px 5px;
        padding: 2px 6px;
        background: var(--t-accent-muted, #e0e0e0);
        border-radius: 3px;
    }
    .warning {
        margin-top: 8px;
        padding: 8px;
        background: #fff3cd;
        border: 1px solid #ffc107;
        border-radius: 4px;
        color: #856404;
    }
    .source-badge {
        display: inline-block;
        font-size: 0.65em;
        padding: 1px 6px;
        border-radius: 3px;
        font-weight: bold;
        letter-spacing: 0.05em;
        vertical-align: middle;
        margin-left: 6px;
    }
    .source-local {
        background: #e8f5e9;
        color: #2e7d32;
        border: 1px solid #a5d6a7;
    }
    .source-server {
        background: #e3f2fd;
        color: #1565c0;
        border: 1px solid #90caf9;
    }
    .debug-overlay {
        position: fixed;
        bottom: 10px;
        right: 10px;
        background: rgba(0, 0, 0, 0.88);
        color: #0f0;
        font-family: monospace;
        font-size: 11px;
        padding: 8px 12px;
        border-radius: 4px;
        z-index: 9999;
        line-height: 1.6;
    }
    .debug-overlay strong {
        color: #fff;
        display: block;
        margin-bottom: 4px;
        border-bottom: 1px solid #333;
        padding-bottom: 2px;
    }
</style>
