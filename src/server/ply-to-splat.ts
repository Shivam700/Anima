// Turns a 3D Gaussian Splatting .ply (about 250 bytes a splat) into the compact .splat layout
// the viewer reads (32 bytes a splat), keeping the most visible splats first.
//
// Each splat: position (3 × float32), scale (3 × float32), colour with opacity (4 × uint8),
// rotation quaternion w, x, y, z (4 × uint8, mapped from -1…1 to 0…255).

const SH_C0 = 0.28209479177387814;
const SIZES: Record<string, number> = {
  char: 1,
  uchar: 1,
  int8: 1,
  uint8: 1,
  short: 2,
  ushort: 2,
  int16: 2,
  uint16: 2,
  int: 4,
  uint: 4,
  int32: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

export function plyToSplat(buffer: ArrayBuffer, max = 150_000): Uint8Array {
  const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16_384)));
  const end = head.indexOf('end_header\n');
  if (end < 0) throw new Error('Not a PLY file.');
  if (!head.includes('format binary_little_endian')) throw new Error('Only binary PLY files are supported.');

  const lines = head.slice(0, end).split('\n');
  let count = 0;
  let inVertex = false;
  const offsets: Record<string, { at: number; type: string }> = {};
  let stride = 0;
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === 'element') {
      inVertex = parts[1] === 'vertex';
      if (inVertex) count = Number(parts[2]);
    } else if (parts[0] === 'property' && inVertex) {
      const type = parts[1];
      if (!SIZES[type]) throw new Error(`Unsupported PLY property type ${type}.`);
      offsets[parts[2]] = { at: stride, type };
      stride += SIZES[type];
    }
  }
  for (const name of ['x', 'y', 'z', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3', 'opacity']) {
    if (!offsets[name]) throw new Error(`The splat file is missing ${name}.`);
  }

  const view = new DataView(buffer, end + 'end_header\n'.length);
  const read = (row: number, name: string) => {
    const field = offsets[name];
    const at = row * stride + field.at;
    switch (field.type) {
      case 'double':
      case 'float64':
        return view.getFloat64(at, true);
      case 'uchar':
      case 'uint8':
        return view.getUint8(at) / 255;
      default:
        return view.getFloat32(at, true);
    }
  };
  const hasDc = !!offsets.f_dc_0;
  const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

  // Biggest, most opaque splats matter most; keep those if we have to drop some.
  const importance = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    importance[i] =
      Math.exp(read(i, 'scale_0') + read(i, 'scale_1') + read(i, 'scale_2')) * sigmoid(read(i, 'opacity'));
  }
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => importance[b] - importance[a]);
  const kept = Math.min(count, max);

  const out = new ArrayBuffer(kept * 32);
  const f32 = new Float32Array(out);
  const u8 = new Uint8Array(out);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let j = 0; j < kept; j++) {
    const i = order[j];
    f32[j * 8 + 0] = read(i, 'x');
    f32[j * 8 + 1] = read(i, 'y');
    f32[j * 8 + 2] = read(i, 'z');
    f32[j * 8 + 3] = Math.exp(read(i, 'scale_0'));
    f32[j * 8 + 4] = Math.exp(read(i, 'scale_1'));
    f32[j * 8 + 5] = Math.exp(read(i, 'scale_2'));
    const rgb = hasDc
      ? [0, 1, 2].map((c) => (0.5 + SH_C0 * read(i, `f_dc_${c}`)) * 255)
      : ['red', 'green', 'blue'].map((c) => (offsets[c] ? read(i, c) * 255 : 200));
    u8[j * 32 + 24] = byte(rgb[0]);
    u8[j * 32 + 25] = byte(rgb[1]);
    u8[j * 32 + 26] = byte(rgb[2]);
    u8[j * 32 + 27] = byte(sigmoid(read(i, 'opacity')) * 255);
    const q = [read(i, 'rot_0'), read(i, 'rot_1'), read(i, 'rot_2'), read(i, 'rot_3')];
    const length = Math.hypot(...q) || 1;
    for (let k = 0; k < 4; k++) u8[j * 32 + 28 + k] = byte((q[k] / length) * 128 + 128);
  }
  return u8;
}
