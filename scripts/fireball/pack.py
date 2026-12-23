"""Packs the rendered frames into the app's flipbook: fireball.png (red = heat, green = smoke) and
fireball.json (where each clip is). Run with Blender's Python (it reads the .exr files)."""
import bpy, glob, json, sys
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
COLS, CELL = 12, 320
LIGHT = dict(hold=0.8, fly=0.9, burst=0.55)  # how brightly each is exposed


def read(kind, i):
    im = bpy.data.images.load(f'{src}/{kind}{i:03d}.exr')
    im.colorspace_settings.name = 'Non-Color'
    w, h = im.size
    a = np.empty(w * h * 4, 'f4')
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    a = a.reshape(h, w, 4)[::-1]
    # Light adds up through the flame: squeezed into 0-1. The rim is faded so no edge ever shows.
    x = np.minimum(np.arange(w), np.arange(w)[::-1]) / (w * 0.08)
    rim = np.clip(np.minimum.outer(x, x), 0, 1)
    rim = rim * rim * (3 - 2 * rim)
    return np.stack([1 - np.exp(-LIGHT[kind] * a[..., 0]), 1 - np.exp(-1.5 * a[..., 1])], -1) * rim[..., None]


def clip(kind, first, count, blend=0):
    """`blend`: the last frames melt into the ones before `first`, so the clip loops with no jump."""
    out = [read(kind, first + i) for i in range(count)]
    for j in range(blend):
        t = (j + 1) / (blend + 1)
        i = count - blend + j
        out[i] = out[i] * (1 - t) + read(kind, first - blend + j) * t
    return out


# size: the picture's width, y: the fire's centre above the picture's centre; in ball radii.
CLIPS = [
    ('ignite', clip('hold', 0, 24), 1.80 / 0.36, (0.62 - 0.98) / 0.36),
    ('hold', clip('hold', 24, 36, 8), 1.80 / 0.36, (0.62 - 0.98) / 0.36),
    ('out', clip('hold', 68, 12), 1.80 / 0.36, (0.62 - 0.98) / 0.36),
    ('fly', clip('fly', 30, 24, 6), 1.80 / 0.30, (0.45 - 0.98) / 0.30),
    ('burst', clip('burst', 3, 18), 1.90 / 0.27, (0.90 - 0.95) / 0.27),
]
total = sum(len(c[1]) for c in CLIPS)
rows = -(-total // COLS)
atlas = np.zeros((rows * CELL, COLS * CELL, 4), 'f4')
atlas[..., 3] = 1
meta, n = {}, 0
for name, frames, size, y in CLIPS:
    meta[name] = dict(first=n, count=len(frames), size=round(size, 3), y=round(y, 3))
    for f in frames:
        r, c = divmod(n, COLS)
        atlas[r * CELL:(r + 1) * CELL, c * CELL:(c + 1) * CELL, :2] = f
        n += 1
im = bpy.data.images.new('atlas', COLS * CELL, rows * CELL, alpha=False)
im.colorspace_settings.name = 'Non-Color'
im.pixels.foreach_set(atlas[::-1].ravel())
im.filepath_raw, im.file_format = f'{dst}/fireball.png', 'PNG'
im.save()
json.dump(dict(columns=COLS, rows=rows, fps=24, clips=meta), open(f'{dst}/fireball.json', 'w'), indent=2)
print(total, 'frames', rows, 'rows')
