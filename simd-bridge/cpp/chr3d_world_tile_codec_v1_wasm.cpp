// Freestanding wasm32 wrapper for chr3d_world_tile_codec_v1.h (zero libc/STL, zero heap).
// Build: clang++ --target=wasm32 -O2 -nostdlib --no-wasm-opt -std=c++20 -Wl,--no-entry -Wl,--export-all
// Driven by sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-native-parity-v1.spec.ts
#include "chr3d_world_tile_codec_v1.h"

using namespace atlas::chr3d::v1;

namespace {
alignas(4) uint8_t g_io_buf[128] = {};
uint32_t g_xyz_word = 0u;
uint32_t g_xyz_out[4] = {};
uint8_t g_tile4_byte = 0u;
uint8_t g_building_out[BUILDING_DESCRIPTOR_BYTES_V1] = {};
BuildingDescriptor32B_v1 g_decoded_building{};
} // namespace

extern "C" {

uint8_t* chr3d_io_buf() { return g_io_buf; }

int32_t chr3d_pack_xyz10(uint32_t x, uint32_t y, uint32_t z, uint32_t flags) {
    return pack_xyz10_v1(x, y, z, flags, g_xyz_word) ? 1 : 0;
}

uint32_t chr3d_xyz10_word() { return g_xyz_word; }

void chr3d_unpack_xyz10(uint32_t word) {
    unpack_xyz10_v1(word, g_xyz_out[0], g_xyz_out[1], g_xyz_out[2], g_xyz_out[3]);
}

uint32_t chr3d_xyz10_field(uint32_t i) {
    return (i < 4u) ? g_xyz_out[i] : 0u;
}

int32_t chr3d_pack_tiles4(uint8_t low, uint8_t high) {
    return pack_tiles4_v1(low, high, g_tile4_byte) ? 1 : 0;
}

uint8_t chr3d_tiles4_byte() { return g_tile4_byte; }
uint8_t chr3d_tile4_low(uint8_t v) { return tile4_low_v1(v); }
uint8_t chr3d_tile4_high(uint8_t v) { return tile4_high_v1(v); }

int32_t chr3d_write_building(
    uint32_t building_id, int32_t tile_x, int32_t tile_y,
    uint32_t local_x_mm, uint32_t local_z_mm, uint32_t height_cm,
    uint32_t floors, uint32_t roof_archetype, uint32_t facade_dict_id,
    uint32_t palette_id, uint32_t source_class, uint32_t yaw_q16,
    uint32_t room_template_id, uint32_t seed, uint32_t flags
) {
    BuildingDescriptor32B_v1 r{};
    r.building_id = building_id;
    r.tile_x = static_cast<int16_t>(tile_x);
    r.tile_y = static_cast<int16_t>(tile_y);
    r.local_x_mm = static_cast<uint16_t>(local_x_mm);
    r.local_z_mm = static_cast<uint16_t>(local_z_mm);
    r.height_cm = static_cast<uint16_t>(height_cm);
    r.floors = static_cast<uint8_t>(floors);
    r.roof_archetype = static_cast<uint8_t>(roof_archetype);
    r.facade_dict_id = static_cast<uint16_t>(facade_dict_id);
    r.palette_id = static_cast<uint8_t>(palette_id);
    r.source_class = static_cast<uint8_t>(source_class);
    r.yaw_q16 = static_cast<uint16_t>(yaw_q16);
    r.room_template_id = static_cast<uint16_t>(room_template_id);
    r.seed = seed;
    r.flags = flags;
    if (!write_building_descriptor_32b_v1(r, g_building_out)) return 0;
    if (!read_building_descriptor_32b_v1(g_building_out, g_decoded_building)) return 0;
    for (std::size_t i = 0; i < BUILDING_DESCRIPTOR_BYTES_V1; ++i) g_io_buf[i] = g_building_out[i];
    return 1;
}

uint32_t chr3d_decoded_u32(uint32_t idx) {
    switch (idx) {
        case 0: return g_decoded_building.building_id;
        case 1: return static_cast<uint32_t>(static_cast<int32_t>(g_decoded_building.tile_x));
        case 2: return static_cast<uint32_t>(static_cast<int32_t>(g_decoded_building.tile_y));
        case 3: return g_decoded_building.local_x_mm;
        case 4: return g_decoded_building.local_z_mm;
        case 5: return g_decoded_building.height_cm;
        case 6: return g_decoded_building.floors;
        case 7: return g_decoded_building.roof_archetype;
        case 8: return g_decoded_building.facade_dict_id;
        case 9: return g_decoded_building.palette_id;
        case 10: return g_decoded_building.source_class;
        case 11: return g_decoded_building.yaw_q16;
        case 12: return g_decoded_building.room_template_id;
        case 13: return g_decoded_building.seed;
        case 14: return g_decoded_building.flags;
        default: return 0u;
    }
}

} // extern "C"
