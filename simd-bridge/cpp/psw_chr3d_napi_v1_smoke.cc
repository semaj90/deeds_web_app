// Minimal CPU-only N-API module wrapper compiled in tests to smoke-test psw_chr3d_napi_v1.h
// directly against Node v22.23.3 node_api.h (same exact header mounted in binding.cc).
#include <node_api.h>
#include "psw_chr3d_napi_v1.h"

static napi_value InitSmoke(napi_env env, napi_value exports) {
  atlas::psw_napi::v1::RegisterPswChr3dNapiExports(env, exports);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, InitSmoke)
