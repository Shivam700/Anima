// Just enough of the Metal language for clang++ to run the brushstroke suit's source on a computer.
#pragma once
#include <cmath>
#include <cstdint>
typedef float float2 __attribute__((ext_vector_type(2)));
typedef float float3 __attribute__((ext_vector_type(3)));
typedef float float4 __attribute__((ext_vector_type(4)));
struct packed_float2 { float x, y; packed_float2() {} explicit packed_float2(float2 v) : x(v.x), y(v.y) {} };
struct packed_float3 { float x, y, z; packed_float3() {} explicit packed_float3(float3 v) : x(v.x), y(v.y), z(v.z) {} };
typedef unsigned char uchar;
using std::abs;
#define kernel extern "C"
#define device
#define constant const
static inline float dot(float3 a, float3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline float length(float3 a) { return sqrtf(dot(a, a)); }
static inline float3 cross(float3 a, float3 b) { float3 r; r.x = a.y * b.z - a.z * b.y; r.y = a.z * b.x - a.x * b.z; r.z = a.x * b.y - a.y * b.x; return r; }
static inline float mix(float a, float b, float t) { return a + (b - a) * t; }
static inline float3 mix(float3 a, float3 b, float t) { return a + (b - a) * t; }
static inline float clamp(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
static inline float min(float a, float b) { return a < b ? a : b; }
static inline int min(int a, int b) { return a < b ? a : b; }
static inline float max(float a, float b) { return a > b ? a : b; }
