#pragma once
// One 8 KiB CHR bank -> 256x128 single-channel index texture, plus the tile UV lookup table.
// Must stay byte-identical to sveltekit-frontend/src/lib/atlas/chr-bank-texture-v1.ts; its spec holds
// the shared reference hashes. UV values are little-endian float32 in memory on supported hosts.
#include <array>
#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <vector>

namespace atlas::chr_bank_v1 {

constexpr std::size_t kBankBytes = 8192;
constexpr std::size_t kTiles = 512;
constexpr std::size_t kColumns = 32;
constexpr std::size_t kWidth = kColumns * 8;              // 256
constexpr std::size_t kHeight = (kTiles / kColumns) * 8;  // 128

// Palette indices 0..3, one byte per pixel, row 0 at the top.
inline std::vector<std::uint8_t> to_index_pixels(const std::uint8_t* bank, std::size_t length) {
    if (bank == nullptr || length != kBankBytes) throw std::invalid_argument("CHR_BANK_SIZE_INVALID");
    std::vector<std::uint8_t> out(kWidth * kHeight);
    for (std::size_t tile = 0; tile < kTiles; ++tile) {
        const std::size_t left = (tile % kColumns) * 8;
        const std::size_t top = (tile / kColumns) * 8;
        for (std::size_t row = 0; row < 8; ++row) {
            const unsigned low = bank[tile * 16 + row];
            const unsigned high = bank[tile * 16 + row + 8];
            for (std::size_t column = 0; column < 8; ++column) {
                const unsigned bit = 7u - static_cast<unsigned>(column);
                out[(top + row) * kWidth + left + column] =
                    static_cast<std::uint8_t>(((low >> bit) & 1u) | (((high >> bit) & 1u) << 1));
            }
        }
    }
    return out;
}

// [u0, v0, u1, v1] per tile, on texel edges.
inline std::array<float, kTiles * 4> tile_uv_lut() {
    std::array<float, kTiles * 4> lut{};
    for (std::size_t tile = 0; tile < kTiles; ++tile) {
        const std::size_t x = (tile % kColumns) * 8;
        const std::size_t y = (tile / kColumns) * 8;
        lut[tile * 4] = static_cast<float>(x) / kWidth;
        lut[tile * 4 + 1] = static_cast<float>(y) / kHeight;
        lut[tile * 4 + 2] = static_cast<float>(x + 8) / kWidth;
        lut[tile * 4 + 3] = static_cast<float>(y + 8) / kHeight;
    }
    return lut;
}

}  // namespace atlas::chr_bank_v1
