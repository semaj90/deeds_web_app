// Reads a fixture written by sveltekit-frontend/scripts/verify-ray-aabb-simd-v1.mts, runs every supported
// backend and compares id and t bit for bit with the TypeScript reference. Exit 0 only with zero mismatches.
// Fixture: u32 boxes, u32 rays, f64 minX,minY,minZ,maxX,maxY,maxZ[boxes], i32 id[boxes],
//          f64 rays[rays*6], i32 expectedId[rays], f64 expectedT[rays]
#include "ray_aabb_batch_v1.h"
#include <chrono>
#include <cstdio>
#include <cstring>
#include <vector>

using namespace atlas_ray_aabb_v1;

template <class T>
static bool readInto(FILE* f, std::vector<T>& v, size_t n) {
  v.resize(n);
  return std::fread(v.data(), sizeof(T), n, f) == n;
}

int main(int argc, char** argv) {
  if (argc < 2) return 2;
  FILE* f = std::fopen(argv[1], "rb");
  if (!f) return 2;
  std::vector<uint32_t> header;
  std::vector<double> soa[6], rays, expectedT;
  std::vector<int32_t> ids, expectedId;
  bool ok = readInto(f, header, 2);
  const size_t n = ok ? header[0] : 0, m = ok ? header[1] : 0;
  ok = ok && n > 0 && m > 0 && n <= 1000000 && m <= 100000;
  for (auto& column : soa) ok = ok && readInto(f, column, n);
  ok = ok && readInto(f, ids, n) && readInto(f, rays, m * 6) && readInto(f, expectedId, m) && readInto(f, expectedT, m);
  std::fclose(f);
  if (!ok) {
    std::fprintf(stderr, "BAD_FIXTURE\n");
    return 2;
  }
  const Boxes boxes{{soa[0].data(), soa[1].data(), soa[2].data()}, {soa[3].data(), soa[4].data(), soa[5].data()}, ids.data(), n};

  const struct { Backend backend; const char* name; } all[] = {
      {Backend::Scalar, "scalar"}, {Backend::Avx2, "avx2"}, {Backend::Avx512, "avx512f"}};
  size_t totalMismatches = 0;
  std::printf("{\"dispatched\":\"%s\",\"backends\":{", all[static_cast<int>(bestBackend())].name);
  bool first = true;
  for (const auto& candidate : all) {
    if (!supports(candidate.backend)) continue;
    size_t mismatches = 0, hits = 0;
    constexpr int kPasses = 40;
    const auto start = std::chrono::steady_clock::now();
    for (int pass = 0; pass < kPasses; ++pass) {
      for (size_t i = 0; i < m; ++i) {
        Ray ray;
        std::memcpy(ray.o, &rays[i * 6], sizeof ray.o);
        std::memcpy(ray.d, &rays[i * 6 + 3], sizeof ray.d);
        const Hit hit = closest(candidate.backend, boxes, ray);
        // Every pass is checked, which also keeps the timed call from being optimized away.
        const double want = expectedId[i] < 0 ? INFINITY : expectedT[i];
        if (hit.id != expectedId[i] || std::memcmp(&hit.t, &want, sizeof want) != 0) ++mismatches;
        if (hit.id >= 0) ++hits;
      }
    }
    const double ns = std::chrono::duration<double, std::nano>(std::chrono::steady_clock::now() - start).count();
    std::printf("%s\"%s\":{\"mismatches\":%zu,\"hits\":%zu,\"nsPerBoxTest\":%.3f}", first ? "" : ",", candidate.name,
                mismatches, hits / kPasses, ns / (double(kPasses) * m * n));
    first = false;
    totalMismatches += mismatches;
  }
  std::printf("}}\n");
  return totalMismatches ? 1 : 0;
}
