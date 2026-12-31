{
  "targets": [
    {
      "target_name": "atlas_raytracer",
      "sources": ["raytracer.cc"],
      "include_dirs": ["<!@(node -p \"require('node-addon-api').include\")"],
      "defines": ["NAPI_VERSION=8", "NODE_ADDON_API_CPP_EXCEPTIONS"],
      "msvs_settings": {
        "VCCLCompilerTool": {
          "ExceptionHandling": 1,
          "AdditionalOptions": ["/std:c++17", "/fp:precise"]
        }
      },
      "cflags_cc!": ["-fno-exceptions"],
      "cflags_cc": ["-std=c++17", "-ffp-contract=off"]
    }
  ]
}
