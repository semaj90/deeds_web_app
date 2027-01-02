// Freestanding wasm32 export wrapper for `atlas_xyz10_ci4_c_abi_v1.h` and `atlas_morph_weight_codec_v1.h`.
// Zero libc, zero STL, zero heap, zero LibTorch.
// Build:
//   clang++ --target=wasm32 -std=c++20 -O2 -nostdlib -Wl,--no-entry -Wl,--export-all -Wall -Wextra -Werror simd-bridge/cpp/atlas_codec_c_abi_wasm.cpp -o atlas_codec_c_abi_v1.wasm
#include "atlas_xyz10_ci4_c_abi_v1.h"
#include "atlas_morph_weight_codec_v1.h"

namespace {
alignas(8) uint8_t g_arena[4096] = {};

// Wasm linear-memory offsets are byte offsets. Typed C++ views require explicit
// alignment, and every complete span must fit before a pointer is formed.
constexpr int32_t ATLAS_WASM_ERR_MISALIGNED = -5;

bool atlas_wasm_range_ok(uint32_t offset, uint32_t count, uint32_t element_bytes, uint32_t alignment) {
    const uint32_t arena_bytes = static_cast<uint32_t>(sizeof(g_arena));
    if (offset > arena_bytes) return false;
    if (alignment != 0u && offset % alignment != 0u) return false;
    return count <= (arena_bytes - offset) / element_bytes;
}
} // namespace

extern "C" {

uint8_t* atlas_wasm_arena_ptr(void) { return g_arena; }
uint32_t atlas_wasm_arena_bytes(void) { return static_cast<uint32_t>(sizeof(g_arena)); }
uint32_t atlas_wasm_abi_version(void) { return atlas_geom_abi_version_v1(); }

int32_t atlas_wasm_pack_xyz10(uint32_t in_off, uint32_t count, uint32_t out_off, uint32_t out_cap) {
    if (in_off % alignof(uint32_t) != 0u || out_off % alignof(uint32_t) != 0u) return ATLAS_WASM_ERR_MISALIGNED;
    if (!atlas_wasm_range_ok(in_off, count, 16u, 4u) ||
        !atlas_wasm_range_ok(out_off, out_cap, 4u, 4u)) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;
    return atlas_pack_xyz10_batch_v1(
        reinterpret_cast<const uint32_t*>(g_arena + in_off), count,
        reinterpret_cast<uint32_t*>(g_arena + out_off), out_cap);
}

int32_t atlas_wasm_unpack_xyz10(uint32_t in_off, uint32_t count, uint32_t out_off, uint32_t out_cap_u32) {
    if (in_off % alignof(uint32_t) != 0u || out_off % alignof(uint32_t) != 0u) return ATLAS_WASM_ERR_MISALIGNED;
    if (!atlas_wasm_range_ok(in_off, count, 4u, 4u) ||
        !atlas_wasm_range_ok(out_off, out_cap_u32, 4u, 4u)) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;
    return atlas_unpack_xyz10_batch_v1(
        reinterpret_cast<const uint32_t*>(g_arena + in_off), count,
        reinterpret_cast<uint32_t*>(g_arena + out_off), out_cap_u32);
}

int32_t atlas_wasm_pack_ci4_low(uint32_t in_off, uint32_t count, uint32_t out_off, uint32_t out_cap) {
    const uint32_t packed_bytes = count / 2u + count % 2u;
    if (!atlas_wasm_range_ok(in_off, count, 1u, 1u) ||
        !atlas_wasm_range_ok(out_off, out_cap, 1u, 1u) || out_cap < packed_bytes) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;
    return atlas_pack_ci4_low_nibble_batch_v1(g_arena + in_off, count, g_arena + out_off, out_cap);
}

int32_t atlas_wasm_pack_ci4_high(uint32_t in_off, uint32_t count, uint32_t out_off, uint32_t out_cap) {
    const uint32_t packed_bytes = count / 2u + count % 2u;
    if (!atlas_wasm_range_ok(in_off, count, 1u, 1u) ||
        !atlas_wasm_range_ok(out_off, out_cap, 1u, 1u) || out_cap < packed_bytes) return ATLAS_GEOM_ERR_BUFFER_TOO_SMALL;
    return atlas_pack_ci4_high_nibble_batch_v1(g_arena + in_off, count, g_arena + out_off, out_cap);
}

int32_t atlas_wasm_morph_encode_uint8(uint32_t in_off, uint32_t count, uint32_t out_off, uint32_t out_cap) {
    if (in_off % alignof(double) != 0u) return ATLAS_WASM_ERR_MISALIGNED;
    if (!atlas_wasm_range_ok(in_off, count, sizeof(double), alignof(double)) ||
        !atlas_wasm_range_ok(out_off, out_cap, 1u, 1u)) return -2;
    return atlas_morph_encode_uint8_v1(
        reinterpret_cast<const double*>(g_arena + in_off), count, g_arena + out_off, out_cap);
}

int32_t atlas_wasm_morph_encode_uint4(uint32_t in_off, uint32_t count, uint32_t out_off, uint32_t out_cap) {
    if (in_off % alignof(double) != 0u) return ATLAS_WASM_ERR_MISALIGNED;
    if (!atlas_wasm_range_ok(in_off, count, sizeof(double), alignof(double)) ||
        !atlas_wasm_range_ok(out_off, out_cap, 1u, 1u)) return -2;
    return atlas_morph_encode_uint4_v1(
        reinterpret_cast<const double*>(g_arena + in_off), count, g_arena + out_off, out_cap);
}

} // extern "C"
