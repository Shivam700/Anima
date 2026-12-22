// The painted body's work on the graphics chip (Metal), as source the app compiles when the suit is
// first put on. Three steps:
// - seed: once per picture, places every stroke and gives it a dab of the painting.
// - fit: once per frame, turns the tracked joints into body parts (tapered tubes), smoothed.
// - paint: once per frame and stroke, moves each stroke like a small spring and writes its ribbon.
// Two kinds of stroke share the work:
// - Body strokes sit on the tubes, so they turn and swing with the arms and chest in 3D.
// - Outline strokes are spread over a sheet through the body. They fill whatever the tubes miss
//   (a baggy sleeve, an arm whose elbow is out of the picture).
// Every stroke shows only while it is on the person's outline, so nothing floats beside them when
// the joints are late or a little off. The head, neck and hands stay real.
// Only plain maths on numbered buffers, so scripts/strokes can run this same source off the phone.
enum StrokeShader {
  // Must match the numbers in the source.
  static let strokes = 14000
  static let levels = 5                    // points along a stroke, each a left and a right vertex
  static let vertexBytes = 32              // position (3 floats), normal (3), picture point (2)
  static let inputs = 32                   // float4s given to `fit` and `paint` each frame
  static let stateFloat4s = 2 * 18 + 1     // smoothed joints, their speeds, how grown the suit is
  static let partFloat4s = 5 * 13
  static let strokeFloat4s = 3
  static let tipFloat4s = 2

  static let source = #"""
#include <metal_stdlib>
using namespace metal;

constant int BODY_STROKES = 8000;  // the rest are outline strokes
constant int LEVELS = 5;
constant int JOINTS = 18;
constant int PARTS = 12;

// Inputs (float4 each):
// 0-17 joints in the world, metres (w: 1 = known), in the order of AvatarRig.Key
// 18 the nose tip (w: 1 = the face is tracked), 19-21 the head's left, up and out-of-the-face
// 22 time, seconds since the last frame, 1 = body in view, 1 = the outline is known
// 23 the camera
// 24-26 world to picture: rows taking (point - camera) to (x * k, y * k, k), x and y 0-1 from the
//       picture's top left
// 27-28 picture to outline: rows taking (x, y, 1) to a pixel. 29 the outline's width, height, bytes per row
constant int HIPS = 0, SPINE = 1, NECK = 2, HEAD = 3, L_SHOULDER = 4, L_ELBOW = 5, L_WRIST = 6,
  R_SHOULDER = 7, R_ELBOW = 8, R_WRIST = 9, L_HIP = 10, L_KNEE = 11, L_ANKLE = 12, R_HIP = 14, R_KNEE = 15, R_ANKLE = 16;
constant int CHEST = 0, BELLY = 1, SHEET = 12;

struct Part {
  float4 a;      // start (w: how grown its strokes are, 0-1)
  float4 b;      // end (w: the person's size against an average adult)
  float4 side;   // w: half width at the start
  float4 front;  // w: half depth at the start
  float4 end;    // half width and half depth at the end
};
struct Stroke {
  float4 place;  // body part, how far along it, angle round it, how far out (1 = on the body)
  float4 shape;  // length and half width (metres), phase, flicker speed
  float4 paint;  // picture point (x, y), and how the stroke leans
};
struct Tip { float4 at; float4 speed; };  // at.w: 1 once placed. speed.w: how much it shows, 0-1
struct Vertex { packed_float3 position; packed_float3 normal; packed_float2 uv; };

static inline float2 v2(float x, float y) { float2 r; r.x = x; r.y = y; return r; }
static inline float3 v3(float x, float y, float z) { float3 r; r.x = x; r.y = y; r.z = z; return r; }
static inline float4 v4(float3 v, float w) { float4 r; r.x = v.x; r.y = v.y; r.z = v.z; r.w = w; return r; }
static inline float4 f4(float x, float y, float z, float w) { float4 r; r.x = x; r.y = y; r.z = z; r.w = w; return r; }
static inline float3 unit(float3 v, float3 otherwise) { float l = length(v); return l > 1e-5f ? v / l : otherwise; }

// The same "random" numbers every time for a stroke.
static inline float chance(uint i, uint k) {
  uint x = i * 747796405u + k * 2891336453u + 1u;
  x = ((x >> ((x >> 28) + 4u)) ^ x) * 277803737u;
  x = (x >> 22) ^ x;
  return float(x & 0xffffffu) / 16777216.0f;
}

// How many strokes each part gets, out of 100: chest, belly, shoulder slopes, upper arms, forearms,
// thighs, shins.
static inline int partOf(float r) {
  float share[12] = { 24, 10, 6, 6, 9, 9, 8, 8, 6.5f, 6.5f, 3.5f, 3.5f };
  float at = r * 100;
  for (int i = 0; i < PARTS; i++) { if (at < share[i]) return i; at -= share[i]; }
  return CHEST;
}

kernel void seed(device Stroke *strokes [[buffer(0)]], device Tip *tips [[buffer(1)]],
                 device const float2 *spots [[buffer(2)]], constant int &spotCount [[buffer(3)]],
                 uint i [[thread_position_in_grid]]) {
  int part = int(i) < BODY_STROKES ? partOf(chance(i, 0)) : SHEET;
  float along = chance(i, 1), angle = chance(i, 2) * 6.2831853f;
  // Off the body by different amounts, as loose clothes are.
  float out = mix(0.95f, 1.3f, chance(i, 3));
  float len = mix(0.045f, 0.095f, chance(i, 4)), wide = mix(0.0075f, 0.0135f, chance(i, 5));
  if (part == SHEET) {
    // Metres from the shoulders' middle: across, and down. Denser near the body than out where
    // only a stretched arm reaches.
    float r = chance(i, 1) * 2 - 1;
    along = r * (0.45f + 0.5f * r * r);
    float d = chance(i, 2);
    angle = -0.55f + d * (0.95f + 1.2f * d * d);
    len = mix(0.055f, 0.1f, chance(i, 4)); wide = mix(0.014f, 0.022f, chance(i, 5));
  } else if (part >= 2) {
    along = mix(-0.06f, 1.0f, along);
    if (part >= 4 && part <= 7) out = mix(0.95f, 1.5f, chance(i, 3));
  }

  // The paint: where this stroke sits on a standing body picks where in the picture it comes from,
  // so the picture's own layout shows on the person. The nearest of a few spots that have paint.
  float across = cos(angle), x = 0.5f, y = 0.5f;
  if (part == CHEST) { x = 0.5f + across * 0.2f; y = mix(0.28f, 0.47f, along); }
  else if (part == BELLY) { x = 0.5f + across * 0.17f; y = mix(0.47f, 0.58f, along); }
  else if (part == SHEET) { x = 0.5f + along * 0.55f; y = 0.27f + angle * 0.5f; }
  else {
    float hand = (part % 2 == 0) ? 1.0f : -1.0f;  // even parts are on the person's left
    if (part < 4) { x = 0.5f + hand * mix(0.06f, 0.2f, along); y = 0.27f; }
    else if (part < 6) { x = 0.5f + hand * mix(0.22f, 0.32f, along); y = mix(0.3f, 0.42f, along); }
    else if (part < 8) { x = 0.5f + hand * mix(0.32f, 0.42f, along); y = mix(0.42f, 0.55f, along); }
    else if (part < 10) { x = 0.5f + hand * 0.12f + across * 0.07f; y = mix(0.58f, 0.76f, along); }
    else { x = 0.5f + hand * 0.14f + across * 0.05f; y = mix(0.76f, 0.96f, along); }
  }
  float2 best = spots[0];
  float nearest = 1e9f;
  for (uint k = 0; k < 64; k++) {
    float2 spot = spots[min(spotCount - 1, int(chance(i, 20 + k) * float(spotCount)))];
    float dx = spot.x - x, dy = spot.y - y, d = dx * dx + dy * dy;
    if (d < nearest) { nearest = d; best = spot; }
  }
  strokes[i].place = f4(float(part), along, angle, out);
  strokes[i].shape = f4(len, wide, chance(i, 6) * 6.2831853f, mix(4.0f, 9.0f, chance(i, 7)));
  strokes[i].paint = f4(best.x, best.y, chance(i, 8) * 2 - 1, chance(i, 9) * 2 - 1);
  tips[i].at = f4(0, 0, 0, 0);
  tips[i].speed = f4(0, 0, 0, 0);
}

// The steadied joints, a little ahead of the tracker: what arrives was seen a moment ago.
static inline float3 steadied(device const float4 *state, int j) {
  float3 p = state[j].xyz, lead = state[JOINTS + j].xyz * 0.07f;
  float l = length(lead);
  return p + (l > 0.08f ? lead * (0.08f / l) : lead);
}

static inline void tube(device Part *parts, int i, float3 a, float3 b, float3 sideways, float3 forward,
                        float grown, float size, float w0, float d0, float w1, float d1) {
  float3 axis = unit(b - a, v3(0, -1, 0));
  float3 front = forward - axis * dot(forward, axis);
  if (length(front) < 0.2f) front = v3(0, 1, 0) - axis * axis.y;  // pointing at the camera
  front = unit(front, v3(0, 0, 1));
  float3 side = cross(axis, front);
  if (dot(side, sideways) < 0) side = -side;
  parts[i].a = v4(a, grown);
  parts[i].b = v4(b, size);
  parts[i].side = v4(side, w0 * size);
  parts[i].front = v4(front, d0 * size);
  parts[i].end = f4(w1 * size, d1 * size, 0, 0);
}

kernel void fit(constant float4 *in [[buffer(0)]], device float4 *state [[buffer(1)]], device Part *parts [[buffer(2)]],
                uint only [[thread_position_in_grid]]) {
  float dt = clamp(in[22].y, 0.004f, 0.05f);
  bool inView = in[22].z > 0.5f;
  float grown = state[2 * JOINTS].x;
  bool fresh = grown <= 0;

  if (inView) {
    // Each joint keeps its own speed, so it glides between looks at the body and does not stall.
    // The same feel at any frame rate.
    float take = 1 - exp(-26 * dt), learn = 1 - exp(-7 * dt);
    for (int j = 0; j < JOINTS; j++) {
      if (in[j].w < 0.5f) continue;
      float3 seen = in[j].xyz, was = state[j].xyz, speed = state[JOINTS + j].xyz;
      if (fresh || length(seen - was) > 0.6f) { state[j] = v4(seen, 1); state[JOINTS + j] = f4(0, 0, 0, 0); continue; }
      float3 ahead = was + speed * dt, now = ahead + (seen - ahead) * take;
      speed = speed + ((now - was) / dt - speed) * learn;
      float fast = length(speed);
      if (fast > 5) speed = speed * (5 / fast);
      state[j] = v4(now, 1);
      state[JOINTS + j] = v4(speed, 0);
    }
  }
  // Strokes grow in when the body is found and shrink away when it is lost.
  grown = clamp(grown + (inView ? dt / 0.5f : -dt / 0.3f), 0.0f, 1.0f);
  state[2 * JOINTS].x = grown;

  float3 lS = steadied(state, L_SHOULDER), rS = steadied(state, R_SHOULDER), neck = steadied(state, NECK), hips = steadied(state, HIPS);
  float3 left = unit(lS - rS, v3(1, 0, 0));
  float3 up = unit(neck - hips, v3(0, 1, 0));
  left = unit(left - up * dot(left, up), v3(1, 0, 0));
  float3 forward = cross(left, up);
  // Shoulder joints are about 36 cm apart on an average adult.
  float size = clamp(length(lS - rS) / 0.36f, 0.6f, 1.35f);
  float3 top = (lS + rS) * 0.5f, waist = mix(top, hips, 0.56f);
  // Turned sideways the shoulders look close together: the torso's length says the size too.
  size = max(size, clamp(length(top - hips) / 0.5f, 0.6f, 1.35f) * 0.85f);

  tube(parts, CHEST, top + up * 0.035f * size, waist, left, forward, grown, size, 0.185f, 0.115f, 0.155f, 0.11f);
  tube(parts, BELLY, waist, hips - up * 0.04f * size, left, forward, grown, size, 0.155f, 0.11f, 0.175f, 0.125f);
  float3 throat = top + up * 0.075f * size - forward * 0.02f * size;
  for (int s = 0; s < 2; s++) {
    float hand = s == 0 ? 1.0f : -1.0f;
    float3 out = left * hand;
    float3 shoulder = s == 0 ? lS : rS;
    float3 elbow = steadied(state, s == 0 ? L_ELBOW : R_ELBOW), wrist = steadied(state, s == 0 ? L_WRIST : R_WRIST);
    float3 hip = steadied(state, s == 0 ? L_HIP : R_HIP), knee = steadied(state, s == 0 ? L_KNEE : R_KNEE), ankle = steadied(state, s == 0 ? L_ANKLE : R_ANKLE);
    tube(parts, 2 + s, throat + out * 0.05f * size, shoulder + out * 0.02f * size, forward, up, grown, size, 0.06f, 0.05f, 0.065f, 0.06f);
    // An arm that isn't tracked is left to the outline strokes.
    float arm = in[s == 0 ? L_ELBOW : R_ELBOW].w > 0.5f && in[s == 0 ? L_WRIST : R_WRIST].w > 0.5f ? grown : 0.0f;
    tube(parts, 4 + s, shoulder, elbow, out, forward, arm, size, 0.064f, 0.064f, 0.050f, 0.050f);
    tube(parts, 6 + s, elbow, wrist, out, forward, arm, size, 0.052f, 0.052f, 0.036f, 0.036f);
    tube(parts, 8 + s, hip, knee, out, forward, grown, size, 0.090f, 0.090f, 0.064f, 0.064f);
    tube(parts, 10 + s, knee, ankle, out, forward, grown, size, 0.062f, 0.062f, 0.044f, 0.044f);
  }

  // The sheet for the outline strokes: through the shoulders' middle, facing the camera, upright.
  float3 toCamera = unit(in[23].xyz - top, forward);
  float3 across = unit(cross(v3(0, 1, 0), toCamera), left);
  parts[SHEET].a = v4(top, grown);
  parts[SHEET].b = v4(toCamera, size);
  parts[SHEET].side = v4(across, 0);
  parts[SHEET].front = v4(cross(toCamera, across), 0);
  // The middle of the head, for keeping it clear.
  float3 head = in[18].w > 0.5f ? in[18].xyz - in[21].xyz * 0.1f + in[20].xyz * 0.03f : steadied(state, HEAD);
  // How far down the ankles are: the shoes stay real.
  float down = max(dot(top - steadied(state, L_ANKLE), parts[SHEET].front.xyz), dot(top - steadied(state, R_ANKLE), parts[SHEET].front.xyz));
  parts[SHEET].end = v4(head, down / size);
}

// How much of the person is at a point of the picture (0-1), blended between the outline's pixels.
// Past the picture's edge the outline carries on.
static inline float personAt(device const uchar *outline, constant float4 *in, float x, float y) {
  float w = in[29].x, h = in[29].y;
  int row = int(in[29].z);
  float px = clamp(in[27].x * x + in[27].y * y + in[27].z - 0.5f, 0.0f, w - 1.001f);
  float py = clamp(in[28].x * x + in[28].y * y + in[28].z - 0.5f, 0.0f, h - 1.001f);
  int x0 = int(px), y0 = int(py);
  float fx = px - float(x0), fy = py - float(y0);
  float top = mix(float(outline[y0 * row + x0]), float(outline[y0 * row + x0 + 1]), fx);
  float bottom = mix(float(outline[(y0 + 1) * row + x0]), float(outline[(y0 + 1) * row + x0 + 1]), fx);
  return mix(top, bottom, fy) / 255.0f;
}

static inline float ramp(float from, float to, float v) { float t = clamp((v - from) / (to - from), 0.0f, 1.0f); return t * t * (3 - 2 * t); }

kernel void paint(constant float4 *in [[buffer(0)]], device const Part *parts [[buffer(1)]], device const Stroke *strokes [[buffer(2)]],
                  device Tip *tips [[buffer(3)]], device Vertex *out [[buffer(4)]], device const uchar *outline [[buffer(5)]],
                  uint i [[thread_position_in_grid]]) {
  float t = in[22].x, dt = clamp(in[22].y, 0.004f, 0.05f);
  Stroke s = strokes[i];
  int which = int(s.place.x);
  Part part = parts[which];
  float along = s.place.y, c = cos(s.place.z), n = sin(s.place.z), grown = part.a.w;
  float3 root, normal;
  Part sheet = parts[SHEET];
  bool flat = which == SHEET;
  if (flat) {
    root = sheet.a.xyz + (sheet.side.xyz * along - sheet.front.xyz * s.place.z) * sheet.b.w - sheet.b.xyz * 0.04f;
    normal = sheet.b.xyz;
  } else {
    float w = mix(part.side.w, part.end.x, along), d = mix(part.front.w, part.end.y, along);
    root = mix(part.a.xyz, part.b.xyz, along) + (part.side.xyz * c * w + part.front.xyz * n * d) * s.place.w;
    normal = unit(part.side.xyz * c / w + part.front.xyz * n / d, part.front.xyz);
  }

  // Whether it is on the person's clothes. Without an outline yet, only the body strokes show.
  float shows = flat ? 0.0f : 1.0f;
  float3 fromCamera = root - in[23].xyz;
  if (in[22].w > 0.5f) {
    float k = dot(in[26].xyz, fromCamera);
    shows = k > 0.01f ? ramp(0.35f, 0.65f, personAt(outline, in, dot(in[24].xyz, fromCamera) / k, dot(in[25].xyz, fromCamera) / k)) : 0.0f;
  }
  if (flat || which < 4) {
    // The head and neck as the camera sees them stay clear, with a soft edge. An arm raised in
    // front of the face keeps its body strokes.
    float3 away = sheet.end.xyz - in[23].xyz;
    float3 seen = fromCamera * (dot(away, away) / max(dot(fromCamera, away), 0.001f)) - away;
    float x = dot(seen, sheet.side.xyz) / sheet.b.w, y = dot(seen, sheet.front.xyz) / sheet.b.w;
    float round = sqrt(x * x / (0.125f * 0.125f) + y * y / (0.155f * 0.155f));
    float throat = dot(sheet.a.xyz - sheet.end.xyz, sheet.front.xyz) / sheet.b.w;
    float beside = ramp(0.05f, 0.075f, abs(x)), below = ramp(throat + 0.095f, throat + 0.045f, y);
    shows *= ramp(1.0f, 1.15f, round) * max(beside, below);
    if (flat && s.place.z > sheet.end.w - 0.02f) shows = 0;
  }

  // Strokes lick upward whichever way the limb points, leaning off the body, each with its own sway.
  float3 skyward = v3(0, 1, 0);
  float3 flow = skyward - normal * normal.y;
  flow = flow / (length(flow) + 0.15f);
  float phase = s.shape.z, beat = t * s.shape.w;
  float3 sway = v3(sin(phase + beat), 0.3f * sin(phase * 2.3f + beat), cos(phase * 1.7f + beat * 0.8f)) * 0.2f;
  float3 aim = unit(normal * (flat ? 0.12f : 0.38f) + flow + sway, skyward);
  Tip tip = tips[i];
  float shown = tip.speed.w;
  shown += clamp(shows * grown - shown, -dt / 0.09f, dt / 0.08f);
  float len = s.shape.x * sheet.b.w * shown, wide = s.shape.y * sheet.b.w * min(1.0f, shown * 1.5f);
  // An outline stroke is centred on the spot it was tested at, so the outline's lower edges are covered too.
  if (flat) root -= skyward * len * 0.4f;
  float3 rest = root + aim * len * (1 + 0.18f * sin(phase * 3 + beat));

  // The tip is on a spring, so a moving arm trails its strokes behind it.
  float3 at = tip.at.xyz, speed = tip.speed.xyz;
  if (tip.at.w < 0.5f || length(at - rest) > 0.6f) { at = rest; speed = v3(0, 0, 0); }
  int steps = int(ceil(dt / 0.006f));
  float h = dt / float(steps);
  for (int k = 0; k < steps; k++) { speed += ((rest - at) * 620.0f - speed * 26.0f) * h; at += speed * h; }
  float3 reach = at - root;
  float l = length(reach), most = len * 1.9f;
  if (l > most) { reach = reach * (most / max(l, 1e-6f)); at = root + reach; }
  tips[i].at = v4(at, 1);
  tips[i].speed = v4(speed, shown);

  // A ribbon that bends from the body to the tip, wide low down and pointed at the end.
  float3 across = unit(cross(reach, normal), part.side.xyz);
  float3 bend = root + normal * len * 0.2f + aim * len * 0.45f;
  // Each stroke catches the light a little differently.
  float3 lit = unit(normal + across * s.paint.z * 0.45f + skyward * s.paint.w * 0.3f, normal);
  float profile[5] = { 0.45f, 1.0f, 0.88f, 0.52f, 0.0f };
  for (int j = 0; j < LEVELS; j++) {
    float u = float(j) / float(LEVELS - 1);
    float3 middle = root * (1 - u) * (1 - u) + bend * 2 * u * (1 - u) + at * u * u;
    float3 edge = across * wide * profile[j];
    float y = s.paint.y + (0.5f - u) * 0.03f;
    device Vertex &a = out[(int(i) * LEVELS + j) * 2];
    device Vertex &b = out[(int(i) * LEVELS + j) * 2 + 1];
    a.position = packed_float3(middle - edge); b.position = packed_float3(middle + edge);
    a.normal = packed_float3(lit); b.normal = packed_float3(lit);
    a.uv = packed_float2(v2(s.paint.x - 0.008f, 1 - y)); b.uv = packed_float2(v2(s.paint.x + 0.008f, 1 - y));
  }
}
"""#
}
