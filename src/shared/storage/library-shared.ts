import type { ArtworkSample } from '@/shared/paintings/style';

// What the Artwork tab saves: the character's artwork (with its small colour sample, so the
// style can be read without re-decoding the image), plus props, sets and props' 3D splats.
export type Library = {
  // `name`: what the person calls it, for voice ("wear starry night").
  artworks: { uri: string; sample: ArtworkSample; name?: string }[];
  props: string[];
  sets: string[];
  // 3D Gaussian splats made from props, by the prop they came from.
  splats: { prop: string; splat: string }[];
};

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(bytes: Uint8Array) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    out += i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? ALPHABET[n & 63] : '=';
  }
  return out;
}

export function fromBase64(text: string) {
  const clean = text.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let j = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n =
      (ALPHABET.indexOf(clean[i]) << 18) |
      (ALPHABET.indexOf(clean[i + 1]) << 12) |
      ((ALPHABET.indexOf(clean[i + 2] ?? 'A') & 63) << 6) |
      (ALPHABET.indexOf(clean[i + 3] ?? 'A') & 63);
    if (j < bytes.length) bytes[j++] = (n >> 16) & 255;
    if (j < bytes.length) bytes[j++] = (n >> 8) & 255;
    if (j < bytes.length) bytes[j++] = n & 255;
  }
  return bytes;
}
