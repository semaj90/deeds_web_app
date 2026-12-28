<script lang="ts">
  import { createUploadIdempotencyKeys, uploadRetryMessage } from '$lib/client/upload-idempotency-keys-v1.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '$lib/components/ui/Icon.svelte';
	import CaseNotesEditor from '$lib/components/cases/CaseNotesEditor.svelte';
	import ContextualChatModal from '$lib/components/cases/ContextualChatModal.svelte';
	import CitationSaveModal from '$lib/components/legal-ai/CitationSaveModal.svelte';
	import StreamingAnalysisPanel from '$lib/components/cases/StreamingAnalysisPanel.svelte';
	import { onMount } from "svelte";
	import { ScrollArea } from 'bits-ui';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { flip } from 'svelte/animate';
import EvidenceUploadPreview from '$lib/components/evidence/EvidenceUploadPreview.svelte';
import EvidenceViewModal from '$lib/components/evidence/EvidenceViewModal.svelte';
import CourtroomEvidentiaryBriefModal from '$lib/components/courtroom/CourtroomEvidentiaryBriefModal.svelte';
import SummaryReviewPanel from '$lib/components/evidence/SummaryReviewPanel.svelte';
import WysiwygEditor from '$lib/components/editor/WysiwygEditor.svelte';
import TipTapEditor from '$lib/components/TipTapEditor.svelte';
import CaseTheoryConstructor from '$lib/components/yorha/CaseTheoryConstructor.svelte';
import QuickActions from '$lib/components/dashboard/QuickActions.svelte';
import type { QuickAction } from '$lib/components/dashboard/QuickActions.svelte';
import CaseOutcomePrediction from '$lib/components/CaseOutcomePrediction.svelte';
import CaseTimeline from '$lib/components/legal/CaseTimeline.svelte';
import CrossExaminationAssistant from '$lib/components/yorha/CrossExaminationAssistant.svelte';
import SimilarCasesPanel from '$lib/components/case/SimilarCasesPanel.svelte';
import StatuteModal from '$lib/components/charges/StatuteModal.svelte';
import CaseStatuteLinks from '$lib/components/legal-ai/CaseStatuteLinks.svelte';
import ContractAnalyzer from '$lib/components/legal/ContractAnalyzer.svelte';
import LegalDocumentEditor from '$lib/components/editor/LegalDocumentEditor.svelte';
import CanvasEditor from '$lib/components/CanvasEditor.svelte';
import HeadlessTypingListener from '$lib/components/HeadlessTypingListener.svelte';
import RecommendationWidget from '$lib/components/recommendations/RecommendationWidget.svelte';
import SummaryEditor from '$lib/components/case/SummaryEditor.svelte';
import ReportToolbar from '$lib/components/editor/ReportToolbar.svelte';
import NierRichTextEditor from '$lib/components/editors/NierRichTextEditor.svelte';
import YoRHaModal from '$lib/components/yorha/YoRHaModal.svelte';
import CaseDocumentWriter from '$lib/components/legal-ai/CaseDocumentWriter.svelte';
import TiptapWithAIAssistant from '$lib/components/editor/TiptapWithAIAssistant.svelte';
import EnhancedInlineEditor from '$lib/components/ai/EnhancedInlineEditor.svelte';
import CollaborationPanel from '$lib/components/legal/CollaborationPanel.svelte';
import CaseEvidenceOrganizer from '$lib/components/evidence/CaseEvidenceOrganizer.svelte';
import EvidenceUploadButton from '$lib/components/evidence/EvidenceUploadButton.svelte';
import PDFViewer from '$lib/components/legal/PDFViewer.svelte';
import type { SimilarCase, CaseSummary } from '$lib/types/case-summary';
import type { BoardSnapshotSchema } from '$lib/schemas/board';
import type { PageData } from './$types.js';
 import { CacheStrategies, useCache } from '$lib/cache/cache-service.svelte';
 import { Tooltip } from 'bits-ui';

  const uploadKeys = createUploadIdempotencyKeys();

 const cache = useCache();

 interface Evidence { id: string, fileName: string;
 documentType: string;
	inferenceConfidence: number | null;
 status: 'pending' | 'approved' | 'rejected';
 createdAt: string;
 metadata?: Record<string, unknown> | null;
 mimeType?: string | null;
 fileType?: string | null;
 }

 let { data } = $props<{
   data: PageData & {
     caseData?: { id: string; title: string; caseNumber?: string | null; createdAt?: string | Date | null; description?: string | null; jurisdiction?: string | null; status?: string | null } | null;
     case?: { id: string; title: string; caseNumber?: string | null; createdAt?: string | Date | null; description?: string | null; jurisdiction?: string | null; status?: string | null } | null;
   };
 }>();

 interface Case { id: string, title: string;
 caseNumber?: string | null;
 createdAt: string;
 description?: string | null;
 jurisdiction?: string | null;
 status?: string | null;
 }

 let caseData = $state<Case | null>(null);
 let isEditingTitle = $state(false);
 let draftCaseTitle = $state('');
 let isSavingTitle = $state(false);

 function isPlaceholderMash(rawTitle: string | undefined | null): boolean {
   const t = (rawTitle ?? '').trim();
   if (!t) return true;
   if (!t.includes(' ') && t.length >= 7 && /^[asdfghjklqwertyuiopzxcvbnm]+$/i.test(t)) {
     const uniqueChars = new Set(t.toLowerCase()).size;
     if (uniqueChars <= 4) return true;
   }
   return false;
 }

 $effect(() => {
   const ssrCase = data?.caseData ?? data?.case;
   if (ssrCase && !caseData) {
     caseData = {
       id: ssrCase.id,
       title: ssrCase.title,
       caseNumber: ssrCase.caseNumber ?? null,
       createdAt: ssrCase.createdAt ? String(ssrCase.createdAt) : '',
       description: ssrCase.description ?? null,
       jurisdiction: ssrCase.jurisdiction ?? null,
       status: ssrCase.status ?? null,
     };
     if (!caseDescription && ssrCase.description) {
       caseDescription = ssrCase.description;
     }
   }
 });
 let evidence = $state<Evidence[]>([]);
 let isLoading = $state(false);
 let error = $state('');
 let isUploading = $state(false);
 let selectedEvidence = $state<Evidence | null>(null);
 let pdfMarginTab = $state<'pdf' | 'inspector' | 'notes'>('pdf');
 let showEvidenceViewer = $state(false);

 function isEvidencePdf(item: Evidence | null): boolean {
   if (!item) return false;
   const meta = item.metadata;
   const mimeCandidates = [
     item.mimeType,
     item.fileType,
     item.documentType,
     meta?.mimeType,
     meta?.contentType,
     meta?.fileType,
     meta?.mime_type,
   ];
   if (mimeCandidates.some((v) => typeof v === 'string' && v.toLowerCase().includes('pdf'))) {
     return true;
   }
   const nameCandidates = [item.fileName, meta?.fileName, meta?.filename, meta?.originalFilename];
   return nameCandidates.some((v) => typeof v === 'string' && v.trim().toLowerCase().endsWith('.pdf'));
 }

 function selectEvidenceItem(item: Evidence) {
   selectedEvidence = item;
   if (isEvidencePdf(item)) {
     pdfMarginTab = 'pdf';
   }
 }

 const isSelectedPdf = $derived(isEvidencePdf(selectedEvidence));
 let suggestedSummary = $state<any>(null);
 let isGeneratingSummary = $state(false);
 let showNotesPanel = $state(false);
 let showChatModal = $state(false);
 let isExportingPacket = $state(false);
 let showCourtroomBrief = $state(false);
 let exportPacketError = $state('');
 let showDescriptionEditor = $state(false);
 let caseDescription = $state('');
 let editorMode = $state<'wysiwyg' | 'tiptap' | 'ai-tiptap' | 'nier' | 'inline'>('wysiwyg');
 let showDocumentWriter = $state(false);
 let showYoRHaDetails = $state(false);
 let chatInitialMessage = $state('');
 let typingPrompts = $state<string[]>([]);
 let showIdleRecommendations = $state(false);
 let idleRecommendationQuery = $state('');
 let canvasState = $state<BoardSnapshotSchema | null>(null);
 let isLoadingCanvas = $state(false);
 let canvasError = $state('');
 let hasLoadedCanvas = $state(false);

 // Right-hand sidebar: reorderable panels (svelte-dnd-action) inside a Bits UI ScrollArea.
 // Order is a per-browser preference only (localStorage); it is not case data and is never sent to the server.
 type SidebarPanelId = 'synthesis' | 'inspector' | 'telemetry' | 'precedents';
 const SIDEBAR_DEFAULT_ORDER: SidebarPanelId[] = ['synthesis', 'inspector', 'telemetry', 'precedents'];
 const SIDEBAR_ORDER_KEY = 'case-sidebar-order-v1';
 const SIDEBAR_LABELS: Record<SidebarPanelId, string> = {
   synthesis: 'AI Case Synthesis',
   inspector: 'Exhibit Inspector',
   telemetry: 'Case Telemetry',
   precedents: 'Similar Precedents'
 };
 let sidebarPanels = $state<{ id: SidebarPanelId }[]>(SIDEBAR_DEFAULT_ORDER.map((id) => ({ id })));
 let sidebarDragDisabled = $state(true);
 const sidebarPanelHidden = (id: SidebarPanelId) => id === 'precedents' && !isLoadingSimilar && similarCases.length === 0;

 function persistSidebarOrder() {
   try {
     localStorage.setItem(SIDEBAR_ORDER_KEY, JSON.stringify(sidebarPanels.map((p) => p.id)));
   } catch {
     // private mode or quota: the order simply is not remembered
   }
 }
 // svelte-dnd-action only attaches its mouse/touch listeners while the zone is enabled, and Svelte applies the
 // updated option after the event, so the zone must already be enabled BEFORE the press. The grip therefore
 // enables dragging on hover/focus; the zone is disabled again on leave/blur unless a drag is in flight.
 // Touch has no hover: touch users reorder with the always-visible up/down buttons.
 let sidebarDragging = false;
 const armSidebarDrag = () => (sidebarDragDisabled = false);
 const disarmSidebarDrag = () => {
   if (!sidebarDragging) sidebarDragDisabled = true;
 };
 function onSidebarConsider(e: CustomEvent<DndEvent<{ id: SidebarPanelId }>>) {
   sidebarDragging = true;
   sidebarPanels = e.detail.items;
 }
 function onSidebarFinalize(e: CustomEvent<DndEvent<{ id: SidebarPanelId }>>) {
   sidebarDragging = false;
   sidebarPanels = e.detail.items;
   sidebarDragDisabled = true;
   persistSidebarOrder();
 }
 function moveSidebarPanel(id: SidebarPanelId, delta: -1 | 1) {
   const from = sidebarPanels.findIndex((p) => p.id === id);
   const to = from + delta;
   if (from < 0 || to < 0 || to >= sidebarPanels.length) return;
   const next = [...sidebarPanels];
   [next[from], next[to]] = [next[to], next[from]];
   sidebarPanels = next;
   persistSidebarOrder();
 }
 onMount(() => {
   try {
     const raw = localStorage.getItem(SIDEBAR_ORDER_KEY);
     const saved = raw ? (JSON.parse(raw) as unknown) : null;
     // Accept only an exact permutation of the known ids; anything else falls back to the default order.
     if (
       Array.isArray(saved) &&
       saved.length === SIDEBAR_DEFAULT_ORDER.length &&
       SIDEBAR_DEFAULT_ORDER.every((id) => saved.includes(id))
     ) {
       sidebarPanels = (saved as SidebarPanelId[]).map((id) => ({ id }));
     }
   } catch {
     // corrupt storage: keep the default order
   }
 });

 // Case Intelligence Hub state
 let ragResults = $state<any[]>([]);
 let ragLoading = $state(false);
 let ragQuery = $state('');
 let evidenceContext = $state<any[]>([]);
 let knowledgeResults = $state<any[]>([]);

 async function runRAGSearch(query: string) {
   if (!query.trim()) return;
   ragLoading = true;
   try {
     const res = await fetch('/api/rag/search', {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({ query, caseId, top_k: 5 }),
       signal: AbortSignal.timeout(30_000)
     });
     if (res.ok) {
       const data = await res.json();
       ragResults = data.results ?? data.chunks ?? [];
     }
   } catch (e) { console.error('RAG search error:', e); }
   finally { ragLoading = false; }
 }

 async function loadEvidenceContext() {
   try {
     const res = await fetch('/api/evidence/search', {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({ query: caseData?.title ?? '', caseId, limit: 5 }),
       signal: AbortSignal.timeout(30_000)
     });
     if (res.ok) {
       const data = await res.json();
       evidenceContext = data.results ?? data.bundles ?? [];
     }
   } catch (e) { console.error('Evidence context error:', e); }
 }

 async function searchKnowledge(query: string) {
   try {
     const res = await fetch('/api/knowledge/search', {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({ query, topK: 5 }),
       signal: AbortSignal.timeout(30_000)
     });
     if (res.ok) {
       const data = await res.json();
       knowledgeResults = data.results ?? [];
     }
   } catch (e) { console.error('Knowledge search error:', e); }
 }

 // Citation & Statute state
 interface CitationLink {
   id: string;
   linkType: string;
   notes: string | null;
   createdAt: string;
   citationId: string | null;
   citationText: string | null;
   sourceUrl: string | null;
 }
 interface StatuteLink {
   id: string;
   linkType: string;
   notes: string | null;
   createdAt: string;
   statuteId: string | null;
   statuteTitle: string | null;
   statuteSection: string | null;
   statuteJurisdiction: string | null;
 }
 let citations = $state<CitationLink[]>([]);
 let statutes = $state<StatuteLink[]>([]);
 let isLoadingCitations = $state(false);
 let isLoadingStatutes = $state(false);
 let showCitationModal = $state(false);
 type CaseTabId = 'evidence' | 'organize' | 'citations' | 'theory' | 'cross-exam' | 'prediction' | 'timeline' | 'statutes' | 'contract' | 'document' | 'canvas' | 'summary' | 'collaboration';
 let activeTab = $state<CaseTabId>('evidence');
 const isEditQueryParam = $derived(page.url.searchParams.get('edit') === 'true');
 const caseTabs = $derived<{ id: CaseTabId; label: string; icon: string; count?: number }[]>([
   { id: 'evidence', label: 'Evidence', icon: 'yorha-evidence', count: evidence.length },
   { id: 'organize', label: 'Organize', icon: 'yorha-network' },
   { id: 'citations', label: 'Citations & Laws', icon: 'yorha-citation', count: citations.length + statutes.length },
   { id: 'theory', label: 'Case Theory', icon: 'yorha-precedent' },
   { id: 'cross-exam', label: 'Cross-Exam', icon: 'yorha-warning' },
   { id: 'prediction', label: 'Prediction', icon: 'yorha-integrity' },
   { id: 'timeline', label: 'Timeline', icon: 'yorha-timeline' },
   { id: 'statutes', label: 'Statutes', icon: 'yorha-law-book', count: statutes.length },
   { id: 'contract', label: 'Contract', icon: 'yorha-regulation' },
   { id: 'document', label: 'Document', icon: 'yorha-law-book' },
   { id: 'canvas', label: 'Canvas', icon: 'yorha-network' },
   { id: 'summary', label: 'Summary', icon: 'yorha-glossary' },
   { id: 'collaboration', label: 'Collaborate', icon: 'yorha-subject' },
 ]);
 let caseSummary = $state<CaseSummary>({
   id: 'summary-1',
   caseId: '',
   text: '',
   citations: [],
   holding: '',
   version: 1,
   createdAt: new Date().toISOString(),
   createdBy: 'system',
   isCurrent: true
 });
 let similarCases = $state<SimilarCase[]>([]);
 let isLoadingSimilar = $state(false);
 let selectedStatute = $state<any>(null);
 let showStatuteModal = $state(false);

function normalizeCaseResponse(payload: unknown): Case | null {
 if (!payload || typeof payload !== 'object') return null;

 const response = payload as Record<string, unknown>;
 const nestedCase = response.data;

 if (nestedCase && typeof nestedCase === 'object' && !Array.isArray(nestedCase)) {
  return nestedCase as Case;
 }

 if ('id' in response && typeof response.id === 'string') {
  return response as unknown as Case;
 }

 return null;
}

function normalizeInferenceConfidence(value: unknown): number | null {
 const confidence = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : null;
 return confidence !== null && Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? confidence : null;
}

function normalizeEvidenceResponse(payload: unknown): Evidence[] {
 const list = Array.isArray(payload)
  ? payload
  : payload && typeof payload === 'object'
   ? ((payload as Record<string, unknown>).evidence ?? (payload as Record<string, unknown>).data)
   : null;

 if (!Array.isArray(list)) return [];

 return list.flatMap((item): Evidence[] => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
  const row = item as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id) return [];

  const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
   ? row.metadata as Record<string, unknown>
   : {};
  const fileSize = row.fileSize ?? row.file_size ?? row.sizeBytes ?? metadata.fileSize;
  const documentType = [row.documentType, row.evidenceType, row.type, row.fileType, row.mimeType]
   .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const status = row.status === 'approved' || row.status === 'rejected' ? row.status : 'pending';

  return [{
   ...row,
   id: row.id,
   fileName: [row.fileName, row.filename, row.title]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0) ?? 'Untitled evidence',
   documentType: documentType ?? 'Unknown type',
   inferenceConfidence: normalizeInferenceConfidence(row.inferenceConfidence ?? row.inference_confidence),
   status,
   createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
   metadata: { ...metadata, fileSize: metadata.fileSize ?? fileSize ?? null },
  } as Evidence];
 });
}

function formatInferenceConfidence(value: number | null): string {
 return value === null ? 'Not scored' : `${Math.round(value * 100)}% conf`;
}

 function resolveCaseId() {
  const fromParams = page.params.id;
  if (fromParams) return fromParams;

  const segments = page.url.pathname.split('/').filter(Boolean);
  if (segments[0] === 'cases' && segments[1]) return segments[1];

  return '';
 }

 let caseId = $derived(resolveCaseId());
 const selectedPdfSrc = $derived(
   isSelectedPdf && selectedEvidence
     ? `/api/evidence/${encodeURIComponent(selectedEvidence.id)}/download?caseId=${encodeURIComponent(caseId)}&inline=1`
     : ''
 );
 const showPdfWorkstation = $derived(activeTab === 'evidence' && isSelectedPdf && Boolean(selectedPdfSrc));
 let initializedCaseId = $state('');

 let theoryQuickActions = $derived<QuickAction[]>([
   {
     id: 'timeline-analysis',
     icon: 'yorha-timeline',
     label: 'Timeline Analysis',
     description: 'Jump to the live case timeline tab.',
     variant: 'primary',
     onClick: () => {
       activeTab = 'timeline';
     }
   },
   {
     id: 'evidence-summary',
     icon: 'yorha-evidence',
     label: 'Evidence Summary',
     description: 'Open the current summary editor for this case.',
     variant: 'success',
     onClick: () => {
       activeTab = 'summary';
     }
   },
   {
     id: 'suspect-connections',
     icon: 'yorha-network',
     label: 'Suspect Connections',
     description: 'Open the evidence board for relationship mapping.',
     variant: 'default',
     onClick: () => {
       goto(`/cases/${caseId}/board`);
     }
   },
   {
     id: 'draft-document',
     icon: 'yorha-law-book',
     label: 'Draft Document',
     description: 'Open the legal document drafting tab.',
     variant: 'warning',
     onClick: () => {
       activeTab = 'document';
     }
   }
 ]);

 const isValidUUID = $derived(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(caseId));

 $effect(() => {
  if (!caseId || !isValidUUID || initializedCaseId === caseId) return;

  initializedCaseId = caseId;
  void (async () => {
    if (!data || !('caseData' in data)) {
      isLoading = true;
    }
    await loadCase();
    await Promise.all([loadEvidence(), loadCitations(), loadStatutes(), loadSimilarCases()]);
  })();
 });

 $effect(() => {
    if (activeTab === 'canvas' && !hasLoadedCanvas && isValidUUID) {
      void loadCanvasState();
    }
 });

  onMount(() => {
    const handleEvidenceUpdated = async () => {
      await cache.delete(`evidence-list-${caseId}`);
      await loadEvidence();
    };
    window.addEventListener('evidence-updated', handleEvidenceUpdated);
    return () => {
      window.removeEventListener('evidence-updated', handleEvidenceUpdated);
    };
  });

 const loadCase = async () => {
 try {
 const cacheKey = `case-${caseId}`;

 // Try cache first
 const cached = await cache.get<Case>(cacheKey);
 if (cached) {
 caseData = cached;
 caseDescription = cached.description ?? '';
 return;
 }

 // Cache miss - fetch from API
 const response = await fetch(`/api/cases/${caseId}`, { signal: AbortSignal.timeout(30_000) });
 if (!response.ok) {
 if (response.status === 401) {
 await goto('/login');
 return;
 }
 if (response.status === 404) {
 isLoading = false;
 if (!caseData) {
   error = 'Uncommitted Staging Dossier — Record not yet committed to PostgreSQL 18 ledger; local inspection & synthesis ready.';
 }
 return;
 }
 throw new Error('Failed to load case');
 }

 const payload = await response.json();
 const normalizedCase = normalizeCaseResponse(payload);
 if (!normalizedCase) {
 throw new Error('Failed to load case');
 }

 caseData = normalizedCase;
 caseDescription = normalizedCase.description ?? '';
 error = '';

 // Cache with 5 minute TTL
 await cache.set(cacheKey, normalizedCase, CacheStrategies.TWO_LAYER);
 } catch (err) {
 if (!caseData) {
   error = err instanceof Error ? err.message : 'Failed to load case';
 }
 }
 };

 function startTitleEdit() {
   const current = caseData?.title ?? '';
   draftCaseTitle = isPlaceholderMash(current) ? '' : current;
   isEditingTitle = true;
 }

 async function saveCaseTitle() {
   const nextTitle = draftCaseTitle.trim();
   if (!nextTitle || !caseId) {
     isEditingTitle = false;
     return;
   }
   isSavingTitle = true;
   try {
     const res = await fetch(`/api/cases/${caseId}`, {
       method: 'PATCH',
       headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({ title: nextTitle }),
       signal: AbortSignal.timeout(15_000)
     });
     if (res.ok) {
       const payload = await res.json();
       const updated = normalizeCaseResponse(payload) ?? {
         ...(caseData ?? { id: caseId, createdAt: new Date().toISOString() }),
         title: nextTitle
       };
       caseData = updated;
       await cache.set(`case-${caseId}`, updated, CacheStrategies.TWO_LAYER);
       error = '';
     } else if (caseData) {
       caseData = { ...caseData, title: nextTitle };
     }
     isEditingTitle = false;
   } catch {
     if (caseData) caseData = { ...caseData, title: nextTitle };
     isEditingTitle = false;
   } finally {
     isSavingTitle = false;
   }
 }

 const loadSimilarCases = async () => {
   isLoadingSimilar = true;
   try {
     const response = await fetch(`/api/cases/${caseId}/similar`, { signal: AbortSignal.timeout(30_000) });
     if (!response.ok) return;
     const data = await response.json();
     similarCases = (data.cases ?? data ?? []).map((c: any) => ({
       id: c.id,
       title: c.title ?? 'Untitled',
       charges: c.charges ?? [],
       outcome: c.outcome ?? '',
       relevanceScore: c.relevanceScore ?? c.similarity ?? 0,
     }));
   } catch {
     // Degrade gracefully — similar cases are optional
   } finally {
     isLoadingSimilar = false;
   }
 };

 const loadEvidence = async () => {
 try {
 const cacheKey = `evidence-list-${caseId}`;

 // Try cache first
 const cached = await cache.get<Evidence[]>(cacheKey);
 if (cached) {
 evidence = normalizeEvidenceResponse(cached);
 isLoading = false;
 return;
 }

 // Cache miss - fetch from API
 const response = await fetch(`/api/cases/${caseId}/evidence`, { signal: AbortSignal.timeout(30_000) });
 if (response.status === 404) {
 evidence = [];
 return;
 }
 if (!response.ok) throw new Error('Failed to load evidence');

 const payload = await response.json();
 const normalizedEvidence = normalizeEvidenceResponse(payload);
 evidence = normalizedEvidence;

 // Cache with 10 minute TTL (evidence changes less frequently)
 await cache.set(cacheKey, normalizedEvidence, {
 memory: true,
 persistent: true,
 ttl: 600000 // 10 minutes
 });
 } catch (err) {
 error = err instanceof Error ? err.message : 'Failed to load evidence';
 } finally {
 isLoading = false;
 }
 };

 const loadCanvasState = async () => {
    isLoadingCanvas = true;
    canvasError = '';

    try {
      const response = await fetch(`/api/cases/${caseId}/canvas`, { signal: AbortSignal.timeout(30_000) });
      const data = await response.json().catch(() => null);

      if (!response.ok) {
        canvasState = null;
        canvasError = data?.error ?? 'Failed to load canvas';
        return;
      }

      canvasState = data;
    } catch (err) {
      canvasState = null;
      canvasError = err instanceof Error ? err.message : 'Failed to load canvas';
    } finally {
      hasLoadedCanvas = true;
      isLoadingCanvas = false;
    }
 };

 const saveCanvasState = async (state: BoardSnapshotSchema) => {
    canvasError = '';

    const response = await fetch(`/api/cases/${caseId}/canvas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
      signal: AbortSignal.timeout(30_000)
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      canvasError = data?.error ?? 'Failed to save canvas';
      throw new Error(canvasError);
    }

    canvasState = state;
    hasLoadedCanvas = true;
 };

 const loadCitations = async () => {
   isLoadingCitations = true;
   try {
     const response = await fetch(`/api/cases/${caseId}/citations`, { signal: AbortSignal.timeout(30_000) });
     if (!response.ok) throw new Error('Failed to load citations');
     const data = await response.json();
     citations = data.data ?? [];
   } catch (err) {
     console.error('Failed to load citations:', err);
   } finally {
     isLoadingCitations = false;
   }
 };

 const loadStatutes = async () => {
   isLoadingStatutes = true;
   try {
     const response = await fetch(`/api/cases/${caseId}/laws`, { signal: AbortSignal.timeout(30_000) });
     if (!response.ok) throw new Error('Failed to load statutes');
     const data = await response.json();
     statutes = data.data ?? [];
   } catch (err) {
     console.error('Failed to load statutes:', err);
   } finally {
     isLoadingStatutes = false;
   }
 };

 const handleCitationSaved = async () => {
   await loadCitations();
 };

  let isDragOver = $state(false);

  const uploadFileArtifact = async (file: File) => {
    isUploading = true;
    error = '';

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('case_id', caseId);
      formData.append('enableAiAnalysis', 'true');
      formData.append('enableOcr', 'true');
      formData.append('enableEmbeddings', 'true');
      formData.append('enableSummarization', 'true');

      const response = await fetch('/api/evidence/upload', {
        method: 'POST',
        headers: { 'Idempotency-Key': uploadKeys.keyFor(caseId, file) },
        body: formData,
        signal: AbortSignal.timeout(120_000)
      });

      if (!response.ok) {
        const data = await response.json();
        uploadKeys.settle(caseId, file, false, data.error);
        throw new Error(uploadRetryMessage(data.error) ?? data.error ?? 'Upload failed');
      }
      uploadKeys.settle(caseId, file, true);

      await cache.delete(`evidence-list-${caseId}`);
      await cache.delete(`evidence-${caseId}`);
      await loadEvidence();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Upload failed';
    } finally {
      isUploading = false;
    }
  };

  const handleFileUpload = async (event: Event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await uploadFileArtifact(file);
    input.value = '';
  };

  const handleDropzoneDrop = async (event: DragEvent) => {
    event.preventDefault();
    isDragOver = false;
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    for (let i = 0; i < files.length; i++) {
      await uploadFileArtifact(files[i]);
    }
  };

  const handleDropzoneDragOver = (event: DragEvent) => {
    event.preventDefault();
    isDragOver = true;
  };

  const handleDropzoneDragLeave = () => {
    isDragOver = false;
  };

 const handleGenerateSummary = async () => {
 if (!selectedEvidence) return;

 isGeneratingSummary = true;
 error = '';

 try {
 const response = await fetch(`/api/evidence/${selectedEvidence.id}/suggest-summary`, {
 method: 'POST',
 signal: AbortSignal.timeout(120_000)
 });

 if (!response.ok) throw new Error('Failed to generate summary');

 suggestedSummary = await response.json();
 } catch (err) {
 error = err instanceof Error ? err.message : 'Summary generation failed';
 } finally {
 isGeneratingSummary = false;
 }
 };

 const handleApproveSummary = async (data: any) => {
 if (!suggestedSummary) return;

 try {
 const response = await fetch(`/api/evidence/summary/${suggestedSummary.summaryId}/approve`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify(data),
 signal: AbortSignal.timeout(30_000)
 });

 if (!response.ok) throw new Error('Failed to approve summary');

 // Reload evidence
 await loadEvidence();
 selectedEvidence = null;
 suggestedSummary = null;
 } catch (err) {
 error = err instanceof Error ? err.message : 'Approval failed';
 }
 };

 const handleRejectEvidence = async () => {
 if (!selectedEvidence) return;

 try {
 const response = await fetch(`/api/evidence/${selectedEvidence.id}/approve`, {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({action: 'reject', rejectionReason: 'Rejected by prosecutor' }),
 signal: AbortSignal.timeout(30_000)
 });

 if (!response.ok) throw new Error('Failed to reject evidence');

 await loadEvidence();
 selectedEvidence = null;
 suggestedSummary = null;
 } catch (err) {
 error = err instanceof Error ? err.message : 'Rejection failed';
 }
 };

 const getPendingCount = () => (Array.isArray(evidence) ? evidence.filter((e) => e.status === 'pending').length : 0);
 const getApprovedCount = () => (Array.isArray(evidence) ? evidence.filter((e) => e.status === 'approved').length : 0);

 const handleExportPacket = async () => {
 isExportingPacket = true;
 exportPacketError = '';

 try {
 const response = await fetch(`/api/cases/${caseId}/export/pdf`, {
 method: 'POST',
 signal: AbortSignal.timeout(120_000)
 });

 if (!response.ok) {
 throw new Error('Failed to generate PDF');
 }

 const blob = await response.blob();
 const url = URL.createObjectURL(blob);
 const a = document.createElement('a');
 a.href = url;
 a.download = `case_${caseId}_packet_${Date.now()}.html`;
 document.body.appendChild(a);
 a.click();
 document.body.removeChild(a);
 URL.revokeObjectURL(url);
 } catch (err) {
 exportPacketError = err instanceof Error ? err.message : 'Export failed';
 } finally {
 isExportingPacket = false;
 }
 };
</script>

<div class="dossier-workspace min-h-screen">
  <!-- YoRHa Celestial Command Bar + Crystarium Telemetry Ribbon -->
  <header class="hud-command-bar">
    <div class="hud-command-gold-rule" aria-hidden="true"></div>
    <!-- Subtle Crystarium Astrolabe + Celestial Starlight Watermark -->
    <svg class="hud-astrolabe-watermark" viewBox="0 0 260 260" fill="none" aria-hidden="true">
      <circle cx="170" cy="90" r="108" stroke="currentColor" stroke-width="0.75" stroke-dasharray="3 4" />
      <circle cx="170" cy="90" r="82" stroke="currentColor" stroke-width="1" />
      <circle cx="170" cy="90" r="52" stroke="currentColor" stroke-width="0.75" opacity="0.7" />
      <line x1="48" y1="90" x2="292" y2="90" stroke="currentColor" stroke-width="0.6" opacity="0.55" />
      <line x1="170" y1="-32" x2="170" y2="212" stroke="currentColor" stroke-width="0.6" opacity="0.55" />
      <path d="M170 68 L175 85 L192 90 L175 95 L170 112 L165 95 L148 90 L165 85 Z" fill="currentColor" opacity="0.45" />
      <circle cx="88" cy="90" r="3" fill="currentColor" />
      <circle cx="252" cy="90" r="3" fill="currentColor" />
      <circle cx="170" cy="8" r="3" fill="currentColor" />
      <circle cx="170" cy="172" r="3" fill="currentColor" />
    </svg>

    <div class="max-w-7xl mx-auto px-5 pt-3.5 pb-3 relative z-10">
      <!-- Top Row: Breadcrumb + Metadata + Skinnier Celestial Action Toolbar -->
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex items-center gap-2.5 min-w-0">
          <a href="/cases" class="hud-back-link">
            <span aria-hidden="true">←</span>
            <span>All Cases</span>
          </a>
          <span class="text-white/15 font-mono text-xs" aria-hidden="true">/</span>
          <span class="hud-meta-pill">
            {caseData?.caseNumber ? caseData.caseNumber : `Docket #${caseId ? caseId.slice(0, 8).toUpperCase() : 'PENDING'}`}
          </span>
          {#if isEditQueryParam || showDescriptionEditor}
            <span class="hud-meta-pill hud-meta-pill-gold">
              ✦ Brief Editable
            </span>
          {/if}
        </div>

        <!-- Unified Compact Celestial Toolbar (28px skinnier controls + Bits UI Tooltips) -->
        <div class="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Case actions">
          <Tooltip.Root delayDuration={180}>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  onclick={() => (showDescriptionEditor = !showDescriptionEditor)}
                  class={[
                    'hud-toolbar-btn',
                    (showDescriptionEditor || isEditQueryParam) && 'hud-toolbar-btn-active'
                  ]}
                >
                  <Icon name="yorha-law-book" size={13} class="shrink-0" />
                  <span>{showDescriptionEditor ? 'Close Brief' : 'Edit Brief'}</span>
                </button>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={6} class="hud-tooltip-pop">
                Toggle case brief &amp; AI editor
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

          <Tooltip.Root delayDuration={180}>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  onclick={() => (showCourtroomBrief = true)}
                  class="hud-toolbar-btn"
                >
                  <Icon name="yorha-integrity" size={13} class="shrink-0" />
                  <span>Court Brief</span>
                </button>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={6} class="hud-tooltip-pop">
                Preview Fed. R. Evid. 902(11) self-authenticating brief with CCTV spatial stills
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

          <Tooltip.Root delayDuration={180}>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  onclick={() => (showNotesPanel = !showNotesPanel)}
                  class={['hud-toolbar-btn', showNotesPanel && 'hud-toolbar-btn-active']}
                >
                  <Icon name="yorha-glossary" size={13} class="shrink-0" />
                  <span>{showNotesPanel ? 'Hide Notes' : 'Case Notes'}</span>
                </button>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={6} class="hud-tooltip-pop">
                Open [CASE_NOTES::TERMINAL] scratchpad
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

          <Tooltip.Root delayDuration={180}>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  onclick={() => (showYoRHaDetails = true)}
                  class="hud-toolbar-btn"
                >
                  <Icon name="yorha-network" size={13} class="shrink-0" />
                  <span>Intel Hub</span>
                </button>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={6} class="hud-tooltip-pop">
                RAG + KAG + Knowledge Base Intelligence Hub
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

          <Tooltip.Root delayDuration={180}>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  onclick={() => (showChatModal = true)}
                  class="hud-toolbar-btn"
                >
                  <Icon name="yorha-ai-assistant" size={13} class="shrink-0" />
                  <span>AI Counsel</span>
                </button>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={6} class="hud-tooltip-pop">
                Open contextual AI chat with case context
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

          <Tooltip.Root delayDuration={180}>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  onclick={() => (showDocumentWriter = true)}
                  class="hud-toolbar-btn"
                >
                  <Icon name="yorha-precedent" size={13} class="shrink-0" />
                  <span>Write Doc</span>
                </button>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={6} class="hud-tooltip-pop">
                Draft formal motion, pleading, or legal brief
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>

          <Tooltip.Root delayDuration={180}>
            <Tooltip.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  onclick={handleExportPacket}
                  disabled={isExportingPacket}
                  class="hud-toolbar-btn hud-toolbar-btn-gold"
                >
                  <Icon name="yorha-regulation" size={13} class="shrink-0" />
                  <span>{isExportingPacket ? 'Exporting…' : 'Export Packet'}</span>
                </button>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content side="bottom" sideOffset={6} class="hud-tooltip-pop">
                Compile &amp; export court dossier packet
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </div>
      </div>

      <!-- Title Row (Editorial Georgia Serif + 1-Click Inline Rename) -->
      <div class="mt-2.5 flex items-baseline justify-between gap-4">
        <div class="min-w-0 flex-1">
          {#if isEditingTitle}
            <form
              class="flex flex-wrap items-center gap-2"
              onsubmit={(e) => {
                e.preventDefault();
                void saveCaseTitle();
              }}
            >
              <span class="hud-title-star" aria-hidden="true">✦</span>
              <input
                type="text"
                bind:value={draftCaseTitle}
                placeholder="Enter formal case caption (e.g., Commonwealth v. Sterling)…"
                onkeydown={(e) => {
                  if (e.key === 'Escape') isEditingTitle = false;
                }}
                data-testid="case-title-input"
                class="hud-title-input"
              />
              <button
                type="submit"
                disabled={isSavingTitle}
                class="hud-toolbar-btn hud-toolbar-btn-gold"
                data-testid="case-title-save-btn"
              >
                {isSavingTitle ? 'Saving…' : 'Save Title'}
              </button>
              <button
                type="button"
                onclick={() => (isEditingTitle = false)}
                class="hud-toolbar-btn"
              >
                Cancel
              </button>
            </form>
          {:else}
            <div class="flex flex-wrap items-center gap-3">
              <h1
                class="hud-case-title truncate"
                data-testid="hud-case-title"
                title={caseData?.title && isPlaceholderMash(caseData.title) ? `Draft record key: ${caseData.title}` : undefined}
              >
                {#if isLoading && !caseData}
                  Loading Case Dossier…
                {:else if caseData?.title && !isPlaceholderMash(caseData.title)}
                  {caseData.title}
                {:else}
                  Untitled Case Dossier — Docket #{caseId ? caseId.slice(0, 8).toUpperCase() : 'PENDING'}
                {/if}
              </h1>
              <button
                type="button"
                data-unstyled
                onclick={startTitleEdit}
                class="hud-rename-pill"
                title="Rename formal case caption"
                data-testid="case-title-rename-btn"
              >
                <span>✎ Rename Caption</span>
              </button>
            </div>
          {/if}
          <div class="hud-nier-rule" aria-hidden="true">
            <span class="hud-nier-dot"></span>
            <span class="hud-nier-line"></span>
            <span class="hud-nier-diamond">❖</span>
            <span class="hud-nier-line hud-nier-line-short"></span>
          </div>
        </div>
        {#if caseData?.status || caseData?.jurisdiction}
          <div class="hidden sm:flex items-center gap-2 shrink-0">
            {#if caseData?.jurisdiction}
              <span class="hud-jewel-badge hud-badge-slate">{caseData.jurisdiction}</span>
            {/if}
            {#if caseData?.status}
              <span class="hud-jewel-badge hud-badge-sage">{caseData.status.replace(/_/g, ' ')}</span>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Collapsible Compact Editorial Parchment Brief Drawer -->
      {#if showDescriptionEditor}
        <div class="dossier-card mt-3.5">
          <div class="dossier-arcana-inner" aria-hidden="true"></div>
          <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
          <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
          <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
          <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
          <div class="dossier-card-header">
            <div class="flex items-center gap-2">
              <span class="dossier-emblem" aria-hidden="true">
                <Icon name="yorha-law-book" size={13} />
              </span>
              <span class="dossier-card-title">Case Brief &amp; Statement of Facts</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" onclick={() => (showCourtroomBrief = true)} class="dossier-mini-pill hover:border-[#D4AF37] hover:text-[#2A241E]">⚖ Evidentiary Brief Preview</button>
              <button type="button" onclick={() => (editorMode = 'tiptap')} class={['dossier-mini-pill', editorMode === 'tiptap' && 'dossier-mini-pill-active']}>✎ TipTap Editor</button>
              <button type="button" onclick={() => (editorMode = 'ai-tiptap')} class={['dossier-mini-pill', editorMode === 'ai-tiptap' && 'dossier-mini-pill-active']}>✦ AI Legal Assistant</button>
            </div>
          </div>
          <div class="dossier-card-body">
            {#if editorMode === 'wysiwyg'}
              <WysiwygEditor
                content={caseDescription}
                height="220px"
                enableAI={true}
                enableCitation={true}
                onchange={(detail) => { caseDescription = detail.content; }}
              />
            {:else if editorMode === 'ai-tiptap'}
              <TiptapWithAIAssistant
                initialContent={caseDescription}
                placeholder="Write case description with AI assistance..."
                onUpdate={(html) => { caseDescription = html; }}
              />
            {:else if editorMode === 'nier'}
              <div style="height: 220px;">
                <NierRichTextEditor bind:value={caseDescription} placeholder="Case description..." caseId={caseId} />
              </div>
            {:else if editorMode === 'inline'}
              <EnhancedInlineEditor
                bind:value={caseDescription}
                placeholder="Type case description — AI suggestions appear as you type..."
                aiModel="ornith-1.5-9b"
                enableAutoComplete={true}
                enableGrammarCheck={true}
                enableSemanticSuggestions={true}
              />
            {:else}
              <TipTapEditor
                content={caseDescription}
                placeholder="Write case description..."
                onChange={(html) => { caseDescription = html; }}
              />
            {/if}

            <HeadlessTypingListener
              bind:text={caseDescription}
              enableContextualPrompts={true}
              enableAnalytics={true}
              oncontextualPrompt={(e) => { typingPrompts = e.detail.prompts; }}
              onstateChange={(e) => {
                if (e.detail.state === 'waiting_user' && caseDescription.length > 30) {
                  showIdleRecommendations = true;
                  idleRecommendationQuery = caseDescription.slice(0, 200);
                } else if (e.detail.state === 'typing') {
                  showIdleRecommendations = false;
                }
              }}
            />
            {#if typingPrompts.length > 0}
              <div class="mt-2.5 flex flex-wrap gap-1.5">
                {#each typingPrompts as prompt}
                  <button
                    type="button"
                    class="dossier-mini-pill"
                    onclick={() => { chatInitialMessage = prompt; typingPrompts = []; showChatModal = true; }}
                  >
                    {prompt}
                  </button>
                {/each}
              </div>
            {/if}
            {#if showIdleRecommendations && idleRecommendationQuery}
              <div class="mt-3">
                <RecommendationWidget query={idleRecommendationQuery} caseId={caseId} limit={3} compact={true} />
              </div>
            {/if}
          </div>
        </div>
      {/if}
    </div>

    <!-- Crystarium Bottom Architectural Telemetry Strip -->
    <div class="hud-crystarium-ribbon">
      <div class="max-w-7xl mx-auto px-5 h-full flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
        <div class="flex items-center gap-5 overflow-x-auto">
          <span class="hud-ribbon-item">
            <span class="hud-ribbon-key">STAGE</span>
            <span class="hud-ribbon-val text-[#E5C77B]">{caseData?.status?.toUpperCase() ?? (isEditQueryParam ? 'BRIEFING' : 'DISCOVERY')}</span>
          </span>
          <span class="hud-ribbon-sep" aria-hidden="true">◆</span>
          <span class="hud-ribbon-item">
            <span class="hud-ribbon-key">EXHIBITS</span>
            <span class="hud-ribbon-val">{evidence.length} LOGGED</span>
          </span>
          <span class="hud-ribbon-sep" aria-hidden="true">◆</span>
          <span class="hud-ribbon-item">
            <span class="hud-ribbon-key">AUTHORITIES</span>
            <span class="hud-ribbon-val">{citations.length + statutes.length} LINKED</span>
          </span>
        </div>
        <div class="hidden md:flex items-center gap-2">
          <span class="hud-ribbon-key">VECTOR FABRIC</span>
          <span class="hud-ribbon-val text-[#A7F3D0]">PG18 · 768-D COSINE</span>
        </div>
      </div>
    </div>
  </header>

 <!-- Notes Modal (NES-styled) -->
 {#if showNotesPanel}
 <div class="legal-notes-backdrop" onclick={(e) => { if (e.target === e.currentTarget) showNotesPanel = false; }} onkeydown={(e) => e.key === 'Escape' && (showNotesPanel = false)} role="presentation" tabindex="-1">
   <div class="legal-notes-frame" role="dialog" aria-modal="true" aria-label="Case Notes" tabindex="-1">
     <div class="legal-notes-titlebar">
       <span class="legal-notes-label">[CASE_NOTES::TERMINAL]</span>
       <span class="legal-notes-id">{caseId.slice(0, 8)}</span>
       <button type="button" class="legal-icon-action-danger" onclick={() => (showNotesPanel = false)} aria-label="Close notes" title="Close notes">
         <Icon name="x" size={15} class="transition-transform group-hover:rotate-90" />
       </button>
     </div>
     <div class="legal-notes-content">
       <CaseNotesEditor {caseId} onClose={() => showNotesPanel = false} />
     </div>
   </div>
 </div>
 {/if}

 <!-- Export Error Message -->
 {#if exportPacketError}
 <div class="fixed top-4 right-4 bg-[#FAECEB] border border-solid border-[#67140F] text-[#67140F] px-4 py-3 rounded-[2px] text-xs font-mono font-semibold z-50">
 <p class="m-0">{exportPacketError}</p>
 </div>
 {/if}

 <!-- AI Chat Modal (YoRHa Crystal Dialog with Bits UI v2) -->
 <YoRHaModal
   bind:open={showChatModal}
   title="🧠 AI CONTEXTUAL CHAT"
   subtitle="Ornith 1.5 9B · Legal Lens Active"
   size="lg"
   onClose={() => { showChatModal = false; chatInitialMessage = ''; }}
 >
   <ContextualChatModal {caseId} onClose={() => { showChatModal = false; chatInitialMessage = ''; }} initialMessage={chatInitialMessage} />
 </YoRHaModal>

 <!-- Citation Save Modal -->
 <CitationSaveModal
   isOpen={showCitationModal}
   {caseId}
   onsaved={handleCitationSaved}
 />

  <!-- Main Dossier Workspace -->
  <main class={[showPdfWorkstation ? 'max-w-[1520px]' : 'max-w-7xl', 'mx-auto px-5 pt-3 pb-8']}>
    {#if error && error.trim().length > 0 && !error.includes('Uncommitted')}
      <div class="dossier-archival-notice mb-4">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="dossier-notice-seal" aria-hidden="true">
            <Icon name="yorha-warning" size={13} />
          </span>
          <p class="text-[11.5px] font-mono tracking-wide text-[#67140F] truncate">{error}</p>
        </div>
        <span class="hidden sm:inline-block text-[10px] font-mono uppercase tracking-[0.16em] text-[#7F7565] shrink-0">ARCHIVAL SEAL</span>
      </div>
    {/if}

    <!-- Full-Width Compact 13-Tab Celestial Arcana Dossier Strip -->
    <div class="dossier-tab-shell mb-5">
      <div class="dossier-arcana-inner" aria-hidden="true"></div>
      <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
      <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
      <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
      <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
      <div class="dossier-tab-scroll" role="tablist" aria-label="Case sections">
        {#each caseTabs as tab (tab.id)}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onclick={() => (activeTab = tab.id)}
            class={[
              'dossier-tab-btn',
              activeTab === tab.id ? 'dossier-tab-btn-active' : 'dossier-tab-btn-idle'
            ]}
          >
            <Icon name={tab.icon} size={13} class="shrink-0 opacity-90" />
            <span>{tab.label}</span>
            {#if tab.count !== undefined}
              <span class="dossier-tab-count">[{tab.count}]</span>
            {/if}
          </button>
        {/each}
      </div>
    </div>

    {#snippet evidencePanels()}
          <!-- Flat Cream Dossier Card: Evidence Ingestion -->
          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
            <div class="dossier-sheen" aria-hidden="true"></div>

            <div class="dossier-card-header">
              <div class="flex items-center gap-2.5 flex-wrap min-w-0">
                <div class="dossier-plaque">
                  <Icon name="yorha-evidence" size={13} class="text-[#FFE59A]" />
                  <h2 class="dossier-card-title">Evidence Ingestion</h2>
                </div>
                {#if !showPdfWorkstation}
                  <span class="dossier-card-sub">PG18 OUTBOX · SHA-256 · 768-D SEMANTIC</span>
                {/if}
              </div>
              <EvidenceUploadButton {caseId} onSuccess={async () => { await cache.delete(`evidence-list-${caseId}`); await loadEvidence(); }} />
            </div>

            <div class="dossier-card-body">
              <label
                class={['dossier-dropzone', isDragOver && 'dossier-dropzone-dragover', showPdfWorkstation && 'py-3.5 px-3']}
                ondragover={handleDropzoneDragOver}
                ondragleave={handleDropzoneDragLeave}
                ondrop={handleDropzoneDrop}
              >
                <span class="dz-corner dz-tl" aria-hidden="true"></span>
                <span class="dz-corner dz-tr" aria-hidden="true"></span>
                <span class="dz-corner dz-bl" aria-hidden="true"></span>
                <span class="dz-corner dz-br" aria-hidden="true"></span>

                <div class="dossier-dropzone-medallion" aria-hidden="true">
                  <span class="dossier-medallion-ring"></span>
                  <Icon name="yorha-evidence" size={showPdfWorkstation ? 18 : 22} />
                </div>
                <p class="dossier-dropzone-title">
                  {isDragOver ? 'Release to Ingest Legal Artifact' : showPdfWorkstation ? 'Drop Exhibit or Browse' : 'Drop Legal Artifact Here or Click to Browse'}
                </p>
                <p class="dossier-dropzone-meta">PDF · DOCX · JPG · PNG · MP4 · GLB &bull; MIME Magic-Byte Gate Active</p>
                <input
                  type="file"
                  onchange={handleFileUpload}
                  disabled={isUploading}
                  class="hidden"
                  accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.mp4,.mov,.webm,.avi,.glb,.spz,video/*,image/*"
                />
              </label>

              {#if isUploading}
                <div class="mt-2.5 px-3.5 py-2 bg-[#F4F1EA] border border-[#1A1917] rounded-[2px] text-xs font-medium text-[#141312]">
                  ▸ Ingesting &amp; hashing artifact…
                </div>
              {/if}
            </div>
          </section>

          <!-- Flat Cream Dossier Card: Evidence Ledger -->
          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">❖</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">❖</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">❖</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">❖</div>

            <div class="dossier-card-header">
              <div class="dossier-plaque">
                <Icon name="yorha-integrity" size={13} class="text-[#FFE59A]" />
                <h2 class="dossier-card-title">Evidence Ledger</h2>
              </div>
              <span class="dossier-mono-chip">{evidence.length} EXHIBITS</span>
            </div>

            <div class="dossier-card-body">
              {#if isLoading}
                <p class="text-xs font-mono text-[#483D36] py-3">Querying evidence catalog…</p>
              {:else if evidence.length === 0}
                <div class="dossier-empty-ledger">
                  <span class="dossier-empty-star" aria-hidden="true">✦</span>
                  <p class="text-[11.5px] font-mono uppercase tracking-[0.14em] text-[#483D36]">No exhibits logged in this dossier yet</p>
                  <p class="text-[11px] text-[#6B6150] mt-1">Ingested files automatically register canonical SHA-256 lineage and 768-D semantic vectors.</p>
                </div>
              {:else}
                <div class="space-y-2">
                  {#each evidence as item (item.id)}
                    <button
                      type="button"
                      onclick={() => selectEvidenceItem(item)}
                      class={[
                        'dossier-ledger-row',
                        selectedEvidence?.id === item.id && 'dossier-ledger-row-active'
                      ]}
                    >
                      <div class="flex items-center gap-2.5 min-w-0">
                        <span class="dossier-row-icon" aria-hidden="true">
                          <Icon name="yorha-evidence" size={14} />
                        </span>
                        <div class="min-w-0">
                          <p class="text-[13px] font-semibold text-[#141312] truncate">{item.fileName}</p>
                          <p class="text-[11px] font-mono text-[#483D36] mt-0.5 uppercase tracking-wide">
                            {item.documentType} &bull; {formatInferenceConfidence(item.inferenceConfidence)}
                          </p>
                        </div>
                      </div>
                      <span
                        class={[
                          'dossier-status-pill',
                          item.status === 'pending'
                            ? 'dossier-status-pending'
                            : item.status === 'approved'
                              ? 'dossier-status-approved'
                              : 'dossier-status-rejected'
                        ]}
                      >
                        {item.status}
                      </span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
          </section>
    {/snippet}

    {#snippet synthesisPanel()}
      <StreamingAnalysisPanel {caseId} />
    {/snippet}

    {#snippet inspectorPanel()}
    {#if selectedEvidence}
			<button
				type="button"
				onclick={() => (showEvidenceViewer = true)}
				class="w-full cursor-pointer px-4 py-2 border border-solid border-[#1A1917] text-[#141312] rounded-[2px] bg-[#F4F1EA] hover:bg-[#EBE6DA] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#67140F] text-xs font-mono uppercase tracking-wider font-semibold transition-colors"
			>
				Open original evidence
			</button>
      {#if !suggestedSummary}
        <EvidenceUploadPreview
          evidenceId={selectedEvidence.id}
          fileName={selectedEvidence.fileName}
          documentType={selectedEvidence.documentType}
          confidence={selectedEvidence.inferenceConfidence}
          metadata={selectedEvidence.metadata}
          onGenerateSummary={handleGenerateSummary}
          onReject={handleRejectEvidence}
          isGenerating={isGeneratingSummary}
        />
      {:else}
        <SummaryReviewPanel
          summaryId={suggestedSummary.summaryId}
          holding={suggestedSummary.holding}
          reasoning={suggestedSummary.reasoning}
          citations={suggestedSummary.citations}
          keywords={suggestedSummary.keywords}
          confidence={suggestedSummary.confidence}
          onApprove={handleApproveSummary}
          onReject={handleRejectEvidence}
        />
      {/if}
    {:else}
      <section class="dossier-card">
        <div class="dossier-arcana-inner" aria-hidden="true"></div>
        <div class="dossier-star dossier-star-tl" aria-hidden="true">❖</div>
        <div class="dossier-star dossier-star-tr" aria-hidden="true">❖</div>
        <div class="dossier-star dossier-star-bl" aria-hidden="true">❖</div>
        <div class="dossier-star dossier-star-br" aria-hidden="true">❖</div>
        <div class="dossier-card-header">
          <div class="dossier-plaque">
            <Icon name="yorha-glossary" size={13} class="text-[#FFE59A]" />
            <h3 class="dossier-card-title">Exhibit Inspector</h3>
          </div>
          <span class="dossier-mono-chip">STANDBY</span>
        </div>
        <div class="dossier-card-body pt-2 pb-4 text-center">
          <div class="bento-soft-well">
            <p class="text-[12px] leading-relaxed text-[#483D36]">Select an exhibit from the ledger to inspect metadata, chain-of-custody, and holding summaries.</p>
          </div>
        </div>
      </section>
    {/if}
    {/snippet}

    {#snippet telemetryPanel()}
    <!-- Flat Cream Dossier Case Telemetry Card -->
    <section class="dossier-card">
      <div class="dossier-arcana-inner" aria-hidden="true"></div>
      <div class="dossier-star dossier-star-tl" aria-hidden="true">❖</div>
      <div class="dossier-star dossier-star-tr" aria-hidden="true">❖</div>
      <div class="dossier-star dossier-star-bl" aria-hidden="true">❖</div>
      <div class="dossier-star dossier-star-br" aria-hidden="true">❖</div>

      <div class="dossier-card-header">
        <div class="dossier-plaque">
          <Icon name="yorha-network" size={13} class="text-[#FFE59A]" />
          <h3 class="dossier-card-title">Case Telemetry</h3>
        </div>
        <span class="dossier-mono-chip">PG18 · LIVE</span>
      </div>

      <div class="telemetry-bento-list">
        <div class="telemetry-pill-plate">
          <div class="telemetry-row-head">
            <span class="telemetry-label">
              <span class="telemetry-dot" style="background: #FFE59A; border: 1px solid #8A5A00;"></span>
              Total Exhibits
            </span>
            <span class="telemetry-val">{evidence.length}</span>
          </div>
          <div class="telemetry-track">
            <div class="telemetry-fill telemetry-fill-butter" style={`width: ${Math.min(100, Math.max(16, evidence.length * 16))}%`}></div>
          </div>
        </div>

        <div class="telemetry-pill-plate">
          <div class="telemetry-row-head">
            <span class="telemetry-label">
              <span class="telemetry-dot" style="background: #F6C1C8; border: 1px solid #67140F;"></span>
              Pending Review
            </span>
            <span class="telemetry-val">{getPendingCount()}</span>
          </div>
          <div class="telemetry-track">
            <div class="telemetry-fill telemetry-fill-sakura" style={`width: ${evidence.length ? Math.max(16, (getPendingCount() / evidence.length) * 100) : 18}%`}></div>
          </div>
        </div>

        <div class="telemetry-pill-plate">
          <div class="telemetry-row-head">
            <span class="telemetry-label">
              <span class="telemetry-dot" style="background: #B7E1D1; border: 1px solid #166534;"></span>
              Approved
            </span>
            <span class="telemetry-val">{getApprovedCount()}</span>
          </div>
          <div class="telemetry-track">
            <div class="telemetry-fill telemetry-fill-sage" style={`width: ${evidence.length ? Math.max(16, (getApprovedCount() / evidence.length) * 100) : 20}%`}></div>
          </div>
        </div>

        <div class="telemetry-pill-plate">
          <div class="telemetry-row-head">
            <span class="telemetry-label">
              <span class="telemetry-dot" style="background: #A9D3FF; border: 1px solid #245F9E;"></span>
              Linked Citations
            </span>
            <span class="telemetry-val">{citations.length}</span>
          </div>
          <div class="telemetry-track">
            <div class="telemetry-fill telemetry-fill-sky" style={`width: ${Math.min(100, Math.max(16, citations.length * 18))}%`}></div>
          </div>
        </div>

        <div class="telemetry-pill-plate">
          <div class="telemetry-row-head">
            <span class="telemetry-label">
              <span class="telemetry-dot" style="background: #E4B396; border: 1px solid #483D36;"></span>
              Applicable Statutes
            </span>
            <span class="telemetry-val">{statutes.length}</span>
          </div>
          <div class="telemetry-track">
            <div class="telemetry-fill telemetry-fill-mocha" style={`width: ${Math.min(100, Math.max(16, statutes.length * 18))}%`}></div>
          </div>
        </div>
      </div>
    </section>
    {/snippet}

    {#snippet precedentsPanel()}
    <!-- Similar Cases Precedent Widget -->
    {#if isLoadingSimilar}
      <section class="dossier-card">
        <div class="dossier-arcana-inner" aria-hidden="true"></div>
        <div class="dossier-star dossier-star-tl" aria-hidden="true">❖</div>
        <div class="dossier-star dossier-star-tr" aria-hidden="true">❖</div>
        <div class="dossier-star dossier-star-bl" aria-hidden="true">❖</div>
        <div class="dossier-star dossier-star-br" aria-hidden="true">❖</div>
        <div class="dossier-card-header">
          <div class="dossier-plaque">
            <Icon name="yorha-precedent" size={13} class="text-[#FFE59A]" />
            <h3 class="dossier-card-title">Similar Precedents</h3>
          </div>
          <span class="dossier-mono-chip">ANN · SCAN</span>
        </div>
        <div class="dossier-card-body py-3 text-center">
          <p class="text-xs font-medium text-[#483D36]">Scanning 768-D vector corpus…</p>
        </div>
      </section>
    {:else if similarCases.length > 0}
      <SimilarCasesPanel cases={similarCases} />
    {/if}
    {/snippet}

    {#if showPdfWorkstation && selectedEvidence}
      <!-- Image 4: 3-Column Split PDF Legal Workstation (Ledger 3 / Synthesis+Telemetry 4 / PDF+Margin Tabs 5) -->
      <div class="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start" data-testid="pdf-legal-workstation">
        <div class="xl:col-span-3 space-y-4 min-w-0">
          {@render evidencePanels()}
        </div>

        <div class="xl:col-span-4 space-y-4 min-w-0">
          {@render synthesisPanel()}
          {@render telemetryPanel()}
          {#if isLoadingSimilar || similarCases.length > 0}
            {@render precedentsPanel()}
          {/if}
        </div>

        <aside class="xl:col-span-5 xl:sticky xl:top-4 xl:self-start min-w-0" aria-label="PDF legal workstation pane">
          <section class="dossier-card">
            <div class="dossier-card-header">
              <div class="flex items-center gap-1.5 min-w-0" role="tablist" aria-label="Workstation pane view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={pdfMarginTab === 'pdf'}
                  onclick={() => (pdfMarginTab = 'pdf')}
                  class={['dossier-mini-pill', pdfMarginTab === 'pdf' && 'dossier-mini-pill-active']}
                >
                  PDF
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pdfMarginTab === 'inspector'}
                  onclick={() => (pdfMarginTab = 'inspector')}
                  class={['dossier-mini-pill', pdfMarginTab === 'inspector' && 'dossier-mini-pill-active']}
                >
                  Inspector
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pdfMarginTab === 'notes'}
                  onclick={() => (pdfMarginTab = 'notes')}
                  class={['dossier-mini-pill', pdfMarginTab === 'notes' && 'dossier-mini-pill-active']}
                >
                  Notes
                </button>
              </div>
              <button
                type="button"
                onclick={() => (selectedEvidence = null)}
                class="dossier-mini-pill shrink-0"
                title="Close split workstation"
                aria-label="Close split workstation"
              >
                × Close
              </button>
            </div>

            <div class="dossier-card-body p-3">
              {#if pdfMarginTab === 'pdf'}
                <div class="h-[calc(100vh-14rem)] min-h-[520px] min-w-0">
                  <PDFViewer src={selectedPdfSrc} title={selectedEvidence.fileName} />
                </div>
              {:else if pdfMarginTab === 'inspector'}
                <div class="space-y-3 min-w-0">
                  {@render inspectorPanel()}
                </div>
              {:else}
                <div class="max-h-[calc(100vh-14rem)] min-h-[420px] overflow-y-auto min-w-0">
                  <CaseNotesEditor {caseId} onClose={() => (pdfMarginTab = 'pdf')} />
                </div>
              {/if}
            </div>
          </section>
        </aside>
      </div>
    {:else}
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <!-- Left Column (8/12): Active Dossier Section -->
      <div class="lg:col-span-8 space-y-4">
        {#if activeTab === 'evidence'}
          {@render evidencePanels()}

        {:else if activeTab === 'organize'}
          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
            <div class="dossier-card-body">
              <CaseEvidenceOrganizer
                {caseId}
                initialEvidence={evidence.map(e => ({ id: e.id, title: e.fileName, type: e.documentType, status: e.status, ...(e.inferenceConfidence !== null ? { confidence: e.inferenceConfidence } : {}), createdAt: e.createdAt }))}
                onselectevidence={(data) => { if (data.evidence.length > 0) { const first = data.evidence[0]; selectedEvidence = evidence.find(e => e.id === first.id) ?? null; } activeTab = 'evidence'; }}
              />
            </div>
          </section>

        {:else if activeTab === 'citations'}
          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
            <div class="dossier-sheen" aria-hidden="true"></div>

            <div class="dossier-card-header">
              <div class="dossier-plaque">
                <Icon name="yorha-citation" size={13} />
                <h2 class="dossier-card-title">Case Citations</h2>
              </div>
              <button
                type="button"
                onclick={() => (showCitationModal = true)}
                class="dossier-action-btn"
              >
                + Link Citation
              </button>
            </div>

            <div class="dossier-card-body">
              {#if isLoadingCitations}
                <p class="text-xs font-mono text-[#483D36]">Loading citations…</p>
              {:else if citations.length === 0}
                <p class="text-xs font-mono text-[#483D36]">No citations linked to this dossier yet.</p>
              {:else}
                <div class="space-y-2.5">
                  {#each citations as cite (cite.id)}
                    <div class="p-3 rounded-[2px] border border-solid border-[#1A1917] bg-[#F4F1EA] hover:border-[#67140F] transition-colors">
                      <div class="flex items-start justify-between gap-2">
                        <div class="flex-1 min-w-0">
                          <p class="text-[13px] font-semibold text-[#141312]">{cite.citationText || 'Untitled citation'}</p>
                          {#if cite.sourceUrl}
                            <a href={cite.sourceUrl} target="_blank" rel="noopener" class="text-xs font-mono text-[#67140F] hover:underline mt-0.5 block truncate">
                              {cite.sourceUrl}
                            </a>
                          {/if}
                        </div>
                        <span class="dossier-mono-chip shrink-0">{cite.linkType}</span>
                      </div>
                      {#if cite.notes}
                        <p class="text-xs text-[#483D36] mt-1.5">{cite.notes}</p>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </section>

          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
            <div class="dossier-card-header">
              <div class="dossier-plaque">
                <Icon name="yorha-law-book" size={13} />
                <h2 class="dossier-card-title">Applicable Statutes</h2>
              </div>
              <span class="dossier-mono-chip">[{statutes.length}]</span>
            </div>
            <div class="dossier-card-body">
              {#if isLoadingStatutes}
                <p class="text-xs font-mono text-[#483D36]">Loading statutes…</p>
              {:else if statutes.length === 0}
                <p class="text-xs font-mono text-[#483D36]">No statutes linked to this dossier yet.</p>
              {:else}
                <div class="space-y-2.5">
                  {#each statutes as statute (statute.id)}
                    <div
                      class="p-3 rounded-[2px] border border-solid border-[#1A1917] bg-[#F4F1EA] hover:border-[#67140F] transition-colors cursor-pointer"
                      onclick={() => { selectedStatute = { id: statute.statuteId, title: statute.statuteTitle, section: statute.statuteSection, jurisdiction: statute.statuteJurisdiction }; showStatuteModal = true; }}
                      role="button"
                      tabindex="0"
                      onkeydown={(e) => { if (e.key === 'Enter') { selectedStatute = { id: statute.statuteId, title: statute.statuteTitle, section: statute.statuteSection, jurisdiction: statute.statuteJurisdiction }; showStatuteModal = true; } }}
                    >
                      <div class="flex items-start justify-between gap-2">
                        <div class="flex-1 min-w-0">
                          <p class="text-[13px] font-semibold text-[#141312]">{statute.statuteTitle || 'Untitled statute'}</p>
                          {#if statute.statuteSection}
                            <p class="text-xs font-mono text-[#483D36] mt-0.5">{statute.statuteSection}</p>
                          {/if}
                          {#if statute.statuteJurisdiction}
                            <p class="text-[11px] font-mono text-[#67140F] mt-0.5">{statute.statuteJurisdiction}</p>
                          {/if}
                        </div>
                        <span class="dossier-mono-chip shrink-0">{statute.linkType}</span>
                      </div>
                      {#if statute.notes}
                        <p class="text-xs text-[#483D36] mt-1.5">{statute.notes}</p>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </section>

        {:else if activeTab === 'theory'}
          <QuickActions actions={theoryQuickActions} title="Theory Actions" compact={true} />
          <div class="mt-4">
            <CaseTheoryConstructor />
          </div>

        {:else if activeTab === 'cross-exam'}
          <CrossExaminationAssistant
            evidence={evidence.map(e => ({ id: e.id, title: e.fileName, description: e.documentType }))}
            caseContext={caseData?.title ?? ''}
          />

        {:else if activeTab === 'prediction'}
          <CaseOutcomePrediction
            caseFacts={caseData?.title ?? ''}
            jurisdiction="general"
          />

        {:else if activeTab === 'timeline'}
          <CaseTimeline
            {caseId}
            caseName={caseData?.title ?? ''}
            events={[]}
            interactive={true}
          />

        {:else if activeTab === 'statutes'}
          <CaseStatuteLinks
            {caseId}
            onview={(link) => { selectedStatute = { id: link.statute_code, title: link.statute_code, section: link.link_type }; showStatuteModal = true; }}
          />

        {:else if activeTab === 'contract'}
          <ContractAnalyzer
            onAnalyze={async (id) => {
              await fetch('/api/agent/investigate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: `Analyze contract ${id} for case ${caseId}: clauses, risks, obligations.`, caseId }), signal: AbortSignal.timeout(120_000) });
            }}
            onExport={(format) => {
              const link = document.createElement('a');
              link.href = `/api/cases/${caseId}/export?format=${encodeURIComponent(format)}`;
              link.download = `contract-${caseId}.${format}`;
              link.click();
            }}
          />

        {:else if activeTab === 'document'}
          <LegalDocumentEditor
            {caseId}
            documentType="brief"
            title={caseData?.title ?? 'Legal Document'}
          />

        {:else if activeTab === 'canvas'}
          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
            <div class="dossier-card-body">
              {#if canvasError}
                <div class="mb-3 rounded-[2px] border border-[#67140F] bg-[#FAECEB] px-3 py-2 text-xs text-[#67140F]">
                  {canvasError}
                </div>
              {/if}
              {#if isLoadingCanvas}
                <p class="mb-3 text-xs font-mono text-[#7F7565]">Loading saved canvas…</p>
              {/if}
              <CanvasEditor
                {canvasState}
                reportId={caseId}
                evidence={evidence.map(e => ({ id: e.id, title: e.fileName, evidenceType: e.documentType }))}
                citationPoints={citations.map(c => ({ id: c.id, source: c.citationText ?? 'Citation' }))}
                save={saveCanvasState}
              />
            </div>
          </section>

        {:else if activeTab === 'summary'}
          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
            <div class="dossier-card-body">
              <ReportToolbar />
              <div class="mt-3">
                <SummaryEditor summary={caseSummary} {caseId} />
              </div>
            </div>
          </section>

        {:else if activeTab === 'collaboration'}
          <section class="dossier-card">
            <div class="dossier-arcana-inner" aria-hidden="true"></div>
            <div class="dossier-star dossier-star-tl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-tr" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-bl" aria-hidden="true">✦</div>
            <div class="dossier-star dossier-star-br" aria-hidden="true">✦</div>
            <div class="dossier-card-body">
              <CollaborationPanel
                userId={caseData?.id ?? 'anonymous'}
                evidenceId={selectedEvidence?.id ?? ''}
                onAddAnnotation={async (content, position) => {
                  await fetch('/api/cases/' + caseId + '/annotations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, position, evidenceId: selectedEvidence?.id }), signal: AbortSignal.timeout(30_000) }).catch(() => {});
                }}
              />
            </div>
          </section>
        {/if}
      </div>

      <!-- Right Column (4/12): Celestial Synthesis, Exhibit Inspector & Crystarium Telemetry -->
      <aside class="lg:col-span-4 lg:sticky lg:top-4 lg:self-start" aria-label="Case sidebar panels">
        <ScrollArea.Root type="hover" class="dossier-scroll-root">
          <ScrollArea.Viewport class="dossier-scroll-viewport">
            <div
              class="dossier-sidebar-list"
              use:dndzone={{
                items: sidebarPanels,
                flipDurationMs: 150,
                dragDisabled: sidebarDragDisabled,
                type: 'case-sidebar-panels',
                dropTargetStyle: { outline: '1px dashed var(--dossier-gold)', 'outline-offset': '2px' }
              }}
              onconsider={onSidebarConsider}
              onfinalize={onSidebarFinalize}
            >
              {#each sidebarPanels as panel, index (panel.id)}
                <div
                  class="dossier-sidebar-item"
                  style:display={sidebarPanelHidden(panel.id) ? 'none' : undefined}
                  animate:flip={{ duration: 150 }}
                  data-panel-id={panel.id}
                >
                  <div class="dossier-sidebar-tools" role="group" aria-label="Reorder {SIDEBAR_LABELS[panel.id]}">
                    <button
                      type="button"
                      class="dossier-sidebar-tool"
                      aria-label="Move {SIDEBAR_LABELS[panel.id]} up"
                      disabled={index === 0}
                      onclick={() => moveSidebarPanel(panel.id, -1)}
                    >▲</button>
                    <button
                      type="button"
                      class="dossier-sidebar-tool"
                      aria-label="Move {SIDEBAR_LABELS[panel.id]} down"
                      disabled={index === sidebarPanels.length - 1}
                      onclick={() => moveSidebarPanel(panel.id, 1)}
                    >▼</button>
                    <!-- Not a <button>: svelte-dnd-action ignores presses whose target has a `value` property.
                         Keyboard and touch users use the up/down buttons above, so the grip is pointer-only. -->
                    <span
                      class="dossier-sidebar-tool dossier-sidebar-grip"
                      aria-hidden="true"
                      title="Drag to reorder {SIDEBAR_LABELS[panel.id]}"
                      onpointerenter={armSidebarDrag}
                      onpointerleave={disarmSidebarDrag}
                    >⠿</span>
                  </div>
                  {#if panel.id === 'synthesis'}
                    {@render synthesisPanel()}
                  {:else if panel.id === 'inspector'}
                    {@render inspectorPanel()}
                  {:else if panel.id === 'telemetry'}
                    {@render telemetryPanel()}
                  {:else}
                    {@render precedentsPanel()}
                  {/if}
                </div>
              {/each}
            </div>
          </ScrollArea.Viewport>
          <ScrollArea.Scrollbar orientation="vertical" class="dossier-scrollbar">
            <ScrollArea.Thumb class="dossier-scroll-thumb" />
          </ScrollArea.Scrollbar>
          <ScrollArea.Corner />
        </ScrollArea.Root>
      </aside>
    </div>
    {/if}
  </main>

	<EvidenceViewModal
		bind:open={showEvidenceViewer}
		evidenceId={selectedEvidence?.id ?? null}
		{caseId}
		onClose={() => (showEvidenceViewer = false)}
	/>

	<CourtroomEvidentiaryBriefModal
		open={showCourtroomBrief}
		docketNumber={caseData?.caseNumber || caseId}
		caseTitle={caseData?.title || 'STATE OF NEW YORK & UNITED STATES v. ARULIAN CORPORATION, and ALEXANDER VANCE'}
		courtName="UNITED STATES DISTRICT COURT FOR THE DISTRICT OF COLUMBIA"
		judgeName="HON. ROYCE C. LAMBERTH"
		filedDate="OCTOBER 17, 2026"
		sha256Hash="7f81a8c9e54d2b09a781fa781e920d31e8471e891b012c8a245d8f619e07d9e3"
		timestampAnchor="NIST ACTS"
		corpusId="LEX-ORNITH-88398"
		sealLevel="UNREDACTED / SEAL LEVEL IV"
		vlmModel="ORNITH 1.5 VLM"
		docHash="4099-B74-CR"
		onClose={() => (showCourtroomBrief = false)}
	/>

 <!-- Statute Detail Modal -->
 {#if showStatuteModal}
 <StatuteModal
   isOpen={showStatuteModal}
   statute={selectedStatute}
   {caseId}
   onClose={() => { showStatuteModal = false; selectedStatute = null; }}
   onAttach={(charge) => { showStatuteModal = false; selectedStatute = null; loadStatutes(); }}
 />
 {/if}

<!-- Case Intelligence Hub Modal — RAG + KAG + Evidence Context + Knowledge Base -->
<YoRHaModal open={showYoRHaDetails} title="Case Intelligence Hub" subtitle={caseData?.title ?? caseId} size="xl" type="system" onClose={() => (showYoRHaDetails = false)}>
  {#snippet children()}
    <div class="space-y-5 max-h-[72vh] overflow-y-auto pr-1">
      <!-- Case Meta Census -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 bg-black/40 border border-[#f3d471]/25 rounded">
        <div class="border-r border-white/5 pr-2">
          <span class="text-[10px] font-mono uppercase tracking-widest text-sand/60">Case ID</span>
          <p class="font-mono text-xs font-bold text-[#f3d471] truncate mt-0.5">{caseId}</p>
        </div>
        <div class="border-r border-white/5 pr-2">
          <span class="text-[10px] font-mono uppercase tracking-widest text-sand/60">Created</span>
          <p class="font-mono text-xs text-zinc-300 mt-0.5">{caseData?.createdAt ?? 'N/A'}</p>
        </div>
        <div class="border-r border-white/5 pr-2">
          <span class="text-[10px] font-mono uppercase tracking-widest text-sand/60">Evidence</span>
          <p class="font-mono text-xs font-bold text-white mt-0.5">{evidence.length} items</p>
        </div>
        <div>
          <span class="text-[10px] font-mono uppercase tracking-widest text-sand/60">Citations</span>
          <p class="font-mono text-xs font-bold text-white mt-0.5">{citations.length} <span class="text-zinc-500 font-normal">linked &bull;</span> {statutes.length} <span class="text-zinc-500 font-normal">statutes</span></p>
        </div>
      </div>

      <!-- RAG + KAG Retrieval Section -->
      <div class="bg-black/25 p-4 rounded border border-white/5">
        <h3 class="text-xs font-mono uppercase tracking-widest text-[#f3d471] mb-2.5 flex items-center gap-2">
          <span class="inline-block w-1.5 h-1.5 rounded-full bg-[#f3d471]"></span>
          RAG + KAG Retrieval Lane
        </h3>
        <div class="flex gap-2 mb-3">
          <input
            type="text"
            bind:value={ragQuery}
            placeholder="Search case context via RAG pipeline..."
            class="flex-1 px-3 py-2 bg-black/50 border border-sand/30 focus:border-[#f3d471] focus:outline-none text-sm text-zinc-100 rounded font-mono placeholder:text-zinc-500"
            onkeydown={(e) => { if (e.key === 'Enter') runRAGSearch(ragQuery); }}
          />
          <button
            onclick={() => runRAGSearch(ragQuery)}
            disabled={ragLoading}
            class="px-4 py-2 bg-[#f3d471] hover:bg-[#ffe180] text-black font-bold font-mono text-xs uppercase rounded transition-colors disabled:opacity-50 shadow-[0_0_10px_rgba(243,212,113,0.25)]"
          >
            {ragLoading ? 'Searching...' : 'Search'}
          </button>
        </div>
        {#if ragResults.length > 0}
          <div class="max-h-48 overflow-y-auto space-y-2 border border-white/10 rounded p-2 bg-black/40">
            {#each ragResults as chunk, i}
              <div class="p-2.5 bg-black/30 border border-[#bad0ff]/15 rounded text-xs">
                <div class="flex justify-between items-center text-[10px] font-mono text-sand/60 mb-1">
                  <span>CHUNK #{i + 1}</span>
                  <span class="text-[#f3d471]">Score: {typeof chunk.score === 'number' ? chunk.score.toFixed(3) : 'N/A'}</span>
                  <span>{chunk.confidence ?? chunk.collection ?? ''}</span>
                </div>
                <div class="text-zinc-200 leading-relaxed font-mono">{chunk.text ?? chunk.payload ?? chunk.content ?? JSON.stringify(chunk).slice(0, 200)}</div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Evidence Analysis Context -->
      <div class="bg-black/25 p-4 rounded border border-white/5">
        <div class="flex justify-between items-center mb-2.5">
          <h3 class="text-xs font-mono uppercase tracking-widest text-[#7ee7ff] flex items-center gap-2">
            <span class="inline-block w-1.5 h-1.5 rounded-full bg-[#7ee7ff]"></span>
            Evidence Analysis Context
          </h3>
          <button
            onclick={() => loadEvidenceContext()}
            class="px-3 py-1 bg-black/40 border border-sand/30 hover:border-sand/60 text-sand/80 hover:text-white font-mono text-[11px] uppercase rounded transition-colors"
          >
            Load Context
          </button>
        </div>
        {#if evidenceContext.length > 0}
          <div class="max-h-36 overflow-y-auto space-y-1.5 border border-white/10 rounded p-2 bg-black/40 font-mono text-xs">
            {#each evidenceContext as ctx}
              <div class="p-2 bg-black/20 border-b border-white/5 text-zinc-300">
                {ctx.text ?? ctx.title ?? ctx.content ?? JSON.stringify(ctx).slice(0, 150)}
              </div>
            {/each}
          </div>
        {:else}
          <p class="text-xs font-mono text-zinc-500">Click "Load Context" to fetch semantic evidence matches.</p>
        {/if}
      </div>

      <!-- Knowledge Base / Laws Glossary -->
      <div class="bg-black/25 p-4 rounded border border-white/5">
        <div class="flex justify-between items-center mb-2.5">
          <h3 class="text-xs font-mono uppercase tracking-widest text-[#bad0ff] flex items-center gap-2">
            <span class="inline-block w-1.5 h-1.5 rounded-full bg-[#bad0ff]"></span>
            Knowledge Base / Laws Glossary
          </h3>
          <button
            onclick={() => searchKnowledge(caseData?.title ?? 'legal')}
            class="px-3 py-1 bg-black/40 border border-sand/30 hover:border-sand/60 text-sand/80 hover:text-white font-mono text-[11px] uppercase rounded transition-colors"
          >
            Search KB
          </button>
        </div>
        {#if knowledgeResults.length > 0}
          <div class="max-h-36 overflow-y-auto space-y-1.5 border border-white/10 rounded p-2 bg-black/40 font-mono text-xs">
            {#each knowledgeResults as kbItem, i}
              <div class="p-2 bg-black/20 border-b border-white/5 text-zinc-300">
                <strong class="text-[#f3d471]">{kbItem.title ?? kbItem.name ?? `Result ${i + 1}`}</strong>
                {#if kbItem.content || kbItem.text}
                  <div class="text-zinc-400 mt-1 leading-snug">{(kbItem.content ?? kbItem.text ?? '').slice(0, 120)}...</div>
                {/if}
              </div>
            {/each}
          </div>
        {:else}
          <p class="text-xs font-mono text-zinc-500">Click "Search KB" to query the laws glossary.</p>
        {/if}
      </div>

      <!-- Action Footer -->
      <div class="flex justify-between items-center pt-3 border-t border-white/10">
        <span class="text-[11px] font-mono text-sand/70">RAG + KAG Multi-Modal Synthesis Active</span>
        <button
          type="button"
          onclick={() => { showYoRHaDetails = false; }}
          class="inline-flex items-center gap-1.5 px-3 py-1.5 bg-black/40 hover:bg-black/60 border border-sand/40 text-sand font-mono text-xs uppercase tracking-wider rounded transition-colors"
        >
          <span>Close Intel Hub</span>
        </button>
      </div>
    </div>
  {/snippet}
</YoRHaModal>

<!-- Case Document Writer Dialog (Triggered via Top Tactical Toolbar 'Write Doc') -->
<CaseDocumentWriter bind:isOpen={showDocumentWriter} />
</div>

<style>
  /* ── Image 6–8 Hybrid: Slim Dark YoRHa Hero + Flat Cream Dossier ───── */
  .dossier-workspace {
    background: #ECE7DC;
    color: #141312;
    font-family: 'Inter', 'InterLocal', system-ui, -apple-system, 'Segoe UI', sans-serif;
  }

  /* ── Slim Dark Obsidian/Slate Hero Banner ──────────────────────────── */
  .hud-command-bar {
    position: relative;
    overflow: hidden;
    background: linear-gradient(180deg, #161C25 0%, #1D2531 65%, #161C24 100%);
    border-bottom: 1px solid #C9A86A;
    box-shadow: none;
  }

  .hud-astrolabe-watermark {
    position: absolute;
    right: -14px;
    top: -32px;
    width: 248px;
    height: 248px;
    color: #E5C77B;
    opacity: 0.1;
    pointer-events: none;
    z-index: 1;
  }

  .hud-command-gold-rule {
    position: absolute;
    inset: 0 0 auto 0;
    height: 1px;
    background: #C9A86A;
    opacity: 0.7;
    pointer-events: none;
    z-index: 3;
  }

  .hud-back-link {
    display: inline-flex;
    align-items: center;
    gap: 0.38rem;
    font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #E5C77B;
    text-decoration: none;
    transition: color 0.15s ease;
  }
  .hud-back-link:hover {
    color: #FFFFFF;
  }

  .hud-meta-pill {
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 0.65rem;
    border-radius: 2px;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.63rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #141312;
    box-shadow: none;
  }

  .hud-meta-pill-gold {
    background: #FFF3CC;
    border-color: #C9A86A;
    color: #141312;
  }

  /* Flat Status Badges */
  .hud-jewel-badge {
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 0.65rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.63rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #141312;
    background: #FAF8F3;
    box-shadow: none;
  }
  .hud-badge-slate { background: #F4F1EA; border-color: #C9A86A; color: #141312; }
  .hud-badge-sage  { background: #E1F5EC; border-color: #166534; color: #166534; }

  .hud-case-title {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif !important;
    font-style: normal;
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    text-transform: none !important;
    text-shadow: none !important;
    border-bottom: none !important;
    padding-bottom: 0 !important;
    color: #FAF8F3;
    margin: 0;
    line-height: 1.2;
  }

  .hud-nier-rule {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    margin-top: 0.38rem;
    max-width: 460px;
  }
  .hud-nier-dot {
    width: 4px;
    height: 4px;
    border-radius: 2px;
    background: #C9A86A;
    flex-shrink: 0;
  }
  .hud-nier-line {
    flex: 1;
    height: 1px;
    background: #C9A86A;
    opacity: 0.55;
  }
  .hud-nier-line-short {
    max-width: 68px;
  }
  .hud-nier-diamond {
    font-size: 0.6rem;
    line-height: 1;
    color: #E5C77B;
  }

  .hud-case-subtitle {
    margin: 0.32rem 0 0 0;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.94rem;
    font-weight: 500;
    letter-spacing: 0.02em;
    color: #D2C9BA;
  }

  .hud-rename-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    height: 26px;
    padding: 0 0.65rem;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid #C9A86A;
    color: #FFE59A;
    font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
    font-size: 0.65rem;
    font-weight: 600;
    letter-spacing: 0.05em;
    box-shadow: none;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .hud-rename-pill:hover {
    background: #67140F;
    border-color: #FAF8F3;
    color: #FAF8F3;
  }

  .hud-title-input {
    min-width: min(400px, 70vw);
    height: 34px;
    padding: 0 0.75rem;
    border-radius: 2px;
    background: #FAF8F3;
    border: 1px solid #C9A86A;
    color: #141312;
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 1rem;
    font-weight: 600;
    outline: none;
  }

  /* ── Bottom Architectural Telemetry Strip ──────────────────────────── */
  .hud-crystarium-ribbon {
    position: relative;
    z-index: 5;
    min-height: 28px;
    padding: 0.24rem 0;
    background: #12171F;
    border-top: 1px solid rgba(201, 168, 106, 0.35);
  }

  .hud-ribbon-item {
    display: inline-flex;
    align-items: center;
    gap: 0.42rem;
    white-space: nowrap;
  }

  .hud-ribbon-key {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.62rem;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #B4AA9B;
  }

  .hud-ribbon-val {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.66rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #FAF8F3;
  }

  .hud-ribbon-sep {
    font-size: 0.5rem;
    color: #C9A86A;
  }

  /* ── Flat 2px Toolbar Buttons ──────────────────────────────────────── */
  .hud-toolbar-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    height: 30px;
    padding: 0 0.72rem;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(201, 168, 106, 0.6);
    color: #FAF8F3;
    font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
    font-size: 0.67rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  .hud-toolbar-btn:hover:not(:disabled) {
    background: rgba(201, 168, 106, 0.24);
    border-color: #FAF8F3;
    color: #FAF8F3;
  }
  .hud-toolbar-btn-active {
    background: #67140F;
    border-color: #FAF8F3;
    color: #FAF8F3;
  }

  .hud-toolbar-btn-gold {
    background: #67140F;
    border-color: #C9A86A;
    color: #FAF8F3;
    box-shadow: none;
  }
  .hud-toolbar-btn-gold:hover:not(:disabled) {
    background: #52100C;
    border-color: #FFE59A;
    color: #FFE59A;
  }
  .hud-toolbar-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  :global(.hud-tooltip-pop) {
    z-index: 9995;
    padding: 0.32rem 0.6rem;
    border-radius: 2px;
    background: #1A1917;
    border: 1px solid #C9A86A;
    color: #FAF8F3;
    font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
    font-size: 0.68rem;
    box-shadow: none;
  }

  .dossier-archival-notice {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.6rem 0.95rem;
    border-radius: 2px;
    background: #FAECEB;
    border: 1px solid #67140F;
    box-shadow: none;
  }

  .dossier-notice-seal {
    width: 22px;
    height: 22px;
    border-radius: 2px;
    background: #67140F;
    color: #FAF8F3;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  /* ── Suppress inner filigree/star chrome for flat Image 6–8 cards ──── */
  .dossier-arcana-inner,
  .dossier-star {
    display: none;
  }

  /* ── Flat 13-Tab Dossier Strip ─────────────────────────────────────── */
  .dossier-tab-shell {
    position: relative;
    background: #F4F1EA;
    border: 1px solid #1A1917;
    border-radius: 2px;
    padding: 4px;
    box-shadow: none;
    overflow: hidden;
  }

  .dossier-tab-scroll {
    position: relative;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 4px;
    border: none;
    border-radius: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .dossier-tab-scroll::-webkit-scrollbar {
    display: none;
  }

  .dossier-tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    height: 32px;
    padding: 0 0.78rem;
    border-radius: 2px;
    border: 1px solid transparent;
    background: transparent;
    color: #141312;
    font-family: 'Inter', 'InterLocal', system-ui, -apple-system, sans-serif;
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  .dossier-tab-btn-idle:hover {
    background: #FAF8F3;
    border-color: #1A1917;
    color: #67140F;
  }
  .dossier-tab-btn-active {
    background: #1A1917;
    border-color: #1A1917;
    color: #FAF8F3;
    box-shadow: none;
  }

  .dossier-tab-count {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.64rem;
    font-variant-numeric: tabular-nums;
    color: #483D36;
  }
  .dossier-tab-btn-active .dossier-tab-count {
    color: #FFE59A;
  }

  /* ── Flat Cream Dossier Cards ──────────────────────────────────────── */
  .dossier-card {
    position: relative;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    border-radius: 2px;
    box-shadow: none;
    overflow: hidden;
  }
  .dossier-card:hover {
    box-shadow: none;
    border-color: #1A1917;
  }

  .dossier-sheen {
    display: none;
  }

  .dossier-card-header {
    position: relative;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.65rem 1rem;
    background: #F4F1EA;
    border-bottom: 1px solid #1A1917;
  }

  .dossier-plaque {
    display: inline-flex;
    align-items: center;
    gap: 0.42rem;
    padding: 0.24rem 0.65rem;
    border-radius: 2px;
    background: #1A1917;
    border: 1px solid #1A1917;
    color: #FAF8F3;
    box-shadow: none;
    flex-shrink: 0;
  }

  .dossier-emblem {
    width: 24px;
    height: 24px;
    border-radius: 2px;
    background: #1A1917;
    border: 1px solid #1A1917;
    color: #FFE59A;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .dossier-card-title {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif !important;
    font-style: normal;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    text-shadow: none !important;
    border: none !important;
    color: #141312;
    margin: 0;
    line-height: 1.2;
  }
  .dossier-plaque .dossier-card-title {
    color: #FAF8F3;
  }

  .dossier-card-sub {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.62rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    color: #483D36;
    margin: 0;
  }

  .dossier-card-body {
    position: relative;
    z-index: 3;
    padding: 0.9rem 1rem;
  }

  .dossier-mono-chip {
    padding: 0.16rem 0.5rem;
    border-radius: 2px;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.62rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #483D36;
  }

  .dossier-action-btn {
    height: 30px;
    padding: 0 0.75rem;
    border-radius: 2px;
    background: #1A1917;
    border: 1px solid #1A1917;
    color: #FAF8F3;
    font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
    font-size: 0.69rem;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .dossier-action-btn:hover {
    background: #67140F;
    border-color: #67140F;
    color: #FAF8F3;
  }

  .dossier-mini-pill {
    height: 26px;
    padding: 0 0.62rem;
    border-radius: 2px;
    background: #FAF8F3;
    border: 1px solid #1A1917;
    color: #141312;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.65rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  .dossier-mini-pill:hover {
    background: #EBE6DA;
    border-color: #67140F;
    color: #67140F;
  }
  .dossier-mini-pill-active {
    background: #1A1917;
    border-color: #1A1917;
    color: #FAF8F3;
  }

  /* ── Flat Evidentiary Dropzone ─────────────────────────────────────── */
  .dossier-dropzone {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 1.4rem 1.1rem;
    border-radius: 2px;
    border: 1px dashed #1A1917;
    background: #F4F1EA;
    text-align: center;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .dossier-dropzone:hover {
    background: #EBE6DA;
    border-color: #67140F;
    box-shadow: none;
  }
  .dossier-dropzone-dragover {
    background: #FAECEB !important;
    border-color: #67140F !important;
    border-style: solid !important;
    box-shadow: none !important;
  }

  .dz-corner {
    display: none;
  }

  .dossier-dropzone-medallion {
    position: relative;
    width: 40px;
    height: 40px;
    border-radius: 2px;
    background: #1A1917;
    border: 1px solid #1A1917;
    color: #FFE59A;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 0.65rem;
    box-shadow: none;
  }

  .dossier-medallion-ring {
    display: none;
  }

  .dossier-dropzone-title {
    font-family: Georgia, 'Century Schoolbook', Cambria, serif;
    font-size: 0.85rem;
    font-weight: 700;
    letter-spacing: 0.03em;
    color: #141312;
    margin: 0;
  }

  .dossier-dropzone-meta {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.66rem;
    font-weight: 500;
    color: #483D36;
    margin: 0.3rem 0 0 0;
  }

  .dossier-empty-ledger {
    padding: 1.35rem 1rem;
    text-align: center;
    border: 1px dashed #1A1917;
    border-radius: 2px;
    background: #F4F1EA;
  }

  .dossier-empty-star {
    display: inline-block;
    font-size: 0.85rem;
    color: #67140F;
    margin-bottom: 0.25rem;
  }

  .dossier-ledger-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.65rem;
    padding: 0.6rem 0.8rem;
    border-radius: 2px;
    border: 1px solid #1A1917;
    background: #FFFFFF;
    text-align: left;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .dossier-ledger-row:hover {
    background: #F4F1EA;
    border-color: #67140F;
  }
  .dossier-ledger-row-active {
    background: #F4F1EA;
    border-color: #1A1917;
    border-left: 3px solid #67140F;
    box-shadow: none;
  }

  .dossier-row-icon {
    width: 28px;
    height: 28px;
    border-radius: 2px;
    background: #1A1917;
    border: 1px solid #1A1917;
    color: #FFE59A;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .dossier-status-pill {
    padding: 0.18rem 0.5rem;
    border-radius: 2px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.62rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    flex-shrink: 0;
  }
  .dossier-status-pending { background: #FFF3CC; color: #73510A; border: 1px solid #8A5A00; }
  .dossier-status-approved { background: #E1F5EC; color: #166534; border: 1px solid #166534; }
  .dossier-status-rejected { background: #FAECEB; color: #67140F; border: 1px solid #67140F; }

  /* ── Flat Case Telemetry List & Plates ─────────────────────────────── */
  .telemetry-bento-list {
    position: relative;
    z-index: 3;
    padding: 0.75rem 1rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .telemetry-pill-plate {
    padding: 0.5rem 0.7rem;
    background: #FFFFFF;
    border: 1px solid #1A1917;
    border-radius: 2px;
    box-shadow: none;
  }

  .telemetry-row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.3rem;
  }

  .telemetry-label {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-family: 'Inter', 'InterLocal', system-ui, sans-serif;
    font-size: 0.72rem;
    font-weight: 600;
    color: #141312;
  }

  .telemetry-dot {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex-shrink: 0;
  }

  .telemetry-val {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.76rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: #141312;
  }

  .telemetry-track {
    width: 100%;
    height: 6px;
    border-radius: 2px;
    background: #EBE6DA;
    overflow: hidden;
  }

  .telemetry-fill {
    height: 100%;
    border-radius: 2px;
    transition: width 0.3s ease;
  }
  .telemetry-fill-butter { background: #C9A86A; }
  .telemetry-fill-sakura { background: #67140F; }
  .telemetry-fill-sage   { background: #166534; }
  .telemetry-fill-sky    { background: #245F9E; }
  .telemetry-fill-mocha  { background: #483D36; }

  .bento-soft-well {
    padding: 0.95rem 0.85rem;
    border-radius: 2px;
    background: #F4F1EA;
    border: 1px dashed #1A1917;
  }
</style>
