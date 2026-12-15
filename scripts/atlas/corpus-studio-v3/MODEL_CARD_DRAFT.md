# Atlas latent and reranker model card — untrained draft

Status: UNTRAINED / UNADMITTED. This is not Google's model card and contains no real-corpus metric claims.

## Representation
- Reference: admitted EG2 native 768D with verified model, preprocessing, execution precision, normalization precision and storage provenance. Halfvec upcast is not native FP32.
- MRL: prefix 512/256/128 with FP32 L2 normalization.
- Learned challenger: 768→512→256→128→64→32→16→4 with separate decoders. FP32 forward/backward on synthetic fixtures only. Do not replace the existing repository AE without comparative ABI and checkpoint migration review. The demo decoder sees unnormalized hidden activations; a standalone inference decode contract still requires explicit validation.
- Preserve the existing 13D ranking ABI. Auxiliary topology, media, ontology and lookup features have separate ordered schemas and availability masks.

## Required evidence before real training
- Frozen source membership, permissions, group-separated train/validation/test, negative sampling policy, no duplicated document/revision families across splits.
- Source/workspace/content/model/representation/ontology revisions, prompt and parser revisions, review receipts, dataset and checkpoint SHA-256.
- Verified native FP32 reference readback. Record original producer dtype; compare BF16/FP32 execution and halfvec projections instead of assuming equality.
- Train on CPU or lease-qualified GPU, disable TF32 if strict FP32 arithmetic is required, record seeds, software/hardware, loss weights, precision policy and resource limits.
- Compare against native MRL, PCA, quantization and existing AE; report exact TopK recall, MRR, nDCG@10, coverage and latency, using judged relevance for ranking metrics. Evaluate by package/domain/modality, with abstention and confidence calibration separately. Diagnostic geometry is not a relevance label.
- Existing Four-head MLP and XGBoost challenger require their existing reviewed promotion gates. Keep model and evaluation cards separate from EG2, and do not change score authority on a fixture result.

## Known limits
- No actual EG2 embeddings, real ASR, OAK service, GPU, live database or SearchRuntime/ACE readback were used. No training or optimizer step performed on any corpus. No release or promotion.
