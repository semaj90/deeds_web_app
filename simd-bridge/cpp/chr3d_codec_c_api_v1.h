#ifndef ATLAS_CHR3D_CODEC_C_API_V1_H
#define ATLAS_CHR3D_CODEC_C_API_V1_H

#include <stddef.h>
#include <stdint.h>

#if defined(_WIN32) && defined(ATLAS_CHR3D_CODEC_C_API_BUILD)
#define ATLAS_CHR3D_C_API_V1 __declspec(dllexport)
#elif defined(__GNUC__) || defined(__clang__)
#define ATLAS_CHR3D_C_API_V1 __attribute__((visibility("default")))
#else
#define ATLAS_CHR3D_C_API_V1
#endif

#ifdef __cplusplus
extern "C" {
#endif

typedef enum AtlasChr3dStatusV1 {
	ATLAS_CHR3D_OK_V1 = 0,
	ATLAS_CHR3D_INVALID_ARGUMENT_V1 = -1,
	ATLAS_CHR3D_BUFFER_TOO_SMALL_V1 = -2,
	ATLAS_CHR3D_VALUE_OUT_OF_RANGE_V1 = -3,
	ATLAS_CHR3D_NON_CANONICAL_PADDING_V1 = -4
} AtlasChr3dStatusV1;

ATLAS_CHR3D_C_API_V1 uint32_t atlas_chr3d_c_api_version_v1(void);

/* XYZ10 wire bytes are always little-endian; output capacity must be at least 4. */
ATLAS_CHR3D_C_API_V1 AtlasChr3dStatusV1 atlas_chr3d_pack_xyz10_v1(
	uint32_t x, uint32_t y, uint32_t z, uint32_t flags, uint8_t* output, size_t output_capacity);
ATLAS_CHR3D_C_API_V1 AtlasChr3dStatusV1 atlas_chr3d_unpack_xyz10_v1(
	const uint8_t* input, size_t input_bytes, uint32_t* fields, size_t field_capacity);

/* CI4 uses the low nibble first. For odd cell counts, the final high nibble is zero. */
ATLAS_CHR3D_C_API_V1 AtlasChr3dStatusV1 atlas_chr3d_pack_ci4_v1(
	const uint8_t* cells, size_t cell_count, uint8_t* output, size_t output_capacity, size_t* output_bytes);
ATLAS_CHR3D_C_API_V1 AtlasChr3dStatusV1 atlas_chr3d_unpack_ci4_v1(
	const uint8_t* input, size_t input_bytes, size_t cell_count, uint8_t* cells, size_t cell_capacity);

#ifdef __cplusplus
}
#endif

#undef ATLAS_CHR3D_C_API_V1
#endif
