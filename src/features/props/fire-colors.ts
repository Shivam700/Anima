import type { ArtworkSample } from '@/shared/paintings/style';

// The fireball's colours, as the camera reads them: "core,start,end" (hex). The core is the bright
// middle, and each flame goes from `start` to `end` as it burns out. '' is the natural orange fire,
// which is also the fire character's own colour.

type Rgb = [number, number, number];

const SPOKEN: Record<string, Rgb> = {
  red: [255, 30, 20],
  orange: [255, 110, 10],
  yellow: [255, 205, 20],
  gold: [255, 175, 40],
  golden: [255, 175, 40],
  green: [40, 220, 60],
  turquoise: [20, 215, 200],
  teal: [20, 190, 180],
  cyan: [20, 210, 255],
  blue: [30, 90, 255],
  purple: [150, 50, 255],
  violet: [150, 50, 255],
  pink: [255, 60, 160],
  white: [225, 235, 255],
};

const mix = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Rgb;
const WHITE: Rgb = [255, 255, 255];
const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const flames = (start: Rgb, end: Rgb) => [mix(start, WHITE, 0.5), mix(start, WHITE, 0.25), end].map(hex).join(',');

// Flames add light to the picture, so dark colours would not show: brought up to full strength.
function bright(c: Rgb): Rgb {
  const top = Math.max(...c, 1);
  return c.map((v) => (v * 255) / top) as Rgb;
}

const HUES = 12;

// The painting's strongest colour, and its next one when there is enough of it. '' for a painting
// with hardly any colour (a pencil drawing).
function fromPainting(sample: ArtworkSample): string {
  const bins = Array.from({ length: HUES }, () => ({ weight: 0, sum: [0, 0, 0] as Rgb }));
  for (let i = 0; i + 3 < sample.length; i += 4) {
    if (sample[i + 3] < 128) continue;
    const c: Rgb = [sample[i], sample[i + 1], sample[i + 2]];
    const max = Math.max(...c),
      spread = max - Math.min(...c);
    // Too dark or too grey to be a flame's colour.
    if (max < 60 || spread / max < 0.3) continue;
    const [r, g, b] = c;
    const sixth = max === r ? (g - b) / spread : max === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
    const bin = bins[Math.round(((sixth + 6) % 6) * (HUES / 6)) % HUES];
    const weight = (spread / 255) * (max / 255);
    bin.weight += weight;
    c.forEach((v, j) => (bin.sum[j] += v * weight));
  }
  const [first, second] = [...bins].sort((a, b) => b.weight - a.weight);
  if (first.weight < (sample.length / 4) * 0.01) return '';
  const colour = (bin: typeof first) => bright(bin.sum.map((v) => v / bin.weight) as Rgb);
  const main = colour(first);
  return flames(second.weight > first.weight * 0.25 ? colour(second) : main, main);
}

// The colour asked for ("a blue fireball"), else the painting's, else natural fire.
export function fireColors(spoken?: string, painting?: ArtworkSample): string {
  const said = spoken ? SPOKEN[spoken] : undefined;
  if (said) return flames(said, said);
  return painting ? fromPainting(painting) : '';
}
