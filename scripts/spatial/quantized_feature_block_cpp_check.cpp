// scripts/spatial/quantized_feature_block_cpp_check.cpp
// C++ column for verify-quantized-feature-block-cross-language.mjs (Milestone 3A).
// Uses the REAL simd-bridge/cpp/quantized_feature_block.h. Same LCG test codes as the verifier's makeTestCodes().
// Output (one line per config): "<dim> <bits> <packed_hex> <roundtrip 0|1>" then "OOR <0|1>".
// Round-trip note: atlas::unpack_code only reads in_bytes[byte_index + 1] when shift + bits > 8,
// so tightly sized unpadded buffers (size == packed_byte_length) are memory-safe.
#include "quantized_feature_block.h"
#include <cstdio>
#include <vector>

int main() {
    const int dims[] = {64, 128, 256, 512};
    const int bitsList[] = {2, 3, 4};
    for (int dim : dims) {
        for (int b : bitsList) {
            std::vector<uint8_t> codes(dim);
            uint32_t state = 0x12345678u;
            const uint8_t mask = static_cast<uint8_t>((1 << b) - 1);
            for (int i = 0; i < dim; ++i) {
                state = state * 1664525u + 1013904223u;
                codes[i] = static_cast<uint8_t>(state & mask);
            }
            const atlas::BitWidth bw = static_cast<atlas::BitWidth>(b);
            const size_t n = atlas::packed_byte_length(dim, bw);
            std::vector<uint8_t> packed(n, 0);  // Tight unpadded buffer — no +1 sentinel needed
            atlas::pack_codes(codes.data(), dim, bw, packed.data());
            int roundtrip = 1;
            for (int i = 0; i < dim; ++i) {
                if (atlas::unpack_code_checked(packed.data(), packed.size(), static_cast<size_t>(i), bw) != codes[i]) {
                    roundtrip = 0;
                    break;
                }
            }
            std::printf("%d %d ", dim, b);
            for (size_t i = 0; i < n; ++i) std::printf("%02x", packed[i]);
            std::printf(" %d\n", roundtrip);
        }
    }
    // Verify odd lengths (1, 3, 5, 7, 13) and empty (0) on tightly sized unpadded buffers
    const int oddDims[] = {0, 1, 3, 5, 7, 13};
    for (int dim : oddDims) {
        for (int b : bitsList) {
            const atlas::BitWidth bw = static_cast<atlas::BitWidth>(b);
            const uint8_t mask = static_cast<uint8_t>((1 << b) - 1);
            std::vector<uint8_t> codes(dim);
            for (int i = 0; i < dim; ++i) codes[i] = static_cast<uint8_t>((i * 7 + b) & mask);
            const size_t n = atlas::packed_byte_length(dim, bw);
            std::vector<uint8_t> packed(n, 0);
            atlas::pack_codes(codes.data(), dim, bw, packed.data());
            for (int i = 0; i < dim; ++i) {
                if (atlas::unpack_code_checked(packed.data(), packed.size(), static_cast<size_t>(i), bw) != codes[i]) {
                    return 2;
                }
            }
            bool oobThrew = false;
            try { (void)atlas::unpack_code_checked(packed.data(), packed.size(), static_cast<size_t>(n * 8 / b + 1), bw); }
            catch (const std::out_of_range&) { oobThrew = true; }
            if (!oobThrew) return 3;
        }
    }
    bool threw = false;
    try { uint8_t c = 4, o[1]; atlas::pack_codes(&c, 1, atlas::BITS_2, o); } catch (...) { threw = true; }
    std::printf("OOR %d\n", threw ? 1 : 0);
    return 0;
}
