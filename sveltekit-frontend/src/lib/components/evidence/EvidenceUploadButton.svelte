<script lang="ts">
  import Icon from '$lib/components/ui/Icon.svelte';
  import EvidenceUploadModal from './EvidenceUploadModal.svelte';

  interface Props {
    caseId: string;
    onSuccess?: (evidenceId: string, jobId: string) => void;
  }

  let { caseId, onSuccess }: Props = $props();

  let isModalOpen = $state(false);

  const openModal = () => {
    isModalOpen = true;
  };

  const closeModal = () => {
    isModalOpen = false;
  };

  const handleSuccess = (evidenceId: string, jobId: string) => {
    if (onSuccess) {
      onSuccess(evidenceId, jobId);
    }
  };
</script>

<button type="button" class="dossier-upload-btn" onclick={openModal}>
  <Icon name="yorha-evidence" size={13} class="shrink-0 text-[#FFE59A]" />
  <span>Ingest Exhibit</span>
  <span class="dossier-upload-arrow" aria-hidden="true">+</span>
</button>

<EvidenceUploadModal {caseId} isOpen={isModalOpen} onClose={closeModal} onSuccess={handleSuccess} />

<style>
  .dossier-upload-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 4px 0 11px;
    background: #1A1917;
    color: #FAF8F3;
    border: 1px solid #1A1917;
    border-radius: 2px;
    font-family: 'Inter', 'InterLocal', system-ui, -apple-system, sans-serif;
    font-size: 0.71rem;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    cursor: pointer;
    box-shadow: none;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }

  .dossier-upload-btn:hover {
    background: #67140F;
    border-color: #67140F;
  }

  .dossier-upload-arrow {
    width: 22px;
    height: 22px;
    border-radius: 2px;
    background: #FFE59A;
    color: #141312;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.85rem;
    font-weight: 700;
    line-height: 1;
    flex-shrink: 0;
  }
</style>
