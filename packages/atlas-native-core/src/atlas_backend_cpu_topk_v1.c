#define ATLAS_NATIVE_EXPORTS
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include "atlas_native_c_abi_v1.h"

static int32_t cpu_create_ctx(const AtlasConfigV1* cfg, AtlasContextHandle* out_ctx, AtlasStatusRecordV1* out_status) {
  if (!cfg || cfg->struct_size < sizeof(AtlasConfigV1)) return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  if (!atlas_is_abi_compatible(cfg->abi_version)) return ATLAS_STATUS_ABI_INCOMPATIBLE;
  if (!out_ctx) return ATLAS_STATUS_INVALID_ARGUMENT;
  *out_ctx = (AtlasContextHandle)(uintptr_t)0x2001;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
  }
  return ATLAS_STATUS_OK;
}

static void cpu_destroy_ctx(AtlasContextHandle ctx) {
  (void)ctx;
}

static void cpu_free_buf(AtlasContextHandle ctx, void* ptr) {
  (void)ctx;
  free(ptr);
}

static int32_t cpu_batch_cosine_topk(
    AtlasContextHandle ctx,
    const AtlasTensorViewV1* queries,
    const AtlasTensorViewV1* corpus,
    AtlasTopKOutputV1* out_topk,
    AtlasStatusRecordV1* out_status) {
  (void)ctx;
  (void)out_status;
  int32_t q_rc = atlas_validate_tensor_view_v1(queries, ATLAS_DEVICE_CPU_HOST);
  int32_t c_rc = atlas_validate_tensor_view_v1(corpus, ATLAS_DEVICE_CPU_HOST);
  if (q_rc != ATLAS_STATUS_OK) return q_rc;
  if (c_rc != ATLAS_STATUS_OK) return c_rc;
  if (queries->dtype != ATLAS_DTYPE_F32 || corpus->dtype != ATLAS_DTYPE_F32) return ATLAS_STATUS_INVALID_ARGUMENT;
  if (queries->ndim != 2u || corpus->ndim != 2u || queries->shape[1] != corpus->shape[1] || queries->shape[1] <= 0) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  if (!out_topk || out_topk->struct_size < sizeof(AtlasTopKOutputV1) ||
      !out_topk->out_indices || !out_topk->out_scores ||
      out_topk->query_count != (uint32_t)queries->shape[0] || out_topk->k == 0u) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }

  uint32_t q_count = (uint32_t)queries->shape[0];
  uint32_t n_count = (uint32_t)corpus->shape[0];
  uint32_t dim = (uint32_t)queries->shape[1];
  uint32_t k = out_topk->k < n_count ? out_topk->k : n_count;
  const float* q_data = (const float*)queries->data_ptr;
  const float* c_data = (const float*)corpus->data_ptr;

  float* c_norms = (float*)malloc((size_t)n_count * sizeof(float));
  if (!c_norms) return ATLAS_STATUS_OUT_OF_MEMORY;
  for (uint32_t n = 0; n < n_count; ++n) {
    double ss = 0.0;
    const float* row = c_data + (size_t)n * dim;
    for (uint32_t d = 0; d < dim; ++d) ss += (double)row[d] * (double)row[d];
    c_norms[n] = (ss > 0.0) ? (float)sqrt(ss) : 1.0f;
  }

  for (uint32_t q = 0; q < q_count; ++q) {
    const float* q_row = q_data + (size_t)q * dim;
    double q_ss = 0.0;
    for (uint32_t d = 0; d < dim; ++d) q_ss += (double)q_row[d] * (double)q_row[d];
    float q_norm = (q_ss > 0.0) ? (float)sqrt(q_ss) : 1.0f;

    uint32_t* dst_idx = out_topk->out_indices + (size_t)q * out_topk->k;
    float* dst_scr = out_topk->out_scores + (size_t)q * out_topk->k;
    for (uint32_t j = 0; j < k; ++j) {
      dst_idx[j] = UINT32_MAX;
      dst_scr[j] = -INFINITY;
    }

    for (uint32_t n = 0; n < n_count; ++n) {
      const float* c_row = c_data + (size_t)n * dim;
      double dot = 0.0;
      for (uint32_t d = 0; d < dim; ++d) dot += (double)q_row[d] * (double)c_row[d];
      float sim = (float)(dot / ((double)q_norm * (double)c_norms[n]));

      /* Canonical deterministic tie order: higher score first, then smaller ordinal n. */
      for (uint32_t j = 0; j < k; ++j) {
        if (sim > dst_scr[j] || (sim == dst_scr[j] && n < dst_idx[j])) {
          for (uint32_t s = k - 1u; s > j; --s) {
            dst_scr[s] = dst_scr[s - 1u];
            dst_idx[s] = dst_idx[s - 1u];
          }
          dst_scr[j] = sim;
          dst_idx[j] = n;
          break;
        }
      }
    }
  }

  free(c_norms);
  return ATLAS_STATUS_OK;
}

static int32_t cpu_mrl_prefix_renorm_f32(
    AtlasContextHandle ctx,
    const AtlasTensorViewV1* input,
    uint32_t output_dim,
    float* out_data,
    uint64_t out_byte_length,
    AtlasStatusRecordV1* out_status) {
  (void)ctx;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
    out_status->message[0] = '\0';
  }
  int32_t in_rc = atlas_validate_tensor_view_v1(input, ATLAS_DEVICE_CPU_HOST);
  if (in_rc != ATLAS_STATUS_OK) return in_rc;
  if (input->dtype != ATLAS_DTYPE_F32 || input->ndim != 2u ||
      input->shape[0] <= 0 || input->shape[1] <= 0 ||
      output_dim == 0u || (int64_t)output_dim > input->shape[1] ||
      !out_data) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  uint64_t rows = (uint64_t)input->shape[0];
  uint64_t in_dim = (uint64_t)input->shape[1];
  uint64_t required_in_bytes = rows * in_dim * sizeof(float);
  uint64_t required_out_bytes = rows * (uint64_t)output_dim * sizeof(float);
  if (input->byte_length < required_in_bytes || out_byte_length < required_out_bytes) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  /* Reject overlapping input/output buffers to guarantee atomic failure semantics. */
  uintptr_t in_start = (uintptr_t)input->data_ptr;
  uintptr_t in_end = in_start + (uintptr_t)required_in_bytes;
  uintptr_t out_start = (uintptr_t)out_data;
  uintptr_t out_end = out_start + (uintptr_t)required_out_bytes;
  if (in_start < out_end && out_start < in_end) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }

  const float* in_f32 = (const float*)input->data_ptr;
  double* inv_norms = (double*)malloc((size_t)rows * sizeof(double));
  if (!inv_norms) return ATLAS_STATUS_OUT_OF_MEMORY;

  /* Pass 1: validate every row's prefix is finite with a positive finite L2 norm before writing. */
  for (uint64_t r = 0; r < rows; ++r) {
    const float* row = in_f32 + (size_t)(r * in_dim);
    double ss = 0.0;
    for (uint32_t d = 0; d < output_dim; ++d) {
      float v = row[d];
      if (!isfinite(v)) {
        free(inv_norms);
        return ATLAS_STATUS_INVALID_ARGUMENT;
      }
      ss += (double)v * (double)v;
    }
    if (!isfinite(ss) || ss <= 0.0) {
      free(inv_norms);
      return ATLAS_STATUS_INVALID_ARGUMENT;
    }
    inv_norms[r] = 1.0 / sqrt(ss);
  }

  /* Pass 2: write normalized prefix rows atomically. */
  for (uint64_t r = 0; r < rows; ++r) {
    const float* src = in_f32 + (size_t)(r * in_dim);
    float* dst = out_data + (size_t)(r * (uint64_t)output_dim);
    double inv = inv_norms[r];
    for (uint32_t d = 0; d < output_dim; ++d) {
      dst[d] = (float)((double)src[d] * inv);
    }
  }
  free(inv_norms);
  return ATLAS_STATUS_OK;
}

static uint32_t cpu_popcnt32(uint32_t x) {
  x = x - ((x >> 1) & 0x55555555u);
  x = (x & 0x33333333u) + ((x >> 2) & 0x33333333u);
  return (((x + (x >> 4)) & 0x0F0F0F0Fu) * 0x01010101u) >> 24;
}

static int32_t cpu_hamming_range_filter(
    AtlasContextHandle ctx,
    const uint32_t* query_words,
    const uint32_t* corpus_words,
    uint32_t n_rows,
    uint32_t words_per_row,
    uint32_t max_dist,
    int32_t* out_indices,
    int32_t* out_distances,
    uint32_t out_capacity,
    uint32_t* out_count,
    AtlasStatusRecordV1* out_status) {
  (void)ctx;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
    out_status->message[0] = '\0';
  }
  if (!query_words || (!corpus_words && n_rows > 0u) || words_per_row == 0u || !out_count) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  uint32_t matched = 0u;
  for (uint32_t i = 0u; i < n_rows; ++i) {
    const uint32_t* row = corpus_words + (size_t)i * (size_t)words_per_row;
    uint32_t dist = 0u;
    for (uint32_t w = 0u; w < words_per_row; ++w) {
      dist += cpu_popcnt32(query_words[w] ^ row[w]);
    }
    if (dist <= max_dist) {
      if (matched >= out_capacity || !out_indices || !out_distances) {
        return ATLAS_STATUS_INVALID_ARGUMENT;
      }
      out_indices[matched] = (int32_t)i;
      out_distances[matched] = (int32_t)dist;
      ++matched;
    }
  }
  *out_count = matched;
  return ATLAS_STATUS_OK;
}

static int32_t cpu_rotate4d_quaternions(
    AtlasContextHandle ctx,
    const float* vectors4d,
    const float* q_left4,
    const float* q_right4,
    uint32_t n_vectors,
    float* out4d,
    AtlasStatusRecordV1* out_status) {
  (void)ctx;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
    out_status->message[0] = '\0';
  }
  if (!q_left4 || !q_right4 || (n_vectors > 0u && (!vectors4d || !out4d))) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  double lnorm = 0.0, rnorm = 0.0;
  for (int i = 0; i < 4; ++i) {
    if (!isfinite(q_left4[i]) || !isfinite(q_right4[i])) return ATLAS_STATUS_INVALID_ARGUMENT;
    lnorm += (double)q_left4[i] * (double)q_left4[i];
    rnorm += (double)q_right4[i] * (double)q_right4[i];
  }
  if (fabs(lnorm - 1.0) > 1e-4 || fabs(rnorm - 1.0) > 1e-4) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  const double lw = q_left4[0], lx = q_left4[1], ly = q_left4[2], lz = q_left4[3];
  const double rw = q_right4[0], rx = -q_right4[1], ry = -q_right4[2], rz = -q_right4[3];
  for (uint32_t i = 0u; i < n_vectors; ++i) {
    const float* v = vectors4d + (size_t)i * 4u;
    const double x = v[0], y = v[1], z = v[2], w = v[3];
    const double tw = lw * x - lx * y - ly * z - lz * w;
    const double tx = lw * y + lx * x + ly * w - lz * z;
    const double ty = lw * z - lx * w + ly * x + lz * y;
    const double tz = lw * w + lx * z - ly * y + lz * x;
    float* o = out4d + (size_t)i * 4u;
    o[0] = (float)(tw * rw - tx * rx - ty * ry - tz * rz);
    o[1] = (float)(tw * rx + tx * rw + ty * rz - tz * ry);
    o[2] = (float)(tw * ry - tx * rz + ty * rw + tz * rx);
    o[3] = (float)(tw * rz + tx * ry - ty * rx + tz * rw);
  }
  return ATLAS_STATUS_OK;
}

static int32_t cpu_nes_lut_filter_mask(
    AtlasContextHandle ctx,
    const uint8_t* lut_bytes,
    uint64_t count,
    uint16_t domain_mask,
    uint32_t* out_indices,
    uint64_t max_out,
    uint64_t* out_matched,
    AtlasStatusRecordV1* out_status) {
  (void)ctx;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
    out_status->message[0] = '\0';
  }
  if ((!lut_bytes && count > 0u) || (!out_indices && max_out > 0u) || !out_matched) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  *out_matched = 0u;
  const uint16_t active_mask = (uint16_t)(domain_mask & 0x07FEu);
  if (active_mask == 0u) return ATLAS_STATUS_OK;

  uint64_t matched = 0u;
  for (uint64_t i = 0u; i < count; ++i) {
    uint8_t b = lut_bytes[i];
    if (b != 0u && b <= 10u && (active_mask & (uint16_t)(1u << b))) {
      if (matched < max_out) {
        out_indices[matched] = (uint32_t)i;
      }
      ++matched;
    }
  }
  *out_matched = matched;
  return (matched <= max_out) ? ATLAS_STATUS_OK : ATLAS_STATUS_INVALID_ARGUMENT;
}

static int32_t cpu_radix_sort_u64(
    AtlasContextHandle ctx,
    const uint64_t* keys_in,
    const uint32_t* ordinals_in,
    uint32_t count,
    uint64_t* keys_out,
    uint32_t* ordinals_out,
    AtlasStatusRecordV1* out_status) {
  (void)ctx;
  if (out_status) {
    out_status->struct_size = (uint32_t)sizeof(AtlasStatusRecordV1);
    out_status->abi_version = atlas_get_abi_version();
    out_status->code = ATLAS_STATUS_OK;
    out_status->message[0] = '\0';
  }
  if (count == 0u) return ATLAS_STATUS_OK;
  if (!keys_in || !ordinals_in || !keys_out || !ordinals_out) {
    return ATLAS_STATUS_INVALID_ARGUMENT;
  }
  if (count == 1u) {
    keys_out[0] = keys_in[0];
    ordinals_out[0] = ordinals_in[0];
    return ATLAS_STATUS_OK;
  }

  uint64_t* tmp_k = (uint64_t*)malloc((size_t)count * sizeof(uint64_t));
  uint32_t* tmp_o = (uint32_t*)malloc((size_t)count * sizeof(uint32_t));
  if (!tmp_k || !tmp_o) {
    free(tmp_k);
    free(tmp_o);
    return ATLAS_STATUS_OUT_OF_MEMORY;
  }

  if (keys_out != keys_in) {
    for (uint32_t i = 0u; i < count; ++i) keys_out[i] = keys_in[i];
  }
  if (ordinals_out != ordinals_in) {
    for (uint32_t i = 0u; i < count; ++i) ordinals_out[i] = ordinals_in[i];
  }

  uint64_t* src_k = keys_out;
  uint32_t* src_o = ordinals_out;
  uint64_t* dst_k = tmp_k;
  uint32_t* dst_o = tmp_o;

  for (unsigned pass = 0u; pass < 8u; ++pass) {
    const unsigned shift = pass * 8u;
    uint32_t counts[256];
    uint32_t offsets[256];
    for (unsigned b = 0u; b < 256u; ++b) counts[b] = 0u;
    for (uint32_t i = 0u; i < count; ++i) {
      counts[(src_k[i] >> shift) & 0xFFu]++;
    }
    uint32_t running = 0u;
    for (unsigned b = 0u; b < 256u; ++b) {
      offsets[b] = running;
      running += counts[b];
    }
    for (uint32_t i = 0u; i < count; ++i) {
      unsigned bucket = (unsigned)((src_k[i] >> shift) & 0xFFu);
      uint32_t pos = offsets[bucket]++;
      dst_k[pos] = src_k[i];
      dst_o[pos] = src_o[i];
    }
    uint64_t* tk = src_k; src_k = dst_k; dst_k = tk;
    uint32_t* to = src_o; src_o = dst_o; dst_o = to;
  }

  free(tmp_k);
  free(tmp_o);
  return ATLAS_STATUS_OK;
}

ATLAS_ABI_EXPORT int32_t atlas_discover_backend_v1(AtlasNativeBackendVTableV1* out_vtable) {
  if (!out_vtable || out_vtable->struct_size < ATLAS_NATIVE_VTABLE_V1_0_SIZE) {
    return ATLAS_STATUS_STRUCT_SIZE_INVALID;
  }
  const uint32_t caller_size = out_vtable->struct_size;
  const uint32_t v1_1_size = (uint32_t)ATLAS_NATIVE_VTABLE_V1_1_SIZE;
  const uint32_t v1_2_size = (uint32_t)ATLAS_NATIVE_VTABLE_V1_2_SIZE;
  const uint32_t v1_3_size = (uint32_t)ATLAS_NATIVE_VTABLE_V1_3_SIZE;
  const uint32_t v1_4_size = (uint32_t)sizeof(AtlasNativeBackendVTableV1);
  const int supports_v1_1 = (caller_size >= v1_1_size);
  const int supports_v1_2 = (caller_size >= v1_2_size);
  const int supports_v1_3 = (caller_size >= v1_3_size);
  const int supports_v1_4 = (caller_size >= v1_4_size);

  out_vtable->struct_size = supports_v1_4
      ? v1_4_size
      : (supports_v1_3 ? v1_3_size : (supports_v1_2 ? v1_2_size : (supports_v1_1 ? v1_1_size : (uint32_t)ATLAS_NATIVE_VTABLE_V1_0_SIZE)));
  out_vtable->abi_version = supports_v1_4
      ? ATLAS_NATIVE_ABI_V1
      : (supports_v1_3 ? ATLAS_NATIVE_ABI_V1_3 : (supports_v1_2 ? ATLAS_NATIVE_ABI_V1_2 : (supports_v1_1 ? ATLAS_NATIVE_ABI_V1_1 : ATLAS_NATIVE_ABI_V1_0)));
  out_vtable->capabilities = ATLAS_CAP_CPU_SIMD | ATLAS_CAP_BATCH_COSINE_TOPK;
  out_vtable->backend_name = "atlas_backend_cpu_topk_v1";
  out_vtable->backend_revision = "v1.4.0";
  out_vtable->create_context = cpu_create_ctx;
  out_vtable->destroy_context = cpu_destroy_ctx;
  out_vtable->batch_cosine_topk = cpu_batch_cosine_topk;
  out_vtable->free_backend_buffer = cpu_free_buf;
  if (supports_v1_1) {
    out_vtable->capabilities |= ATLAS_CAP_MRL_PREFIX_RENORM;
    out_vtable->mrl_prefix_renorm_f32 = cpu_mrl_prefix_renorm_f32;
  }
  if (supports_v1_2) {
    out_vtable->capabilities |= ATLAS_CAP_HAMMING_RANGE_FILTER | ATLAS_CAP_ROTATE4D_QUATERNIONS;
    out_vtable->hamming_range_filter = cpu_hamming_range_filter;
    out_vtable->rotate4d_quaternions = cpu_rotate4d_quaternions;
  }
  if (supports_v1_3) {
    out_vtable->capabilities |= ATLAS_CAP_NES_LUT_FILTER_MASK;
    out_vtable->nes_lut_filter_mask = cpu_nes_lut_filter_mask;
  }
  if (supports_v1_4) {
    out_vtable->capabilities |= ATLAS_CAP_RADIX_SORT;
    out_vtable->radix_sort_u64 = cpu_radix_sort_u64;
  }
  return ATLAS_STATUS_OK;
}
