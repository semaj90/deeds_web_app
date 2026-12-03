/**
 * Canonical v3.0 shared TypeScript contracts for Parent Atlas & Legal AI.
 *
 * Aligns with:
 *  - `src/lib/contracts/queues.ts` (RabbitMQ job envelopes)
 *  - `proto/active/embedding.proto` & `proto/active/retrieval.proto`
 *  - ACTOR-WORKSPACE-GRANT-02 fail-closed workspace authorization
 */

export interface ActorWorkspaceContext {
	actorId: string;
	workspaceId: string;
	grantToken: string;
}

export interface ArtifactReceipt {
	sha256: string;
	sourceRevision: string;
	producerRevision: string;
	artifactSchema: string;
	verifiedAtMs: number;
}

export interface CacheEntry<T = unknown> {
	key: string;
	value: T;
	ttl: number;
	createdAt: number;
	expiresAt: number;
}

export interface SearchHit {
	packetKeyV2: string;
	chunkId: string;
	sourceRef: string;
	representationId: string;
	score: number;
	payload?: Record<string, unknown>;
	vector?: Float32Array;
}

export interface GraphNode {
	id: string;
	type: string;
	metadata: Record<string, unknown>;
	authorityScore?: number;
}

export interface GraphEdge {
	source: string;
	target: string;
	type: string;
	weight: number;
	sourceRef?: string;
}

export interface Citation {
	packetKeyV2: string;
	source: string;
	text: string;
	score: number;
	type: 'statute' | 'case' | 'precedent' | 'evidence';
}

export interface ACEContext {
	workspaceId: string;
	caseId: string;
	actorId: string;
	query: string;
	ragHits: SearchHit[];
	graphNeighbors: GraphNode[];
	dagOrder: string[];
	abstained: boolean;
	userHistory?: {
		recentQueries: string[];
		preferredTopics: string[];
		feedbackSignals: number[];
	};
}

export interface ACEResponse {
	answer: string;
	abstained: boolean;
	citations: Citation[];
	verificationSummary: string;
	receipt: ArtifactReceipt;
	timestamp: number;
}
