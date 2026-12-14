use napi::bindgen_prelude::*;
use napi_derive::napi;
use rayon::prelude::*;
use rustc_hash::FxHashSet;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use twox_hash::XxHash64;

// Pulls existing pure Rust TurboVec crate into the N-API bridge.
use turbovec::TurboQuantIndex;

pub mod binary_bitset;

// ── Shared types ──────────────────────────────────────────────────────────────

/// Atlas node as read from JSONL — used by packQdrantPayloads.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AtlasNode {
    pub card_id: String,
    pub source_ref: Option<String>,
    pub som_row: Option<i32>,
    pub som_col: Option<i32>,
    pub som_dist: Option<f64>,
    pub tags: Option<Vec<String>>,
    pub keywords: Option<Vec<String>>,
    pub feature_ids: Option<Vec<String>>,
    pub lane_ids: Option<Vec<String>>,
    pub summary: Option<String>,
    pub kind: Option<String>,
    pub area: Option<String>,
}

/// Edge packet — used by dedupeEdges and packQdrantPayloads lane_id join.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EdgePacket {
    pub src: String,
    pub dst: String,
    #[serde(default)]
    pub r#type: String,
    pub feature_ids: Option<Vec<String>>,
    pub lane_ids: Option<Vec<String>>,
    pub confidence: Option<f32>,
}

/// Qdrant-ready payload — output of packQdrantPayloads.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QdrantPayload {
    pub source_ref: String,
    pub som_cell: Option<String>,
    pub som_row: Option<i32>,
    pub som_col: Option<i32>,
    pub feature_id: Option<String>,
    pub feature_ids: Vec<String>,
    pub lane_ids: Vec<String>,
    pub tags: Vec<String>,
    pub keywords: Vec<String>,
    pub kind: Option<String>,
    pub area: Option<String>,
    pub summary: Option<String>,
}

// ── 1. hashSourceRefs ─────────────────────────────────────────────────────────

/// Hash each source_ref string with XxHash64 (seed 42).
/// Returns a Buffer of raw little-endian u64 bytes (8 bytes per hash).
///
/// JS side:
///   const buf = hashSourceRefs(refs)
///   const ids = new BigUint64Array(buf.buffer, buf.byteOffset, buf.length / 8)
#[napi]
pub fn hash_source_refs(refs: Vec<String>) -> Buffer {
    let mut out = Vec::with_capacity(refs.len() * 8);
    for r in &refs {
        let mut h = XxHash64::with_seed(42);
        r.hash(&mut h);
        out.extend_from_slice(&h.finish().to_le_bytes());
    }
    Buffer::from(out)
}

// ── 2. dedupeEdgesJson ────────────────────────────────────────────────────────

/// Remove duplicate directed edges (same src+dst+type).
/// Input/output: JSON string of EdgePacket[].
#[napi]
pub fn dedupe_edges_json(edges_json: String) -> Result<String> {
    let edges: Vec<EdgePacket> = serde_json::from_str(&edges_json)
        .map_err(|e| Error::from_reason(format!("edge parse error: {e}")))?;

    let mut seen = FxHashSet::default();
    let mut out: Vec<EdgePacket> = Vec::with_capacity(edges.len());

    for e in edges {
        let key = format!("{}|{}|{}", e.src, e.dst, e.r#type);
        let mut h = XxHash64::with_seed(1);
        key.hash(&mut h);
        if seen.insert(h.finish()) {
            out.push(e);
        }
    }

    serde_json::to_string(&out)
        .map_err(|e| Error::from_reason(format!("edge serialize error: {e}")))
}

// ── 3. scoreSom20x20 ──────────────────────────────────────────────────────────

/// Score SOM candidate cells against a query cell using Euclidean distance
/// on a 20×20 grid. Returns Float32Array of scores in (0, 1].
/// 1.0 = same cell. Cell index = row * 20 + col. Uint16 range 0–399.
#[napi]
pub fn score_som20x20(query_cell: u32, candidate_cells: Vec<u32>) -> Result<Float32Array> {
    let qx = (query_cell % 20) as f32;
    let qy = (query_cell / 20) as f32;

    let scores: Vec<f32> = candidate_cells
        .into_par_iter()
        .map(|c| {
            let x = (c % 20) as f32;
            let y = (c / 20) as f32;
            let dist = ((qx - x).powi(2) + (qy - y).powi(2)).sqrt();
            1.0 / (1.0 + dist)
        })
        .collect();

    Ok(Float32Array::from(scores))
}

// ── 4. loadJsonlPackets ───────────────────────────────────────────────────────

/// Read a JSONL file and return the rows as a JSON string.
/// Uses Rayon parallel parse; falls back to serde_json per line.
#[napi]
pub fn load_jsonl_packets(path: String) -> Result<String> {
    let text = fs::read_to_string(&path)
        .map_err(|e| Error::from_reason(format!("read {path}: {e}")))?;

    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();

    let rows: Vec<serde_json::Value> = lines
        .into_par_iter()
        .filter_map(|l| {
            let mut buf = l.as_bytes().to_vec();
            simd_json::serde::from_slice::<serde_json::Value>(&mut buf)
                .ok()
                .or_else(|| serde_json::from_str(l).ok())
        })
        .collect();

    serde_json::to_string(&rows)
        .map_err(|e| Error::from_reason(format!("serialize: {e}")))
}

// ── 5. packQdrantPayloads ─────────────────────────────────────────────────────

/// Read atlas nodes JSONL + edges JSONL, join on source_ref, assemble
/// QdrantPayload structs with lane_ids, feature_ids, SOM coords, and
/// return as MessagePack Buffer ready for direct Qdrant upsert.
///
/// Pure data transformer — never touches Qdrant or any network socket.
#[napi]
pub fn pack_qdrant_payloads(nodes_path: String, edges_path: String) -> Result<Buffer> {
    // Parse nodes
    let nodes_raw = fs::read_to_string(&nodes_path)
        .map_err(|e| Error::from_reason(format!("read nodes {nodes_path}: {e}")))?;

    let node_lines: Vec<&str> = nodes_raw
        .lines()
        .filter(|l| !l.trim().is_empty())
        .collect();

    let nodes: Vec<AtlasNode> = node_lines
        .into_par_iter()
        .filter_map(|l| {
            let mut buf = l.as_bytes().to_vec();
            simd_json::serde::from_slice::<AtlasNode>(&mut buf)
                .ok()
                .or_else(|| serde_json::from_str(l).ok())
        })
        .collect();

    // Parse edges — build lane_id index keyed by source_ref
    let edges_raw = fs::read_to_string(&edges_path)
        .map_err(|e| Error::from_reason(format!("read edges {edges_path}: {e}")))?;

    let mut lane_map: HashMap<String, Vec<String>> = HashMap::new();
    for line in edges_raw.lines().filter(|l| !l.trim().is_empty()) {
        let mut buf = line.as_bytes().to_vec();
        let edge: Option<EdgePacket> = simd_json::serde::from_slice::<EdgePacket>(&mut buf)
            .ok()
            .or_else(|| serde_json::from_str(line).ok());

        if let Some(e) = edge {
            if let Some(lanes) = e.lane_ids {
                lane_map.entry(e.src.clone()).or_default().extend(lanes.clone());
                lane_map.entry(e.dst.clone()).or_default().extend(lanes);
            }
        }
    }

    // Build payloads
    let payloads: Vec<QdrantPayload> = nodes
        .into_par_iter()
        .map(|n| {
            let source_ref = n
                .source_ref
                .clone()
                .unwrap_or_else(|| n.card_id.replace("file:", ""));

            let som_cell = match (n.som_row, n.som_col) {
                (Some(r), Some(c)) => Some(format!("{r}:{c}")),
                _ => None,
            };

            let feature_ids = n.feature_ids.unwrap_or_default();
            let feature_id = feature_ids.first().cloned();

            // Prefer edge-derived lane_ids, fall back to node's own lane_ids
            let raw_lanes = lane_map
                .get(&source_ref)
                .cloned()
                .unwrap_or_else(|| n.lane_ids.unwrap_or_default());

            // Dedupe lane_ids preserving insertion order
            let mut seen_lanes: FxHashSet<&str> = FxHashSet::default();
            let lane_ids: Vec<String> = raw_lanes
                .iter()
                .filter(|l| seen_lanes.insert(l.as_str()))
                .cloned()
                .collect();

            QdrantPayload {
                source_ref,
                som_cell,
                som_row: n.som_row,
                som_col: n.som_col,
                feature_id,
                feature_ids,
                lane_ids,
                tags: n.tags.unwrap_or_default(),
                keywords: n.keywords.unwrap_or_default(),
                kind: n.kind,
                area: n.area,
                summary: n.summary,
            }
        })
        .collect();

    let packed = rmp_serde::to_vec_named(&payloads)
        .map_err(|e| Error::from_reason(format!("msgpack: {e}")))?;

    Ok(Buffer::from(packed))
}

// ── 6. turbovecSmoke ─────────────────────────────────────────────────────────

/// Verify the turbovec quantization crate is linked and functional.
/// Builds a TurboQuantIndex with dim float32 vectors at `bits` precision.
#[napi]
pub fn turbovec_smoke(dim: u32, bits: u32) -> Result<String> {
    let mut index = TurboQuantIndex::new(dim as usize, bits as usize);
    let vectors = vec![0.0_f32; dim as usize * 2];
    index.add(&vectors);
    Ok(format!("ok dim={dim} bits={bits}"))
}

// ── 7. summary hint top-k (SUMMARY-NAPI-01) ─────────────────────────────────
// Flat Float32Array in, flat arrays out: no JSON vectors. Never a canonical identity or RRF vote:
// the exact function is the oracle, the turbovec function is a quantized CHALLENGER compared against it.

/// Exact cosine top-k (oracle). `vectors` is n*dim, `queries` is nq*dim, row-major. Rows are L2-normalised
/// here so callers may pass unnormalised data. Returns nq*k row indices then nq*k scores (as two arrays).
#[napi(object)]
pub struct TopKResult {
    pub indices: Vec<u32>,
    pub scores: Vec<f64>,
}

fn l2_normalize_rows(data: &[f32], dim: usize) -> Vec<f32> {
    let mut out = data.to_vec();
    out.par_chunks_mut(dim).for_each(|row| {
        let n = row.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>().sqrt();
        if n > 0.0 {
            for x in row.iter_mut() {
                *x = (*x as f64 / n) as f32;
            }
        }
    });
    out
}

#[napi]
pub fn hint_exact_cosine_topk(vectors: Float32Array, queries: Float32Array, dim: u32, k: u32) -> Result<TopKResult> {
    let dim = dim as usize;
    if dim == 0 || vectors.len() % dim != 0 || queries.len() % dim != 0 {
        return Err(Error::from_reason("SHAPE_MISMATCH"));
    }
    let n = vectors.len() / dim;
    let nq = queries.len() / dim;
    let k = (k as usize).min(n);
    let v = l2_normalize_rows(&vectors, dim);
    let q = l2_normalize_rows(&queries, dim);
    let per_query: Vec<Vec<(u32, f64)>> = (0..nq)
        .into_par_iter()
        .map(|qi| {
            let qrow = &q[qi * dim..(qi + 1) * dim];
            let mut scored: Vec<(u32, f64)> = (0..n)
                .map(|i| {
                    let row = &v[i * dim..(i + 1) * dim];
                    let s: f64 = row.iter().zip(qrow).map(|(a, b)| (*a as f64) * (*b as f64)).sum();
                    (i as u32, s)
                })
                .collect();
            // deterministic: score desc, then row index asc
            scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
            scored.truncate(k);
            scored
        })
        .collect();
    let mut indices = Vec::with_capacity(nq * k);
    let mut scores = Vec::with_capacity(nq * k);
    for row in per_query {
        for (i, s) in row {
            indices.push(i);
            scores.push(s);
        }
    }
    Ok(TopKResult { indices, scores })
}

/// Quantized turbovec top-k (challenger). Same layout and return shape as the exact oracle.
#[napi]
pub fn hint_turbovec_topk(vectors: Float32Array, queries: Float32Array, dim: u32, bits: u32, k: u32) -> Result<TopKResult> {
    let dimu = dim as usize;
    if dimu == 0 || vectors.len() % dimu != 0 || queries.len() % dimu != 0 {
        return Err(Error::from_reason("SHAPE_MISMATCH"));
    }
    let n = vectors.len() / dimu;
    let v = l2_normalize_rows(&vectors, dimu);
    let q = l2_normalize_rows(&queries, dimu);
    let mut index = TurboQuantIndex::new(dimu, bits as usize);
    index.add(&v);
    index.prepare();
    let k = (k as usize).min(n);
    let res = index.search(&q, k);
    let nq = q.len() / dimu;
    let mut indices = Vec::with_capacity(nq * k);
    let mut scores = Vec::with_capacity(nq * k);
    for qi in 0..nq {
        for (i, s) in res.indices_for_query(qi).iter().zip(res.scores_for_query(qi)) {
            indices.push(*i as u32);
            scores.push(*s as f64);
        }
    }
    Ok(TopKResult { indices, scores })
}

// ── 8. dHash-64 + SIMD Bitset Hamming Top-K (ArtCraft / Video Keyframing) ─────

/// Pure 64-bit horizontal gradient dHash over a 9x8 (72-byte) grayscale frame in LSB-first order.
pub fn compute_dhash_64_raw(gray_9x8: &[u8]) -> std::result::Result<u64, &'static str> {
    if gray_9x8.len() != 72 {
        return Err("DHASH_INPUT_MUST_BE_72_BYTES");
    }
    let mut bits: u64 = 0;
    let mut bit_idx = 0u32;
    for row in 0..8usize {
        let row_offset = row * 9;
        for col in 0..8usize {
            if gray_9x8[row_offset + col] < gray_9x8[row_offset + col + 1] {
                bits |= 1u64 << bit_idx;
            }
            bit_idx += 1;
        }
    }
    Ok(bits)
}

/// Computes a 64-bit horizontal gradient dHash (9x8 grayscale) and returns a 16-char lowercase hex string.
#[napi]
pub fn compute_dhash_64(gray_9x8: Uint8Array) -> Result<String> {
    let bits = compute_dhash_64_raw(&gray_9x8).map_err(Error::from_reason)?;
    Ok(format!("{bits:016x}"))
}

#[napi(object)]
pub struct HammingMatch {
    pub index: u32,
    pub distance: u32,
}

/// Pure Rayon XOR + hardware POPCNT search with stable 2-pass 8-bit LSD radix sort over 16-bit Hamming distance.
/// Returns `(index, distance)` pairs ordered by ascending distance, preserving ascending index order on ties.
pub fn batch_hamming_search_top_k_raw(
    query_words: &[u64],
    corpus_flat_words: &[u64],
    words_per_vec: usize,
    top_k: usize,
) -> std::result::Result<Vec<(u32, u32)>, &'static str> {
    if words_per_vec == 0 {
        return Err("WORDS_PER_VEC_MUST_BE_POSITIVE");
    }
    if words_per_vec > 1023 {
        return Err("WORDS_PER_VEC_EXCEEDS_U16_DISTANCE_BOUND");
    }
    if query_words.len() != words_per_vec {
        return Err("QUERY_WORDS_LENGTH_MISMATCH");
    }
    if corpus_flat_words.len() % words_per_vec != 0 {
        return Err("CORPUS_WORDS_LENGTH_MISMATCH");
    }
    let num_vecs = corpus_flat_words.len() / words_per_vec;
    if num_vecs == 0 || top_k == 0 {
        return Ok(Vec::new());
    }

    let mut scores: Vec<(u32, u32)> = (0..num_vecs)
        .into_par_iter()
        .map(|idx| {
            let base = idx * words_per_vec;
            let mut dist = 0u32;
            for i in 0..words_per_vec {
                dist += (query_words[i] ^ corpus_flat_words[base + i]).count_ones();
            }
            (dist, idx as u32)
        })
        .collect();

    let mut temp = vec![(0u32, 0u32); scores.len()];
    for shift in [0u32, 8u32] {
        let mut count = [0usize; 256];
        for &(dist, _) in &scores {
            count[((dist >> shift) & 0xFF) as usize] += 1;
        }
        let mut prefix = [0usize; 256];
        for i in 1..256 {
            prefix[i] = prefix[i - 1] + count[i - 1];
        }
        for &item in &scores {
            let bucket = ((item.0 >> shift) & 0xFF) as usize;
            temp[prefix[bucket]] = item;
            prefix[bucket] += 1;
        }
        std::mem::swap(&mut scores, &mut temp);
    }

    Ok(scores
        .into_iter()
        .take(top_k.min(num_vecs))
        .map(|(dist, idx)| (idx, dist))
        .collect())
}

/// Converts a packed little-endian byte buffer into `u64` words (8 bytes per word).
pub fn bytes_le_to_u64_words(
    bytes: &[u8],
    err_code: &'static str,
) -> std::result::Result<Vec<u64>, &'static str> {
    if bytes.len() % 8 != 0 {
        return Err(err_code);
    }
    Ok(bytes
        .chunks_exact(8)
        .map(|chunk| u64::from_le_bytes(chunk.try_into().unwrap()))
        .collect())
}

/// Hardware POPCNT(A ^ B) + 2-pass LSD radix sort over packed little-endian u64 bitsets (e.g. twelve u64 words = 96 bytes for 768-bit vectors).
#[napi]
pub fn batch_hamming_search_top_k(
    query_words_le: Uint8Array,
    corpus_flat_words_le: Uint8Array,
    words_per_vec: u32,
    top_k: u32,
) -> Result<Vec<HammingMatch>> {
    let query_words = bytes_le_to_u64_words(&query_words_le, "QUERY_BYTES_NOT_U64_ALIGNED")
        .map_err(Error::from_reason)?;
    let corpus_words = bytes_le_to_u64_words(&corpus_flat_words_le, "CORPUS_BYTES_NOT_U64_ALIGNED")
        .map_err(Error::from_reason)?;
    let pairs = batch_hamming_search_top_k_raw(
        &query_words,
        &corpus_words,
        words_per_vec as usize,
        top_k as usize,
    )
    .map_err(Error::from_reason)?;
    Ok(pairs
        .into_iter()
        .map(|(index, distance)| HammingMatch { index, distance })
        .collect())
}

#[napi(object)]
pub struct BitsetOpResult {
    pub words_le: Uint8Array,
    pub popcount: u32,
    pub active_ordinals: Vec<u32>,
}

/// Revision-bound dense u64 bitset operation (`AND`, `OR`, `XOR`) over LE bytes.
#[napi]
pub fn bitset_op_le(
    op: String,
    corpus_revision: String,
    ordinal_dict_revision: String,
    universe_size: u32,
    words_a_le: Uint8Array,
    words_b_le: Uint8Array,
) -> Result<BitsetOpResult> {
    let a = binary_bitset::RevisionBoundBitset::from_le_bytes(
        corpus_revision.clone(),
        ordinal_dict_revision.clone(),
        universe_size as usize,
        &words_a_le,
    )
    .map_err(Error::from_reason)?;
    let b = binary_bitset::RevisionBoundBitset::from_le_bytes(
        corpus_revision,
        ordinal_dict_revision,
        universe_size as usize,
        &words_b_le,
    )
    .map_err(Error::from_reason)?;
    let res = match op.as_str() {
        "AND" => a.bit_and(&b),
        "OR" => a.bit_or(&b),
        "XOR" => a.bit_xor(&b),
        _ => return Err(Error::from_reason("BITSET_UNSUPPORTED_OP")),
    }
    .map_err(Error::from_reason)?;
    let popcount = u32::try_from(res.popcount()).map_err(|_| Error::from_reason("BITSET_POPCOUNT_OVERFLOW"))?;
    let active_ordinals = res.active_ordinals();
    let words_le = Uint8Array::from(res.to_le_bytes());
    Ok(BitsetOpResult {
        words_le,
        popcount,
        active_ordinals,
    })
}

#[napi(object)]
pub struct Packed13DBatchResult {
    pub corpus_revision: String,
    pub ordinals: Vec<u32>,
    pub features_f32_le: Uint8Array,
    pub validity_masks_u16_le: Uint8Array,
}

/// Pack N candidate 13D feature vectors (`Vec<Option<f64>>` of length N * 13) into contiguous
/// LE FP32 bytes and LE u16 validity bitmasks, preserving missing (0 bit) vs numeric zero (1 bit).
#[napi]
pub fn pack_13d_feature_batch(
    corpus_revision: String,
    ordinals: Vec<u32>,
    features_flat: Vec<Option<f64>>,
) -> Result<Packed13DBatchResult> {
    let expected_len = ordinals
        .len()
        .checked_mul(binary_bitset::RERANKER_FEATURE_DIM)
        .ok_or_else(|| Error::from_reason("PACK_13D_LENGTH_OVERFLOW"))?;
    if features_flat.len() != expected_len {
        return Err(Error::from_reason("PACK_13D_FEATURE_LENGTH_MISMATCH"));
    }
    let mut rows = Vec::with_capacity(ordinals.len());
    for (i, &ord) in ordinals.iter().enumerate() {
        let slice = &features_flat[i * binary_bitset::RERANKER_FEATURE_DIM..(i + 1) * binary_bitset::RERANKER_FEATURE_DIM];
        let mut arr = [None; binary_bitset::RERANKER_FEATURE_DIM];
        for (j, v_opt) in slice.iter().enumerate() {
            if let Some(v) = v_opt {
                if !v.is_finite() {
                    return Err(Error::from_reason("NONFINITE_FEATURE_VALUE"));
                }
                let f = *v as f32;
                if !f.is_finite() {
                    return Err(Error::from_reason("NONFINITE_FEATURE_VALUE"));
                }
                arr[j] = Some(f);
            }
        }
        rows.push((ord, arr));
    }
    let packed = binary_bitset::Packed13DFeatureBatch::pack(corpus_revision, &rows).map_err(Error::from_reason)?;
    let mut features_f32_le = Vec::with_capacity(packed.features_f32.len() * 4);
    for f in packed.features_f32 {
        features_f32_le.extend_from_slice(&f.to_le_bytes());
    }
    let mut validity_masks_u16_le = Vec::with_capacity(packed.validity_masks_u16.len() * 2);
    for m in packed.validity_masks_u16 {
        validity_masks_u16_le.extend_from_slice(&m.to_le_bytes());
    }
    Ok(Packed13DBatchResult {
        corpus_revision: packed.corpus_revision,
        ordinals: packed.ordinals_u32,
        features_f32_le: Uint8Array::from(features_f32_le),
        validity_masks_u16_le: Uint8Array::from(validity_masks_u16_le),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_dhash_64_raw_validates_len_and_packs_lsb_gradient() {
        assert_eq!(compute_dhash_64_raw(&[0u8; 71]), Err("DHASH_INPUT_MUST_BE_72_BYTES"));

        let flat = [42u8; 72];
        assert_eq!(compute_dhash_64_raw(&flat), Ok(0));

        let mut ramp = vec![0u8; 72];
        for row in 0..8usize {
            for col in 0..9usize {
                ramp[row * 9 + col] = col as u8;
            }
        }
        assert_eq!(compute_dhash_64_raw(&ramp), Ok(u64::MAX));
    }

    #[test]
    fn batch_hamming_search_top_k_raw_ranks_768bit_vectors_and_preserves_tie_order() {
        let w = 12usize; // 12 * 64 = 768 bits
        let query = vec![0u64; w];
        let mut corpus = vec![0u64; 5 * w];
        corpus[0] = 0b1111;         // idx 0: dist 4
        corpus[w] = 0b11;           // idx 1: dist 2
        corpus[2 * w] = 0xFF;       // idx 2: dist 8
        corpus[3 * w] = 0b101;      // idx 3: dist 2 (tie with idx 1; idx 1 must precede idx 3)
        corpus[4 * w] = u64::MAX;   // idx 4: dist 64

        let hits = batch_hamming_search_top_k_raw(&query, &corpus, w, 3).unwrap();
        assert_eq!(hits, vec![(1, 2), (3, 2), (0, 4)]);
    }

    #[test]
    fn batch_hamming_search_top_k_raw_handles_empty_and_validation() {
        assert_eq!(batch_hamming_search_top_k_raw(&[0], &[], 1, 5), Ok(Vec::new()));
        assert_eq!(batch_hamming_search_top_k_raw(&[0], &[0], 0, 1), Err("WORDS_PER_VEC_MUST_BE_POSITIVE"));
        assert_eq!(batch_hamming_search_top_k_raw(&[0], &[0, 0], 2, 1), Err("QUERY_WORDS_LENGTH_MISMATCH"));
        assert_eq!(batch_hamming_search_top_k_raw(&[0, 0], &[0, 0, 0], 2, 1), Err("CORPUS_WORDS_LENGTH_MISMATCH"));
        assert_eq!(bytes_le_to_u64_words(&[1, 2, 3], "QUERY_BYTES_NOT_U64_ALIGNED"), Err("QUERY_BYTES_NOT_U64_ALIGNED"));
        assert_eq!(bytes_le_to_u64_words(&42u64.to_le_bytes(), "QUERY_BYTES_NOT_U64_ALIGNED"), Ok(vec![42u64]));
    }
}
