// Writes <prefix>.pixels and <prefix>.lut for the reference bank. Their SHA-256 must equal the hashes in
// sveltekit-frontend/src/lib/atlas/chr-bank-texture-v1.spec.ts.
// Build: scripts\dev\clang-vs.bat simd-bridge\cpp\chr_bank_texture_v1_parity.cpp <out.exe>
#include "chr_bank_texture_v1.h"

#include <cstdio>
#include <fstream>
#include <string>

using namespace atlas::chr_bank_v1;

int main(int argc, char** argv) {
    if (argc != 2) return 2;
    std::vector<std::uint8_t> bank(kBankBytes);
    for (std::size_t i = 0; i < bank.size(); ++i) bank[i] = static_cast<std::uint8_t>((i * 73 + 41) ^ (i >> 8));

    bool rejected = false;
    try { to_index_pixels(bank.data(), bank.size() - 1); } catch (const std::invalid_argument&) { rejected = true; }
    if (!rejected) { std::puts("short bank was accepted"); return 1; }

    const auto pixels = to_index_pixels(bank.data(), bank.size());
    const auto lut = tile_uv_lut();
    const std::string prefix = argv[1];
    std::ofstream(prefix + ".pixels", std::ios::binary).write(reinterpret_cast<const char*>(pixels.data()), static_cast<std::streamsize>(pixels.size()));
    std::ofstream(prefix + ".lut", std::ios::binary).write(reinterpret_cast<const char*>(lut.data()), static_cast<std::streamsize>(lut.size() * sizeof(float)));
    return 0;
}
