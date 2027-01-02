#define ATLAS_CHR3D_CODEC_C_API_BUILD
#include "chr3d_codec_c_api_v1.h"

#include "chr3d_world_tile_codec_v1.h"

using namespace atlas::chr3d::v1;

extern "C" {

uint32_t atlas_chr3d_c_api_version_v1(void) {
	return 1000u;
}

AtlasChr3dStatusV1 atlas_chr3d_pack_xyz10_v1(
	uint32_t x, uint32_t y, uint32_t z, uint32_t flags, uint8_t* output, size_t output_capacity) {
	if (output == nullptr) return ATLAS_CHR3D_INVALID_ARGUMENT_V1;
	if (output_capacity < 4u) return ATLAS_CHR3D_BUFFER_TOO_SMALL_V1;
	uint32_t word = 0u;
	if (!pack_xyz10_v1(x, y, z, flags, word)) return ATLAS_CHR3D_VALUE_OUT_OF_RANGE_V1;
	store_u32le_v1(output, word);
	return ATLAS_CHR3D_OK_V1;
}

AtlasChr3dStatusV1 atlas_chr3d_unpack_xyz10_v1(
	const uint8_t* input, size_t input_bytes, uint32_t* fields, size_t field_capacity) {
	if (input == nullptr || fields == nullptr) return ATLAS_CHR3D_INVALID_ARGUMENT_V1;
	if (input_bytes < 4u || field_capacity < 4u) return ATLAS_CHR3D_BUFFER_TOO_SMALL_V1;
	unpack_xyz10_v1(load_u32le_v1(input), fields[0], fields[1], fields[2], fields[3]);
	return ATLAS_CHR3D_OK_V1;
}

AtlasChr3dStatusV1 atlas_chr3d_pack_ci4_v1(
	const uint8_t* cells, size_t cell_count, uint8_t* output, size_t output_capacity, size_t* output_bytes) {
	if (output_bytes == nullptr) return ATLAS_CHR3D_INVALID_ARGUMENT_V1;
	*output_bytes = 0u;
	const size_t required = cell_count / 2u + cell_count % 2u;
	if (cell_count != 0u && cells == nullptr) return ATLAS_CHR3D_INVALID_ARGUMENT_V1;
	if (required != 0u && output == nullptr) return ATLAS_CHR3D_INVALID_ARGUMENT_V1;
	if (output_capacity < required) return ATLAS_CHR3D_BUFFER_TOO_SMALL_V1;
	for (size_t i = 0; i < cell_count; ++i) {
		if (cells[i] > 15u) return ATLAS_CHR3D_VALUE_OUT_OF_RANGE_V1;
	}
	for (size_t i = 0; i < required; ++i) {
		const uint8_t low = cells[i * 2u];
		const uint8_t high = (i * 2u + 1u < cell_count) ? cells[i * 2u + 1u] : 0u;
		if (!pack_tiles4_v1(low, high, output[i])) return ATLAS_CHR3D_VALUE_OUT_OF_RANGE_V1;
	}
	*output_bytes = required;
	return ATLAS_CHR3D_OK_V1;
}

AtlasChr3dStatusV1 atlas_chr3d_unpack_ci4_v1(
	const uint8_t* input, size_t input_bytes, size_t cell_count, uint8_t* cells, size_t cell_capacity) {
	const size_t required = cell_count / 2u + cell_count % 2u;
	if ((required != 0u && input == nullptr) || (cell_count != 0u && cells == nullptr)) return ATLAS_CHR3D_INVALID_ARGUMENT_V1;
	if (input_bytes != required || cell_capacity < cell_count) return ATLAS_CHR3D_BUFFER_TOO_SMALL_V1;
	if (cell_count % 2u != 0u && (input[required - 1u] & 0xF0u) != 0u) return ATLAS_CHR3D_NON_CANONICAL_PADDING_V1;
	for (size_t i = 0; i < cell_count; ++i) {
		cells[i] = (i % 2u == 0u) ? tile4_low_v1(input[i / 2u]) : tile4_high_v1(input[i / 2u]);
	}
	return ATLAS_CHR3D_OK_V1;
}

} // extern "C"
