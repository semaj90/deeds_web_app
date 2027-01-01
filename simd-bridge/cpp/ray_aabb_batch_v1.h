// Closest hit of one ray against a batch of AABBs (structure-of-arrays, FP64).
// Reference semantics: raycastAabbBruteForceV1 in sveltekit-frontend/src/lib/spatial/procedural-world-bvh-v1.ts:
// smallest entry distance t >= 0, ties go to the lowest id, |d| < 1e-12 means "axis parallel".
// FP64 and no FMA, so all backends return bit-identical results. Inputs must be finite.
// Not wired into tensorrt_bridge.node; x64 already implies SSE2, so there is no separate SSE2 kernel.
#pragma once
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <immintrin.h>
#ifdef _MSC_VER
#include <intrin.h>
#endif

#if defined(__clang__) || defined(__GNUC__)
#define ATLAS_TARGET(x) __attribute__((target(x)))
#else
#define ATLAS_TARGET(x)
#endif

namespace atlas_ray_aabb_v1 {

struct Boxes {
  const double* lo[3];
  const double* hi[3];
  const int32_t* id;  // ids must be >= 0
  size_t count;
};
struct Ray {
  double o[3];
  double d[3];
};
struct Hit {
  int32_t id = -1;  // -1 = miss
  double t = INFINITY;
};
enum class Backend { Scalar, Avx2, Avx512 };

inline void take(Hit& best, double t, int32_t id) {
  if (t < best.t || (t == best.t && id < best.id)) best = Hit{id, t};
}

inline void scalarRange(const Boxes& b, const Ray& r, size_t from, Hit& best) {
  for (size_t i = from; i < b.count; ++i) {
    double tMin = 0, tMax = best.t;
    bool hit = true;
    for (int a = 0; a < 3 && hit; ++a) {
      const double o = r.o[a], d = r.d[a], lo = b.lo[a][i], hi = b.hi[a][i];
      if (std::fabs(d) < 1e-12) {
        hit = o >= lo && o <= hi;
        continue;
      }
      const double inv = 1 / d;
      double t0 = (lo - o) * inv, t1 = (hi - o) * inv;
      if (t0 > t1) {
        const double swap = t0;
        t0 = t1;
        t1 = swap;
      }
      if (t0 > tMin) tMin = t0;
      if (t1 < tMax) tMax = t1;
      hit = tMax >= tMin;
    }
    if (hit) take(best, tMin, b.id[i]);
  }
}

inline Hit closestScalar(const Boxes& b, const Ray& r) {
  Hit best;
  scalarRange(b, r, 0, best);
  return best;
}

ATLAS_TARGET("avx2")
inline Hit closestAvx2(const Boxes& b, const Ray& r) {
  Hit best;
  size_t i = 0;
  for (; i + 4 <= b.count; i += 4) {
    __m256d tMin = _mm256_setzero_pd(), tMax = _mm256_set1_pd(best.t);
    __m256d inside = _mm256_castsi256_pd(_mm256_set1_epi64x(-1));
    for (int a = 0; a < 3; ++a) {
      const __m256d o = _mm256_set1_pd(r.o[a]);
      const __m256d lo = _mm256_loadu_pd(b.lo[a] + i), hi = _mm256_loadu_pd(b.hi[a] + i);
      if (std::fabs(r.d[a]) < 1e-12) {
        inside = _mm256_and_pd(inside, _mm256_and_pd(_mm256_cmp_pd(o, lo, _CMP_GE_OQ), _mm256_cmp_pd(o, hi, _CMP_LE_OQ)));
        continue;
      }
      const __m256d inv = _mm256_set1_pd(1 / r.d[a]);
      const __m256d t0 = _mm256_mul_pd(_mm256_sub_pd(lo, o), inv), t1 = _mm256_mul_pd(_mm256_sub_pd(hi, o), inv);
      tMin = _mm256_max_pd(_mm256_min_pd(t0, t1), tMin);
      tMax = _mm256_min_pd(_mm256_max_pd(t0, t1), tMax);
    }
    const int mask = _mm256_movemask_pd(_mm256_and_pd(inside, _mm256_cmp_pd(tMax, tMin, _CMP_GE_OQ)));
    if (!mask) continue;
    double t[4];
    _mm256_storeu_pd(t, tMin);
    for (int k = 0; k < 4; ++k)
      if (mask & (1 << k)) take(best, t[k], b.id[i + k]);
  }
  scalarRange(b, r, i, best);
  return best;
}

ATLAS_TARGET("avx512f")
inline Hit closestAvx512(const Boxes& b, const Ray& r) {
  Hit best;
  size_t i = 0;
  for (; i + 8 <= b.count; i += 8) {
    __m512d tMin = _mm512_setzero_pd(), tMax = _mm512_set1_pd(best.t);
    __mmask8 inside = 0xFF;
    for (int a = 0; a < 3; ++a) {
      const __m512d o = _mm512_set1_pd(r.o[a]);
      const __m512d lo = _mm512_loadu_pd(b.lo[a] + i), hi = _mm512_loadu_pd(b.hi[a] + i);
      if (std::fabs(r.d[a]) < 1e-12) {
        inside &= _mm512_cmp_pd_mask(o, lo, _CMP_GE_OQ) & _mm512_cmp_pd_mask(o, hi, _CMP_LE_OQ);
        continue;
      }
      const __m512d inv = _mm512_set1_pd(1 / r.d[a]);
      const __m512d t0 = _mm512_mul_pd(_mm512_sub_pd(lo, o), inv), t1 = _mm512_mul_pd(_mm512_sub_pd(hi, o), inv);
      tMin = _mm512_max_pd(_mm512_min_pd(t0, t1), tMin);
      tMax = _mm512_min_pd(_mm512_max_pd(t0, t1), tMax);
    }
    const __mmask8 mask = inside & _mm512_cmp_pd_mask(tMax, tMin, _CMP_GE_OQ);
    if (!mask) continue;
    double t[8];
    _mm512_storeu_pd(t, tMin);
    for (int k = 0; k < 8; ++k)
      if (mask & (1 << k)) take(best, t[k], b.id[i + k]);
  }
  scalarRange(b, r, i, best);
  return best;
}

// CPU support AND the OS saving the wider registers (XGETBV), as binding.cc checks for its own kernels.
ATLAS_TARGET("xsave")
inline bool supports(Backend backend) {
  if (backend == Backend::Scalar) return true;
#ifdef _MSC_VER
  int info[4];
  __cpuid(info, 1);
  if (!(info[2] & (1 << 27))) return false;  // OSXSAVE
  const unsigned long long xcr0 = _xgetbv(0);
  __cpuidex(info, 7, 0);
  if (backend == Backend::Avx2) return (xcr0 & 0x6) == 0x6 && (info[1] & (1 << 5));
  return (xcr0 & 0xE6) == 0xE6 && (info[1] & (1 << 16));
#else
  return backend == Backend::Avx2 ? __builtin_cpu_supports("avx2") : __builtin_cpu_supports("avx512f");
#endif
}

inline Backend bestBackend() {
  if (supports(Backend::Avx512)) return Backend::Avx512;
  return supports(Backend::Avx2) ? Backend::Avx2 : Backend::Scalar;
}

// The caller must check supports() before asking for a backend explicitly.
inline Hit closest(Backend backend, const Boxes& b, const Ray& r) {
  switch (backend) {
    case Backend::Avx512: return closestAvx512(b, r);
    case Backend::Avx2: return closestAvx2(b, r);
    default: return closestScalar(b, r);
  }
}

}  // namespace atlas_ray_aabb_v1
