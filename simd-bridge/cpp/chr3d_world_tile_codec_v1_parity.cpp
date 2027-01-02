// Parity harness for chr3d_world_tile_codec_v1.h. Driven by
// sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-native-parity-v1.spec.ts
//   harness building <15 fields in wire order>  -> "<64 hex> <15 decoded fields>"
//   harness xyz10 <x> <y> <z> <flags>           -> "<8 hex> <x> <y> <z> <flags>"
//   harness tiles4 <v0> <v1> ... <vN-1>         -> "<hex bytes> <v0> <v1> ..." (even count, 0..15)
// Out-of-range input prints REJECT.
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "chr3d_codec_c_api_v1.h"
#include "chr3d_world_tile_codec_v1.h"

using namespace atlas::chr3d::v1;

int main(int argc, char** argv) {
    auto num = [argv](int i) { return std::strtoll(argv[i], nullptr, 10); };

    if (argc == 2 && std::strcmp(argv[1], "abi") == 0) {
        std::printf("%u\n", atlas_chr3d_c_api_version_v1());
        return 0;
    }

    if (argc == 2 && std::strcmp(argv[1], "ci4odd") == 0) {
        const uint8_t input[3] = {1u, 2u, 3u};
        uint8_t packed[2] = {};
        uint8_t decoded[3] = {};
        size_t written = 0u;
        if (atlas_chr3d_pack_ci4_v1(input, 3u, packed, sizeof(packed), &written) != ATLAS_CHR3D_OK_V1 || written != 2u ||
            atlas_chr3d_unpack_ci4_v1(packed, written, 3u, decoded, sizeof(decoded)) != ATLAS_CHR3D_OK_V1) {
            std::puts("REJECT");
            return 0;
        }
        std::printf("%02x%02x %u %u %u\n", packed[0], packed[1], decoded[0], decoded[1], decoded[2]);
        return 0;
    }

    if (argc == 2 && std::strcmp(argv[1], "ci4badpad") == 0) {
        const uint8_t packed[2] = {0x21u, 0xF3u};
        uint8_t decoded[3] = {};
        const auto status = atlas_chr3d_unpack_ci4_v1(packed, sizeof(packed), 3u, decoded, sizeof(decoded));
        std::puts(status == ATLAS_CHR3D_NON_CANONICAL_PADDING_V1 ? "REJECT" : "ACCEPT");
        return 0;
    }

    if (argc == 6 && std::strcmp(argv[1], "xyz10") == 0) {
        uint8_t bytes[4] = {};
        uint32_t fields[4] = {};
        if (atlas_chr3d_pack_xyz10_v1(static_cast<uint32_t>(num(2)), static_cast<uint32_t>(num(3)),
                                      static_cast<uint32_t>(num(4)), static_cast<uint32_t>(num(5)), bytes, sizeof(bytes)) != ATLAS_CHR3D_OK_V1 ||
            atlas_chr3d_unpack_xyz10_v1(bytes, sizeof(bytes), fields, 4u) != ATLAS_CHR3D_OK_V1) {
            std::puts("REJECT");
            return 0;
        }
        const uint32_t word = load_u32le_v1(bytes);
        std::printf("%08x %u %u %u %u\n", word, fields[0], fields[1], fields[2], fields[3]);
        return 0;
    }

    if (argc >= 4 && (argc - 2) % 2 == 0 && std::strcmp(argv[1], "tiles4") == 0) {
        const int n = argc - 2;
        const size_t nbytes = static_cast<size_t>(n / 2);
        uint8_t packed[128] = {};
        if (nbytes > 128) return 2;
        uint8_t cells[256] = {};
        for (int i = 0; i < n; ++i) {
            const long long value = num(2 + i);
            if (value < 0 || value > 15) {
                std::puts("REJECT");
                return 0;
            }
            cells[i] = static_cast<uint8_t>(value);
        }
        size_t written = 0;
        uint8_t decoded[256] = {};
        if (atlas_chr3d_pack_ci4_v1(cells, static_cast<size_t>(n), packed, sizeof(packed), &written) != ATLAS_CHR3D_OK_V1 ||
            written != nbytes || atlas_chr3d_unpack_ci4_v1(packed, written, static_cast<size_t>(n), decoded, sizeof(decoded)) != ATLAS_CHR3D_OK_V1) {
            std::puts("REJECT");
            return 0;
        }
        for (size_t i = 0; i < nbytes; i++) std::printf("%02x", packed[i]);
        for (int i = 0; i < n; i++) std::printf(" %u", decoded[i]);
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
