// Parity harness for world_packet_v1.h. Driven by
// sveltekit-frontend/src/lib/spatial/world-packet-native-parity-v1.spec.ts
//   harness decode <input.psw1>
//   harness roundtrip <input.psw1> <output.psw1>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>
#include <vector>

#include "world_packet_v1.h"

using namespace atlas::psw::v1;

namespace {

bool read_file(const char* path, std::vector<uint8_t>& out) {
    std::ifstream ifs(path, std::ios::binary | std::ios::ate);
    if (!ifs) return false;
    const auto sz = ifs.tellg();
    if (sz < 0) return false;
    out.resize(static_cast<std::size_t>(sz));
    ifs.seekg(0, std::ios::beg);
    return sz == 0 || static_cast<bool>(ifs.read(reinterpret_cast<char*>(out.data()), sz));
}

bool write_file(const char* path, const std::vector<uint8_t>& data) {
    std::ofstream ofs(path, std::ios::binary | std::ios::trunc);
    if (!ofs) return false;
    if (!data.empty()) ofs.write(reinterpret_cast<const char*>(data.data()), static_cast<std::streamsize>(data.size()));
    return static_cast<bool>(ofs);
}

void print_summary(const WorldPacketV1& pkt) {
    static constexpr char hex[] = "0123456789abcdef";
    std::string sha;
    sha.reserve(64);
    for (uint8_t b : pkt.payload_sha256) {
        sha.push_back(hex[b >> 4u]);
        sha.push_back(hex[b & 0x0Fu]);
    }
    std::printf("OK %zu %s %u %zu %zu %zu %zu %u %u %u\n",
                pkt.total_bytes,
                sha.c_str(),
                pkt.version,
                pkt.grids.size(),
                pkt.buildings.size(),
                pkt.footprints.size(),
                pkt.evidence_dict.size(),
                pkt.synthetic_count,
                pkt.inferred_count,
                pkt.observed_count);
}

} // namespace

int main(int argc, char** argv) {
    if (argc == 3 && std::strcmp(argv[1], "decode") == 0) {
        std::vector<uint8_t> data;
        if (!read_file(argv[2], data)) { std::puts("IO_ERROR"); return 2; }
        WorldPacketV1 pkt;
        std::string err;
        if (!decode_world_packet_v1(data.data(), data.size(), pkt, err)) {
            std::printf("REJECT:%s\n", err.c_str());
            return 0;
        }
        print_summary(pkt);
        return 0;
    }

    if (argc == 4 && std::strcmp(argv[1], "roundtrip") == 0) {
        std::vector<uint8_t> data;
        if (!read_file(argv[2], data)) { std::puts("IO_ERROR"); return 2; }
        WorldPacketV1 pkt;
        std::string err;
        if (!decode_world_packet_v1(data.data(), data.size(), pkt, err)) {
            std::printf("REJECT:%s\n", err.c_str());
            return 0;
        }
        std::vector<uint8_t> reencoded;
        if (!encode_world_packet_v1(pkt, reencoded, err)) {
            std::printf("REJECT:%s\n", err.c_str());
            return 0;
        }
        if (!write_file(argv[3], reencoded)) { std::puts("IO_ERROR"); return 2; }
        print_summary(pkt);
        return 0;
    }

    if (argc == 4 && std::strcmp(argv[1], "sha256_repeat") == 0) {
        const uint8_t b = static_cast<uint8_t>(std::strtoul(argv[2], nullptr, 10) & 0xFFu);
        const std::size_t count = static_cast<std::size_t>(std::strtoull(argv[3], nullptr, 10));
        uint8_t digest[32];
        sha256_repeat_byte_v1(b, count, digest);
        static constexpr char hex[] = "0123456789abcdef";
        for (uint8_t x : digest) std::printf("%c%c", hex[x >> 4u], hex[x & 0x0Fu]);
        std::puts("");
        return 0;
    }

    if (argc == 3 && std::strcmp(argv[1], "sha256_file") == 0) {
        std::vector<uint8_t> data;
        if (!read_file(argv[2], data)) { std::puts("IO_ERROR"); return 2; }
        std::puts(sha256_hex_v1(data.data(), data.size()).c_str());
        return 0;
    }

    return 2;
}
