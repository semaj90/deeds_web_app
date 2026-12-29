// Parity harness for chr3d_world_tile_codec_v1.h. Driven by
// sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-native-parity-v1.spec.ts
//   harness building <15 fields in wire order>  -> "<64 hex> <15 decoded fields>"
//   harness xyz10 <x> <y> <z> <flags>           -> "<8 hex> <x> <y> <z> <flags>"
//   harness tiles4 <v0> <v1> ... <vN-1>         -> "<hex bytes> <v0> <v1> ..." (even count, 0..15)
// Out-of-range input prints REJECT.
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "chr3d_world_tile_codec_v1.h"

using namespace atlas::chr3d::v1;

int main(int argc, char** argv) {
    auto num = [argv](int i) { return std::strtoll(argv[i], nullptr, 10); };

    if (argc == 6 && std::strcmp(argv[1], "xyz10") == 0) {
        uint32_t word = 0, x = 0, y = 0, z = 0, f = 0;
        if (!pack_xyz10_v1(static_cast<uint32_t>(num(2)), static_cast<uint32_t>(num(3)),
                           static_cast<uint32_t>(num(4)), static_cast<uint32_t>(num(5)), word)) {
            std::puts("REJECT");
            return 0;
        }
        unpack_xyz10_v1(word, x, y, z, f);
        std::printf("%08x %u %u %u %u\n", word, x, y, z, f);
        return 0;
    }

    if (argc >= 4 && (argc - 2) % 2 == 0 && std::strcmp(argv[1], "tiles4") == 0) {
        const int n = argc - 2;
        const int nbytes = n / 2;
        uint8_t packed[128] = {};
        if (nbytes > 128) return 2;
        for (int i = 0; i < nbytes; i++) {
            const long long lo = num(2 + i * 2);
            const long long hi = num(2 + i * 2 + 1);
            if (lo < 0 || lo > 15 || hi < 0 || hi > 15 || !pack_tiles4_v1(static_cast<uint8_t>(lo), static_cast<uint8_t>(hi), packed[i])) {
                std::puts("REJECT");
                return 0;
            }
        }
        for (int i = 0; i < nbytes; i++) std::printf("%02x", packed[i]);
        for (int i = 0; i < nbytes; i++) {
            std::printf(" %u %u", tile4_low_v1(packed[i]), tile4_high_v1(packed[i]));
        }
        std::puts("");
        return 0;
    }

    if (argc == 17 && std::strcmp(argv[1], "building") == 0) {
        BuildingDescriptor32B_v1 r{};
        r.building_id      = static_cast<uint32_t>(num(2));
        r.tile_x           = static_cast<int16_t>(num(3));
        r.tile_y           = static_cast<int16_t>(num(4));
        r.local_x_mm       = static_cast<uint16_t>(num(5));
        r.local_z_mm       = static_cast<uint16_t>(num(6));
        r.height_cm        = static_cast<uint16_t>(num(7));
        r.floors           = static_cast<uint8_t>(num(8));
        r.roof_archetype   = static_cast<uint8_t>(num(9));
        r.facade_dict_id   = static_cast<uint16_t>(num(10));
        r.palette_id       = static_cast<uint8_t>(num(11));
        r.source_class     = static_cast<uint8_t>(num(12));
        r.yaw_q16          = static_cast<uint16_t>(num(13));
        r.room_template_id = static_cast<uint16_t>(num(14));
        r.seed             = static_cast<uint32_t>(num(15));
        r.flags            = static_cast<uint32_t>(num(16));

        uint8_t out[BUILDING_DESCRIPTOR_BYTES_V1] = {};
        BuildingDescriptor32B_v1 d{};
        if (!write_building_descriptor_32b_v1(r, out) || !read_building_descriptor_32b_v1(out, d)) {
            std::puts("REJECT");
            return 0;
        }
        for (uint8_t b : out) std::printf("%02x", b);
        std::printf(" %u %d %d %u %u %u %u %u %u %u %u %u %u %u %u\n",
                    d.building_id, d.tile_x, d.tile_y, d.local_x_mm, d.local_z_mm, d.height_cm,
                    d.floors, d.roof_archetype, d.facade_dict_id, d.palette_id, d.source_class,
                    d.yaw_q16, d.room_template_id, d.seed, d.flags);
        return 0;
    }

    return 2;
}
