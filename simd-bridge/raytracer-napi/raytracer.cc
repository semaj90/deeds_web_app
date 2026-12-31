// CPU backend of sveltekit-frontend/src/lib/webgpu/mbvh4-raytracer-v1.ts, which stays the owner
// and reference. Arithmetic is in double and follows the TS evaluation order, so a change there
// must be mirrored here. The BVH is not rebuilt: nodes arrive as `packMbvh4Nodes` bytes.
// Output is a derived, demonstrative render.
#include <napi.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr uint32_t kMaxWidth = 480, kMaxHeight = 360, kMaxSamples = 64, kMaxBounces = 8;
constexpr size_t kMaxTriangles = 20000, kMaxMaterials = 20000, kNodeBytes = 128;
constexpr int kMaxDepth = 16;
constexpr uint32_t kMaxThreads = 64;
constexpr double kEpsilon = 1e-6, kSurfaceOffset = 1e-5;
constexpr double kPi = 3.141592653589793;
constexpr double kInf = std::numeric_limits<double>::infinity();

struct Vec3 {
  double x, y, z;
};

// Layout of `packMbvh4Nodes`: 6 x vec4<f32>, vec4<i32>, vec4<u32>.
struct Node {
  float bminX[4], bmaxX[4], bminY[4], bmaxY[4], bminZ[4], bmaxZ[4];
  int32_t child[4];
  uint32_t parent, validMask, lodTier, flags;
};
static_assert(sizeof(Node) == kNodeBytes, "node stride must match packMbvh4Nodes");

struct Material {
  double albedo[3];
  double emission[3];
};

struct Job {
  std::vector<double> positions;
  std::vector<uint32_t> materialIds;
  std::vector<Material> materials;
  std::vector<Node> nodes;
  Vec3 position{}, target{}, worldUp{0, 1, 0}, sky{}, light{};
  double fov = 0, orthographicHeight = 0;
  bool orthographic = false;
  uint32_t width = 0, height = 0, samples = 0, maxBounces = 0, seed = 0, threads = 0;
  bool path = false;
};

inline Vec3 sub(const Vec3& a, const Vec3& b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline double dot(const Vec3& a, const Vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(const Vec3& a, const Vec3& b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}

// V8's Math.hypot (scaled, Kahan-summed); plain sqrt differs in the last bit.
inline double jsHypot(double a, double b, double c) {
  const double v[3] = {std::fabs(a), std::fabs(b), std::fabs(c)};
  double max = 0;
  for (double value : v) {
    if (std::isinf(value)) return kInf;
    if (value > max) max = value;
  }
  if (std::isnan(a) || std::isnan(b) || std::isnan(c)) return std::numeric_limits<double>::quiet_NaN();
  if (max == 0) return 0;
  double sum = 0, compensation = 0;
  for (double value : v) {
    const double n = value / max;
    const double summand = n * n - compensation;
    const double preliminary = sum + summand;
    compensation = (preliminary - sum) - summand;
    sum = preliminary;
  }
  return std::sqrt(sum) * max;
}

inline Vec3 normalize(const Vec3& a) {
  double length = jsHypot(a.x, a.y, a.z);
  if (length == 0 || std::isnan(length)) length = 1;
  return {a.x / length, a.y / length, a.z / length};
}

// mulberry32, as `createRng`.
struct Rng {
  uint32_t state;
  double next() {
    state += 0x6d2b79f5u;
    uint32_t z = state;
    z = (z ^ (z >> 15)) * (z | 1u);
    z ^= z + (z ^ (z >> 7)) * (z | 61u);
    return static_cast<double>(z ^ (z >> 14)) / 4294967296.0;
  }
};

inline uint32_t streamSeed(uint32_t seed, uint32_t x, uint32_t y, uint32_t sample) {
  uint32_t h = seed;
  for (uint32_t value : {x, y, sample}) {
    h = (h ^ (value + 0x9e3779b9u)) * 0x85ebca6bu;
    h ^= h >> 13;
  }
  return h;
}

inline double intersectTriangle(const Job& job, uint32_t triangle, const Vec3& origin,
                                const Vec3& dir, double tMin, double tMax) {
  const double* p = job.positions.data() + static_cast<size_t>(triangle) * 9;
  const Vec3 a{p[0], p[1], p[2]};
  const Vec3 e1{p[3] - a.x, p[4] - a.y, p[5] - a.z};
  const Vec3 e2{p[6] - a.x, p[7] - a.y, p[8] - a.z};
  const Vec3 pv = cross(dir, e2);
  const double det = dot(e1, pv);
  if (std::fabs(det) < 1e-12) return kInf;
  const double inv = 1 / det;
  const Vec3 s = sub(origin, a);
  const double u = dot(s, pv) * inv;
  if (u < -kEpsilon || u > 1 + kEpsilon) return kInf;
  const Vec3 q = cross(s, e1);
  const double v = dot(dir, q) * inv;
  if (v < -kEpsilon || u + v > 1 + kEpsilon) return kInf;
  const double t = dot(e2, q) * inv;
  return t >= tMin && t <= tMax ? t : kInf;
}

inline uint32_t intersectNode(const Node& node, const Vec3& o, const Vec3& inv, double tMin,
                              double tMax) {
  uint32_t mask = 0;
  for (int lane = 0; lane < 4; lane++) {
    const double tx0 = (node.bminX[lane] - o.x) * inv.x, tx1 = (node.bmaxX[lane] - o.x) * inv.x;
    const double ty0 = (node.bminY[lane] - o.y) * inv.y, ty1 = (node.bmaxY[lane] - o.y) * inv.y;
    const double tz0 = (node.bminZ[lane] - o.z) * inv.z, tz1 = (node.bmaxZ[lane] - o.z) * inv.z;
    const double enter =
        std::max(std::max(std::min(tx0, tx1), std::min(ty0, ty1)), std::max(std::min(tz0, tz1), tMin));
    const double exit =
        std::min(std::min(std::max(tx0, tx1), std::max(ty0, ty1)), std::min(std::max(tz0, tz1), tMax));
    if (enter <= exit) mask |= 1u << lane;
  }
  return mask & node.validMask & 0x0fu;
}

inline int lowestBit(uint32_t x) {
  int bit = 0;
  while ((x & 1u) == 0) {
    x >>= 1;
    bit++;
  }
  return bit;
}

inline int highestBit(uint32_t x) {
  int bit = 0;
  while (x >>= 1) bit++;
  return bit;
}

struct Hit {
  int64_t triangle = -1;
  double t = kInf;
};

// `raycastBvh` over the stackless nibble-bitmask walk of `traverseMbvh4Leaves` (tMin 0, tMax inf).
Hit raycast(const Job& job, const Vec3& origin, const Vec3& dir) {
  Hit best;
  if (job.nodes.empty()) return best;

  const auto reciprocal = [](double d) {
    return 1 / (std::fabs(d) < 1e-12 ? (d >= 0 ? 1e-12 : -1e-12) : d);
  };
  const Vec3 inv{reciprocal(dir.x), reciprocal(dir.y), reciprocal(dir.z)};

  const auto onLeaf = [&](uint32_t leaf) {
    const double t = intersectTriangle(job, leaf, origin, dir, 0, best.t);
    if (t != kInf && (best.triangle < 0 || t < best.t || static_cast<int64_t>(leaf) < best.triangle)) {
      best.triangle = leaf;
      best.t = t;
    }
  };

  int depth = 0;
  uint64_t stack = 0;  // sixteen 4-bit sibling masks
  size_t index = 0;
  while (true) {
    const Node& node = job.nodes[index];
    const uint32_t mask = intersectNode(node, origin, inv, 0, best.t);
    if (mask != 0) {
      const int shift = depth * 4;
      stack = (stack & ~(0x0fULL << shift)) | (static_cast<uint64_t>(mask & (mask - 1)) << shift);
      const int32_t next = node.child[lowestBit(mask)];
      if (next >= 0) {
        index = static_cast<size_t>(next);
        depth++;
        continue;
      }
      onLeaf(static_cast<uint32_t>(~next));
    }

    bool descended = false;
    while (stack != 0) {
      const uint32_t high = static_cast<uint32_t>(stack >> 32);
      const int targetDepth =
          high != 0 ? 8 + highestBit(high) / 4 : highestBit(static_cast<uint32_t>(stack)) / 4;
      while (depth > targetDepth) {
        index = job.nodes[index].parent;
        depth--;
      }
      const int shift = depth * 4;
      const uint32_t level = static_cast<uint32_t>(stack >> shift) & 0x0fu;
      const int lane = lowestBit(level);
      stack = (stack & ~(0x0fULL << shift)) | (static_cast<uint64_t>(level & (level - 1)) << shift);
      const Node& parent = job.nodes[index];
      const int32_t sibling = parent.child[lane];
      if (sibling >= 0) {
        index = static_cast<size_t>(sibling);
        depth++;
        descended = true;
        break;
      }
      if (intersectNode(parent, origin, inv, 0, best.t) & (1u << lane)) {
        onLeaf(static_cast<uint32_t>(~sibling));
      }
    }
    if (!descended && stack == 0) break;
  }
  return best;
}

inline Vec3 facingNormal(const Job& job, int64_t triangle, const Vec3& dir) {
  const double* p = job.positions.data() + static_cast<size_t>(triangle) * 9;
  const Vec3 a{p[0], p[1], p[2]};
  const Vec3 n = normalize(cross(sub({p[3], p[4], p[5]}, a), sub({p[6], p[7], p[8]}, a)));
  return dot(n, dir) > 0 ? Vec3{-n.x, -n.y, -n.z} : n;
}

inline Vec3 offsetPoint(const Vec3& o, const Vec3& d, double t, const Vec3& n) {
  return {o.x + d.x * t + n.x * kSurfaceOffset, o.y + d.y * t + n.y * kSurfaceOffset,
          o.z + d.z * t + n.z * kSurfaceOffset};
}

inline Vec3 sampleHemisphere(const Vec3& n, Rng& rng) {
  const double r1 = rng.next();
  const double phi = 2 * kPi * rng.next();
  const double radius = std::sqrt(r1);
  const double x = radius * std::cos(phi);
  const double y = radius * std::sin(phi);
  const double z = std::sqrt(1 - r1);
  const Vec3 axis = std::fabs(n.x) > 0.9 ? Vec3{0, 1, 0} : Vec3{1, 0, 0};
  const Vec3 tangent = normalize(cross(axis, n));
  const Vec3 bitangent = cross(n, tangent);
  return {tangent.x * x + bitangent.x * y + n.x * z, tangent.y * x + bitangent.y * y + n.y * z,
          tangent.z * x + bitangent.z * y + n.z * z};
}

inline const Material& materialOf(const Job& job, int64_t triangle) {
  return job.materials[job.materialIds[static_cast<size_t>(triangle)]];
}

Vec3 shadeDirect(const Job& job, const Vec3& origin, const Vec3& dir) {
  const Hit hit = raycast(job, origin, dir);
  if (hit.triangle < 0) return job.sky;
  const Material& m = materialOf(job, hit.triangle);
  const Vec3 normal = facingNormal(job, hit.triangle, dir);
  double diffuse = std::max(0.0, dot(normal, job.light));
  if (diffuse > 0 && raycast(job, offsetPoint(origin, dir, hit.t, normal), job.light).triangle >= 0) {
    diffuse = 0;
  }
  const double light = 0.25 + 0.75 * diffuse;
  return {m.emission[0] + m.albedo[0] * light, m.emission[1] + m.albedo[1] * light,
          m.emission[2] + m.albedo[2] * light};
}

Vec3 tracePath(const Job& job, Vec3 from, Vec3 along, Rng& rng) {
  double radiance[3] = {0, 0, 0};
  double throughput[3] = {1, 1, 1};
  const double sky[3] = {job.sky.x, job.sky.y, job.sky.z};
  for (uint32_t bounce = 0;; bounce++) {
    const Hit hit = raycast(job, from, along);
    if (hit.triangle < 0) {
      for (int c = 0; c < 3; c++) radiance[c] += throughput[c] * sky[c];
      break;
    }
    const Material& m = materialOf(job, hit.triangle);
    for (int c = 0; c < 3; c++) radiance[c] += throughput[c] * m.emission[c];
    if (bounce >= job.maxBounces) break;
    const Vec3 normal = facingNormal(job, hit.triangle, along);
    for (int c = 0; c < 3; c++) throughput[c] *= m.albedo[c];
    from = offsetPoint(from, along, hit.t, normal);
    along = sampleHemisphere(normal, rng);
  }
  return {radiance[0], radiance[1], radiance[2]};
}

// Perspective (the owner's `cameraRays`): rays diverge from `position`. Orthographic (no TS
// counterpart, same conventions as THREE.OrthographicCamera): parallel rays along the view
// direction, starting on the camera plane.
struct Camera {
  Vec3 position, forward, right, up;
  double halfWidth, halfHeight, width, height;
  bool orthographic;

  explicit Camera(const Job& job)
      : position(job.position),
        forward(normalize(sub(job.target, job.position))),
        right(normalize(cross(forward, job.worldUp))),
        up(cross(right, forward)),
        width(job.width),
        height(job.height),
        orthographic(job.orthographic) {
    halfHeight = orthographic ? job.orthographicHeight / 2 : std::tan((job.fov * kPi) / 360);
    halfWidth = halfHeight * (width / height);
  }

  void ray(double px, double py, Vec3& origin, Vec3& dir) const {
    const double sx = (2 * (px / width) - 1) * halfWidth;
    const double sy = (1 - 2 * (py / height)) * halfHeight;
    if (orthographic) {
      origin = {position.x + right.x * sx + up.x * sy, position.y + right.y * sx + up.y * sy,
                position.z + right.z * sx + up.z * sy};
      dir = forward;
    } else {
      origin = position;
      dir = normalize({forward.x + right.x * sx + up.x * sy, forward.y + right.y * sx + up.y * sy,
                       forward.z + right.z * sx + up.z * sy});
    }
  }
};

void render(const Job& job, std::vector<float>& pixels) {
  const Camera camera(job);

  std::atomic<uint32_t> nextRow{0};
  const auto work = [&]() {
    for (uint32_t y = nextRow++; y < job.height; y = nextRow++) {
      for (uint32_t x = 0; x < job.width; x++) {
        double sum[3] = {0, 0, 0};
        for (uint32_t s = 0; s < job.samples; s++) {
          Rng rng{streamSeed(job.seed, x, y, s)};
          const double px = x + (job.path ? rng.next() : 0.5);
          const double py = y + (job.path ? rng.next() : 0.5);
          Vec3 origin, dir;
          camera.ray(px, py, origin, dir);
          const Vec3 color = job.path ? tracePath(job, origin, dir, rng) : shadeDirect(job, origin, dir);
          sum[0] += color.x;
          sum[1] += color.y;
          sum[2] += color.z;
        }
        float* out = pixels.data() + (static_cast<size_t>(y) * job.width + x) * 3;
        for (int c = 0; c < 3; c++) out[c] = static_cast<float>(sum[c] / job.samples);
      }
    }
  };

  std::vector<std::thread> pool;
  pool.reserve(job.threads);
  try {
    for (uint32_t i = 1; i < job.threads; i++) pool.emplace_back(work);
  } catch (const std::system_error&) {
    // Fewer threads than asked for; the calling thread and those started finish every row.
  }
  work();
  for (std::thread& thread : pool) thread.join();
}

class RenderWorker : public Napi::AsyncWorker {
 public:
  RenderWorker(Napi::Env env, Job&& job)
      : Napi::AsyncWorker(env), job_(std::move(job)), deferred_(Napi::Promise::Deferred::New(env)) {}
  Napi::Promise Promise() const { return deferred_.Promise(); }

 protected:
  void Execute() override {
    pixels_.resize(static_cast<size_t>(job_.width) * job_.height * 3);
    render(job_, pixels_);
  }
  void OnOK() override {
    Napi::Float32Array out = Napi::Float32Array::New(Env(), pixels_.size());
    std::memcpy(out.Data(), pixels_.data(), pixels_.size() * sizeof(float));
    deferred_.Resolve(out);
  }
  void OnError(const Napi::Error& error) override { deferred_.Reject(error.Value()); }

 private:
  Job job_;
  std::vector<float> pixels_;
  Napi::Promise::Deferred deferred_;
};

[[noreturn]] void fail(Napi::Env env, const std::string& code) {
  throw Napi::RangeError::New(env, code);
}

// Copies the view, so later mutation or detachment on the JS side cannot reach the workers.
template <typename T>
std::vector<T> copyView(const Napi::Object& input, const char* name, napi_typedarray_type type,
                        size_t maxElements) {
  Napi::Env env = input.Env();
  const Napi::Value value = input.Get(name);
  if (!value.IsTypedArray() || value.As<Napi::TypedArray>().TypedArrayType() != type) {
    fail(env, std::string("RT_NATIVE_BUFFER_TYPE:") + name);
  }
  const Napi::TypedArray view = value.As<Napi::TypedArray>();
  const size_t length = view.ElementLength();
  if (length > maxElements) fail(env, std::string("RT_NATIVE_BUFFER_TOO_LARGE:") + name);
  std::vector<T> out(length);
  if (length == 0) return out;
  Napi::ArrayBuffer buffer = view.ArrayBuffer();
  const uint8_t* data = static_cast<const uint8_t*>(buffer.Data()) + view.ByteOffset();
  if (reinterpret_cast<uintptr_t>(data) % alignof(T) != 0) {
    fail(env, std::string("RT_NATIVE_BUFFER_ALIGNMENT:") + name);
  }
  std::memcpy(out.data(), data, length * sizeof(T));
  return out;
}

double number(const Napi::Object& input, const char* name) {
  const Napi::Value value = input.Get(name);
  if (!value.IsNumber() || !std::isfinite(value.As<Napi::Number>().DoubleValue())) {
    fail(input.Env(), std::string("RT_NATIVE_NUMBER:") + name);
  }
  return value.As<Napi::Number>().DoubleValue();
}

uint32_t integer(const Napi::Object& input, const char* name, uint32_t min, uint32_t max) {
  const double value = number(input, name);
  if (value != std::floor(value) || value < min || value > max) {
    fail(input.Env(), std::string("RT_NATIVE_RANGE:") + name);
  }
  return static_cast<uint32_t>(value);
}

Vec3 vec3(const Napi::Object& input, const char* name) {
  const Napi::Value value = input.Get(name);
  if (!value.IsArray() || value.As<Napi::Array>().Length() != 3) {
    fail(input.Env(), std::string("RT_NATIVE_VEC3:") + name);
  }
  double out[3];
  for (uint32_t i = 0; i < 3; i++) {
    const Napi::Value item = value.As<Napi::Array>().Get(i);
    if (!item.IsNumber() || !std::isfinite(item.As<Napi::Number>().DoubleValue())) {
      fail(input.Env(), std::string("RT_NATIVE_VEC3:") + name);
    }
    out[i] = item.As<Napi::Number>().DoubleValue();
  }
  return {out[0], out[1], out[2]};
}

// Same guarantees as `assertMbvh4SupportedDepth`, plus leaf range and finite bounds.
void validateTree(Napi::Env env, const Job& job) {
  const size_t count = job.materialIds.size();
  if (job.nodes.empty()) {
    if (count != 0) fail(env, "RT_NATIVE_NODES_MISSING");
    return;
  }
  std::vector<uint8_t> seen(job.nodes.size(), 0);
  std::vector<std::pair<size_t, int>> pending{{0, 0}};
  seen[0] = 1;
  while (!pending.empty()) {
    const auto [index, depth] = pending.back();
    pending.pop_back();
    const Node& node = job.nodes[index];
    for (int lane = 0; lane < 4; lane++) {
      if ((node.validMask & (1u << lane)) == 0) continue;
      const float bounds[6] = {node.bminX[lane], node.bmaxX[lane], node.bminY[lane],
                               node.bmaxY[lane], node.bminZ[lane], node.bmaxZ[lane]};
      for (float bound : bounds) {
        if (!std::isfinite(bound)) fail(env, "RT_NATIVE_NODE_BOUNDS");
      }
      const int32_t child = node.child[lane];
      if (child < 0) {
        if (static_cast<size_t>(~child) >= count) fail(env, "RT_NATIVE_LEAF_INDEX");
        continue;
      }
      const size_t next = static_cast<size_t>(child);
      if (next >= job.nodes.size()) fail(env, "RT_NATIVE_CHILD_INDEX");
      if (seen[next]) fail(env, "RT_NATIVE_TREE_SHAPE");
      if (job.nodes[next].parent != index) fail(env, "RT_NATIVE_PARENT_LINK");
      if (depth + 1 >= kMaxDepth) fail(env, "RT_NATIVE_MAX_DEPTH");
      seen[next] = 1;
      pending.push_back({next, depth + 1});
    }
  }
}

void readCamera(const Napi::Object& input, Job& job) {
  job.position = vec3(input, "position");
  job.target = vec3(input, "target");
  job.orthographic = input.Get("orthographic").ToBoolean().Value();
  if (!job.orthographic) {
    job.fov = number(input, "verticalFovDegrees");
    return;
  }
  job.orthographicHeight = number(input, "orthographicHeight");
  if (job.orthographicHeight <= 0) fail(input.Env(), "RT_NATIVE_RANGE:orthographicHeight");
  job.worldUp = vec3(input, "up");
  // A view parallel to `up` would collapse every ray onto one line.
  const Vec3 side = cross(normalize(sub(job.target, job.position)), normalize(job.worldUp));
  if (!(dot(side, side) > 1e-12)) fail(input.Env(), "RT_NATIVE_CAMERA_DEGENERATE");
}

// Pixel-centre rays, row-major, six doubles each (origin, direction). Synchronous; for checking
// ray generation.
Napi::Value PrimaryRays(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() != 1 || !info[0].IsObject()) fail(env, "RT_NATIVE_ARGUMENTS");
  const Napi::Object input = info[0].As<Napi::Object>();
  Job job;
  job.width = integer(input, "width", 1, kMaxWidth);
  job.height = integer(input, "height", 1, kMaxHeight);
  readCamera(input, job);

  const Camera camera(job);
  Napi::Float64Array out =
      Napi::Float64Array::New(env, static_cast<size_t>(job.width) * job.height * 6);
  double* data = out.Data();
  for (uint32_t y = 0; y < job.height; y++) {
    for (uint32_t x = 0; x < job.width; x++, data += 6) {
      Vec3 origin, dir;
      camera.ray(x + 0.5, y + 0.5, origin, dir);
      const double values[6] = {origin.x, origin.y, origin.z, dir.x, dir.y, dir.z};
      std::memcpy(data, values, sizeof values);
    }
  }
  return out;
}

Napi::Value Render(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() != 1 || !info[0].IsObject()) fail(env, "RT_NATIVE_ARGUMENTS");
  const Napi::Object input = info[0].As<Napi::Object>();

  Job job;
  job.positions = copyView<double>(input, "positions", napi_float64_array, kMaxTriangles * 9);
  job.materialIds = copyView<uint32_t>(input, "materialIds", napi_uint32_array, kMaxTriangles);
  if (job.positions.size() != job.materialIds.size() * 9) fail(env, "RT_NATIVE_LENGTH:positions");
  for (double value : job.positions) {
    if (!std::isfinite(value)) fail(env, "RT_NATIVE_NON_FINITE:positions");
  }

  const std::vector<double> materials =
      copyView<double>(input, "materials", napi_float64_array, kMaxMaterials * 6);
  if (materials.size() % 6 != 0) fail(env, "RT_NATIVE_LENGTH:materials");
  job.materials.resize(materials.size() / 6);
  if (!materials.empty()) {
    std::memcpy(job.materials.data(), materials.data(), materials.size() * sizeof(double));
  }
  for (uint32_t id : job.materialIds) {
    if (id >= job.materials.size()) fail(env, "RT_NATIVE_UNKNOWN_MATERIAL");
  }

  const Napi::Value nodes = input.Get("nodes");
  if (!nodes.IsArrayBuffer()) fail(env, "RT_NATIVE_BUFFER_TYPE:nodes");
  Napi::ArrayBuffer nodeBytes = nodes.As<Napi::ArrayBuffer>();
  const size_t byteLength = nodeBytes.ByteLength();
  if (byteLength % kNodeBytes != 0) fail(env, "RT_NATIVE_LENGTH:nodes");
  if (byteLength / kNodeBytes > kMaxTriangles) fail(env, "RT_NATIVE_BUFFER_TOO_LARGE:nodes");
  job.nodes.resize(byteLength / kNodeBytes);
  if (byteLength != 0) std::memcpy(job.nodes.data(), nodeBytes.Data(), byteLength);
  validateTree(env, job);

  job.width = integer(input, "width", 1, kMaxWidth);
  job.height = integer(input, "height", 1, kMaxHeight);
  job.samples = integer(input, "samples", 1, kMaxSamples);
  job.maxBounces = integer(input, "maxBounces", 0, kMaxBounces);
  job.seed = integer(input, "seed", 0, 0xffffffffu);
  job.threads = integer(input, "threads", 0, kMaxThreads);
  if (job.threads == 0) {
    job.threads = std::min(kMaxThreads, std::max(1u, std::thread::hardware_concurrency()));
  }
  job.threads = std::min(job.threads, job.height);
  job.path = input.Get("pathtrace").ToBoolean().Value();
  readCamera(input, job);
  job.sky = vec3(input, "sky");
  job.light = vec3(input, "toLight");

  RenderWorker* worker = new RenderWorker(env, std::move(job));
  Napi::Promise promise = worker->Promise();
  worker->Queue();
  return promise;
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("render", Napi::Function::New(env, Render));
  exports.Set("primaryRays", Napi::Function::New(env, PrimaryRays));
  return exports;
}

}  // namespace

NODE_API_MODULE(atlas_raytracer, Init)
