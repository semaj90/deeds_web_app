#pragma once
/**
 * CHR3D-01..12 / PSW-02: C++20 header parity for `python/atlas_compute/chr3d_world_tile_codec_v1.py`
 * and `sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-v1.ts`.
 *
 * Little-endian, zero-dependency ABI:
 *  - `WORLD_PACKET_TARGET_BYTES_V1 = 1,000,000` (strict decimal 1 MB target)
 *  - `WORLD_PACKET_MAX_BYTES_V1    = 1,048,576` (binary 1 MiB compatibility cap)
 *  - `pack_tiles4_v1(a, b)`       (LSB0 nibble pair, rejects > 15)
 *  - `pack_xyz10_v1(x, y, z, f)`  (x:10b | y:10b<<10 | z:10b<<20 | flags:2b<<30, rejects overflow)
 *  - `BuildingDescriptor32B_v1`   (exact 32-byte LE layout `<IhhHHHBBHBBHHII`)
 */
#if defined(__wasm__) && !defined(__EMSCRIPTEN__)
#include <stddef.h>
#include <stdint.h>
namespace std { using ::size_t; }
#else
#include <cstddef>
#include <cstdint>
#endif

namespace atlas::chr3d::v1 {

inline constexpr uint32_t WORLD_PACKET_TARGET_BYTES_V1 = 1'000'000u;
inline constexpr uint32_t WORLD_PACKET_MAX_BYTES_V1    = 1u << 20;
inline constexpr uint32_t RESIDENT_BUDGET_4MIB_V1      = 4u << 20;
inline constexpr uint32_t RESIDENT_BUDGET_8MIB_V1      = 8u << 20;

enum class SourceClassV1 : uint8_t {
    Synthetic = 0,
    Inferred  = 1,
    Observed  = 2,
};

constexpr bool is_valid_source_class_v1(uint8_t sc) noexcept {
    return sc <= 2u;
}

constexpr bool pack_tiles4_v1(uint8_t low, uint8_t high, uint8_t& out_byte) noexcept {
    if (low > 15u || high > 15u) return false;
    out_byte = static_cast<uint8_t>((low & 0x0Fu) | ((high & 0x0Fu) << 4u));
    return true;
}

constexpr uint8_t tile4_low_v1(uint8_t v) noexcept  { return static_cast<uint8_t>(v & 0x0Fu); }
constexpr uint8_t tile4_high_v1(uint8_t v) noexcept { return static_cast<uint8_t>((v >> 4u) & 0x0Fu); }

constexpr bool pack_xyz10_v1(
    uint32_t x, uint32_t y, uint32_t z, uint32_t flags, uint32_t& out_word
) noexcept {
    if (x > 1023u || y > 1023u || z > 1023u || flags > 3u) return false;
    out_word = (x & 0x3FFu)
             | ((y & 0x3FFu) << 10u)
             | ((z & 0x3FFu) << 20u)
             | ((flags & 0x3u) << 30u);
    return true;
}

constexpr void unpack_xyz10_v1(
    uint32_t word, uint32_t& x, uint32_t& y, uint32_t& z, uint32_t& flags
) noexcept {
    x     =  word         & 0x3FFu;
    y     = (word >> 10u) & 0x3FFu;
    z     = (word >> 20u) & 0x3FFu;
    flags = (word >> 30u) & 0x3u;
}

inline constexpr std::size_t BUILDING_DESCRIPTOR_BYTES_V1 = 32u;

// Host-side values only. The wire layout is defined by the byte offsets in the
// read/write functions below, never by this struct's padding or host byte order.
struct BuildingDescriptor32B_v1 {
    uint32_t building_id;       // @0
    int16_t  tile_x;            // @4
    int16_t  tile_y;            // @6
    uint16_t local_x_mm;        // @8
    uint16_t local_z_mm;        // @10
    uint16_t height_cm;         // @12
    uint8_t  floors;            // @14
    uint8_t  roof_archetype;    // @15
    uint16_t facade_dict_id;    // @16
    uint8_t  palette_id;        // @18
    uint8_t  source_class;      // @19 (0=synthetic, 1=inferred, 2=observed)
    uint16_t yaw_q16;           // @20
    uint16_t room_template_id;  // @22
    uint32_t seed;              // @24
    uint32_t flags;             // @28
};

constexpr void store_u16le_v1(uint8_t* p, uint16_t v) noexcept {
    p[0] = static_cast<uint8_t>(v & 0xFFu);
    p[1] = static_cast<uint8_t>((v >> 8u) & 0xFFu);
}

constexpr void store_u32le_v1(uint8_t* p, uint32_t v) noexcept {
    store_u16le_v1(p, static_cast<uint16_t>(v & 0xFFFFu));
    store_u16le_v1(p + 2, static_cast<uint16_t>(v >> 16u));
}

constexpr uint16_t load_u16le_v1(const uint8_t* p) noexcept {
    return static_cast<uint16_t>(static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8u));
}

constexpr uint32_t load_u32le_v1(const uint8_t* p) noexcept {
    return static_cast<uint32_t>(load_u16le_v1(p))
         | (static_cast<uint32_t>(load_u16le_v1(p + 2)) << 16u);
}

inline bool write_building_descriptor_32b_v1(
    const BuildingDescriptor32B_v1& rec, uint8_t out[32]
) noexcept {
    if (!is_valid_source_class_v1(rec.source_class)) return false;
    store_u32le_v1(out + 0, rec.building_id);
    store_u16le_v1(out + 4, static_cast<uint16_t>(rec.tile_x));
    store_u16le_v1(out + 6, static_cast<uint16_t>(rec.tile_y));
    store_u16le_v1(out + 8, rec.local_x_mm);
    store_u16le_v1(out + 10, rec.local_z_mm);
    store_u16le_v1(out + 12, rec.height_cm);
    out[14] = rec.floors;
    out[15] = rec.roof_archetype;
    store_u16le_v1(out + 16, rec.facade_dict_id);
    out[18] = rec.palette_id;
    out[19] = rec.source_class;
    store_u16le_v1(out + 20, rec.yaw_q16);
    store_u16le_v1(out + 22, rec.room_template_id);
    store_u32le_v1(out + 24, rec.seed);
    store_u32le_v1(out + 28, rec.flags);
    return true;
}

inline bool read_building_descriptor_32b_v1(
    const uint8_t in[32], BuildingDescriptor32B_v1& rec
) noexcept {
    if (!is_valid_source_class_v1(in[19])) return false;
    rec.building_id      = load_u32le_v1(in + 0);
    rec.tile_x           = static_cast<int16_t>(load_u16le_v1(in + 4));
    rec.tile_y           = static_cast<int16_t>(load_u16le_v1(in + 6));
    rec.local_x_mm       = load_u16le_v1(in + 8);
    rec.local_z_mm       = load_u16le_v1(in + 10);
    rec.height_cm        = load_u16le_v1(in + 12);
    rec.floors           = in[14];
    rec.roof_archetype   = in[15];
    rec.facade_dict_id   = load_u16le_v1(in + 16);
    rec.palette_id       = in[18];
    rec.source_class     = in[19];
    rec.yaw_q16          = load_u16le_v1(in + 20);
    rec.room_template_id = load_u16le_v1(in + 22);
    rec.seed             = load_u32le_v1(in + 24);
    rec.flags            = load_u32le_v1(in + 28);
    return true;
}

} // namespace atlas::chr3d::v1
