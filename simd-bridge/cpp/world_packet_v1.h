#pragma once
/**
 * PSW-08 / PSW-19: C++20 zero-dependency header for portable `PSW1` Procedural Spatial World
 * packets matching `sveltekit-frontend/src/lib/spatial/world-packet-v1.ts` and
 * `python/atlas_compute/world_packet_v1.py`.
 *
 * Reuses `chr3d_world_tile_codec_v1.h` (`BuildingDescriptor32B_v1`, LE load/store helpers,
 * `WORLD_PACKET_MAX_BYTES_V1`, `WORLD_PACKET_TARGET_BYTES_V1`). Includes a minimal self-contained
 * FIPS 180-4 SHA-256 implementation so MSVC and clang++ require no external crypto library.
 */
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <set>
#include <string>
#include <vector>

#include "chr3d_world_tile_codec_v1.h"

namespace atlas::psw::v1 {

inline constexpr uint32_t PSW_PACKET_MAGIC_V1          = 0x31575350u; // 'PSW1' LE
inline constexpr uint16_t PSW_PACKET_VERSION_V1        = 1u;
inline constexpr std::size_t PSW_PACKET_HEADER_BYTES_V1 = 80u;
inline constexpr uint16_t UNBOUND_EVIDENCE_ORDINAL_V1  = 0xFFFFu;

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

inline std::array<uint8_t, 32> sha256_bytes_v1(const uint8_t* data, std::size_t len) {
    uint32_t h[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
    };
    std::size_t off = 0;
    while (off + 64u <= len) {
        sha256_compress(h, data + off);
        off += 64u;
    }
    uint8_t tail[128] = {};
    const std::size_t rem = len - off;
    if (rem > 0) std::memcpy(tail, data + off, rem);
    tail[rem] = 0x80u;
    const std::size_t pad_len = (rem < 56u) ? 64u : 128u;
    const uint64_t bit_len = static_cast<uint64_t>(len) * 8ULL;
    for (int i = 0; i < 8; ++i) {
        tail[pad_len - 1 - i] = static_cast<uint8_t>((bit_len >> (i * 8)) & 0xFFu);
    }
    sha256_compress(h, tail);
    if (pad_len == 128u) sha256_compress(h, tail + 64);

    std::array<uint8_t, 32> out{};
    for (int i = 0; i < 8; ++i) store_u32be(out.data() + i * 4, h[i]);
    return out;
}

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
    uint64_t u = static_cast<uint64_t>(atlas::chr3d::v1::load_u32le_v1(p))
               | (static_cast<uint64_t>(atlas::chr3d::v1::load_u32le_v1(p + 4)) << 32u);
    double d = 0.0;
    std::memcpy(&d, &u, sizeof(d));
    return d;
}

inline void store_f64le(uint8_t* p, double d) noexcept {
    uint64_t u = 0;
    std::memcpy(&u, &d, sizeof(u));
    atlas::chr3d::v1::store_u32le_v1(p, static_cast<uint32_t>(u & 0xFFFFFFFFu));
    atlas::chr3d::v1::store_u32le_v1(p + 4, static_cast<uint32_t>(u >> 32u));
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

inline bool is_valid_bits_per_cell(uint8_t b) noexcept {
    return b == 1u || b == 2u || b == 4u || b == 8u || b == 16u;
}

inline bool is_hex64_lower(const std::string& s) noexcept {
    if (s.size() != 64u) return false;
    for (char c : s) {
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

inline bool is_non_blank(const std::string& s) noexcept {
    for (unsigned char c : s) {
        if (c > 0x20u) return true;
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

} // namespace detail

inline std::string sha256_hex_v1(const uint8_t* data, std::size_t len) {
    static constexpr char hex[] = "0123456789abcdef";
    const auto digest = detail::sha256_bytes_v1(data, len);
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

    if (len < PSW_PACKET_HEADER_BYTES_V1) { err = "PSW_PACKET_TOO_SHORT"; return false; }
    if (len > WORLD_PACKET_MAX_BYTES_V1) { err = "PSW_PACKET_OVER_MAX_BUDGET"; return false; }

    if (load_u32le_v1(data + 0) != PSW_PACKET_MAGIC_V1) { err = "PSW_PACKET_BAD_MAGIC"; return false; }
    const uint16_t version = load_u16le_v1(data + 4);
    if (version != PSW_PACKET_VERSION_V1) { err = "PSW_PACKET_UNSUPPORTED_VERSION"; return false; }
    if (data[13] != 0u) { err = "PSW_HEADER_RESERVED_NONZERO"; return false; }
    for (std::size_t r = 44; r < 48; ++r) {
        if (data[r] != 0u) { err = "PSW_HEADER_RESERVED_NONZERO"; return false; }
    }

    const auto actual_sha = detail::sha256_bytes_v1(data + PSW_PACKET_HEADER_BYTES_V1, len - PSW_PACKET_HEADER_BYTES_V1);
    if (std::memcmp(actual_sha.data(), data + 48, 32) != 0) {
        err = "PSW_PAYLOAD_SHA256_MISMATCH";
        return false;
    }

    out.version = version;
    out.flags = load_u16le_v1(data + 6);
    out.tile_width_m = detail::load_f32le(data + 8);
    out.quant_bits = data[12];
    const uint16_t grid_count = load_u16le_v1(data + 14);
    out.anchor_lat_deg = detail::load_f64le(data + 16);
    out.anchor_lon_deg = detail::load_f64le(data + 24);
    const uint32_t building_count = load_u32le_v1(data + 32);
    const uint32_t footprint_len = load_u32le_v1(data + 36);
    const uint32_t dict_len = load_u32le_v1(data + 40);
    out.payload_sha256 = actual_sha;
    out.total_bytes = len;
    out.within_target_budget = len <= WORLD_PACKET_TARGET_BYTES_V1;

    if (!std::isfinite(out.anchor_lat_deg) || !std::isfinite(out.anchor_lon_deg)) {
        err = "PSW_ANCHOR_NOT_FINITE";
        return false;
    }
    if (!std::isfinite(out.tile_width_m) || out.tile_width_m <= 0.0f) {
        err = "PSW_TILE_WIDTH_INVALID";
        return false;
    }
    if (out.quant_bits < 1u || out.quant_bits > 16u) {
        err = "PSW_QUANT_BITS_INVALID";
        return false;
    }

    std::size_t off = PSW_PACKET_HEADER_BYTES_V1;
    out.grids.reserve(grid_count);
    for (uint16_t i = 0; i < grid_count; ++i) {
        if (off + 10u > len) { err = "PSW_GRID_TRUNCATED"; return false; }
        GridLayerV1 g{};
        g.layer_id = data[off];
        g.bits_per_cell = data[off + 1];
        g.width = load_u16le_v1(data + off + 2);
        g.height = load_u16le_v1(data + off + 4);
        const uint32_t blob_len = load_u32le_v1(data + off + 6);
        off += 10u;
        if (off + blob_len > len) { err = "PSW_GRID_BLOB_TRUNCATED"; return false; }
        std::size_t expected_len = 0;
        if (!detail::expected_packed_bytes(g.width, g.height, g.bits_per_cell, expected_len) || blob_len != expected_len) {
            err = "PSW_GRID_PACKED_LENGTH_MISMATCH";
            return false;
        }
        if (!detail::check_tail_zero(data + off, blob_len, g.width, g.height, g.bits_per_cell)) {
            err = "PSW_GRID_NONZERO_TAIL_BITS";
            return false;
        }
        g.packed_blob.assign(data + off, data + off + blob_len);
        off += blob_len;
        out.grids.push_back(std::move(g));
    }

    const std::size_t building_stride = BUILDING_DESCRIPTOR_BYTES_V1 + 2u;
    const std::size_t rem_needed = static_cast<std::size_t>(building_count) * building_stride
                                 + static_cast<std::size_t>(footprint_len)
                                 + static_cast<std::size_t>(dict_len);
    if (off + rem_needed != len) {
        err = "PSW_SECTION_LENGTH_MISMATCH";
        return false;
    }

    out.buildings.reserve(building_count);
    for (uint32_t i = 0; i < building_count; ++i) {
        BuildingRecordV1 br{};
        if (!read_building_descriptor_32b_v1(data + off, br.desc)) {
            err = "PSW_INVALID_SOURCE_CLASS";
            return false;
        }
        br.evidence_ordinal = load_u16le_v1(data + off + BUILDING_DESCRIPTOR_BYTES_V1);
        off += building_stride;
        if (br.desc.source_class == 0u) ++out.synthetic_count;
        else if (br.desc.source_class == 1u) ++out.inferred_count;
        else ++out.observed_count;
        out.buildings.push_back(br);
    }

    // Footprints
    const std::size_t fp_end = off + footprint_len;
    if (footprint_len < 4u) { err = "FOOTPRINT_STREAM_TRUNCATED_HEADER"; return false; }
    const uint32_t fp_count = load_u32le_v1(data + off);
    off += 4u;
    out.footprints.reserve(fp_count);
    for (uint32_t i = 0; i < fp_count; ++i) {
        if (off + 6u > fp_end) { err = "FOOTPRINT_STREAM_TRUNCATED_ENTRY"; return false; }
        FootprintV1 fp{};
        fp.building_id = load_u32le_v1(data + off);
        const uint16_t n = load_u16le_v1(data + off + 4);
        off += 6u;
        if (n < 3u) { err = "FOOTPRINT_TOO_FEW_VERTICES"; return false; }
        if (off + static_cast<std::size_t>(n) * 8u > fp_end) { err = "FOOTPRINT_STREAM_TRUNCATED_VERTS"; return false; }
        fp.ring_xz.reserve(n);
        for (uint16_t j = 0; j < n; ++j) {
            const float x = detail::load_f32le(data + off);
            const float z = detail::load_f32le(data + off + 4);
            if (!std::isfinite(x) || !std::isfinite(z)) { err = "FOOTPRINT_NON_FINITE_VERT"; return false; }
            fp.ring_xz.push_back({x, z});
            off += 8u;
        }
        out.footprints.push_back(std::move(fp));
    }
    if (off != fp_end) { err = "FOOTPRINT_STREAM_TRAILING_BYTES"; return false; }

    // Evidence dictionary
    const std::size_t dict_end = off + dict_len;
    if (dict_len < 4u) { err = "EVIDENCE_DICT_TRUNCATED_HEADER"; return false; }
    const uint32_t dict_count = load_u32le_v1(data + off);
    off += 4u;
    std::set<uint16_t> valid_ordinals;
    out.evidence_dict.reserve(dict_count);
    for (uint32_t i = 0; i < dict_count; ++i) {
        if (off + 6u > dict_end) { err = "EVIDENCE_DICT_TRUNCATED_ENTRY"; return false; }
        EvidenceDictEntryV1 entry{};
        entry.ordinal = load_u16le_v1(data + off);
        const uint16_t id_len = load_u16le_v1(data + off + 2);
        const uint16_t rev_len = load_u16le_v1(data + off + 4);
        off += 6u;
        if (entry.ordinal == UNBOUND_EVIDENCE_ORDINAL_V1 || valid_ordinals.count(entry.ordinal) > 0u) {
            err = "EVIDENCE_ORDINAL_INVALID_OR_DUP";
            return false;
        }
        if (off + id_len + rev_len + 64u > dict_end) { err = "EVIDENCE_DICT_TRUNCATED_PAYLOAD"; return false; }
        entry.evidence_id.assign(reinterpret_cast<const char*>(data + off), id_len);
        off += id_len;
        entry.source_revision.assign(reinterpret_cast<const char*>(data + off), rev_len);
        off += rev_len;
        entry.content_sha256.assign(reinterpret_cast<const char*>(data + off), 64u);
        off += 64u;
        if (!detail::is_non_blank(entry.evidence_id)
            || !detail::is_non_blank(entry.source_revision)
            || !detail::is_hex64_lower(entry.content_sha256)) {
            err = "EVIDENCE_DICT_INVALID_ENTRY";
            return false;
        }
        valid_ordinals.insert(entry.ordinal);
        out.evidence_dict.push_back(std::move(entry));
    }
    if (off != dict_end) { err = "EVIDENCE_DICT_TRAILING_BYTES"; return false; }

    for (const auto& br : out.buildings) {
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
        if (!detail::is_non_blank(e.evidence_id)
            || !detail::is_non_blank(e.source_revision)
            || !detail::is_hex64_lower(e.content_sha256)) {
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

    const auto digest = detail::sha256_bytes_v1(payload.data(), payload.size());
    out_bytes.reserve(total);
    detail::push_u32le(out_bytes, PSW_PACKET_MAGIC_V1);
    detail::push_u16le(out_bytes, PSW_PACKET_VERSION_V1);
    detail::push_u16le(out_bytes, 0u); // flags
    detail::push_f32le(out_bytes, pkt.tile_width_m);
    out_bytes.push_back(pkt.quant_bits);
    out_bytes.push_back(0u); // reserved @13
    detail::push_u16le(out_bytes, static_cast<uint16_t>(pkt.grids.size()));
    detail::push_f64le(out_bytes, pkt.anchor_lat_deg);
    detail::push_f64le(out_bytes, pkt.anchor_lon_deg);
    detail::push_u32le(out_bytes, static_cast<uint32_t>(pkt.buildings.size()));
    detail::push_u32le(out_bytes, static_cast<uint32_t>(fp_bytes.size()));
    detail::push_u32le(out_bytes, static_cast<uint32_t>(dict_bytes.size()));
    out_bytes.insert(out_bytes.end(), 4u, 0u); // reserved @44..47
    out_bytes.insert(out_bytes.end(), digest.begin(), digest.end());
    out_bytes.insert(out_bytes.end(), payload.begin(), payload.end());
    return true;
}

} // namespace atlas::psw::v1
