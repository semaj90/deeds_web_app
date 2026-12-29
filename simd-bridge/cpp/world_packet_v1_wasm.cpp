// Freestanding wasm32 wrapper for world_packet_v1.h (zero libc/STL, zero heap).
// Build (NO -Wl,--export-all; explicit export_name attributes only):
//   clang++ --target=wasm32 -O2 -fno-builtin -nostdlib --no-wasm-opt -std=c++20
//           -Wall -Wextra -Werror -Wl,--no-entry -I simd-bridge/cpp
//           simd-bridge/cpp/world_packet_v1_wasm.cpp -o world_packet_v1.wasm
#include "world_packet_v1.h"

using namespace atlas::psw::v1;

// Freestanding memory intrinsics so LLVM -O2 implicit calls never fail linking under -nostdlib.
extern "C" {

void* memcpy(void* dst, const void* src, size_t n) {
    auto* d = static_cast<uint8_t*>(dst);
    const auto* s = static_cast<const uint8_t*>(src);
    for (size_t i = 0; i < n; ++i) d[i] = s[i];
    return dst;
}

void* memset(void* dst, int v, size_t n) {
    auto* d = static_cast<uint8_t*>(dst);
    const auto byte = static_cast<uint8_t>(v);
    for (size_t i = 0; i < n; ++i) d[i] = byte;
    return dst;
}

int memcmp(const void* a, const void* b, size_t n) {
    const auto* pa = static_cast<const uint8_t*>(a);
    const auto* pb = static_cast<const uint8_t*>(b);
    for (size_t i = 0; i < n; ++i) {
        if (pa[i] != pb[i]) return static_cast<int>(pa[i]) - static_cast<int>(pb[i]);
    }
    return 0;
}

} // extern "C"

namespace {
constexpr uint32_t SCRATCH_CAP_BYTES = 131072u; // 128 KiB per static buffer
alignas(8) uint8_t g_in_buf[SCRATCH_CAP_BYTES];
alignas(8) uint8_t g_out_buf[SCRATCH_CAP_BYTES];
uint8_t g_sha_out[32];
uint32_t g_out_len = 0u;
WorldPacketSummaryCoreV1 g_summary{};
PswErrorCodeV1 g_err = PswErrorCodeV1::Ok;
} // namespace

#define PSW1_WASM_EXPORT(name) extern "C" __attribute__((export_name(name)))

PSW1_WASM_EXPORT("psw1_buffer_cap") uint32_t psw1_buffer_cap() { return SCRATCH_CAP_BYTES; }
PSW1_WASM_EXPORT("psw1_input_ptr") uint8_t* psw1_input_ptr() { return g_in_buf; }
PSW1_WASM_EXPORT("psw1_output_ptr") uint8_t* psw1_output_ptr() { return g_out_buf; }
PSW1_WASM_EXPORT("psw1_output_len") uint32_t psw1_output_len() { return g_out_len; }
PSW1_WASM_EXPORT("psw1_sha256_ptr") uint8_t* psw1_sha256_ptr() { return g_sha_out; }
PSW1_WASM_EXPORT("psw1_error_code") uint32_t psw1_error_code() { return static_cast<uint32_t>(g_err); }

PSW1_WASM_EXPORT("psw1_error_name_ptr") const char* psw1_error_name_ptr(uint32_t code) {
    return error_code_name_v1(static_cast<PswErrorCodeV1>(code));
}

PSW1_WASM_EXPORT("psw1_sha256") uint32_t psw1_sha256(uint32_t in_len) {
    if (in_len > SCRATCH_CAP_BYTES) {
        g_err = PswErrorCodeV1::PacketOverMaxBudget;
        return 0u;
    }
    sha256_bytes_v1(g_in_buf, static_cast<size_t>(in_len), g_sha_out);
    g_err = PswErrorCodeV1::Ok;
    return 1u;
}

PSW1_WASM_EXPORT("psw1_decode") uint32_t psw1_decode(uint32_t in_len) {
    g_out_len = 0u;
    if (in_len > SCRATCH_CAP_BYTES) {
        g_err = PswErrorCodeV1::PacketOverMaxBudget;
        return 0u;
    }
    if (!decode_world_packet_core_v1(g_in_buf, static_cast<size_t>(in_len), g_summary, g_err)) {
        return 0u;
    }
    for (uint32_t i = 0; i < 32u; ++i) g_sha_out[i] = g_summary.payload_sha256[i];
    return 1u;
}

PSW1_WASM_EXPORT("psw1_roundtrip") uint32_t psw1_roundtrip(uint32_t in_len) {
    g_out_len = 0u;
    if (in_len > SCRATCH_CAP_BYTES) {
        g_err = PswErrorCodeV1::PacketOverMaxBudget;
        return 0u;
    }
    size_t written = 0u;
    if (!roundtrip_world_packet_core_v1(
            g_in_buf, static_cast<size_t>(in_len), g_out_buf, SCRATCH_CAP_BYTES, written, g_summary, g_err)) {
        return 0u;
    }
    g_out_len = static_cast<uint32_t>(written);
    for (uint32_t i = 0; i < 32u; ++i) g_sha_out[i] = g_summary.payload_sha256[i];
    return 1u;
}

// Summary accessors: 0=total_bytes, 1=version, 2=grid_count, 3=building_count,
// 4=footprint_count, 5=dict_count, 6=synthetic, 7=inferred, 8=observed, 9=within_target_budget
PSW1_WASM_EXPORT("psw1_summary_u32") uint32_t psw1_summary_u32(uint32_t idx) {
    switch (idx) {
        case 0u: return g_summary.total_bytes;
        case 1u: return g_summary.version;
        case 2u: return g_summary.grid_count;
        case 3u: return g_summary.building_count;
        case 4u: return g_summary.footprint_count;
        case 5u: return g_summary.dict_count;
        case 6u: return g_summary.synthetic_count;
        case 7u: return g_summary.inferred_count;
        case 8u: return g_summary.observed_count;
        case 9u: return g_summary.within_target_budget;
        default: return 0u;
    }
}
