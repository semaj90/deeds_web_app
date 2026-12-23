/**
 * GET /.well-known/agent.json
 *
 * Google Agent2Agent (A2A) protocol AgentCard discovery endpoint.
 * Spec: https://google.github.io/A2A/specification/
 *
 * Allows other agents/orchestrators to discover this agent's capabilities,
 * authentication requirements, and supported skill endpoints.
 */

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
  const base = `${url.protocol}//${url.host}`;

  return json({
    name: 'Deeds Legal AI Agent',
    description:
      'Legal reasoning agent (local llama-server model) with RAG (Qdrant), case search (Postgres), ' +
      '4D hyperedge memory recall, and GPU-accelerated knowledge graph analysis.',
    url: `${base}/api/ai/agent`,
    version: '1.0.0',
    provider: {
      organization: 'Deeds Legal AI',
      url: base,
    },
    // A2A authentication — signed-in session cookie; no Bearer token is accepted
    authentication: {
      schemes: ['Cookie'],
    },
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['application/json', 'text/event-stream'],
    capabilities: {
      streaming: true,        // supports tasks/sendSubscribe SSE
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    skills: [
      {
        id: 'legal-rag',
        name: 'Legal RAG Search',
        description:
          'Retrieve relevant legal documents, statutes, and precedents from the ' +
          'vector knowledge base (Qdrant research_summaries + legal_documents).',
        tags: ['legal', 'rag', 'retrieval', 'qdrant'],
        examples: [
          'What is the hearsay rule under FRE 801?',
          'Find cases about wrongful termination in California',
        ],
        inputModes: ['text/plain'],
        outputModes: ['application/json'],
      },
      {
        id: 'case-analysis',
        name: 'Case Analysis',
        description:
          'Full-text search across case database, evidence analysis, and ' +
          'GPU-accelerated hyperedge knowledge graph reasoning.',
        tags: ['cases', 'evidence', 'analysis', 'graph'],
        examples: [
          'Summarize the key facts in case c9b79f5d',
          'What evidence is relevant to this contract dispute?',
        ],
        inputModes: ['text/plain', 'application/json'],
        outputModes: ['application/json'],
      },
      {
        id: 'hyperedge-memory',
        name: 'Hyperedge Memory Recall',
        description:
          'Query the 4D GPU knowledge graph (SOM + k-means + PageRank hyperedges) ' +
          'for Grade A/B knowledge clusters most relevant to the query.',
        tags: ['graph', 'memory', 'hyperedge', 'gpu', 'som'],
        examples: [
          'What knowledge clusters relate to contract law?',
          'Show top hyperedges for evidence authentication',
        ],
        inputModes: ['text/plain'],
        outputModes: ['application/json'],
      },
      {
        id: 'openspec-workboard',
        name: 'OpenSpec Workboard',
        description:
          'Read-only view of the OpenSpec workboard: board summary, report freshness and top ' +
          'ACTIONABLE tasks. Advisory only; same handler as the ACP tool openspec:workboard_recommend. ' +
          'Select with task metadata { skill: "openspec-workboard", limit?, change_id? }.',
        tags: ['openspec', 'workboard', 'recommendations', 'advisory'],
        examples: [
          'What OpenSpec tasks are ready?',
        ],
        inputModes: ['text/plain', 'application/json'],
        outputModes: ['application/json'],
      },
      {
        id: 'agentic-error-fix-proposal',
        name: 'Agentic Error Fix Proposal',
        description:
          'Returns a deterministic, proposal-only repair candidate using the shared ACP/A2A contract. ' +
          'It does not read source bytes, create a canonical task, mutate files, or execute tests. ' +
          'Execution requires current task/source identity, authorization, approval, and independent verification.',
        tags: ['agentic', 'error-fixing', 'proposal-only', 'acp', 'kanban'],
        examples: ['Create a proposal for a TypeScript error in a repository file'],
        inputModes: ['application/json'],
        outputModes: ['application/json'],
      },
      {
        id: 'nlp-sidecar-analysis',
        name: 'NLP Sidecar Analysis',
        description:
          'Run bounded, read-only structural and linguistic analysis through the authenticated ACP '
          + 'tool surface. The sidecar remains an evidence executor; it does not own source identity, '
          + 'ontology promotion, or canonical writes.',
        tags: ['nlp', 'ast', 'tree-sitter', 'ast-grep', 'evidence', 'read-only'],
        examples: [
          'Analyze a bounded source fixture for structural evidence',
          'Inspect the available NLP sidecar capabilities',
        ],
        inputModes: ['application/json'],
        outputModes: ['application/json'],
      },
      {
        id: 'symbol-alignment',
        name: 'Symbol Alignment (read-only)',
        description:
          'Align Tree-sitter and ts-morph declarations for one repository file (TS, JS or Svelte script) '
          + 'and compare them with the symbol registry. Same handler as the ACP tool atlas:symbol-align. '
          + 'Select with task metadata { skill: "symbol-alignment", file, maxSymbols?, registry? }.',
        tags: ['symbols', 'ast', 'cst', 'registry', 'read-only'],
        examples: ['Which declarations in this file are registered at its current revision?'],
        inputModes: ['application/json'],
        outputModes: ['application/json'],
      },
      {
        id: 'contextual-proposals-read',
        name: 'Contextual Proposals (read-only)',
        description:
          'List proposal-only review items through the authenticated ACP tool surface '
          + '(contextual_proposals:list). Each item is advisory: confidence is null, execution is '
          + 'never allowed, and listing requires the proposal permission tier. It does not create '
          + 'tasks, write to the kanban board, or execute anything.',
        tags: ['proposal-only', 'read-only', 'acp', 'advisory'],
        examples: ['List the newest proposal-only review items for a task'],
        inputModes: ['application/json'],
        outputModes: ['application/json'],
      },
    ],
  } satisfies AgentCard, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};

// ── A2A AgentCard type (Google spec) ─────────────────────────────────────────

interface AgentCard {
  name: string;
  description: string;
  url: string;
  version: string;
  provider: { organization: string; url: string };
  authentication: { schemes: string[] };
  defaultInputModes: string[];
  defaultOutputModes: string[];
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
  };
  skills: AgentSkill[];
}

interface AgentSkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  examples: string[];
  inputModes: string[];
  outputModes: string[];
}
