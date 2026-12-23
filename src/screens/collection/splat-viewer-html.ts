// A self-contained WebGL2 Gaussian splat viewer, loaded in a WebView on iPhone and an iframe
// on the web. It reads the 32-byte .splat layout (see ply-to-splat.ts), keeps every splat in a
// float texture, and each frame draws them as soft ellipses sorted front to back. Drag to orbit,
// pinch or scroll to zoom; it turns slowly on its own until touched.
//
// Messages in:  { type: 'buffer', buffer: ArrayBuffer }            (web)
//               { type: 'begin' } { type: 'chunk', data: base64 } { type: 'end' }  (iPhone)
// Messages out: { type: 'ready' } { type: 'loaded', count } { type: 'error', message }

export const SPLAT_VIEWER_HTML = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden;touch-action:none}canvas{display:block;width:100%;height:100%}</style>
</head><body><canvas id="c"></canvas><script>
(function () {
  var send = function (m) {
    var s = JSON.stringify(m);
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
    else if (window.parent !== window) window.parent.postMessage(s, '*');
  };
  var canvas = document.getElementById('c');
  var gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: true });
  if (!gl) { send({ type: 'error', message: 'This device cannot show 3D splats.' }); return; }

  var VS = '#version 300 es\\n' +
    'precision highp float; precision highp int; precision highp usampler2D;\\n' +
    'uniform highp sampler2D u_data; uniform mat4 u_view, u_proj; uniform vec2 u_focal, u_viewport;\\n' +
    'in vec2 a_pos; in uint a_index; out vec4 v_color; out vec2 v_pos;\\n' +
    'ivec2 at(uint k) { uint t = a_index * 4u + k; return ivec2(int(t % 2048u), int(t / 2048u)); }\\n' +
    'void main() {\\n' +
    '  vec4 t0 = texelFetch(u_data, at(0u), 0); vec4 col = texelFetch(u_data, at(1u), 0);\\n' +
    '  vec4 ca = texelFetch(u_data, at(2u), 0); vec4 cb = texelFetch(u_data, at(3u), 0);\\n' +
    '  vec4 cam = u_view * vec4(t0.xyz, 1.0); vec4 clip = u_proj * cam; float bound = 1.2 * clip.w;\\n' +
    '  if (cam.z > -0.01 || clip.x < -bound || clip.x > bound || clip.y < -bound || clip.y > bound) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }\\n' +
    '  mat3 V = mat3(ca.x, ca.y, ca.z, ca.y, ca.w, cb.x, ca.z, cb.x, cb.y);\\n' +
    '  float z = -cam.z;\\n' +
    '  mat3 J = mat3(u_focal.x / z, 0.0, 0.0, 0.0, u_focal.y / z, 0.0, u_focal.x * cam.x / (z * z), u_focal.y * cam.y / (z * z), 0.0);\\n' +
    '  mat3 T = J * mat3(u_view); mat3 C = T * V * transpose(T);\\n' +
    '  float a = C[0][0] + 0.3, b = C[0][1], d = C[1][1] + 0.3;\\n' +
    '  float mid = 0.5 * (a + d), radius = length(vec2(0.5 * (a - d), b));\\n' +
    '  float l1 = mid + radius, l2 = max(mid - radius, 0.1);\\n' +
    '  vec2 dir = normalize(vec2(b, l1 - a) + vec2(1e-6, 0.0));\\n' +
    '  vec2 major = min(sqrt(2.0 * l1), 1024.0) * dir; vec2 minor = min(sqrt(2.0 * l2), 1024.0) * vec2(dir.y, -dir.x);\\n' +
    '  vec2 offset = (a_pos.x * major + a_pos.y * minor) * 2.0 / u_viewport;\\n' +
    '  v_color = col; v_pos = a_pos;\\n' +
    '  gl_Position = vec4(clip.xy / clip.w + offset, 0.0, 1.0);\\n' +
    '}';
  var FS = '#version 300 es\\nprecision highp float; in vec4 v_color; in vec2 v_pos; out vec4 o;\\n' +
    'void main() { float A = -dot(v_pos, v_pos); if (A < -4.0) discard; float B = exp(A) * v_color.a; o = vec4(B * v_color.rgb, B); }';

  function shader(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var program = gl.createProgram();
  try {
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FS));
  } catch (e) { send({ type: 'error', message: String(e.message || e) }); return; }
  gl.linkProgram(program); gl.useProgram(program);
  var U = function (n) { return gl.getUniformLocation(program, n); };

  var quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-2, -2, 2, -2, 2, 2, -2, 2]), gl.STATIC_DRAW);
  var aPos = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  var indexBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, indexBuffer);
  var aIndex = gl.getAttribLocation(program, 'a_index');
  gl.enableVertexAttribArray(aIndex); gl.vertexAttribIPointer(aIndex, 1, gl.UNSIGNED_INT, 0, 0);
  gl.vertexAttribDivisor(aIndex, 1);
  var elements = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);

  gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
  // Front-to-back "under" blending: each splat only fills what's still see-through.
  gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.ONE_MINUS_DST_ALPHA, gl.ONE);

  var count = 0, positions = null, order = null, depths = null;
  var target = [0, 0, 0], extent = 1;
  var yaw = 0.6, pitch = 0.25, distance = 3, touched = false, dirty = true;

  function load(buffer) {
    var n = Math.floor(buffer.byteLength / 32);
    if (!n) { send({ type: 'error', message: 'The splat is empty.' }); return; }
    var f = new Float32Array(buffer), u = new Uint8Array(buffer);
    var width = 2048, rows = Math.ceil((n * 4) / width);
    var tex = new Float32Array(width * rows * 4);
    positions = new Float32Array(n * 3);
    var sx = 0, sy = 0, sz = 0;
    for (var i = 0; i < n; i++) {
      var x = f[i * 8], y = f[i * 8 + 1], z = f[i * 8 + 2];
      positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
      sx += x; sy += y; sz += z;
      var s0 = f[i * 8 + 3], s1 = f[i * 8 + 4], s2 = f[i * 8 + 5];
      var w = (u[i * 32 + 28] - 128) / 128, qx = (u[i * 32 + 29] - 128) / 128,
          qy = (u[i * 32 + 30] - 128) / 128, qz = (u[i * 32 + 31] - 128) / 128;
      // Rotation matrix from the quaternion, scaled per axis; covariance = M * M^T.
      var R = [
        1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - w * qz), 2 * (qx * qz + w * qy),
        2 * (qx * qy + w * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - w * qx),
        2 * (qx * qz - w * qy), 2 * (qy * qz + w * qx), 1 - 2 * (qx * qx + qy * qy)];
      var M = [R[0] * s0, R[1] * s1, R[2] * s2, R[3] * s0, R[4] * s1, R[5] * s2, R[6] * s0, R[7] * s1, R[8] * s2];
      var c00 = M[0] * M[0] + M[1] * M[1] + M[2] * M[2], c01 = M[0] * M[3] + M[1] * M[4] + M[2] * M[5],
          c02 = M[0] * M[6] + M[1] * M[7] + M[2] * M[8], c11 = M[3] * M[3] + M[4] * M[4] + M[5] * M[5],
          c12 = M[3] * M[6] + M[4] * M[7] + M[5] * M[8], c22 = M[6] * M[6] + M[7] * M[7] + M[8] * M[8];
      var o = i * 16;
      tex[o] = x; tex[o + 1] = y; tex[o + 2] = z;
      tex[o + 4] = u[i * 32 + 24] / 255; tex[o + 5] = u[i * 32 + 25] / 255; tex[o + 6] = u[i * 32 + 26] / 255; tex[o + 7] = u[i * 32 + 27] / 255;
      tex[o + 8] = c00; tex[o + 9] = c01; tex[o + 10] = c02; tex[o + 11] = c11;
      tex[o + 12] = c12; tex[o + 13] = c22;
    }
    target = [sx / n, sy / n, sz / n];
    // Frame the middle 90% of the splats so a few strays don't shrink the prop.
    var d = new Float32Array(n);
    for (i = 0; i < n; i++) d[i] = Math.hypot(positions[i * 3] - target[0], positions[i * 3 + 1] - target[1], positions[i * 3 + 2] - target[2]);
    var sorted = Array.prototype.slice.call(d).sort(function (a, b) { return a - b; });
    extent = Math.max(sorted[Math.floor(n * 0.9)] || 1, 1e-3);
    distance = extent * 3.4;

    var t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, rows, 0, gl.RGBA, gl.FLOAT, tex);
    gl.uniform1i(U('u_data'), 0);
    count = n; order = new Uint32Array(n); depths = new Int32Array(n);
    dirty = true;
    send({ type: 'loaded', count: n });
  }

  // Splat files put y downwards (the camera convention they're captured in); flip to y-up.
  function view() {
    var cp = Math.cos(pitch), eye = [
      target[0] + distance * cp * Math.sin(yaw),
      -target[1] + distance * Math.sin(pitch),
      -target[2] + distance * cp * Math.cos(yaw)];
    var c = [target[0], -target[1], -target[2]];
    var fz = [eye[0] - c[0], eye[1] - c[1], eye[2] - c[2]], l = Math.hypot(fz[0], fz[1], fz[2]);
    fz = [fz[0] / l, fz[1] / l, fz[2] / l];
    var up = Math.cos(pitch) >= 0 ? [0, 1, 0] : [0, -1, 0];
    var fx = [up[1] * fz[2] - up[2] * fz[1], up[2] * fz[0] - up[0] * fz[2], up[0] * fz[1] - up[1] * fz[0]];
    l = Math.hypot(fx[0], fx[1], fx[2]); fx = [fx[0] / l, fx[1] / l, fx[2] / l];
    var fy = [fz[1] * fx[2] - fz[2] * fx[1], fz[2] * fx[0] - fz[0] * fx[2], fz[0] * fx[1] - fz[1] * fx[0]];
    var tx = -(fx[0] * eye[0] + fx[1] * eye[1] + fx[2] * eye[2]);
    var ty = -(fy[0] * eye[0] + fy[1] * eye[1] + fy[2] * eye[2]);
    var tz = -(fz[0] * eye[0] + fz[1] * eye[1] + fz[2] * eye[2]);
    // Column-major lookAt, with the y/z flip folded into its second and third columns.
    return [fx[0], fy[0], fz[0], 0, -fx[1], -fy[1], -fz[1], 0, -fx[2], -fy[2], -fz[2], 0, tx, ty, tz, 1];
  }

  // 16-bit counting sort on view depth, nearest first.
  function sort(v) {
    var min = Infinity, max = -Infinity, i;
    for (i = 0; i < count; i++) {
      var z = v[2] * positions[i * 3] + v[6] * positions[i * 3 + 1] + v[10] * positions[i * 3 + 2];
      var k = (z * 4096) | 0; depths[i] = k; if (k < min) min = k; if (k > max) max = k;
    }
    var scale = 65535 / ((max - min) || 1), buckets = new Uint32Array(65536);
    for (i = 0; i < count; i++) { depths[i] = ((max - depths[i]) * scale) | 0; buckets[depths[i]]++; }
    for (i = 1; i < 65536; i++) buckets[i] += buckets[i - 1];
    for (i = count - 1; i >= 0; i--) order[--buckets[depths[i]]] = i;
    gl.bindBuffer(gl.ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
  }

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
  }

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(now - last, 50) / 1000; last = now;
    resize();
    if (!touched && count) { yaw += dt * 0.35; dirty = true; }
    if (dirty && count) {
      dirty = false;
      var w = canvas.width, h = canvas.height, fov = 0.82, near = extent * 0.02, far = extent * 40;
      var fy = h / 2 / Math.tan(fov / 2), aspect = w / h, f = 1 / Math.tan(fov / 2);
      var proj = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
      var v = view();
      sort(v);
      gl.viewport(0, 0, w, h);
      gl.uniformMatrix4fv(U('u_view'), false, v);
      gl.uniformMatrix4fv(U('u_proj'), false, proj);
      gl.uniform2f(U('u_focal'), fy, fy);
      gl.uniform2f(U('u_viewport'), w, h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Drag to orbit, two fingers or the wheel to zoom.
  var pointers = new Map(), pinch = 0;
  canvas.addEventListener('pointerdown', function (e) { touched = true; canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]); });
  canvas.addEventListener('pointermove', function (e) {
    var p = pointers.get(e.pointerId); if (!p) return;
    if (pointers.size === 1) {
      yaw -= (e.clientX - p[0]) * 0.01; pitch += (e.clientY - p[1]) * 0.01;
    } else if (pointers.size === 2) {
      var pts = Array.from(pointers.values()), gap = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
      if (pinch) distance = Math.max(extent * 0.6, Math.min(extent * 10, distance * (pinch / gap)));
      pinch = gap;
    }
    pointers.set(e.pointerId, [e.clientX, e.clientY]); dirty = true;
  });
  var up = function (e) { pointers.delete(e.pointerId); pinch = 0; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault(); touched = true;
    distance = Math.max(extent * 0.6, Math.min(extent * 10, distance * Math.exp(e.deltaY * 0.001))); dirty = true;
  }, { passive: false });

  var chunks = [];
  function receive(event) {
    var m = event.data;
    if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { return; } }
    if (!m || !m.type) return;
    try {
      if (m.type === 'buffer') load(m.buffer);
      else if (m.type === 'begin') chunks = [];
      else if (m.type === 'chunk') chunks.push(m.data);
      else if (m.type === 'end') {
        var bin = atob(chunks.join('')); chunks = [];
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        load(bytes.buffer);
      }
    } catch (e) { send({ type: 'error', message: String(e.message || e) }); }
  }
  window.addEventListener('message', receive);
  document.addEventListener('message', receive);
  send({ type: 'ready' });
})();
</script></body></html>`;
