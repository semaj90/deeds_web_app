// Freestanding wasm32 wrapper for world_packet_v1.h (zero libc/STL, zero heap).
// Build (NO -Wl,--export-all; explicit export_name attributes only):
//   clang++ --target=wasm32 -O2 -fno-builtin -nostdlib --no-wasm-opt -std=c++20
//           -Wall -Wextra -Werror -Wl,--no-entry -I simd-bridge/cpp
//           simd-bridge/cpp/world_packet_v1_wasm.cpp -o world_packet_v1.wasm
#include "world_packet_v1.h"

using namespace atlas::psw::v1;
using atlas::chr3d::v1::WORLD_PACKET_MAX_BYTES_V1;
using atlas::chr3d::v1::store_u32le_v1;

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
// Dedicated bounds-checked linear-memory arena large enough for two exact max 1 MiB packets
// (input + output) plus 64 KiB scratch so 1,048,576 B and 1,048,577 B boundaries execute directly.
constexpr uint32_t ARENA_BYTES = 2u * WORLD_PACKET_MAX_BYTES_V1 + 65536u; // 2,162,688 B
constexpr uint32_t SCRATCH_CAP_BYTES = WORLD_PACKET_MAX_BYTES_V1;
alignas(8) uint8_t g_arena[ARENA_BYTES];
uint8_t g_sha_out[32];
uint32_t g_out_len = 0u;
WorldPacketSummaryCoreV1 g_summary{};
PswErrorCodeV1 g_err = PswErrorCodeV1::Ok;

// Overflow-safe check that [ptr, ptr + len) lies wholly within g_arena.
inline bool check_arena_span(uint32_t ptr, uint32_t len) noexcept {
    if (ptr > ARENA_BYTES) return false;
    if (len > ARENA_BYTES - ptr) return false;
    return true;
}

inline bool spans_overlap(uint32_t a_ptr, uint32_t a_len, uint32_t b_ptr, uint32_t b_len) noexcept {
    if (a_len == 0u || b_len == 0u) return false;
    // Precondition: both spans already passed check_arena_span.
    return !(a_ptr + a_len <= b_ptr || b_ptr + b_len <= a_ptr);
}

inline bool check_raw_packet_size(uint32_t len) noexcept {
    return len <= WORLD_PACKET_MAX_BYTES_V1;
}
} // namespace

#define PSW1_WASM_EXPORT(name) extern "C" __attribute__((export_name(name)))

// --- Version & geometry constants ---
PSW1_WASM_EXPORT("psw1_version_v1") uint32_t psw1_version_v1() { return PSW_PACKET_VERSION_V1; }
PSW1_WASM_EXPORT("psw1_header_size_v1") uint32_t psw1_header_size_v1() { return static_cast<uint32_t>(PSW_PACKET_HEADER_BYTES_V1); }
PSW1_WASM_EXPORT("psw1_max_packet_bytes_v1") uint32_t psw1_max_packet_bytes_v1() { return WORLD_PACKET_MAX_BYTES_V1; }

PSW1_WASM_EXPORT("psw1_encoded_size_v1") uint32_t psw1_encoded_size_v1(uint32_t payload_len) {
    if (payload_len > WORLD_PACKET_MAX_BYTES_V1 - static_cast<uint32_t>(PSW_PACKET_HEADER_BYTES_V1)) {
        return 0u;
    }
    return static_cast<uint32_t>(PSW_PACKET_HEADER_BYTES_V1) + payload_len;
}

// --- Arena & status accessors ---
PSW1_WASM_EXPORT("psw1_arena_base_v1") uint32_t psw1_arena_base_v1() {
    return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(g_arena));
}
PSW1_WASM_EXPORT("psw1_arena_size_v1") uint32_t psw1_arena_size_v1() { return ARENA_BYTES; }
PSW1_WASM_EXPORT("psw1_buffer_cap") uint32_t psw1_buffer_cap() { return SCRATCH_CAP_BYTES; }
PSW1_WASM_EXPORT("psw1_input_ptr") uint8_t* psw1_input_ptr() { return g_arena; }
PSW1_WASM_EXPORT("psw1_output_ptr") uint8_t* psw1_output_ptr() { return g_arena + WORLD_PACKET_MAX_BYTES_V1; }
PSW1_WASM_EXPORT("psw1_output_len") uint32_t psw1_output_len() { return g_out_len; }
PSW1_WASM_EXPORT("psw1_sha256_ptr") uint8_t* psw1_sha256_ptr() { return g_sha_out; }
PSW1_WASM_EXPORT("psw1_error_code") uint32_t psw1_error_code() { return static_cast<uint32_t>(g_err); }
PSW1_WASM_EXPORT("psw1_error_name_ptr") const char* psw1_error_name_ptr(uint32_t code) {
    return error_code_name_v1(static_cast<PswErrorCodeV1>(code));
}

// --- Overflow-safe offset-based ABI (offsets relative to psw1_arena_base_v1) ---
PSW1_WASM_EXPORT("psw1_validate_v1") int32_t psw1_validate_v1(uint32_t src_off, uint32_t src_len) {
    if (!check_arena_span(src_off, src_len)) { g_err = PswErrorCodeV1::BoundsInvalid; return -1; }
    if (!decode_world_packet_core_v1(g_arena + src_off, static_cast<size_t>(src_len), g_summary, g_err)) {
        return -static_cast<int32_t>(g_err);
    }
    for (uint32_t i = 0; i < 32u; ++i) g_sha_out[i] = g_summary.payload_sha256[i];
    return 0;
}

PSW1_WASM_EXPORT("psw1_decode_header_v1") int32_t psw1_decode_header_v1(
    uint32_t src_off, uint32_t src_len, uint32_t dst_off, uint32_t dst_cap
) {
    if (!check_arena_span(src_off, src_len) || !check_arena_span(dst_off, dst_cap)) {
        g_err = PswErrorCodeV1::BoundsInvalid;
        return -1;
    }
    if (spans_overlap(src_off, src_len, dst_off, dst_cap)) {
        g_err = PswErrorCodeV1::OverlappingBuffers;
        return -1;
    }
    if (dst_cap < PSW_PACKET_HEADER_BYTES_V1) {
        g_err = PswErrorCodeV1::OutputBufferTooSmall;
        return -1;
    }
    if (!decode_world_packet_core_v1(g_arena + src_off, static_cast<size_t>(src_len), g_summary, g_err)) {
        return -static_cast<int32_t>(g_err);
    }
    detail::copy_bytes(g_arena + dst_off, g_arena + src_off, PSW_PACKET_HEADER_BYTES_V1);
    for (uint32_t i = 0; i < 32u; ++i) g_sha_out[i] = g_summary.payload_sha256[i];
    return 0;
}

// Re-encode a validated PSW1 packet from src_off..src_len into dst_off..dst_cap (no partial write).
PSW1_WASM_EXPORT("psw1_encode_v1") int32_t psw1_encode_v1(
    uint32_t src_off, uint32_t src_len, uint32_t dst_off, uint32_t dst_cap, uint32_t out_len_off
) {
    if (!check_arena_span(src_off, src_len)
        || !check_arena_span(dst_off, dst_cap)
        || !check_arena_span(out_len_off, 4u)) {
        g_err = PswErrorCodeV1::BoundsInvalid;
        return -1;
    }
    if (spans_overlap(src_off, src_len, dst_off, dst_cap)
        || spans_overlap(out_len_off, 4u, src_off, src_len)
        || spans_overlap(out_len_off, 4u, dst_off, dst_cap)) {
        g_err = PswErrorCodeV1::OverlappingBuffers;
        return -1;
    }
    size_t written = 0u;
    if (!roundtrip_world_packet_core_v1(
            g_arena + src_off, static_cast<size_t>(src_len),
            g_arena + dst_off, static_cast<size_t>(dst_cap),
            written, g_summary, g_err)) {
        return -static_cast<int32_t>(g_err);
    }
    store_u32le_v1(g_arena + out_len_off, static_cast<uint32_t>(written));
    g_out_len = static_cast<uint32_t>(written);
    for (uint32_t i = 0; i < 32u; ++i) g_sha_out[i] = g_summary.payload_sha256[i];
    return 0;
}

PSW1_WASM_EXPORT("psw1_sha256_v1") int32_t psw1_sha256_v1(
    uint32_t src_off, uint32_t src_len, uint32_t dst_off, uint32_t dst_cap
) {
    if (!check_arena_span(src_off, src_len) || !check_arena_span(dst_off, dst_cap)) {
        g_err = PswErrorCodeV1::BoundsInvalid;
        return -1;
    }
    if (dst_cap < 32u) { g_err = PswErrorCodeV1::OutputBufferTooSmall; return -1; }
    if (spans_overlap(src_off, src_len, dst_off, dst_cap)) {
        g_err = PswErrorCodeV1::OverlappingBuffers;
        return -1;
    }
    sha256_bytes_v1(g_arena + src_off, static_cast<size_t>(src_len), g_arena + dst_off);
    g_err = PswErrorCodeV1::Ok;
    return 0;
}

PSW1_WASM_EXPORT("psw1_sha256_repeat_v1") int32_t psw1_sha256_repeat_v1(
    uint32_t byte_val, uint32_t count, uint32_t dst_off, uint32_t dst_cap
) {
    if (!check_arena_span(dst_off, dst_cap)) { g_err = PswErrorCodeV1::BoundsInvalid; return -1; }
    if (dst_cap < 32u) { g_err = PswErrorCodeV1::OutputBufferTooSmall; return -1; }
    sha256_repeat_byte_v1(static_cast<uint8_t>(byte_val & 0xFFu), static_cast<size_t>(count), g_arena + dst_off);
    g_err = PswErrorCodeV1::Ok;
    return 0;
}

// --- Compatibility wrappers matching existing 6-way parity suite ---
PSW1_WASM_EXPORT("psw1_sha256") uint32_t psw1_sha256(uint32_t in_len) {
    if (!check_raw_packet_size(in_len)) { g_err = PswErrorCodeV1::PacketOverMaxBudget; return 0u; }
    sha256_bytes_v1(g_arena, static_cast<size_t>(in_len), g_sha_out);
    g_err = PswErrorCodeV1::Ok;
    return 1u;
}

PSW1_WASM_EXPORT("psw1_decode") uint32_t psw1_decode(uint32_t in_len) {
    g_out_len = 0u;
    if (!check_raw_packet_size(in_len)) { g_err = PswErrorCodeV1::PacketOverMaxBudget; return 0u; }
    if (!decode_world_packet_core_v1(g_arena, static_cast<size_t>(in_len), g_summary, g_err)) return 0u;
    for (uint32_t i = 0; i < 32u; ++i) g_sha_out[i] = g_summary.payload_sha256[i];
    return 1u;
}

PSW1_WASM_EXPORT("psw1_roundtrip") uint32_t psw1_roundtrip(uint32_t in_len) {
    g_out_len = 0u;
    if (!check_raw_packet_size(in_len)) { g_err = PswErrorCodeV1::PacketOverMaxBudget; return 0u; }
    size_t written = 0u;
    if (!roundtrip_world_packet_core_v1(
            g_arena, static_cast<size_t>(in_len),
            g_arena + WORLD_PACKET_MAX_BYTES_V1, SCRATCH_CAP_BYTES,
            written, g_summary, g_err)) {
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
