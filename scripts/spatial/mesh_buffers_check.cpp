// Check the raw mesh files written by glb-to-buffers.mts. Reads only; prints one JSON line.
// Usage: mesh_buffers_check <mesh folder>   Exit: 0 usable, 1 bad mesh, 2 unreadable input.
// Zero-area triangles and normals facing away from their triangle are counted, not failed.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

struct Vec { double x, y, z; };
static Vec operator-(Vec a, Vec b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static Vec cross(Vec a, Vec b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static double dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }

// The files are little-endian, as are the x64 machines this runs on.
template <class T> static bool load(const std::string& path, std::vector<T>& out) {
	std::ifstream file(path, std::ios::binary);
	if (!file) return false;
	const std::vector<char> bytes((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
	if (bytes.empty() || bytes.size() % sizeof(T)) return false;
	out.resize(bytes.size() / sizeof(T));
	std::memcpy(out.data(), bytes.data(), bytes.size());
	return true;
}
static int fail(const char* reason) { std::printf("{\"ok\":false,\"error\":\"%s\"}\n", reason); return 2; }

int main(int argc, char** argv) {
	if (argc != 2) return fail("USAGE");
	const std::string dir = std::string(argv[1]) + "/";
	std::vector<float> positions, normals;
	std::vector<uint32_t> indices;
	if (!load(dir + "vertices.f32le.bin", positions) || positions.size() % 3) return fail("VERTICES_UNREADABLE");
	std::vector<uint16_t> small;
	if (load(dir + "indices.u16le.bin", small)) indices.assign(small.begin(), small.end());
	else if (!load(dir + "indices.u32le.bin", indices)) return fail("INDICES_UNREADABLE");
	if (indices.size() % 3) return fail("INDEX_COUNT_NOT_TRIANGLES");
	if (!load(dir + "normals.f32le.bin", normals) || normals.size() != positions.size()) return fail("NORMALS_UNREADABLE");

	const size_t vertices = positions.size() / 3;
	size_t badValues = 0, badIndices = 0, zeroArea = 0, badNormals = 0, awayFacing = 0;
	for (float value : positions) badValues += !std::isfinite(value);
	for (float value : normals) badValues += !std::isfinite(value);
	for (uint32_t index : indices) badIndices += index >= vertices;
	auto at = [](const std::vector<float>& data, size_t i) { return Vec{data[i * 3], data[i * 3 + 1], data[i * 3 + 2]}; };
	if (badValues || badIndices) {
		std::printf("{\"ok\":false,\"vertices\":%zu,\"triangles\":%zu,\"badValues\":%zu,\"badIndices\":%zu}\n",
			vertices, indices.size() / 3, badValues, badIndices);
		return 1;
	}
	Vec low = at(positions, 0), high = low;
	for (size_t i = 0; i < vertices; i++) {
		const Vec p = at(positions, i), n = at(normals, i);
		low = {std::min(low.x, p.x), std::min(low.y, p.y), std::min(low.z, p.z)};
		high = {std::max(high.x, p.x), std::max(high.y, p.y), std::max(high.z, p.z)};
		badNormals += std::abs(std::sqrt(dot(n, n)) - 1) > 1e-3;
	}
	const Vec size = high - low;
	const double tiny = std::max(dot(size, size), 1e-30) * 1e-12;
	double area = 0, volume = 0; // Volume is positive when a closed mesh's front faces point outwards.
	for (size_t t = 0; t < indices.size(); t += 3) {
		const Vec a = at(positions, indices[t]), b = at(positions, indices[t + 1]), c = at(positions, indices[t + 2]);
		const Vec face = cross(b - a, c - a);
		const double triangle = std::sqrt(dot(face, face)) / 2;
		if (triangle <= tiny) { zeroArea++; continue; }
		area += triangle;
		volume += dot(a, cross(b, c)) / 6;
		const Vec na = at(normals, indices[t]), nb = at(normals, indices[t + 1]), nc = at(normals, indices[t + 2]);
		awayFacing += dot(face, {na.x + nb.x + nc.x, na.y + nb.y + nc.y, na.z + nb.z + nc.z}) < 0;
	}
	std::printf("{\"ok\":%s,\"vertices\":%zu,\"triangles\":%zu,\"badValues\":0,\"badIndices\":0,\"badNormals\":%zu,"
		"\"zeroAreaTriangles\":%zu,\"awayFacingTriangles\":%zu,\"min\":[%.6f,%.6f,%.6f],\"max\":[%.6f,%.6f,%.6f],"
		"\"surfaceArea\":%.6f,\"signedVolume\":%.6f}\n", badNormals ? "false" : "true", vertices, indices.size() / 3,
		badNormals, zeroArea, awayFacing, low.x, low.y, low.z, high.x, high.y, high.z, area, volume);
	return badNormals ? 1 : 0;
}
