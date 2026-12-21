import {
    EG2_VERIFIED_8094_MANIFEST_SHA256,
    createEmbeddingGemma2Onnx8094ExecutorV1,
} from '$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import {
    encodeRetrievalDocument,
    encodeRetrievalQuery,
} from '$lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';

type Vector = number[];

/** Embeds one formatted EG2 input. Injectable so tests need no worker. */
export type EmbedFormattedFn = (formattedText: string) => Promise<Vector>;

let eg2Executor: ReturnType<typeof createEmbeddingGemma2Onnx8094ExecutorV1> | null = null;

/**
 * EmbeddingGemma 2 on the :8094 worker (identity verified by the executor). In-memory only:
 * documents and queries are both embedded here, so no stored EG1 corpus is involved.
 * No Ollama fallback: if the worker is unavailable this throws.
 */
const embedWithEg2: EmbedFormattedFn = async (formattedText) => {
    eg2Executor ??= createEmbeddingGemma2Onnx8094ExecutorV1({
        artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
    });
    const { vector } = await eg2Executor.embedNative768(formattedText);
    return Array.from(vector);
};

function cosine(a: Vector, b: Vector): number {
    let dot = 0;
    let na = 0;
    let nb = 0;

    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }

    if (!na || !nb) return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

interface StoredDoc {
    text: string;
    metadata?: Record<string, unknown>;
}

export class GemmaVectorStore {
    private docs: StoredDoc[] = [];
    private vectors: Vector[] = [];

    constructor(private readonly embed: EmbedFormattedFn = embedWithEg2) {}

    async addTexts(texts: string[], metadata: Record<string, unknown>[] = []): Promise<void> {
        const vectors: Vector[] = [];
        for (const text of texts) vectors.push(await this.embed(encodeRetrievalDocument(text).formattedText));
        texts.forEach((text, index) => {
            this.docs.push({
                text: text,
                metadata: metadata[index],
            });
            this.vectors.push(vectors[index]);
        });
    }

    async similaritySearch(query: string, k = 5): Promise<StoredDoc[]> {
        const queryVector = await this.embed(encodeRetrievalQuery(query).formattedText);
        const scored = this.vectors.map((vector, index) => ({
            score: cosine(vector, queryVector),
            doc: this.docs[index],
        }));

        return scored
            .sort((a, b) => b.score - a.score)
            .slice(0, k)
            .map((entry) => entry.doc);
    }
}

let uiComplianceStore: GemmaVectorStore | null = null;

export async function initUIComplianceRAG(): Promise<GemmaVectorStore> {
    if (uiComplianceStore) return uiComplianceStore;

    const store = new GemmaVectorStore();
    const docs = [
        'YoRHa color tokens: frame, ink, accent, neon; maintain low saturation neutrals.',
        'Spacing rules: 8px grid, 1 rem gutters, double vertical rhythm.',
        'Typography: headings use VT323 / monospace, body uses serif with slight tracking.',
        'BarnsworthBurning aesthetic: editorial layout, high whitespace, thin borders.',
        'Retro UI: gridlines, terminal panels, low-saturation neutrals, glow outlines.',
        'Required components: Panel: Card, RetroButton: SectionHeader, Terminal panel.',
        'Evidence Board: draggable notes, semantic wiring, dashed connections.'
    ];

    await store.addTexts(docs);
    uiComplianceStore = store;
    return store;
}

export async function fetchUISpecForRoute(route: string): Promise<StoredDoc[]> {
    const store = await initUIComplianceRAG();
    return store.similaritySearch(`Describe YoRHa compliance requirements for route ${route}`, 5);
}
