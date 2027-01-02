// Freestanding wasm32 export wrapper for `atlas_eg2_quant_v1.h` (QNT-07).
// Arena is 16,384 B so full 768D FP32 vectors (3,072 B) + blockwise INT4 (480 B) +
// binary sign (96 B) fit comfortably in a single call.
// Build:
//   clang++ --target=wasm32 -std=c++20 -O2 -nostdlib --no-wasm-opt -Wall -Wextra -Werror \
//     -Wl,--no-entry -Wl,--export-all simd-bridge/cpp/atlas_eg2_quant_wasm.cpp -o .tmp/atlas_eg2_quant_v1.wasm
#include "atlas_eg2_quant_v1.h"

namespace {
alignas(16) uint8_t g_arena[16384] = {};
} // namespace

extern "C" {

uint8_t* atlas_eg2_wasm_arena_ptr(void) { return g_arena; }
uint32_t atlas_eg2_wasm_arena_bytes(void) { return static_cast<uint32_t>(sizeof(g_arena)); }
uint32_t atlas_eg2_wasm_abi_version(void) { return atlas_eg2_quant_abi_version_v1(); }

int32_t atlas_eg2_wasm_pack_int4_fixed(uint32_t in_off, uint32_t count, float scale, uint32_t out_off, uint32_t out_cap) {
    if (in_off > sizeof(g_arena) || out_off > sizeof(g_arena)) return ATLAS_EG2_QUANT_ERR_CAP;
    return atlas_eg2_pack_int4_fixed_scale_v1(
        reinterpret_cast<const float*>(g_arena + in_off), count, scale, g_arena + out_off, out_cap);
}

int32_t atlas_eg2_wasm_pack_int4_blockwise(
    uint32_t in_off, uint32_t dim, uint32_t block_size,
    uint32_t out_codes_off, uint32_t codes_cap,
    uint32_t out_scales_off, uint32_t scales_cap
) {
    if (in_off > sizeof(g_arena) || out_codes_off > sizeof(g_arena) || out_scales_off > sizeof(g_arena)) {
        return ATLAS_EG2_QUANT_ERR_CAP;
    }
    return atlas_eg2_pack_int4_blockwise_v1(
        reinterpret_cast<const float*>(g_arena + in_off), dim, block_size,
        g_arena + out_codes_off, codes_cap,
        reinterpret_cast<float*>(g_arena + out_scales_off), scales_cap);
}

int32_t atlas_eg2_wasm_pack_binary_sign(uint32_t in_off, uint32_t dim, uint32_t out_off, uint32_t out_cap) {
    if (in_off > sizeof(g_arena) || out_off > sizeof(g_arena)) return ATLAS_EG2_QUANT_ERR_CAP;
    return atlas_eg2_pack_binary_sign_v1(
        reinterpret_cast<const float*>(g_arena + in_off), dim, g_arena + out_off, out_cap);
}

uint32_t atlas_eg2_wasm_hamming(uint32_t a_off, uint32_t b_off, uint32_t nbytes) {
    if (a_off > sizeof(g_arena) || b_off > sizeof(g_arena)) return 0xFFFFFFFFu;
    if (nbytes > sizeof(g_arena) - a_off || nbytes > sizeof(g_arena) - b_off) return 0xFFFFFFFFu;
    return atlas_eg2_hamming_distance_v1(g_arena + a_off, g_arena + b_off, nbytes);
}

} // extern "C"
