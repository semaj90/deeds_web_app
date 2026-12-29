#pragma once
/**
 * PSW-08 / PSW-19: C++20 zero-dependency header for portable `PSW1` Procedural Spatial World
 * packets matching `sveltekit-frontend/src/lib/spatial/world-packet-v1.ts` and
 * `python/atlas_compute/world_packet_v1.py`.
 *
 * Layered cleanly for both hosted C++20 (`MSVC`, `clang++`, `WSL g++`) and freestanding
 * `clang++ --target=wasm32 -nostdlib --no-wasm-opt`:
 *   1. Zero-STL pointer/length core (`decode_world_packet_core_v1`,
 *      `roundtrip_world_packet_core_v1`, `sha256_bytes_v1`, `error_code_name_v1`).
 *   2. Hosted convenience API (`WorldPacketV1`, `decode_world_packet_v1`,
 *      `encode_world_packet_v1`, `sha256_hex_v1`) gated off when
 *      `defined(__wasm__) && !defined(__EMSCRIPTEN__)`.
 */
#if defined(__wasm__) && !defined(__EMSCRIPTEN__)
#include <stddef.h>
#include <stdint.h>
namespace std { using ::size_t; }
#define ATLAS_PSW_FREESTANDING_WASM 1
#else
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <set>
#include <string>
#include <vector>
#define ATLAS_PSW_FREESTANDING_WASM 0
#endif

#include "chr3d_world_tile_codec_v1.h"

namespace atlas::psw::v1 {

inline constexpr uint32_t PSW_PACKET_MAGIC_V1          = 0x31575350u; // 'PSW1' LE
inline constexpr uint16_t PSW_PACKET_VERSION_V1        = 1u;
inline constexpr std::size_t PSW_PACKET_HEADER_BYTES_V1 = 80u;
inline constexpr uint16_t UNBOUND_EVIDENCE_ORDINAL_V1  = 0xFFFFu;
inline constexpr std::size_t PSW_MAX_DICT_ENTRIES_CORE_V1 = 1024u;

enum class PswErrorCodeV1 : uint32_t {
    Ok = 0,
    PacketTooShort,
    PacketOverMaxBudget,
    BadMagic,
    UnsupportedVersion,
    HeaderReservedNonzero,
    PayloadSha256Mismatch,
    AnchorNotFinite,
    TileWidthInvalid,
    QuantBitsInvalid,
    GridTruncated,
    GridBlobTruncated,
    GridPackedLengthMismatch,
    GridNonzeroTailBits,
    SectionLengthMismatch,
    InvalidSourceClass,
    FootprintTruncatedHeader,
    FootprintTruncatedEntry,
    FootprintTooFewVertices,
    FootprintTruncatedVerts,
    FootprintNonFiniteVert,
    FootprintTrailingBytes,
    EvidenceDictTruncatedHeader,
    EvidenceDictTruncatedEntry,
    EvidenceOrdinalInvalidOrDup,
    EvidenceDictTruncatedPayload,
    EvidenceDictInvalidEntry,
    EvidenceDictTrailingBytes,
    EvidenceDictCapacityExceeded,
    ObservedMissingEvidence,
    UnknownEvidenceOrdinal,
    OutputBufferTooSmall,
    BoundsInvalid,
    OverlappingBuffers
};

constexpr const char* error_code_name_v1(PswErrorCodeV1 code) noexcept {
    switch (code) {
        case PswErrorCodeV1::Ok: return "OK";
        case PswErrorCodeV1::PacketTooShort: return "PSW_PACKET_TOO_SHORT";
        case PswErrorCodeV1::PacketOverMaxBudget: return "PSW_PACKET_OVER_MAX_BUDGET";
        case PswErrorCodeV1::BadMagic: return "PSW_PACKET_BAD_MAGIC";
        case PswErrorCodeV1::UnsupportedVersion: return "PSW_PACKET_UNSUPPORTED_VERSION";
        case PswErrorCodeV1::HeaderReservedNonzero: return "PSW_HEADER_RESERVED_NONZERO";
        case PswErrorCodeV1::PayloadSha256Mismatch: return "PSW_PAYLOAD_SHA256_MISMATCH";
        case PswErrorCodeV1::AnchorNotFinite: return "PSW_ANCHOR_NOT_FINITE";
        case PswErrorCodeV1::TileWidthInvalid: return "PSW_TILE_WIDTH_INVALID";
        case PswErrorCodeV1::QuantBitsInvalid: return "PSW_QUANT_BITS_INVALID";
        case PswErrorCodeV1::GridTruncated: return "PSW_GRID_TRUNCATED";
        case PswErrorCodeV1::GridBlobTruncated: return "PSW_GRID_BLOB_TRUNCATED";
        case PswErrorCodeV1::GridPackedLengthMismatch: return "PSW_GRID_PACKED_LENGTH_MISMATCH";
        case PswErrorCodeV1::GridNonzeroTailBits: return "PSW_GRID_NONZERO_TAIL_BITS";
        case PswErrorCodeV1::SectionLengthMismatch: return "PSW_SECTION_LENGTH_MISMATCH";
        case PswErrorCodeV1::InvalidSourceClass: return "PSW_INVALID_SOURCE_CLASS";
        case PswErrorCodeV1::FootprintTruncatedHeader: return "FOOTPRINT_STREAM_TRUNCATED_HEADER";
        case PswErrorCodeV1::FootprintTruncatedEntry: return "FOOTPRINT_STREAM_TRUNCATED_ENTRY";
        case PswErrorCodeV1::FootprintTooFewVertices: return "FOOTPRINT_TOO_FEW_VERTICES";
        case PswErrorCodeV1::FootprintTruncatedVerts: return "FOOTPRINT_STREAM_TRUNCATED_VERTS";
        case PswErrorCodeV1::FootprintNonFiniteVert: return "FOOTPRINT_NON_FINITE_VERT";
        case PswErrorCodeV1::FootprintTrailingBytes: return "FOOTPRINT_STREAM_TRAILING_BYTES";
        case PswErrorCodeV1::EvidenceDictTruncatedHeader: return "EVIDENCE_DICT_TRUNCATED_HEADER";
        case PswErrorCodeV1::EvidenceDictTruncatedEntry: return "EVIDENCE_DICT_TRUNCATED_ENTRY";
        case PswErrorCodeV1::EvidenceOrdinalInvalidOrDup: return "EVIDENCE_ORDINAL_INVALID_OR_DUP";
        case PswErrorCodeV1::EvidenceDictTruncatedPayload: return "EVIDENCE_DICT_TRUNCATED_PAYLOAD";
        case PswErrorCodeV1::EvidenceDictInvalidEntry: return "EVIDENCE_DICT_INVALID_ENTRY";
        case PswErrorCodeV1::EvidenceDictTrailingBytes: return "EVIDENCE_DICT_TRAILING_BYTES";
        case PswErrorCodeV1::EvidenceDictCapacityExceeded: return "EVIDENCE_DICT_CAPACITY_EXCEEDED";
        case PswErrorCodeV1::ObservedMissingEvidence: return "PSW_OBSERVED_MISSING_EVIDENCE";
        case PswErrorCodeV1::UnknownEvidenceOrdinal: return "PSW_UNKNOWN_EVIDENCE_ORDINAL";
        case PswErrorCodeV1::OutputBufferTooSmall: return "PSW_OUTPUT_BUFFER_TOO_SMALL";
        case PswErrorCodeV1::BoundsInvalid: return "PSW_BOUNDS_INVALID";
        case PswErrorCodeV1::OverlappingBuffers: return "PSW_OVERLAPPING_BUFFERS";
    }
    return "PSW_UNKNOWN_ERROR";
}

struct WorldPacketSummaryCoreV1 {
    uint16_t version = 0;
    uint16_t flags = 0;
    uint32_t tile_width_m_bits = 0;
    uint8_t quant_bits = 0;
    uint16_t grid_count = 0;
    uint64_t anchor_lat_bits = 0;
    uint64_t anchor_lon_bits = 0;
    uint32_t building_count = 0;
    uint32_t footprint_count = 0;
    uint32_t footprint_len = 0;
    uint32_t dict_count = 0;
    uint32_t dict_len = 0;
    uint32_t synthetic_count = 0;
    uint32_t inferred_count = 0;
    uint32_t observed_count = 0;
    uint32_t total_bytes = 0;
    uint8_t payload_sha256[32] = {};
    uint8_t within_target_budget = 0;
};

namespace detail {

inline uint32_t rotr32(uint32_t x, uint32_t n) noexcept {
    return (x >> n) | (x << (32u - n));
}

inline uint32_t load_u32be(const uint8_t* p) noexcept {
    return (static_cast<uint32_t>(p[0]) << 24u)
         | (static_cast<uint32_t>(p[1]) << 16u)
         | (static_cast<uint32_t>(p[2]) << 8u)
         |  static_cast<uint32_t>(p[3]);
}

inline void store_u32be(uint8_t* p, uint32_t v) noexcept {
    p[0] = static_cast<uint8_t>((v >> 24u) & 0xFFu);
    p[1] = static_cast<uint8_t>((v >> 16u) & 0xFFu);
    p[2] = static_cast<uint8_t>((v >> 8u) & 0xFFu);
    p[3] = static_cast<uint8_t>(v & 0xFFu);
}

inline uint64_t load_u64le(const uint8_t* p) noexcept {
    return static_cast<uint64_t>(atlas::chr3d::v1::load_u32le_v1(p))
         | (static_cast<uint64_t>(atlas::chr3d::v1::load_u32le_v1(p + 4)) << 32u);
}

inline void store_u64le(uint8_t* p, uint64_t u) noexcept {
    atlas::chr3d::v1::store_u32le_v1(p, static_cast<uint32_t>(u & 0xFFFFFFFFu));
    atlas::chr3d::v1::store_u32le_v1(p + 4, static_cast<uint32_t>(u >> 32u));
}

inline bool is_finite_f32_bits(uint32_t bits) noexcept {
    return (bits & 0x7F800000u) != 0x7F800000u;
}

inline bool is_positive_finite_f32_bits(uint32_t bits) noexcept {
    if (!is_finite_f32_bits(bits)) return false;
    if ((bits & 0x80000000u) != 0u) return false; // negative or -0.0f
    return (bits & 0x7FFFFFFFu) != 0u;            // reject +0.0f
}

inline bool is_finite_f64_bits(uint64_t bits) noexcept {
    return (bits & 0x7FF0000000000000ULL) != 0x7FF0000000000000ULL;
}

inline void copy_bytes(uint8_t* dst, const uint8_t* src, std::size_t n) noexcept {
    for (std::size_t i = 0; i < n; ++i) dst[i] = src[i];
}

inline bool bytes_equal(const uint8_t* a, const uint8_t* b, std::size_t n) noexcept {
    uint8_t diff = 0u;
    for (std::size_t i = 0; i < n; ++i) diff |= static_cast<uint8_t>(a[i] ^ b[i]);
    return diff == 0u;
}

inline void sha256_compress(uint32_t h[8], const uint8_t block[64]) noexcept {
    static constexpr uint32_t k[64] = {
        0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
        0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
        0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
        0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
        0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
        0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
        0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
        0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
    };
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) w[i] = load_u32be(block + i * 4);
    for (int i = 16; i < 64; ++i) {
        const uint32_t s0 = rotr32(w[i - 15], 7u) ^ rotr32(w[i - 15], 18u) ^ (w[i - 15] >> 3u);
        const uint32_t s1 = rotr32(w[i - 2], 17u) ^ rotr32(w[i - 2], 19u) ^ (w[i - 2] >> 10u);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = h[0], b = h[1], c = h[2], d = h[3];
    uint32_t e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; ++i) {
        const uint32_t S1 = rotr32(e, 6u) ^ rotr32(e, 11u) ^ rotr32(e, 25u);
        const uint32_t ch = (e & f) ^ (~e & g);
        const uint32_t temp1 = hh + S1 + ch + k[i] + w[i];
        const uint32_t S0 = rotr32(a, 2u) ^ rotr32(a, 13u) ^ rotr32(a, 22u);
        const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        const uint32_t temp2 = S0 + maj;
        hh = g; g = f; f = e; e = d + temp1;
        d = c; c = b; b = a; a = temp1 + temp2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d;
    h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
}

inline bool is_valid_bits_per_cell(uint8_t b) noexcept {
    return b == 1u || b == 2u || b == 4u || b == 8u || b == 16u;
}

inline bool is_hex64_lower_bytes(const uint8_t* p, std::size_t n) noexcept {
    if (n != 64u) return false;
    for (std::size_t i = 0; i < 64u; ++i) {
        const uint8_t c = p[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

inline bool is_non_blank_bytes(const uint8_t* p, std::size_t n) noexcept {
    for (std::size_t i = 0; i < n; ++i) {
        if (p[i] > 0x20u) return true;
    }
    return false;
}

inline bool expected_packed_bytes(uint16_t width, uint16_t height, uint8_t bpc, std::size_t& out_len) noexcept {
    if (width == 0u || height == 0u || !is_valid_bits_per_cell(bpc)) return false;
    const uint64_t total_bits = static_cast<uint64_t>(width) * static_cast<uint64_t>(height) * static_cast<uint64_t>(bpc);
    out_len = static_cast<std::size_t>((total_bits + 7ULL) / 8ULL);
    return true;
}

inline bool check_tail_zero(const uint8_t* blob, std::size_t len, uint16_t width, uint16_t height, uint8_t bpc) noexcept {
    if (bpc == 8u || bpc == 16u || len == 0u) return true;
    const uint64_t used_bits = static_cast<uint64_t>(width) * static_cast<uint64_t>(height) * static_cast<uint64_t>(bpc);
    const uint64_t tail_bits = static_cast<uint64_t>(len) * 8ULL - used_bits;
    if (tail_bits == 0ULL) return true;
    const uint32_t last_used = static_cast<uint32_t>(8ULL - tail_bits);
    const uint8_t tail_mask = static_cast<uint8_t>(((1u << tail_bits) - 1u) << last_used);
    return (blob[len - 1u] & tail_mask) == 0u;
}

inline bool ordinal_in_table(const uint16_t* table, std::size_t count, uint16_t ord) noexcept {
    for (std::size_t i = 0; i < count; ++i) {
        if (table[i] == ord) return true;
    }
    return false;
}

} // namespace detail

struct Sha256CtxV1 {
    uint32_t h[8];
    uint8_t buf[64];
    std::size_t buf_len;
    uint64_t total_len;
};

inline void sha256_init_v1(Sha256CtxV1& ctx) noexcept {
    ctx.h[0] = 0x6a09e667u; ctx.h[1] = 0xbb67ae85u; ctx.h[2] = 0x3c6ef372u; ctx.h[3] = 0xa54ff53au;
    ctx.h[4] = 0x510e527fu; ctx.h[5] = 0x9b05688cu; ctx.h[6] = 0x1f83d9abu; ctx.h[7] = 0x5be0cd19u;
    ctx.buf_len = 0u;
    ctx.total_len = 0u;
}

inline void sha256_update_v1(Sha256CtxV1& ctx, const uint8_t* data, std::size_t len) noexcept {
    ctx.total_len += static_cast<uint64_t>(len);
    std::size_t off = 0u;
    if (ctx.buf_len > 0u) {
        const std::size_t need = 64u - ctx.buf_len;
        const std::size_t take = (len < need) ? len : need;
        detail::copy_bytes(ctx.buf + ctx.buf_len, data, take);
        ctx.buf_len += take;
        off += take;
        if (ctx.buf_len == 64u) {
            detail::sha256_compress(ctx.h, ctx.buf);
            ctx.buf_len = 0u;
        }
    }
    while (off + 64u <= len) {
        detail::sha256_compress(ctx.h, data + off);
        off += 64u;
    }
    if (off < len) {
        const std::size_t rem = len - off;
        detail::copy_bytes(ctx.buf, data + off, rem);
        ctx.buf_len = rem;
    }
}

inline void sha256_final_v1(Sha256CtxV1& ctx, uint8_t out32[32]) noexcept {
    uint8_t tail[128];
    for (std::size_t i = 0; i < 128u; ++i) tail[i] = 0u;
    if (ctx.buf_len > 0u) detail::copy_bytes(tail, ctx.buf, ctx.buf_len);
    tail[ctx.buf_len] = 0x80u;
    const std::size_t pad_len = (ctx.buf_len < 56u) ? 64u : 128u;
    const uint64_t bit_len = ctx.total_len * 8ULL;
    for (int i = 0; i < 8; ++i) {
        tail[pad_len - 1 - i] = static_cast<uint8_t>((bit_len >> (i * 8)) & 0xFFu);
    }
    detail::sha256_compress(ctx.h, tail);
    if (pad_len == 128u) detail::sha256_compress(ctx.h, tail + 64);
    for (int i = 0; i < 8; ++i) detail::store_u32be(out32 + i * 4, ctx.h[i]);
}

inline void sha256_bytes_v1(const uint8_t* data, std::size_t len, uint8_t out32[32]) noexcept {
    Sha256CtxV1 ctx;
    sha256_init_v1(ctx);
    if (len > 0u) sha256_update_v1(ctx, data, len);
    sha256_final_v1(ctx, out32);
}

inline void sha256_repeat_byte_v1(uint8_t byte_val, std::size_t count, uint8_t out32[32]) noexcept {
    uint8_t chunk[64];
    for (std::size_t i = 0; i < 64u; ++i) chunk[i] = byte_val;
    Sha256CtxV1 ctx;
    sha256_init_v1(ctx);
    std::size_t rem = count;
    while (rem >= 64u) {
        sha256_update_v1(ctx, chunk, 64u);
        rem -= 64u;
    }
    if (rem > 0u) sha256_update_v1(ctx, chunk, rem);
    sha256_final_v1(ctx, out32);
}

/** Zero-STL pointer/length `PSW1` validator & summary decoder (works in freestanding `wasm32`). */
inline bool decode_world_packet_core_v1(
    const uint8_t* data,
    std::size_t len,
    WorldPacketSummaryCoreV1& out,
    PswErrorCodeV1& err
) noexcept {
    using namespace atlas::chr3d::v1;
    out = WorldPacketSummaryCoreV1{};
    err = PswErrorCodeV1::Ok;

    if (len < PSW_PACKET_HEADER_BYTES_V1) { err = PswErrorCodeV1::PacketTooShort; return false; }
    if (len > WORLD_PACKET_MAX_BYTES_V1) { err = PswErrorCodeV1::PacketOverMaxBudget; return false; }
    if (load_u32le_v1(data + 0) != PSW_PACKET_MAGIC_V1) { err = PswErrorCodeV1::BadMagic; return false; }

    const uint16_t version = load_u16le_v1(data + 4);
    if (version != PSW_PACKET_VERSION_V1) { err = PswErrorCodeV1::UnsupportedVersion; return false; }
    if (data[13] != 0u) { err = PswErrorCodeV1::HeaderReservedNonzero; return false; }
    for (std::size_t r = 44u; r < 48u; ++r) {
        if (data[r] != 0u) { err = PswErrorCodeV1::HeaderReservedNonzero; return false; }
    }

    uint8_t actual_sha[32];
    sha256_bytes_v1(data + PSW_PACKET_HEADER_BYTES_V1, len - PSW_PACKET_HEADER_BYTES_V1, actual_sha);
    if (!detail::bytes_equal(actual_sha, data + 48, 32u)) {
        err = PswErrorCodeV1::PayloadSha256Mismatch;
        return false;
    }

    out.version = version;
    out.flags = load_u16le_v1(data + 6);
    out.tile_width_m_bits = load_u32le_v1(data + 8);
    out.quant_bits = data[12];
    out.grid_count = load_u16le_v1(data + 14);
    out.anchor_lat_bits = detail::load_u64le(data + 16);
    out.anchor_lon_bits = detail::load_u64le(data + 24);
    out.building_count = load_u32le_v1(data + 32);
    out.footprint_len = load_u32le_v1(data + 36);
    out.dict_len = load_u32le_v1(data + 40);
    detail::copy_bytes(out.payload_sha256, actual_sha, 32u);
    out.total_bytes = static_cast<uint32_t>(len);
    out.within_target_budget = (len <= WORLD_PACKET_TARGET_BYTES_V1) ? 1u : 0u;

    if (!detail::is_finite_f64_bits(out.anchor_lat_bits) || !detail::is_finite_f64_bits(out.anchor_lon_bits)) {
        err = PswErrorCodeV1::AnchorNotFinite;
        return false;
    }
    if (!detail::is_positive_finite_f32_bits(out.tile_width_m_bits)) {
        err = PswErrorCodeV1::TileWidthInvalid;
        return false;
    }
    if (out.quant_bits < 1u || out.quant_bits > 16u) {
        err = PswErrorCodeV1::QuantBitsInvalid;
        return false;
    }

    std::size_t off = PSW_PACKET_HEADER_BYTES_V1;
    for (uint16_t i = 0; i < out.grid_count; ++i) {
        if (off + 10u > len) { err = PswErrorCodeV1::GridTruncated; return false; }
        const uint8_t bpc = data[off + 1];
        const uint16_t w = load_u16le_v1(data + off + 2);
        const uint16_t h = load_u16le_v1(data + off + 4);
        const uint32_t blob_len = load_u32le_v1(data + off + 6);
        off += 10u;
        if (off + blob_len > len) { err = PswErrorCodeV1::GridBlobTruncated; return false; }
        std::size_t expected_len = 0;
        if (!detail::expected_packed_bytes(w, h, bpc, expected_len) || blob_len != expected_len) {
            err = PswErrorCodeV1::GridPackedLengthMismatch;
            return false;
        }
        if (!detail::check_tail_zero(data + off, blob_len, w, h, bpc)) {
            err = PswErrorCodeV1::GridNonzeroTailBits;
            return false;
        }
        off += blob_len;
    }

    const std::size_t building_stride = BUILDING_DESCRIPTOR_BYTES_V1 + 2u;
    const uint64_t rem_needed = static_cast<uint64_t>(out.building_count) * static_cast<uint64_t>(building_stride)
                              + static_cast<uint64_t>(out.footprint_len)
                              + static_cast<uint64_t>(out.dict_len);
    if (static_cast<uint64_t>(off) + rem_needed != static_cast<uint64_t>(len)) {
        err = PswErrorCodeV1::SectionLengthMismatch;
        return false;
    }

    const std::size_t buildings_off = off;
    for (uint32_t i = 0; i < out.building_count; ++i) {
        const uint8_t sc = data[off + 19u];
        if (!is_valid_source_class_v1(sc)) { err = PswErrorCodeV1::InvalidSourceClass; return false; }
        if (sc == 0u) ++out.synthetic_count;
        else if (sc == 1u) ++out.inferred_count;
        else ++out.observed_count;
        off += building_stride;
    }

    // Footprints
    const std::size_t fp_end = off + out.footprint_len;
    if (out.footprint_len < 4u) { err = PswErrorCodeV1::FootprintTruncatedHeader; return false; }
    out.footprint_count = load_u32le_v1(data + off);
    off += 4u;
    for (uint32_t i = 0; i < out.footprint_count; ++i) {
        if (off + 6u > fp_end) { err = PswErrorCodeV1::FootprintTruncatedEntry; return false; }
        const uint16_t n = load_u16le_v1(data + off + 4u);
        off += 6u;
        if (n < 3u) { err = PswErrorCodeV1::FootprintTooFewVertices; return false; }
        if (off + static_cast<std::size_t>(n) * 8u > fp_end) {
            err = PswErrorCodeV1::FootprintTruncatedVerts;
            return false;
        }
        for (uint16_t j = 0; j < n; ++j) {
            if (!detail::is_finite_f32_bits(load_u32le_v1(data + off))
                || !detail::is_finite_f32_bits(load_u32le_v1(data + off + 4u))) {
                err = PswErrorCodeV1::FootprintNonFiniteVert;
                return false;
            }
            off += 8u;
        }
    }
    if (off != fp_end) { err = PswErrorCodeV1::FootprintTrailingBytes; return false; }

    // Evidence dictionary (fixed stack table — zero heap allocation)
    const std::size_t dict_end = off + out.dict_len;
    if (out.dict_len < 4u) { err = PswErrorCodeV1::EvidenceDictTruncatedHeader; return false; }
    out.dict_count = load_u32le_v1(data + off);
    off += 4u;
    if (out.dict_count > PSW_MAX_DICT_ENTRIES_CORE_V1) {
        err = PswErrorCodeV1::EvidenceDictCapacityExceeded;
        return false;
    }
    uint16_t valid_ordinals[PSW_MAX_DICT_ENTRIES_CORE_V1];
    std::size_t valid_count = 0u;
    for (uint32_t i = 0; i < out.dict_count; ++i) {
        if (off + 6u > dict_end) { err = PswErrorCodeV1::EvidenceDictTruncatedEntry; return false; }
        const uint16_t ordinal = load_u16le_v1(data + off);
        const uint16_t id_len = load_u16le_v1(data + off + 2u);
        const uint16_t rev_len = load_u16le_v1(data + off + 4u);
        off += 6u;
        if (ordinal == UNBOUND_EVIDENCE_ORDINAL_V1 || detail::ordinal_in_table(valid_ordinals, valid_count, ordinal)) {
            err = PswErrorCodeV1::EvidenceOrdinalInvalidOrDup;
            return false;
        }
        if (off + static_cast<std::size_t>(id_len) + static_cast<std::size_t>(rev_len) + 64u > dict_end) {
            err = PswErrorCodeV1::EvidenceDictTruncatedPayload;
            return false;
        }
        const uint8_t* id_ptr = data + off;
        off += id_len;
        const uint8_t* rev_ptr = data + off;
        off += rev_len;
        const uint8_t* sha_ptr = data + off;
        off += 64u;
        if (!detail::is_non_blank_bytes(id_ptr, id_len)
            || !detail::is_non_blank_bytes(rev_ptr, rev_len)
            || !detail::is_hex64_lower_bytes(sha_ptr, 64u)) {
            err = PswErrorCodeV1::EvidenceDictInvalidEntry;
            return false;
        }
        valid_ordinals[valid_count++] = ordinal;
    }
    if (off != dict_end) { err = PswErrorCodeV1::EvidenceDictTrailingBytes; return false; }

    // Validate building evidence bindings
    std::size_t b_off = buildings_off;
    for (uint32_t i = 0; i < out.building_count; ++i) {
        const uint8_t sc = data[b_off + 19u];
        const uint16_t ev_ord = load_u16le_v1(data + b_off + BUILDING_DESCRIPTOR_BYTES_V1);
        const bool found = detail::ordinal_in_table(valid_ordinals, valid_count, ev_ord);
        if (sc == static_cast<uint8_t>(SourceClassV1::Observed) && !found) {
            err = PswErrorCodeV1::ObservedMissingEvidence;
            return false;
        }
        if (ev_ord != UNBOUND_EVIDENCE_ORDINAL_V1 && !found) {
            err = PswErrorCodeV1::UnknownEvidenceOrdinal;
            return false;
        }
        b_off += building_stride;
    }

    return true;
}

/** Zero-STL decode + canonical header/payload re-encode into caller-supplied output buffer. */
inline bool roundtrip_world_packet_core_v1(
    const uint8_t* in_data,
    std::size_t in_len,
    uint8_t* out_data,
    std::size_t out_cap,
    std::size_t& out_len,
    WorldPacketSummaryCoreV1& summary,
    PswErrorCodeV1& err
) noexcept {
    using namespace atlas::chr3d::v1;
    out_len = 0u;
    if (!decode_world_packet_core_v1(in_data, in_len, summary, err)) return false;
    if (out_cap < in_len) { err = PswErrorCodeV1::OutputBufferTooSmall; return false; }

    const std::size_t payload_len = in_len - PSW_PACKET_HEADER_BYTES_V1;
    detail::copy_bytes(out_data + PSW_PACKET_HEADER_BYTES_V1, in_data + PSW_PACKET_HEADER_BYTES_V1, payload_len);

    uint8_t digest[32];
    sha256_bytes_v1(out_data + PSW_PACKET_HEADER_BYTES_V1, payload_len, digest);

    store_u32le_v1(out_data + 0, PSW_PACKET_MAGIC_V1);
    store_u16le_v1(out_data + 4, PSW_PACKET_VERSION_V1);
    store_u16le_v1(out_data + 6, 0u);
    store_u32le_v1(out_data + 8, summary.tile_width_m_bits);
    out_data[12] = summary.quant_bits;
    out_data[13] = 0u;
    store_u16le_v1(out_data + 14, summary.grid_count);
    detail::store_u64le(out_data + 16, summary.anchor_lat_bits);
    detail::store_u64le(out_data + 24, summary.anchor_lon_bits);
    store_u32le_v1(out_data + 32, summary.building_count);
    store_u32le_v1(out_data + 36, summary.footprint_len);
    store_u32le_v1(out_data + 40, summary.dict_len);
    out_data[44] = 0u;
    out_data[45] = 0u;
    out_data[46] = 0u;
    out_data[47] = 0u;
    detail::copy_bytes(out_data + 48, digest, 32u);
    out_len = in_len;
    return true;
}

#if !ATLAS_PSW_FREESTANDING_WASM

struct GridLayerV1 {
    uint8_t layer_id = 0;
    uint8_t bits_per_cell = 0;
    uint16_t width = 0;
    uint16_t height = 0;
    std::vector<uint8_t> packed_blob;
};

struct BuildingRecordV1 {
    atlas::chr3d::v1::BuildingDescriptor32B_v1 desc{};
    uint16_t evidence_ordinal = UNBOUND_EVIDENCE_ORDINAL_V1;
};

struct FootprintV1 {
    uint32_t building_id = 0;
    std::vector<std::array<float, 2>> ring_xz;
};

struct EvidenceDictEntryV1 {
    uint16_t ordinal = 0;
    std::string evidence_id;
    std::string source_revision;
    std::string content_sha256;
};

struct WorldPacketV1 {
    uint16_t version = PSW_PACKET_VERSION_V1;
    uint16_t flags = 0;
    float tile_width_m = 0.0f;
    uint8_t quant_bits = 16;
    double anchor_lat_deg = 0.0;
    double anchor_lon_deg = 0.0;
    std::array<uint8_t, 32> payload_sha256{};
    std::vector<GridLayerV1> grids;
    std::vector<BuildingRecordV1> buildings;
    std::vector<FootprintV1> footprints;
    std::vector<EvidenceDictEntryV1> evidence_dict;
    uint32_t synthetic_count = 0;
    uint32_t inferred_count = 0;
    uint32_t observed_count = 0;
    std::size_t total_bytes = 0;
    bool within_target_budget = false;
};

namespace detail {

inline float load_f32le(const uint8_t* p) noexcept {
    const uint32_t u = atlas::chr3d::v1::load_u32le_v1(p);
    float f = 0.0f;
    std::memcpy(&f, &u, sizeof(f));
    return f;
}

inline void store_f32le(uint8_t* p, float f) noexcept {
    uint32_t u = 0;
    std::memcpy(&u, &f, sizeof(u));
    atlas::chr3d::v1::store_u32le_v1(p, u);
}

inline double load_f64le(const uint8_t* p) noexcept {
    const uint64_t u = load_u64le(p);
    double d = 0.0;
    std::memcpy(&d, &u, sizeof(d));
    return d;
}

inline void store_f64le(uint8_t* p, double d) noexcept {
    uint64_t u = 0;
    std::memcpy(&u, &d, sizeof(u));
    store_u64le(p, u);
}

inline void push_u16le(std::vector<uint8_t>& buf, uint16_t v) {
    uint8_t tmp[2];
    atlas::chr3d::v1::store_u16le_v1(tmp, v);
    buf.insert(buf.end(), tmp, tmp + 2);
}

inline void push_u32le(std::vector<uint8_t>& buf, uint32_t v) {
    uint8_t tmp[4];
    atlas::chr3d::v1::store_u32le_v1(tmp, v);
    buf.insert(buf.end(), tmp, tmp + 4);
}

inline void push_f32le(std::vector<uint8_t>& buf, float v) {
    uint8_t tmp[4];
    store_f32le(tmp, v);
    buf.insert(buf.end(), tmp, tmp + 4);
}

inline void push_f64le(std::vector<uint8_t>& buf, double v) {
    uint8_t tmp[8];
    store_f64le(tmp, v);
    buf.insert(buf.end(), tmp, tmp + 8);
}

} // namespace detail

inline std::string sha256_hex_v1(const uint8_t* data, std::size_t len) {
    static constexpr char hex[] = "0123456789abcdef";
    uint8_t digest[32];
    sha256_bytes_v1(data, len, digest);
    std::string s;
    s.reserve(64);
    for (uint8_t b : digest) {
        s.push_back(hex[b >> 4u]);
        s.push_back(hex[b & 0x0Fu]);
    }
    return s;
}

inline bool decode_world_packet_v1(
    const uint8_t* data,
    std::size_t len,
    WorldPacketV1& out,
    std::string& err
) {
    using namespace atlas::chr3d::v1;
    out = WorldPacketV1{};
    err.clear();

    WorldPacketSummaryCoreV1 core{};
    PswErrorCodeV1 code = PswErrorCodeV1::Ok;
    if (!decode_world_packet_core_v1(data, len, core, code)) {
        err = error_code_name_v1(code);
        return false;
    }

    out.version = core.version;
    out.flags = core.flags;
    out.tile_width_m = detail::load_f32le(data + 8);
    out.quant_bits = core.quant_bits;
    out.anchor_lat_deg = detail::load_f64le(data + 16);
    out.anchor_lon_deg = detail::load_f64le(data + 24);
    detail::copy_bytes(out.payload_sha256.data(), core.payload_sha256, 32u);
    out.synthetic_count = core.synthetic_count;
    out.inferred_count = core.inferred_count;
    out.observed_count = core.observed_count;
    out.total_bytes = core.total_bytes;
    out.within_target_budget = core.within_target_budget != 0u;

    std::size_t off = PSW_PACKET_HEADER_BYTES_V1;
    out.grids.reserve(core.grid_count);
    for (uint16_t i = 0; i < core.grid_count; ++i) {
        GridLayerV1 g{};
        g.layer_id = data[off];
        g.bits_per_cell = data[off + 1];
        g.width = load_u16le_v1(data + off + 2);
        g.height = load_u16le_v1(data + off + 4);
        const uint32_t blob_len = load_u32le_v1(data + off + 6);
        off += 10u;
        g.packed_blob.assign(data + off, data + off + blob_len);
        off += blob_len;
        out.grids.push_back(std::move(g));
    }

    out.buildings.reserve(core.building_count);
    for (uint32_t i = 0; i < core.building_count; ++i) {
        BuildingRecordV1 br{};
        if (!read_building_descriptor_32b_v1(data + off, br.desc)) {
            err = error_code_name_v1(PswErrorCodeV1::InvalidSourceClass);
            return false;
        }
        br.evidence_ordinal = load_u16le_v1(data + off + BUILDING_DESCRIPTOR_BYTES_V1);
        off += BUILDING_DESCRIPTOR_BYTES_V1 + 2u;
        out.buildings.push_back(br);
    }

    off += 4u; // fp_count
    out.footprints.reserve(core.footprint_count);
    for (uint32_t i = 0; i < core.footprint_count; ++i) {
        FootprintV1 fp{};
        fp.building_id = load_u32le_v1(data + off);
        const uint16_t n = load_u16le_v1(data + off + 4u);
        off += 6u;
        fp.ring_xz.reserve(n);
        for (uint16_t j = 0; j < n; ++j) {
            fp.ring_xz.push_back({detail::load_f32le(data + off), detail::load_f32le(data + off + 4u)});
            off += 8u;
        }
        out.footprints.push_back(std::move(fp));
    }

    off += 4u; // dict_count
    out.evidence_dict.reserve(core.dict_count);
    for (uint32_t i = 0; i < core.dict_count; ++i) {
        EvidenceDictEntryV1 entry{};
        entry.ordinal = load_u16le_v1(data + off);
        const uint16_t id_len = load_u16le_v1(data + off + 2u);
        const uint16_t rev_len = load_u16le_v1(data + off + 4u);
        off += 6u;
        entry.evidence_id.assign(reinterpret_cast<const char*>(data + off), id_len);
        off += id_len;
        entry.source_revision.assign(reinterpret_cast<const char*>(data + off), rev_len);
        off += rev_len;
        entry.content_sha256.assign(reinterpret_cast<const char*>(data + off), 64u);
        off += 64u;
        out.evidence_dict.push_back(std::move(entry));
    }
    return true;
}

inline bool encode_world_packet_v1(
    const WorldPacketV1& pkt,
    std::vector<uint8_t>& out_bytes,
    std::string& err
) {
    using namespace atlas::chr3d::v1;
    out_bytes.clear();
    err.clear();

    if (!std::isfinite(pkt.anchor_lat_deg) || !std::isfinite(pkt.anchor_lon_deg)) {
        err = "PSW_ANCHOR_NOT_FINITE";
        return false;
    }
    if (!std::isfinite(pkt.tile_width_m) || pkt.tile_width_m <= 0.0f) {
        err = "PSW_TILE_WIDTH_INVALID";
        return false;
    }
    if (pkt.quant_bits < 1u || pkt.quant_bits > 16u) {
        err = "PSW_QUANT_BITS_INVALID";
        return false;
    }

    std::vector<uint8_t> dict_bytes;
    detail::push_u32le(dict_bytes, static_cast<uint32_t>(pkt.evidence_dict.size()));
    std::set<uint16_t> valid_ordinals;
    for (const auto& e : pkt.evidence_dict) {
        if (e.ordinal == UNBOUND_EVIDENCE_ORDINAL_V1 || valid_ordinals.count(e.ordinal) > 0u) {
            err = "EVIDENCE_ORDINAL_INVALID_OR_DUP";
            return false;
        }
        if (!detail::is_non_blank_bytes(reinterpret_cast<const uint8_t*>(e.evidence_id.data()), e.evidence_id.size())
            || !detail::is_non_blank_bytes(reinterpret_cast<const uint8_t*>(e.source_revision.data()), e.source_revision.size())
            || !detail::is_hex64_lower_bytes(reinterpret_cast<const uint8_t*>(e.content_sha256.data()), e.content_sha256.size())) {
            err = "EVIDENCE_DICT_INVALID_ENTRY";
            return false;
        }
        if (e.evidence_id.size() > 0xFFFFu || e.source_revision.size() > 0xFFFFu) {
            err = "EVIDENCE_FIELD_TOO_LONG";
            return false;
        }
        valid_ordinals.insert(e.ordinal);
        detail::push_u16le(dict_bytes, e.ordinal);
        detail::push_u16le(dict_bytes, static_cast<uint16_t>(e.evidence_id.size()));
        detail::push_u16le(dict_bytes, static_cast<uint16_t>(e.source_revision.size()));
        dict_bytes.insert(dict_bytes.end(), e.evidence_id.begin(), e.evidence_id.end());
        dict_bytes.insert(dict_bytes.end(), e.source_revision.begin(), e.source_revision.end());
        dict_bytes.insert(dict_bytes.end(), e.content_sha256.begin(), e.content_sha256.end());
    }

    std::vector<uint8_t> fp_bytes;
    detail::push_u32le(fp_bytes, static_cast<uint32_t>(pkt.footprints.size()));
    for (const auto& fp : pkt.footprints) {
        if (fp.ring_xz.size() < 3u || fp.ring_xz.size() > 0xFFFFu) {
            err = "FOOTPRINT_VERTEX_COUNT_INVALID";
            return false;
        }
        detail::push_u32le(fp_bytes, fp.building_id);
        detail::push_u16le(fp_bytes, static_cast<uint16_t>(fp.ring_xz.size()));
        for (const auto& pt : fp.ring_xz) {
            if (!std::isfinite(pt[0]) || !std::isfinite(pt[1])) {
                err = "FOOTPRINT_COORDINATE_NOT_FINITE";
                return false;
            }
            detail::push_f32le(fp_bytes, pt[0]);
            detail::push_f32le(fp_bytes, pt[1]);
        }
    }

    std::vector<uint8_t> payload;
    for (const auto& g : pkt.grids) {
        std::size_t expected_len = 0;
        if (!detail::expected_packed_bytes(g.width, g.height, g.bits_per_cell, expected_len)
            || g.packed_blob.size() != expected_len
            || !detail::check_tail_zero(g.packed_blob.data(), g.packed_blob.size(), g.width, g.height, g.bits_per_cell)) {
            err = "PSW_GRID_INVALID";
            return false;
        }
        payload.push_back(g.layer_id);
        payload.push_back(g.bits_per_cell);
        detail::push_u16le(payload, g.width);
        detail::push_u16le(payload, g.height);
        detail::push_u32le(payload, static_cast<uint32_t>(g.packed_blob.size()));
        payload.insert(payload.end(), g.packed_blob.begin(), g.packed_blob.end());
    }

    for (const auto& br : pkt.buildings) {
        if (br.desc.source_class == static_cast<uint8_t>(SourceClassV1::Observed)
            && valid_ordinals.count(br.evidence_ordinal) == 0u) {
            err = "PSW_OBSERVED_MISSING_EVIDENCE";
            return false;
        }
        if (br.evidence_ordinal != UNBOUND_EVIDENCE_ORDINAL_V1
            && valid_ordinals.count(br.evidence_ordinal) == 0u) {
            err = "PSW_UNKNOWN_EVIDENCE_ORDINAL";
            return false;
        }
        uint8_t raw[BUILDING_DESCRIPTOR_BYTES_V1] = {};
        if (!write_building_descriptor_32b_v1(br.desc, raw)) {
            err = "PSW_INVALID_SOURCE_CLASS";
            return false;
        }
        payload.insert(payload.end(), raw, raw + BUILDING_DESCRIPTOR_BYTES_V1);
        detail::push_u16le(payload, br.evidence_ordinal);
    }

    payload.insert(payload.end(), fp_bytes.begin(), fp_bytes.end());
    payload.insert(payload.end(), dict_bytes.begin(), dict_bytes.end());

    const std::size_t total = PSW_PACKET_HEADER_BYTES_V1 + payload.size();
    if (total > WORLD_PACKET_MAX_BYTES_V1) {
        err = "PSW_PACKET_OVER_MAX_BUDGET";
        return false;
    }

    uint8_t digest[32];
    sha256_bytes_v1(payload.data(), payload.size(), digest);
    out_bytes.reserve(total);
    detail::push_u32le(out_bytes, PSW_PACKET_MAGIC_V1);
    detail::push_u16le(out_bytes, PSW_PACKET_VERSION_V1);
    detail::push_u16le(out_bytes, 0u);
    detail::push_f32le(out_bytes, pkt.tile_width_m);
    out_bytes.push_back(pkt.quant_bits);
    out_bytes.push_back(0u);
    detail::push_u16le(out_bytes, static_cast<uint16_t>(pkt.grids.size()));
    detail::push_f64le(out_bytes, pkt.anchor_lat_deg);
    detail::push_f64le(out_bytes, pkt.anchor_lon_deg);
    detail::push_u32le(out_bytes, static_cast<uint32_t>(pkt.buildings.size()));
    detail::push_u32le(out_bytes, static_cast<uint32_t>(fp_bytes.size()));
    detail::push_u32le(out_bytes, static_cast<uint32_t>(dict_bytes.size()));
    out_bytes.insert(out_bytes.end(), 4u, 0u);
    out_bytes.insert(out_bytes.end(), digest, digest + 32);
    out_bytes.insert(out_bytes.end(), payload.begin(), payload.end());
    return true;
}

#endif // !ATLAS_PSW_FREESTANDING_WASM

} // namespace atlas::psw::v1
