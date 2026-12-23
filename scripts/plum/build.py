"""Builds Plum: a skinned mesh with shell fur, for the app (USDZ) and for a preview page (JSON).

    pip install numpy scipy pillow scikit-image fast_simplification xatlas usd-core
    python build.py <out folder> [head] [body]
    python build.py <out folder> heads      # the other characters' heads, by their ears

The app wears the head: copy <out folder>/plum-head.usdz to modules/ar-camera/ios/assets, and
<out folder>/head-hair.png beside it as plum-hair.png. They belong together: copy both.

The other heads have no colors of their own: beside each head-<ears>.usdz go four pictures of where each
layer of color is (shape.py's LAYERS, three to a picture), which the app colors itself. They share Plum's
picture of hair and `fur-shade.jpg`. Copy what is in `heads` to modules/ar-camera/ios/assets.

Fur is drawn as SHELLS copies of the skin, each a little further out. All of them wear the same
picture of hair heights, and each cuts away the hairs shorter than its own height, so no special
shader is needed: only an opacity threshold per material, which RealityKit and three.js both have.
"""
import base64
import json
import sys
from pathlib import Path

import fast_simplification
import numpy as np
import xatlas
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter
from skimage.measure import marching_cubes

import shape as S

SHELLS = 8  # with 14 and fire on the head, an iPhone 17 Pro fell to about 35 frames a second
TEXTURE = 2048
rng = np.random.default_rng(7)

# --- Skeleton: name, parent, pivot (cm). No joint is turned at rest. ------------------------------
def ear_joints(ears):
    """Where an ear turns and where its tip does: pivots for one ear."""
    if ears == 'leaf':
        return (10, 9, -1.5), (17.5, 13.5, -1.5)
    E = S.EARS[ears]
    if E is None:
        return (10, 10, 0), (12, 14, 0)
    return tuple(map(float, E.at(1.0))), tuple(map(float, E.at(E.outer[0][0])))


HEAD_JOINTS = [
    ('head', None, (0, -11, -2)),
    ('jaw', 'head', (0, -5.5, 1)),
    ('smileL', 'head', (4.9, -6.3, 13)), ('smileR', 'head', (-4.9, -6.3, 13)),
    ('browL', 'head', (6, 6, 10)), ('browR', 'head', (-6, 6, 10)),
    ('earL', 'head', ear_joints('leaf')[0]), ('earTipL', 'earL', ear_joints('leaf')[1]),
    ('earR', 'head', (-10, 9, -1.5)), ('earTipR', 'earR', (-17.5, 13.5, -1.5)),
    ('eyeL', 'head', tuple(S.EYE)), ('eyeR', 'head', tuple(S.EYE * [-1, 1, 1])),
    ('lidL', 'head', tuple(S.EYE)), ('lidR', 'head', tuple(S.EYE * [-1, 1, 1])),
]
BODY_JOINTS = [
    ('hips', None, (0, 12, 0)), ('spine', 'hips', (0, 18, 0)), ('chest', 'spine', (0, 26, 0)),
    ('armL', 'chest', (8, 27.5, 0)), ('handL', 'armL', (13, 22, 1)),
    ('armR', 'chest', (-8, 27.5, 0)), ('handR', 'armR', (-13, 22, 1)),
    ('legL', 'hips', (5.2, 11, 0)), ('footL', 'legL', (6, 4.2, 0)),
    ('legR', 'hips', (-5.2, 11, 0)), ('footR', 'legR', (-6, 4.2, 0)),
    ('tail1', 'hips', (0, 11, -7)), ('tail2', 'tail1', (5, 11, -15)),
    ('tail3', 'tail2', (12, 17, -19)), ('tail4', 'tail3', (17, 28, -18)),
]


def surface(f, lo, hi, step, faces):
    axes = [np.arange(a, b, step, np.float32) for a, b in zip(lo, hi)]
    yz = np.stack(np.meshgrid(axes[1], axes[2], indexing='ij'), -1)
    vol = np.empty([len(a) for a in axes], np.float32)
    for i, x in enumerate(axes[0]):
        vol[i] = f(np.concatenate([np.full((*yz.shape[:2], 1), x, np.float32), yz], -1).reshape(-1, 3)).reshape(yz.shape[:2])
    v, t, _, _ = marching_cubes(vol, 0)
    v = v.astype(np.float32) * step + np.array(lo, np.float32)
    t = t[:, ::-1].astype(np.uint32)
    v, t = fast_simplification.simplify(v, t.astype(np.int32), target_count=faces, agg=7)
    # Marching cubes' winding depends on the field's sign: make it face outwards.
    a, b, c = (v[t[:, i]] for i in range(3))
    if (np.cross(b - a, c - a) * S.gradient(f, (a + b + c) / 3)).sum() < 0:
        t = t[:, ::-1]
    return v.astype(np.float32), t.astype(np.uint32)


def ball(center, radii, seg=40, rings=24, keep=None):
    """A UV sphere; `keep` drops the triangles whose middle direction it refuses."""
    a = np.linspace(0, np.pi, rings + 1)
    b = np.linspace(0, 2 * np.pi, seg + 1)
    A, B = np.meshgrid(a, b, indexing='ij')
    d = np.stack([np.sin(A) * np.sin(B), np.cos(A), np.sin(A) * np.cos(B)], -1).reshape(-1, 3)
    i = np.arange(rings)[:, None] * (seg + 1) + np.arange(seg)
    t = np.concatenate([np.stack([i, i + seg + 1, i + 1], -1).reshape(-1, 3), np.stack([i + 1, i + seg + 1, i + seg + 2], -1).reshape(-1, 3)])
    if keep is not None:
        t = t[keep(d[t].mean(1))]
    n = d / np.asarray(radii)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return (d * radii + center).astype(np.float32), n.astype(np.float32), t.astype(np.uint32), d


def paint(uv, tris, pos, nrm, color, size, depth=3):
    """Colors every texel from the 3D point it lies on."""
    P = np.zeros((size, size, 3), np.float32)
    N = np.zeros((size, size, 3), np.float32)
    on = np.zeros((size, size), bool)
    px = uv * size - 0.5
    for t in tris:
        a, b, c = px[t]
        x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int).clip(0)
        x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int).clip(None, size - 1)
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9:
            continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        u = ((b[1] - c[1]) * (X - c[0]) + (c[0] - b[0]) * (Y - c[1])) / den
        v = ((c[1] - a[1]) * (X - c[0]) + (a[0] - c[0]) * (Y - c[1])) / den
        w = np.stack([u, v, 1 - u - v], -1)
        m = (w > -0.02).all(-1)
        P[Y[m], X[m]] = w[m] @ pos[t]
        N[Y[m], X[m]] = w[m] @ nrm[t]
        on[Y[m], X[m]] = True
    out = np.zeros((size, size, depth), np.float32)
    n = N[on]
    out[on] = color(P[on], n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6))
    near = distance_transform_edt(~on, return_distances=False, return_indices=True)
    return out[tuple(near)]


def hairs(size, spacing=3.7):
    """Height of the hair at every texel (0..1), and a random shade per hair."""
    cells = int(size / spacing)
    at = rng.random((cells, cells, 2))
    tall = 0.45 + 0.55 * rng.random((cells, cells))
    # Hairs clump: neighbours have similar heights.
    clump = gaussian_filter(rng.random((cells, cells)), 1.6, mode='wrap')
    clump = (clump - clump.min()) / np.ptp(clump)
    tall *= 0.55 + 0.45 * clump
    shade = rng.random((cells, cells))
    Y, X = np.mgrid[0:size, 0:size].astype(np.float32) / spacing
    cy, cx = np.floor(Y).astype(int), np.floor(X).astype(int)
    best = np.zeros((size, size), np.float32)
    tint = np.full((size, size), 0.5, np.float32)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            j, i = (cy + dy) % cells, (cx + dx) % cells
            r2 = (cy + dy + at[j, i, 0] - Y) ** 2 + (cx + dx + at[j, i, 1] - X) ** 2
            h = tall[j, i] * np.clip(1.25 * (1 - r2 / 0.62), 0, 1)
            m = h > best
            best[m] = h[m]
            tint[m] = shade[j, i][m]
    return best, tint


# --- Which joints move each point ------------------------------------------------------------------

def head_weights(p):
    q = S.mirror(p)
    x, y, z = q[:, 0], p[:, 1], p[:, 2]
    w = {}
    line = S.mouth_line(np.minimum(x, 5.0))
    soft = 0.12 + 0.9 * np.maximum(x - 4.0, 0)
    w['jaw'] = S.smoothstep(-soft, soft, line - y) * S.smoothstep(2, 7, z) * S.smoothstep(9.5, 5, x)
    corner = 0.85 * np.exp(-(((x - 4.9) / 2.4) ** 2 + ((y + 6.3) / 2.2) ** 2)) * (z > 5)
    brow = 0.9 * np.exp(-(((x - 6) / 3.2) ** 2 + ((y - 6.4) / 2.4) ** 2)) * (z > 3)
    on_ear, out, _ = S.ear_parts(p)
    tip = S.smoothstep(6, 13, out) if S.KIND == 'leaf' else S.smoothstep(4, S.EARS[S.KIND].outer[0][0] + 4, out) if S.EARS[S.KIND] else 0 * out
    for side, s in (('L', p[:, 0] >= 0), ('R', p[:, 0] < 0)):
        w['smile' + side] = corner * s
        w['brow' + side] = brow * s
        w['ear' + side] = on_ear * (1 - tip) * s
        w['earTip' + side] = on_ear * tip * s
    w['jaw'] = w['jaw'] * (1 - corner)
    w['head'] = np.maximum(1 - sum(w.values()), 0)
    return w


def body_weights(p):
    joints = {n: np.array(c, np.float32) for n, _, c in BODY_JOINTS}
    bones = {
        'hips': ((0, 11, 0), (0, 15, 0), 9), 'spine': ((0, 18, 0), (0, 22, 0), 9), 'chest': ((0, 26, 0), (0, 32, 0), 7),
        'tail1': ((0, 11, -9), (4, 11, -14), 4), 'tail2': (joints['tail2'], (11, 16, -19), 5),
        'tail3': (joints['tail3'], (16, 27, -18), 6), 'tail4': (joints['tail4'], (18, 40, -14), 6),
    }
    for side, s in (('L', 1), ('R', -1)):
        m = np.array([s, 1, 1])
        bones['arm' + side] = (np.array([10, 25.5, 0.5]) * m, np.array([12.5, 22.5, 1]) * m, 3)
        bones['hand' + side] = (np.array([14, 21, 1.5]) * m, np.array([18, 16, 3]) * m, 3)
        bones['leg' + side] = (np.array([5.8, 7.5, 0]) * m, np.array([6, 6, 0]) * m, 4)
        bones['foot' + side] = (np.array([6, 2.6, 0]) * m, np.array([6.3, 2, 7]) * m, 4)
    return {n: (1 / np.maximum(S.capsule(p, a, b, 0, 0) / r, 0.05)) ** 5 for n, (a, b, r) in bones.items()}


def top4(weights, names):
    W = np.stack([weights.get(n, np.zeros(len(next(iter(weights.values()))))) for n in names], 1)
    idx = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, idx, 1)
    w[w < 0.02 * w[:, :1]] = 0
    return idx.astype(np.int32), (w / w.sum(1, keepdims=True)).astype(np.float32)


# --- Parts -------------------------------------------------------------------------------------------

def furry(name, meshes, color, out, layers=False):
    """`layers`: `color` gives the weights of shape.py's LAYERS, saved for the app to color.
    meshes: (positions, normals, triangles, fur length, lie, weights). One part with all its shells."""
    pos, nrm, tri, length, lie, weights, base = [], [], [], [], [], [], 0
    for p, n, t, l, d, w in meshes:
        pos.append(p); nrm.append(n); tri.append(t + base); length.append(l); lie.append(d); weights.append(w)
        base += len(p)
    pos, nrm, tri, length, lie = map(np.concatenate, (pos, nrm, tri, length, lie))
    names = JOINT_NAMES[name]
    w = {n: np.concatenate([m.get(n, np.zeros(len(p))) for m, p in zip(weights, [m[0] for m in meshes])]) for n in names}
    ji, jw = top4(w, names)

    atlas = xatlas.Atlas()
    atlas.add_mesh(pos, tri, nrm)
    chart, pack = xatlas.ChartOptions(), xatlas.PackOptions()
    chart.max_cost = 6.0
    pack.resolution, pack.padding, pack.bilinear = TEXTURE, 4, True
    atlas.generate(chart, pack)
    remap, tri, uv = atlas[0]
    pos, nrm, length, lie, ji, jw = (a[remap] for a in (pos, nrm, length, lie, ji, jw))
    size = max(atlas.width, atlas.height)
    uv = uv * [atlas.width / size, atlas.height / size]
    print(name, len(pos), 'points', len(tri), 'triangles', atlas.chart_count, 'charts')

    height, tint = hairs(TEXTURE)
    if layers:
        half = TEXTURE // 2
        w = paint(uv, tri, pos, nrm, color, half, len(S.LAYERS))
        for i in range(0, len(S.LAYERS), 3):
            Image.fromarray((w[..., i:i + 3].clip(0, 1) * 255).astype(np.uint8)).save(out / f'{S.KIND}-layers-{i // 3}.jpg', quality=88, subsampling=0)
        shade = Image.fromarray((tint * 255).astype(np.uint8)).resize((half, half), Image.BOX)
        shade.save(out / 'fur-shade.jpg', quality=88)
        # Only so that the model has pictures: the app puts its own in.
        Image.new('RGB', (8, 8), (200, 200, 200)).save(out / f'{name}-color.jpg')
        Image.new('L', (8, 8), 255).save(out / f'{name}-hair.png')
    else:
        picture = paint(uv, tri, pos, nrm, color, TEXTURE)
        picture = picture * (0.86 + 0.26 * tint[..., None])
        Image.fromarray((picture.clip(0, 1) * 255).astype(np.uint8)).save(out / f'{name}-color.jpg', quality=90)
        Image.fromarray((height * 255).astype(np.uint8)).save(out / f'{name}-hair.png')

    side = lie - (lie * nrm).sum(-1, keepdims=True) * nrm
    side /= np.maximum(np.linalg.norm(side, axis=-1, keepdims=True), 0.35)
    P, N, T, groups = [], [], [], []
    hairy = tri[length[tri].max(1) > 0.06]
    for k in range(SHELLS + 1):
        h = k / SHELLS
        P.append(pos + length[:, None] * (nrm * (h - 0.22 * h * h) + side * 0.75 * h ** 1.8))
        n = nrm + side * 0.35 * h
        N.append(n / np.linalg.norm(n, axis=-1, keepdims=True))
        t = (tri if k == 0 else hairy) + k * len(pos)
        groups.append(dict(start=sum(len(x) for x in T) * 3, count=len(t) * 3, h=h))
        T.append(t)
    rep = SHELLS + 1
    return dict(name=name, groups=groups, pos=np.concatenate(P), nrm=np.concatenate(N), uv=np.tile(uv, (rep, 1)),
                tri=np.concatenate(T), ji=np.tile(ji, (rep, 1)), jw=np.tile(jw, (rep, 1)))


def solid(name, pieces, skeleton):
    """pieces: (positions, normals, triangles, uv, joint)."""
    P, N, T, U, J, base = [], [], [], [], [], 0
    for p, n, t, u, j in pieces:
        P.append(p); N.append(n); T.append(t + base); U.append(u)
        J.append(np.full(len(p), JOINT_NAMES[skeleton].index(j)))
        base += len(p)
    ji = np.zeros((base, 4), np.int32)
    ji[:, 0] = np.concatenate(J)
    jw = np.zeros((base, 4), np.float32)
    jw[:, 0] = 1
    T = np.concatenate(T)
    return dict(name=name, groups=[dict(start=0, count=len(T) * 3, h=0)], pos=np.concatenate(P), nrm=np.concatenate(N),
                uv=np.concatenate(U), tri=T, ji=ji, jw=jw)


# The top and bottom of the iris.
IRIS = {'amber': ('3a1c78', 'ff9d4d'), 'brown': ('2a1208', 'a8622c'), 'blue': ('10306e', '5cc8ff'), 'green': ('0c3b2a', '8be05a'), 'red': ('4a0612', 'ff5a3c')}


def eye_picture(size=512, iris='amber'):
    top, bottom = IRIS[iris]
    y, x = np.mgrid[0:size, 0:size].astype(np.float32) / size * 2 - 1
    r = np.hypot(x, y)
    a = np.arctan2(y, x)
    c = np.ones((size, size, 3), np.float32) * S.srgb('fffaf5')
    iris = S.mix(np.broadcast_to(S.srgb(top), c.shape), np.broadcast_to(S.srgb(bottom), c.shape), S.smoothstep(0.15, -0.75, y))
    iris *= (0.92 + 0.08 * np.sin(a * 46) * S.smoothstep(0.4, 0.7, r))[..., None]
    iris = S.mix(iris, np.broadcast_to(S.srgb('1c0c3a'), c.shape), S.smoothstep(0.76, 0.9, r))
    c = S.mix(c, iris, S.smoothstep(0.93, 0.91, r))
    c = S.mix(c, np.broadcast_to(S.srgb('0c0616'), c.shape), S.smoothstep(0.58, 0.52, r))
    for cx, cy, cr in ((-0.26, 0.34, 0.17), (0.24, -0.22, 0.075)):
        c = S.mix(c, np.ones_like(c), S.smoothstep(cr, cr - 0.02, np.hypot(x - cx, y - cy)))
    return Image.fromarray((c * 255).astype(np.uint8))


def swatch(color):
    return np.zeros(2) + color  # every flat-colored piece picks one texel column of the trim picture


LID_REST = np.radians(140)  # which way the open lid's dome points, up from straight ahead


def head_parts(out, layers=False):
    """`layers`: a head to be colored by the app, its horns on their own so they can be left out."""
    p, t = surface(S.head, (-32, -17, -17), (32, 40 if S.KIND == 'long' else 29, 19), 0.3, 6500)
    n = S.gradient(S.head, p)
    length, lie = S.head_fur(p, n)
    pieces = [(p, n, t, length, lie, head_weights(p))]
    eyes = []
    for side, s in (('L', 1), ('R', -1)):
        c = S.EYE * [s, 1, 1]
        lp, ln, lt, _ = ball([0, 0, 0], [S.EYE_R + 0.22] * 3, 28, 24, keep=lambda d: d[:, 1] > 0)
        back_by = LID_REST - np.pi / 2
        tilt = np.array([[1, 0, 0], [0, np.cos(back_by), np.sin(back_by)], [0, -np.sin(back_by), np.cos(back_by)]])
        lp, ln = (lp @ tilt.T + c).astype(np.float32), (ln @ tilt.T).astype(np.float32)
        used = np.unique(lt)
        back = np.zeros(len(lp), np.uint32)
        back[used] = np.arange(len(used))
        lp, ln, lt = lp[used], ln[used], back[lt]
        pieces.append((lp, ln, lt, np.full(len(lp), 0.3, np.float32), np.tile([0, -1.0, 0.3], (len(lp), 1)), {'lid' + side: np.ones(len(lp))}))
        ep, en, et, d = ball(c, [S.EYE_R] * 3, 56, 40)
        ang = np.radians(7) * s
        dx = d[:, 0] * np.cos(ang) - d[:, 2] * np.sin(ang)
        # The picture covers the part of the ball that shows.
        eyes.append((ep, en, et, np.stack([dx, d[:, 1]], -1) / 1.5 + 0.5, 'eye' + side))

    def color(p, n):
        w = S.head_layers(p, n)
        q = S.mirror(p)
        away = q - S.EYE
        far = np.linalg.norm(away, axis=-1)
        # On the lid's dome and facing straight out of it (the skin around the eye crosses the same dome).
        lid = (np.abs(far - S.EYE_R - 0.22) < 0.06) & ((n * np.where(p[:, :1] < 0, [[-1, 1, 1]], [[1, 1, 1]]) * away).sum(-1) > 0.97 * far)
        pole = np.array([0, np.sin(LID_REST), np.cos(LID_REST)])
        lash = S.smoothstep(0.13, 0.08, (q - S.EYE) @ pole / S.EYE_R)
        w[lid] = 0
        w[lid, S.LAYERS.index('crown')] = 0.25
        w[:, S.LAYERS.index('dark')] += lash * lid
        return w if layers else S.dress(w, S.PLUM)

    trims = []
    np_, nn, nt, nd = ball(S.NOSE, [1.75, 1.15, 1.0], 32, 20)
    np_[:, 0] *= 1 - 0.28 * S.smoothstep(0.8, -1.2, np_[:, 1] - S.NOSE[1])  # narrower at the bottom
    trims.append((np_, nn, nt, np.tile([0.125, 0.5], (len(np_), 1)), 'head'))
    tp, tn, tt, _ = ball([0, -9.7, 10.2], [2.8, 0.8, 3.5], 28, 16)
    trims.append((tp, tn, tt, np.tile([0.375, 0.5], (len(tp), 1)), 'jaw'))
    horns = []
    for s in (1, -1):
        hp, hn, ht, hd = ball([0, 0, 0], [1.25, 2.6, 1.25], 24, 24)
        up = hd[:, 1]
        hp[:, 0] += s * 0.5 * np.maximum(up, 0) ** 2 * 1.6
        hp += np.array([s * 5.0, 15.4, 3.4])
        (horns if layers else trims).append((hp, hn, ht, np.stack([np.full(len(hp), 0.75), 0.5 - 0.45 * up], -1), 'head'))
    parts = [furry('head', pieces, color, out, layers), solid('eyes', eyes, 'head'), solid('trim', trims, 'head')]
    return parts + ([solid('horns', horns, 'head')] if layers else [])


def body_parts(out):
    p, t = surface(S.body, (-25, -2, -30), (30, 46, 15), 0.35, 12000)
    n = S.gradient(S.body, p)
    length, lie = S.body_fur(p, n)
    return [furry('body', [(p, n, t, length, lie, body_weights(p))], S.body_color, out)]


def trim_picture():
    c = np.zeros((64, 128, 3), np.float32)
    c[:, :32] = S.srgb('3b2036')
    c[:, 32:64] = S.srgb('f0768c')
    fade = np.linspace(1, 0, 64)[:, None, None]
    c[:, 64:] = S.srgb('f08a3c') * (1 - fade) + S.srgb('ffe08a') * fade
    return Image.fromarray((c * 255).astype(np.uint8))


JOINT_NAMES = {'head': [j[0] for j in HEAD_JOINTS], 'body': [j[0] for j in BODY_JOINTS]}


def write_json(parts, joints, path):
    pack = lambda a, k: base64.b64encode(np.ascontiguousarray(a, k).tobytes()).decode()
    path.write_text(json.dumps(dict(joints=[dict(name=n, parent=q, at=[float(v) / 100 for v in c]) for n, q, c in joints], parts=[
        dict(name=p['name'], groups=p['groups'], pos=pack(p['pos'] / 100, '<f4'), nrm=pack(p['nrm'], '<f4'), uv=pack(p['uv'], '<f4'),
             tri=pack(p['tri'], '<u4'), ji=pack(p['ji'], '<u2'), jw=pack(p['jw'], '<f4')) for p in parts])))


def write_usdz(parts, joints, path, textures):
    """One mesh, one skeleton, one material per layer of fur. PlumHead.swift tells the layers apart by
    their opacity threshold. A joint may have a fourth item: how it is turned at rest (3x3, its axes as
    columns), if its parent isn't turned."""
    from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, UsdSkel, UsdUtils, Vt
    work = path.parent / (path.stem + '-usd')
    work.mkdir(exist_ok=True)
    for name in textures:
        (work / name).write_bytes((path.parent / name).read_bytes())
    file = work / (path.stem + '.usdc')
    file.unlink(missing_ok=True)
    stage = Usd.Stage.CreateNew(str(file))
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    UsdGeom.SetStageMetersPerUnit(stage, 1.0)
    root = UsdSkel.Root.Define(stage, '/Plum')
    stage.SetDefaultPrim(root.GetPrim())

    turns = [np.array(j[3], float) if len(j) > 3 else np.eye(3) for j in joints]
    joints = [j[:3] for j in joints]
    at = {n: np.array(c, float) / 100 for n, _, c in joints}
    parent = {n: q for n, q, _ in joints}
    full = lambda n: f'{full(parent[n])}/{n}' if parent[n] else n
    names = [full(n) for n, _, _ in joints]
    quats = [Gf.Matrix3d(*map(float, r.T.reshape(-1))).ExtractRotation().GetQuat() for r in turns]
    move = lambda v, q: Gf.Matrix4d(Gf.Rotation(q), Gf.Vec3d(*map(float, v)))
    step = [at[n] - (at[q] if q else 0) for n, q, _ in joints]
    skeleton = UsdSkel.Skeleton.Define(stage, '/Plum/Skeleton')
    skeleton.CreateJointsAttr(names)
    skeleton.CreateBindTransformsAttr(Vt.Matrix4dArray([move(at[n], q) for (n, _, _), q in zip(joints, quats)]))
    skeleton.CreateRestTransformsAttr(Vt.Matrix4dArray([move(v, q) for v, q in zip(step, quats)]))
    # A still pose, so that every reader treats the mesh as an animated one.
    pose = UsdSkel.Animation.Define(stage, '/Plum/Skeleton/Rest')
    pose.CreateJointsAttr(names)
    pose.CreateTranslationsAttr(Vt.Vec3fArray([Gf.Vec3f(*map(float, v)) for v in step]))
    pose.CreateRotationsAttr(Vt.QuatfArray([Gf.Quatf(q) for q in quats]))
    pose.CreateScalesAttr(Vt.Vec3hArray([Gf.Vec3h(1)] * len(names)))
    UsdSkel.BindingAPI.Apply(skeleton.GetPrim()).CreateAnimationSourceRel().SetTargets([pose.GetPath()])

    cat = lambda k: np.concatenate([p[k] for p in parts])
    base = np.cumsum([0] + [len(p['pos']) for p in parts])
    tri = np.concatenate([p['tri'] + b for p, b in zip(parts, base)]).astype(np.int32)
    mesh = UsdGeom.Mesh.Define(stage, '/Plum/Mesh')
    pos = (cat('pos') / 100).astype(np.float32)
    mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(pos))
    mesh.CreateExtentAttr(Vt.Vec3fArray.FromNumpy(np.stack([pos.min(0), pos.max(0)])))
    mesh.CreateFaceVertexCountsAttr(Vt.IntArray.FromNumpy(np.full(len(tri), 3, np.int32)))
    mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(tri.reshape(-1)))
    mesh.CreateSubdivisionSchemeAttr('none')
    mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(cat('nrm').astype(np.float32)))
    mesh.SetNormalsInterpolation('vertex')
    st = cat('uv').astype(np.float32)
    st[:, 1] = 1 - st[:, 1]  # USD counts picture rows from the bottom
    UsdGeom.PrimvarsAPI(mesh).CreatePrimvar('st', Sdf.ValueTypeNames.TexCoord2fArray, 'vertex').Set(Vt.Vec2fArray.FromNumpy(st))
    bind = UsdSkel.BindingAPI.Apply(mesh.GetPrim())
    bind.CreateJointIndicesPrimvar(False, 4).Set(Vt.IntArray.FromNumpy(cat('ji').astype(np.int32).reshape(-1)))
    bind.CreateJointWeightsPrimvar(False, 4).Set(Vt.FloatArray.FromNumpy(cat('jw').astype(np.float32).reshape(-1)))
    bind.CreateGeomBindTransformAttr(Gf.Matrix4d(1))
    bind.CreateSkeletonRel().SetTargets([skeleton.GetPath()])

    def material(name, color, roughness, hair=None, cut=0.0):
        m = UsdShade.Material.Define(stage, f'/Plum/Materials/{name}')
        s = UsdShade.Shader.Define(stage, f'{m.GetPath()}/Surface')
        s.CreateIdAttr('UsdPreviewSurface')
        s.CreateInput('roughness', Sdf.ValueTypeNames.Float).Set(roughness)
        s.CreateInput('metallic', Sdf.ValueTypeNames.Float).Set(0.0)
        uv = UsdShade.Shader.Define(stage, f'{m.GetPath()}/UV')
        uv.CreateIdAttr('UsdPrimvarReader_float2')
        uv.CreateInput('varname', Sdf.ValueTypeNames.String).Set('st')
        uv.CreateOutput('result', Sdf.ValueTypeNames.Float2)

        def picture(kind, file, space, output, type_):
            t = UsdShade.Shader.Define(stage, f'{m.GetPath()}/{kind}')
            t.CreateIdAttr('UsdUVTexture')
            t.CreateInput('file', Sdf.ValueTypeNames.Asset).Set('./' + file)
            t.CreateInput('sourceColorSpace', Sdf.ValueTypeNames.Token).Set(space)
            t.CreateInput('wrapS', Sdf.ValueTypeNames.Token).Set('clamp')
            t.CreateInput('wrapT', Sdf.ValueTypeNames.Token).Set('clamp')
            t.CreateInput('st', Sdf.ValueTypeNames.Float2).ConnectToSource(uv.ConnectableAPI(), 'result')
            t.CreateOutput(output, type_)
            return t.ConnectableAPI(), output

        s.CreateInput('diffuseColor', Sdf.ValueTypeNames.Color3f).ConnectToSource(*picture('Color', color, 'sRGB', 'rgb', Sdf.ValueTypeNames.Float3))
        if hair:
            s.CreateInput('opacity', Sdf.ValueTypeNames.Float).ConnectToSource(*picture('Hair', hair, 'raw', 'r', Sdf.ValueTypeNames.Float))
            s.CreateInput('opacityThreshold', Sdf.ValueTypeNames.Float).Set(cut)
        m.CreateSurfaceOutput().ConnectToSource(s.ConnectableAPI(), 'surface')
        return m

    first = 0
    for p in parts:
        for i, g in enumerate(p['groups']):
            label = f"{p['name']}_{i:02d}"
            if p['name'] == 'eyes':
                m = material(label, 'eyes-color.png', 0.08)
            elif p['name'] == 'trim':
                m = material(label, 'trim-color.png', 0.3)
            elif p['name'] == 'horns':
                m = material(label, 'trim-color.png', 0.45)  # the app knows them by this
            else:
                m = material(label, f"{p['name']}-color.jpg", 1.0, f"{p['name']}-hair.png" if i else None, max(0.06, g['h'] * 0.98))
            faces = np.arange(first + g['start'] // 3, first + (g['start'] + g['count']) // 3, dtype=np.int32)
            sub = UsdGeom.Subset.CreateGeomSubset(mesh, label, 'face', Vt.IntArray.FromNumpy(faces), 'materialBind', 'partition')
            UsdShade.MaterialBindingAPI.Apply(sub.GetPrim()).Bind(m)
        first += len(p['tri'])
    stage.GetRootLayer().Save()
    path.unlink(missing_ok=True)
    assert UsdUtils.CreateNewUsdzPackage(str(file), str(path)), 'the USDZ could not be packed'


if __name__ == '__main__':
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    which = sys.argv[2:] or ['head', 'body']
    eye_picture().save(out / 'eyes-color.png')
    trim_picture().save(out / 'trim-color.png')
    if 'head' in which:
        parts = head_parts(out)
        write_json(parts, HEAD_JOINTS, out / 'head.json')
        write_usdz(parts, HEAD_JOINTS, out / 'plum-head.usdz', ['head-color.jpg', 'head-hair.png', 'eyes-color.png', 'trim-color.png'])
    if 'body' in which:
        write_json(body_parts(out), BODY_JOINTS, out / 'body.json')
    if 'heads' in which:
        heads = out / 'heads'
        heads.mkdir(exist_ok=True)
        for name in IRIS:
            eye_picture(256, name).save(heads / f'eyes-{name}.png')
        for ears in (which[which.index('heads') + 1:] or [k for k in S.EARS if k != 'leaf']):
            S.KIND = ears
            rng = np.random.default_rng(7)  # the same hairs as Plum's
            work = out / ears
            work.mkdir(exist_ok=True)
            for name in ('eyes-color.png', 'trim-color.png'):
                (work / name).write_bytes((out / name).read_bytes())
            root, tip = ear_joints(ears)
            at = {'earL': root, 'earTipL': tip, 'earR': (-root[0], *root[1:]), 'earTipR': (-tip[0], *tip[1:])}
            joints = [(n, q, at.get(n, c)) for n, q, c in HEAD_JOINTS]
            parts = head_parts(work, layers=True)
            write_json(parts, joints, work / 'head.json')
            write_usdz(parts, joints, work / f'head-{ears}.usdz', ['head-color.jpg', 'head-hair.png', 'eyes-color.png', 'trim-color.png'])
            for file in [work / f'head-{ears}.usdz', work / 'fur-shade.jpg', *work.glob('*-layers-*.jpg')]:
                (heads / file.name).write_bytes(file.read_bytes())
