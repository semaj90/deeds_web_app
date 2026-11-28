// Isolated AVX2 translation unit for NES LUT bitmask filtering (NLUT-07 / CPU-AVX2-01).
// Compiled with per-file /arch:AVX2 (MSVC) or -mavx2 (GCC/Clang); runtime CPUID/XGETBV
// probing lives in baseline-compiled binding.cc to guarantee zero VEX instructions before probe.

#include "nes_lut_filter.h"
#include <cmath>
#include <cstdint>
#if defined(__AVX2__) || defined(_M_AVX2)
#include <immintrin.h>
#endif

extern "C" bool nes_lut_match_mask_avx2_tu(
    const std::uint8_t* lut,
    std::size_t n,
    const std::uint8_t* allowed,
    std::size_t k,
    std::uint32_t* out) {
#if defined(__AVX2__) || defined(_M_AVX2)
  return nes_lut::match_mask_avx2(lut, n, allowed, k, out);
#else
  return nes_lut::match_mask_scalar(lut, n, allowed, k, out);
#endif
}

extern "C" bool batch_cosine_dot_norm_avx2_tu(
    const float* q,
    const float* row,
    std::int32_t dim,
    double* out_dot,
    double* out_row_norm_sq) {
  if (!q || !row || !out_dot || !out_row_norm_sq || dim <= 0) return false;
  double dot = 0.0;
  double r_norm_sq = 0.0;
  std::int32_t d = 0;

#if defined(__AVX2__) || defined(_M_AVX2)
  __m256d dot_acc = _mm256_setzero_pd();
  __m256d norm_acc = _mm256_setzero_pd();
  for (; d + 8 <= dim; d += 8) {
    const __m256 qv = _mm256_loadu_ps(q + d);
    const __m256 rv = _mm256_loadu_ps(row + d);
    const __m128 q_lo = _mm256_castps256_ps128(qv);
    const __m128 q_hi = _mm256_extractf128_ps(qv, 1);
    const __m128 r_lo = _mm256_castps256_ps128(rv);
    const __m128 r_hi = _mm256_extractf128_ps(rv, 1);

    const __m256d qd_lo = _mm256_cvtps_pd(q_lo);
    const __m256d qd_hi = _mm256_cvtps_pd(q_hi);
    const __m256d rd_lo = _mm256_cvtps_pd(r_lo);
    const __m256d rd_hi = _mm256_cvtps_pd(r_hi);

    dot_acc = _mm256_add_pd(dot_acc, _mm256_mul_pd(qd_lo, rd_lo));
    dot_acc = _mm256_add_pd(dot_acc, _mm256_mul_pd(qd_hi, rd_hi));
    norm_acc = _mm256_add_pd(norm_acc, _mm256_mul_pd(rd_lo, rd_lo));
    norm_acc = _mm256_add_pd(norm_acc, _mm256_mul_pd(rd_hi, rd_hi));
  }
  alignas(32) double dot_lanes[4];
  alignas(32) double norm_lanes[4];
  _mm256_storeu_pd(dot_lanes, dot_acc);
  _mm256_storeu_pd(norm_lanes, norm_acc);
  dot = dot_lanes[0] + dot_lanes[1] + dot_lanes[2] + dot_lanes[3];
  r_norm_sq = norm_lanes[0] + norm_lanes[1] + norm_lanes[2] + norm_lanes[3];
#endif

  for (; d < dim; ++d) {
    const double rv = row[d];
    if (!std::isfinite(rv)) return false;
    dot += static_cast<double>(q[d]) * rv;
    r_norm_sq += rv * rv;
  }
  if (!std::isfinite(dot) || !std::isfinite(r_norm_sq)) return false;
  *out_dot = dot;
  *out_row_norm_sq = r_norm_sq;
  return true;
}

static void rotate_one(const float* v, const float* qL, const float* qR, float* out) {
  const double lw=qL[0], lx=qL[1], ly=qL[2], lz=qL[3];
  const double rw=qR[0], rx=-qR[1], ry=-qR[2], rz=-qR[3];
  const double x=v[0], y=v[1], z=v[2], w=v[3];
  const double tw=lw*x-lx*y-ly*z-lz*w;
  const double tx=lw*y+lx*x+ly*w-lz*z;
  const double ty=lw*z-lx*w+ly*x+lz*y;
  const double tz=lw*w+lx*z-ly*y+lz*x;
  out[0]=static_cast<float>(tw*rw-tx*rx-ty*ry-tz*rz);
  out[1]=static_cast<float>(tw*rx+tx*rw+ty*rz-tz*ry);
  out[2]=static_cast<float>(tw*ry-tx*rz+ty*rw+tz*rx);
  out[3]=static_cast<float>(tw*rz+tx*ry-ty*rx+tz*rw);
}

// Batched SO(4) double-quaternion sandwich. Each AVX2 register holds two rows;
// horizontal reductions stay within 128-bit lanes, so no cross-row mixing occurs.
extern "C" void rotate4d_quaternions_avx2_tu(
    const float* vectors4d,
    const float* qL,
    const float* qR,
    std::int32_t n,
    float* out4d) {
  if (n <= 0) return;
  float matrix[4][4]{};
  for (int c=0;c<4;++c) {
    float basis[4]={0,0,0,0}, rotated[4]; basis[c]=1.0f;
    rotate_one(basis,qL,qR,rotated);
    for (int r=0;r<4;++r) matrix[r][c]=rotated[r];
  }
  const auto reduce_two = [](__m256 v) {
    v=_mm256_hadd_ps(v,v); v=_mm256_hadd_ps(v,v);
    return v;
  };
  std::int32_t i=0;
  for (;i+1<n;i+=2) {
    const float* v0=vectors4d+static_cast<std::size_t>(i)*4;
    const float* v1=v0+4;
    const __m256 x01=_mm256_setr_ps(v0[0],v0[1],v0[2],v0[3],v1[0],v1[1],v1[2],v1[3]);
    for (int r=0;r<4;++r) {
      const __m256 coeff=_mm256_setr_ps(matrix[r][0],matrix[r][1],matrix[r][2],matrix[r][3],matrix[r][0],matrix[r][1],matrix[r][2],matrix[r][3]);
      const __m256 sums=reduce_two(_mm256_mul_ps(x01,coeff));
      out4d[static_cast<std::size_t>(i)*4+r]=_mm_cvtss_f32(_mm256_castps256_ps128(sums));
      out4d[static_cast<std::size_t>(i+1)*4+r]=_mm_cvtss_f32(_mm256_extractf128_ps(sums,1));
    }
  }
  for (;i<n;++i) {
    float* o=out4d+static_cast<std::size_t>(i)*4;
    const float* v=vectors4d+static_cast<std::size_t>(i)*4;
    for(int r=0;r<4;++r) o[r]=matrix[r][0]*v[0]+matrix[r][1]*v[1]+matrix[r][2]*v[2]+matrix[r][3]*v[3];
  }
}
