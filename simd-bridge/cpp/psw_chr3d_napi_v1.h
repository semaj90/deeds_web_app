#pragma once
/**
 * NATIVE-02: Thin raw `<node_api.h>` bindings for `chr3d_world_tile_codec_v1.h` and
 * `world_packet_v1.h` mounted inside the single existing `tensorrt_bridge` owner
 * (`simd-bridge/cpp/binding.cc`). Zero V8 headers, zero duplicate codec logic, zero GPU use.
 *
 * Uses safe copy-out `ArrayBuffer` / `Uint8Array` returns (never raw external host pointers).
 */
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#include "chr3d_world_tile_codec_v1.h"
#include "world_packet_v1.h"

namespace atlas::psw_napi::v1 {

inline bool read_u8_span_arg(
    napi_env env, napi_value val, const uint8_t*& ptr, std::size_t& len, std::string& err
) {
  ptr = nullptr;
  len = 0;
  // Check TypedArray FIRST: Node's napi_is_buffer() returns true for any ArrayBufferView,
  // which would otherwise accept Float32Array/Int32Array. Both Buffer and Uint8Array report
  // napi_uint8_array here.
  bool is_ta = false;
  if (napi_is_typedarray(env, val, &is_ta) == napi_ok && is_ta) {
    napi_typedarray_type ttype{};
    void* raw = nullptr;
    size_t el_len = 0;
    if (napi_get_typedarray_info(env, val, &ttype, &el_len, &raw, nullptr, nullptr) != napi_ok) {
      err = "invalid TypedArray";
      return false;
    }
    if (ttype != napi_uint8_array) {
      err = "expected Uint8Array or Buffer";
      return false;
    }
    ptr = static_cast<const uint8_t*>(raw);
    len = el_len;
    return true;
  }
  err = "expected Uint8Array or Buffer";
  return false;
}

inline bool read_u32_arg(napi_env env, napi_value val, uint32_t& out) {
  napi_valuetype vt{};
  if (napi_typeof(env, val, &vt) != napi_ok || vt != napi_number) return false;
  double d = 0.0;
  if (napi_get_value_double(env, val, &d) != napi_ok) return false;
  if (!(d >= 0.0 && d <= 4294967295.0)) return false;
  uint32_t u = static_cast<uint32_t>(d);
  if (static_cast<double>(u) != d) return false;
  out = u;
  return true;
}

inline void set_u32_prop(napi_env env, napi_value obj, const char* name, uint32_t v) {
  napi_value nv{};
  napi_create_uint32(env, v, &nv);
  napi_set_named_property(env, obj, name, nv);
}

inline void set_bool_prop(napi_env env, napi_value obj, const char* name, bool v) {
  napi_value bv{};
  napi_get_boolean(env, v, &bv);
  napi_set_named_property(env, obj, name, bv);
}

inline void set_str_prop(napi_env env, napi_value obj, const char* name, const std::string& s) {
  napi_value sv{};
  napi_create_string_utf8(env, s.c_str(), s.size(), &sv);
  napi_set_named_property(env, obj, name, sv);
}

inline std::string bytes_to_hex32(const uint8_t digest[32]) {
  static constexpr char hex[] = "0123456789abcdef";
  std::string out;
  out.reserve(64);
  for (int i = 0; i < 32; ++i) {
    out.push_back(hex[digest[i] >> 4u]);
    out.push_back(hex[digest[i] & 0x0Fu]);
  }
  return out;
}

// chr3dPackXyz10(x, y, z, flags = 0) -> uint32
inline napi_value Chr3dPackXyz10Wrapper(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 3) {
    napi_throw_type_error(env, nullptr, "chr3dPackXyz10: expected (x, y, z, flags?)");
    return nullptr;
  }
  uint32_t x = 0, y = 0, z = 0, flags = 0;
  if (!read_u32_arg(env, argv[0], x) || !read_u32_arg(env, argv[1], y) || !read_u32_arg(env, argv[2], z) ||
      (argc >= 4 && !read_u32_arg(env, argv[3], flags))) {
    napi_throw_type_error(env, nullptr, "chr3dPackXyz10: arguments must be unsigned 32-bit integers");
    return nullptr;
  }
  uint32_t word = 0;
  if (!atlas::chr3d::v1::pack_xyz10_v1(x, y, z, flags, word)) {
    napi_throw_range_error(env, nullptr, "XYZ10_OUT_OF_RANGE");
    return nullptr;
  }
  napi_value out{};
  napi_create_uint32(env, word, &out);
  return out;
}

// chr3dPackTiles4(low, high) -> uint32 byte
inline napi_value Chr3dPackTiles4Wrapper(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  uint32_t lo = 0, hi = 0;
  if (argc != 2 || !read_u32_arg(env, argv[0], lo) || !read_u32_arg(env, argv[1], hi)) {
    napi_throw_type_error(env, nullptr, "chr3dPackTiles4: expected (low, high) integers");
    return nullptr;
  }
  if (lo > 15u || hi > 15u) {
    napi_throw_range_error(env, nullptr, "TILE4_OUT_OF_RANGE");
    return nullptr;
  }
  uint8_t byte = 0;
  if (!atlas::chr3d::v1::pack_tiles4_v1(static_cast<uint8_t>(lo), static_cast<uint8_t>(hi), byte)) {
    napi_throw_range_error(env, nullptr, "TILE4_OUT_OF_RANGE");
    return nullptr;
  }
  napi_value out{};
  napi_create_uint32(env, static_cast<uint32_t>(byte), &out);
  return out;
}

// psw1Sha256(bytes: Uint8Array | Buffer) -> 64-char hex string
inline napi_value Psw1Sha256Wrapper(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  const uint8_t* ptr = nullptr;
  std::size_t len = 0;
  std::string err;
  if (argc != 1 || !read_u8_span_arg(env, argv[0], ptr, len, err)) {
    napi_throw_type_error(env, nullptr, "psw1Sha256: expected Uint8Array or Buffer");
    return nullptr;
  }
  if (len > 0 && ptr == nullptr) {
    napi_throw_type_error(env, nullptr, "psw1Sha256: detached or null buffer");
    return nullptr;
  }
  uint8_t empty = 0;
  const std::string hex = atlas::psw::v1::sha256_hex_v1(len > 0 ? ptr : &empty, len);
  napi_value out{};
  napi_create_string_utf8(env, hex.c_str(), hex.size(), &out);
  return out;
}

// psw1Validate(bytes: Uint8Array | Buffer) -> summary object (never throws on malformed packet bytes)
inline napi_value Psw1ValidateWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  const uint8_t* ptr = nullptr;
  std::size_t len = 0;
  std::string err;
  if (argc != 1 || !read_u8_span_arg(env, argv[0], ptr, len, err)) {
    napi_throw_type_error(env, nullptr, "psw1Validate: expected Uint8Array or Buffer");
    return nullptr;
  }
  if (len > 0 && ptr == nullptr) {
    napi_throw_type_error(env, nullptr, "psw1Validate: detached or null buffer");
    return nullptr;
  }
  uint8_t empty = 0;
  atlas::psw::v1::WorldPacketSummaryCoreV1 core{};
  atlas::psw::v1::PswErrorCodeV1 code = atlas::psw::v1::PswErrorCodeV1::Ok;
  const bool ok = atlas::psw::v1::decode_world_packet_core_v1(len > 0 ? ptr : &empty, len, core, code);

  napi_value obj{};
  napi_create_object(env, &obj);
  set_bool_prop(env, obj, "ok", ok);
  set_str_prop(env, obj, "error", atlas::psw::v1::error_code_name_v1(code));
  set_u32_prop(env, obj, "totalBytes", ok ? core.total_bytes : 0u);
  set_u32_prop(env, obj, "version", ok ? core.version : 0u);
  set_u32_prop(env, obj, "gridCount", ok ? core.grid_count : 0u);
  set_u32_prop(env, obj, "buildingCount", ok ? core.building_count : 0u);
  set_u32_prop(env, obj, "footprintCount", ok ? core.footprint_count : 0u);
  set_u32_prop(env, obj, "dictCount", ok ? core.dict_count : 0u);
  set_u32_prop(env, obj, "syntheticCount", ok ? core.synthetic_count : 0u);
  set_u32_prop(env, obj, "inferredCount", ok ? core.inferred_count : 0u);
  set_u32_prop(env, obj, "observedCount", ok ? core.observed_count : 0u);
  set_str_prop(env, obj, "sha256", ok ? bytes_to_hex32(core.payload_sha256) : std::string());
  return obj;
}

// psw1Roundtrip(bytes: Uint8Array | Buffer) -> copy-out Uint8Array (throws Error("REJECT:...") on invalid)
inline napi_value Psw1RoundtripWrapper(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  const uint8_t* ptr = nullptr;
  std::size_t len = 0;
  std::string err;
  if (argc != 1 || !read_u8_span_arg(env, argv[0], ptr, len, err)) {
    napi_throw_type_error(env, nullptr, "psw1Roundtrip: expected Uint8Array or Buffer");
    return nullptr;
  }
  if (len > 0 && ptr == nullptr) {
    napi_throw_type_error(env, nullptr, "psw1Roundtrip: detached or null buffer");
    return nullptr;
  }
  uint8_t empty = 0;
  std::vector<uint8_t> out_buf(len > 0 ? len : 1u);
  std::size_t out_len = 0;
  atlas::psw::v1::WorldPacketSummaryCoreV1 core{};
  atlas::psw::v1::PswErrorCodeV1 code = atlas::psw::v1::PswErrorCodeV1::Ok;
  if (!atlas::psw::v1::roundtrip_world_packet_core_v1(
          len > 0 ? ptr : &empty, len, out_buf.data(), out_buf.size(), out_len, core, code)) {
    const std::string msg = std::string("REJECT:") + atlas::psw::v1::error_code_name_v1(code);
    napi_throw_error(env, nullptr, msg.c_str());
    return nullptr;
  }
  void* dst = nullptr;
  napi_value ab{};
  if (napi_create_arraybuffer(env, out_len, &dst, &ab) != napi_ok) {
    napi_throw_error(env, nullptr, "psw1Roundtrip: ArrayBuffer allocation failed");
    return nullptr;
  }
  if (out_len > 0) std::memcpy(dst, out_buf.data(), out_len);
  napi_value ta{};
  napi_create_typedarray(env, napi_uint8_array, out_len, ab, 0, &ta);
  return ta;
}

inline void RegisterPswChr3dNapiExports(napi_env env, napi_value exports) {
  auto reg = [&](const char* name, napi_callback cb) {
    napi_value fn{};
    napi_create_function(env, name, NAPI_AUTO_LENGTH, cb, nullptr, &fn);
    napi_set_named_property(env, exports, name, fn);
  };
  reg("chr3dPackXyz10", Chr3dPackXyz10Wrapper);
  reg("chr3dPackTiles4", Chr3dPackTiles4Wrapper);
  reg("psw1Sha256", Psw1Sha256Wrapper);
  reg("psw1Validate", Psw1ValidateWrapper);
  reg("psw1Roundtrip", Psw1RoundtripWrapper);
}

} // namespace atlas::psw_napi::v1
