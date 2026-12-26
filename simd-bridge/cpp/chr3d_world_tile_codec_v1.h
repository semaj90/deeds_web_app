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
#include <cstddef>
#include <cstdint>
#include <cstring>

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

#pragma pack(push, 1)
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
#pragma pack(pop)

static_assert(sizeof(BuildingDescriptor32B_v1) == 32, "BuildingDescriptor32B_v1 must be exactly 32 bytes");
static_assert(offsetof(BuildingDescriptor32B_v1, source_class) == 19, "source_class must be at offset 19");
static_assert(offsetof(BuildingDescriptor32B_v1, seed) == 24, "seed must be at offset 24");

inline bool write_building_descriptor_32b_v1(
    const BuildingDescriptor32B_v1& rec, uint8_t out[32]
) noexcept {
    if (!is_valid_source_class_v1(rec.source_class)) return false;
    std::memcpy(out, &rec, sizeof(BuildingDescriptor32B_v1));
    return true;
}

} // namespace atlas::chr3d::v1
