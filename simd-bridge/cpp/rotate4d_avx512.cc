#include <immintrin.h>
#include <cstdint>
#include <cstddef>

static void rotate_one(const float* v,const float* qL,const float* qR,float* o) {
  const double lw=qL[0],lx=qL[1],ly=qL[2],lz=qL[3],rw=qR[0],rx=-qR[1],ry=-qR[2],rz=-qR[3];
  const double x=v[0],y=v[1],z=v[2],w=v[3];
  const double tw=lw*x-lx*y-ly*z-lz*w,tx=lw*y+lx*x+ly*w-lz*z;
  const double ty=lw*z-lx*w+ly*x+lz*y,tz=lw*w+lx*z-ly*y+lz*x;
  o[0]=static_cast<float>(tw*rw-tx*rx-ty*ry-tz*rz);
  o[1]=static_cast<float>(tw*rx+tx*rw+ty*rz-tz*ry);
  o[2]=static_cast<float>(tw*ry-tx*rz+ty*rw+tz*rx);
  o[3]=static_cast<float>(tw*rz+tx*ry-ty*rx+tz*rw);
}

// Four candidates are gathered lane-wise. This TU is compiled with AVX-512F
// only; the baseline caller performs the CPUID + OSXSAVE/XCR0 dispatch guard.
extern "C" void rotate4d_quaternions_avx512_tu(
    const float* vectors4d,const float* qL,const float* qR,std::int32_t n,float* out4d) {
  if(n<=0) return;
  float matrix[4][4]{};
  for(int c=0;c<4;++c){float basis[4]={0,0,0,0},rotated[4];basis[c]=1.0f;rotate_one(basis,qL,qR,rotated);for(int r=0;r<4;++r)matrix[r][c]=rotated[r];}
  const __mmask16 active=static_cast<__mmask16>(0x000f);
  std::int32_t i=0;
  for(;i+3<n;i+=4){
    __m512 acc[4]={_mm512_setzero_ps(),_mm512_setzero_ps(),_mm512_setzero_ps(),_mm512_setzero_ps()};
    for(int k=0;k<4;++k){
      const __m512i idx=_mm512_setr_epi32(i*4+k,(i+1)*4+k,(i+2)*4+k,(i+3)*4+k,0,0,0,0,0,0,0,0,0,0,0,0);
      const __m512 x=_mm512_mask_i32gather_ps(_mm512_setzero_ps(),active,idx,vectors4d,sizeof(float));
      for(int r=0;r<4;++r)acc[r]=_mm512_add_ps(acc[r],_mm512_mul_ps(x,_mm512_set1_ps(matrix[r][k])));
    }
    for(int r=0;r<4;++r){
      const __m512i outIdx=_mm512_setr_epi32(i*4+r,(i+1)*4+r,(i+2)*4+r,(i+3)*4+r,0,0,0,0,0,0,0,0,0,0,0,0);
      _mm512_mask_i32scatter_ps(out4d,active,outIdx,acc[r],sizeof(float));
    }
  }
  for(;i<n;++i)rotate_one(vectors4d+static_cast<std::size_t>(i)*4,qL,qR,out4d+static_cast<std::size_t>(i)*4);
}
