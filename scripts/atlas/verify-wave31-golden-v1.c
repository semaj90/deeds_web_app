#include <stdint.h>
#include <stdio.h>
#include <string.h>

/* Independent reader for the 26-byte Wave 31 golden ABI fixture. */
static uint16_t read_u16_le(const uint8_t *p) {
    return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}
static uint32_t read_u32_le(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static uint64_t read_u64_le(const uint8_t *p) {
    return (uint64_t)read_u32_le(p) | ((uint64_t)read_u32_le(p + 4) << 32);
}
static float read_f32_le(const uint8_t *p) {
    uint32_t bits = read_u32_le(p);
    float value;
    memcpy(&value, &bits, sizeof(value));
    return value;
}
int main(int argc, char **argv) {
    uint8_t b[26];
    FILE *fp;
    size_t n;
    int extra, low, high, signed_high;
    if (argc != 2) { fprintf(stderr, "USAGE: verify <golden.bin>\n"); return 1; }
#ifdef _MSC_VER
    if (fopen_s(&fp, argv[1], "rb") != 0) fp = NULL;
#else
    fp = fopen(argv[1], "rb");
#endif
    if (!fp) { fprintf(stderr, "OPEN_FAILED\n"); return 1; }
    n = fread(b, 1, sizeof(b), fp);
    extra = fgetc(fp);
    if (ferror(fp) || n != sizeof(b) || extra != EOF) {
        fclose(fp); fprintf(stderr, "LENGTH_OR_READ_FAILED\n"); return 2;
    }
    fclose(fp);
    low = b[25] & 15;
    high = (b[25] >> 4) & 15;
    signed_high = high >= 8 ? high - 16 : high;
    if (read_u16_le(b) != 0x1FFF || read_u16_le(b + 2) != 0x1E7F ||
        read_u32_le(b + 4) != 0x12345678u || read_u64_le(b + 8) != 1 ||
        read_f32_le(b + 16) != 1.0f || read_f32_le(b + 20) != -1.0f ||
        b[24] != 0x85 || b[25] != 0xA5 || low != 5 || high != 10 || signed_high != -6) {
        fprintf(stderr, "PARITY_MISMATCH\n"); return 3;
    }
    printf("{\"status\":\"PARITY_PASS\",\"u16Mask11Hex\":\"0x1E7F\",\"elem0Low\":%d,\"elem1HighUnsigned\":%d,\"elem1HighSigned\":%d}\n", low, high, signed_high);
    return 0;
}
