"""Plum's shape: where the surface is, how long the fur is and what color it is.

Centimetres, y up, z towards the viewer. The head's origin is the middle of the head
(which is also where a person's eyes sit when they wear it); the body stands on y = 0.
"""
import numpy as np

HEAD_Y = 45.0  # height of the head's origin above the floor on the whole character


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def ellipsoid(p, c, r):
    q = p - np.asarray(c, np.float32)
    r = np.asarray(r, np.float32)
    k0 = np.linalg.norm(q / r, axis=-1)
    k1 = np.linalg.norm(q / (r * r), axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def capsule(p, a, b, ra, rb):
    a, b = np.asarray(a, np.float32), np.asarray(b, np.float32)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)


def join(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def cut(a, b, k):
    return -join(-a, b, k)


def mirror(p):
    q = p.copy()
    q[..., 0] = np.abs(q[..., 0])
    return q


# --- Head -------------------------------------------------------------------------------------

EYE = np.array([6.7, -1.0, 9.3], np.float32)
EYE_R = 5.0
NOSE = np.array([0, -4.3, 15.5], np.float32)
MOUTH_W = 4.6


class Ears:
    """An ear is an ellipsoid with a hollow in front, laid along a line from `base`. Lengths in cm along
    it: `outer` and `inner` (middle, radii), `narrow` (from, to, how much), `tip` (where its tip's own
    color starts and is full)."""

    def __init__(self, base, angle, outer, inner, narrow, tip, droop=0.0):
        self.base = np.array(base, np.float32)
        self.angle = np.radians(angle)  # above the horizon
        self.outer, self.inner, self.narrow, self.tip, self.droop = outer, inner, narrow, tip, droop

    def at(self, along):
        """A point that far along the ear."""
        return self.base + along * np.array([np.cos(self.angle), np.sin(self.angle), 0])


EARS = {
    'leaf': Ears([9.5, 8.5, -1.5], 38, ([10.0, 0, 0], [13.0, 6.8, 2.5]), ([10.3, -0.2, 3.0], [10.4, 5.0, 2.6]), (9, 21, 0.5), (14.5, 20.5), 1.0),
    'round': Ears([8.8, 10.0, -1.5], 48, ([6.0, 0, 0], [7.4, 7.6, 2.6]), ([6.2, 0, 2.9], [5.3, 5.5, 2.5]), (90, 91, 0), (9.5, 12.5)),
    'pointed': Ears([7.6, 9.0, -1.0], 64, ([5.5, 0, 0], [11.5, 6.6, 2.7]), ([5.6, 0, 3.0], [9.2, 4.8, 2.7]), (2, 16, 0.72), (10.5, 14.5)),
    'long': Ears([5.4, 10.5, -2.0], 76, ([11.5, 0, 0], [15.0, 4.7, 2.5]), ([11.8, 0, 2.9], [12.4, 3.4, 2.6]), (16, 26, 0.35), (20, 25)),
    'floppy': Ears([13.2, 7.5, -0.5], -58, ([8.0, 0, 0], [11.5, 5.8, 2.3]), None, (90, 91, 0), (11, 17)),
    'none': None,
}
KIND = 'leaf'  # which ears the head has


def mouth_line(x):
    return -7.6 + 0.06 * x * x


def ear_space(q):
    """Coordinates along the ear: (length, width, thickness)."""
    E = EARS[KIND]
    d = q - E.base
    out = np.maximum(d[..., 0], 0) * E.droop
    y = d[..., 1] + 0.022 * out * out  # the tip droops
    z = d[..., 2] + 0.006 * out * out
    c, s = np.cos(E.angle), np.sin(E.angle)
    along = d[..., 0] * c + y * s
    # Widest at the middle, then narrowing to a soft point.
    narrow = 1 - E.narrow[2] * smoothstep(E.narrow[0], E.narrow[1], along)
    return np.stack([along, (-d[..., 0] * s + y * c) / narrow, z], -1)


def ear(q):
    E = EARS[KIND]
    if E is None:
        return np.full(q.shape[:-1], 1e3, np.float32)
    e = ear_space(q)
    outer = ellipsoid(e, *E.outer)
    return cut(outer, ellipsoid(e, *E.inner), 1.0) if E.inner else outer


def head_closed(p):
    q = mirror(p)
    d = ellipsoid(p, [0, 0.6, 0], [16.2, 15.2, 13.8])
    d = join(d, ellipsoid(q, [7.6, -5.2, 3.6], [8.4, 7.0, 8.4]), 5)
    d = join(d, ellipsoid(p, [0, -6.0, 11.4], [5.4, 3.7, 4.2]), 2.6)
    d = join(d, ellipsoid(p, [0, -9.6, 10.2], [4.0, 2.4, 3.6]), 2.0)
    return join(d, ear(q), 2.2)


def head(p):
    d = head_closed(p)
    gap = 1.15 * (1 - (p[..., 0] / MOUTH_W) ** 2)
    hole = np.maximum(np.abs(p[..., 1] - mouth_line(p[..., 0])) - gap, 7.5 - p[..., 2])
    return cut(d, hole * 0.8, 0.35)


def in_mouth(p):
    gap = 1.15 * (1 - (p[..., 0] / MOUTH_W) ** 2)
    near = (np.abs(p[..., 1] - mouth_line(p[..., 0])) < gap + 0.5) & (p[..., 2] > 6)
    return near & (head_closed(p) < -0.45)


def ear_parts(p):
    """How much each point belongs to an ear (0..1), how far out it is, and whether it is the inside."""
    E = EARS[KIND]
    if E is None:
        return (np.zeros(p.shape[:-1], np.float32),) * 3
    q = mirror(p)
    e = ear_space(q)
    on = smoothstep(1.2, 0.0, ear(q)) * smoothstep(0.5, 4.0, e[..., 0])
    if not E.inner:
        return on, e[..., 0], 0 * on
    (a, b, _), (ra, rb, _) = E.inner
    inside = smoothstep(1.05, 0.72, np.hypot((e[..., 0] - a + 0.7) / (ra + 0.2), (e[..., 1] - b) / rb))
    return on, e[..., 0], inside


def head_fur(p, n):
    """Fur length and the way it lies."""
    q = mirror(p)
    x, y, z = q[..., 0], p[..., 1], p[..., 2]
    on_ear, out, inside = ear_parts(p)
    inside = inside * (n[..., 2] > 0.1) * on_ear
    length = np.full(x.shape, 1.6, np.float32)
    length += 1.9 * smoothstep(9, 15, x) * smoothstep(2, -5, y) * (1 - on_ear)      # cheeks
    length += 0.9 * smoothstep(-7, -13, y) * smoothstep(9, 4, z)                     # under the chin
    length += 4.2 * np.exp(-((x / 3.4) ** 2)) * smoothstep(10.5, 14.5, y) * smoothstep(-9, -2, z)  # crown tuft
    length = length * (1 - on_ear) + on_ear * (0.95 + (1.5 * smoothstep(14, 22, out) if KIND == 'leaf' else 0.3))
    length = length * (1 - inside) + 0.55 * inside
    muzzle = np.linalg.norm((p - np.array([0, -6.5, 14.0])) / np.array([6.5, 5.0, 5.0]), axis=-1)
    length *= 0.28 + 0.72 * smoothstep(0.7, 1.7, muzzle)
    eye = np.linalg.norm(q - EYE, axis=-1)
    length *= 0.12 + 0.88 * smoothstep(EYE_R + 0.1, EYE_R + 3.0, eye)
    length *= smoothstep(1.4, 2.6, np.linalg.norm(p - NOSE, axis=-1)) * 0.85 + 0.15
    length = np.where(in_mouth(p), 0, length)
    lie = p - np.array([0, -3.0, 13.0], np.float32)
    lie = lie / np.maximum(np.linalg.norm(lie, axis=-1, keepdims=True), 1e-3)
    lie = lie + np.array([0, -0.45, -0.1])
    tuft = np.exp(-((x / 4.5) ** 2)) * smoothstep(9.5, 13, y)
    lie = lie * (1 - tuft)[..., None] + tuft[..., None] * np.stack([p[..., 0] * 0.1, 0.4 + 0 * x, 0.9 + 0 * x], -1)
    angle = EARS[KIND].angle if EARS[KIND] else 0.0
    away = np.stack([np.sign(p[..., 0]) * np.cos(angle), np.full(x.shape, np.sin(angle) - 0.4), 0 * x], -1)
    lie = lie * (1 - on_ear)[..., None] + on_ear[..., None] * away
    return length, lie


def srgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


FUR = srgb('9679da')
DEEP = srgb('6149b2')
LIGHT = srgb('c0aeec')
CREAM = srgb('fff6e6')
PEACH = srgb('ffb59c')
WINE = srgb('3d0d1c')


def mix(a, b, t):
    return a * (1 - t[..., None]) + b * t[..., None]


# What can be colored on a head, painted over the fur in this order. The app does the same with a picture
# of each (`Look` in PlumHead.swift).
LAYERS = ['light', 'crown', 'scales', 'spots', 'muzzle', 'blaze', 'ear', 'tips', 'inner', 'cheeks', 'patches', 'stripes', 'bolt', 'mane', 'dark']
PLUM = dict(fur=FUR, light=LIGHT, crown=DEEP, muzzle=CREAM, blaze=CREAM, tips=DEEP, inner=PEACH, dark=WINE)
BOLT = np.array([[0.9, 3.6], [-2.1, -0.5], [-0.3, -0.5], [-1.1, -3.6], [2.1, 0.7], [0.3, 0.7]], np.float32) + [0, 7.4]


def inside_shape(x, y, corners, soft):
    """1 inside a polygon, fading to 0 outside it."""
    far, odd = np.full(x.shape, 1e9, np.float32), np.zeros(x.shape, bool)
    for (ax, ay), (bx, by) in zip(corners, np.roll(corners, -1, 0)):
        t = np.clip(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1)
        far = np.minimum(far, np.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)))
        odd ^= ((ay > y) != (by > y)) & (x < (bx - ax) * (y - ay) / (by - ay + 1e-9) + ax)
    return smoothstep(soft, -soft, np.where(odd, -far, far))


def head_layers(p, n):
    """How much of each layer (0..1) every point has."""
    q = mirror(p)
    x, y, z = q[..., 0], p[..., 1], p[..., 2]
    on_ear, out, inside = ear_parts(p)
    skin = 1 - on_ear
    w = {}
    w['light'] = 0.55 * smoothstep(-4, 6, z) * smoothstep(10, 2, y)
    w['crown'] = 0.75 * smoothstep(8, 15, y) * np.exp(-((x / 5.5) ** 2)) * skin
    # A mask over muzzle, chin and lower cheeks; the blaze rises from it to a soft point between the eyes.
    front = smoothstep(1, 5, z)
    w['muzzle'] = smoothstep(1.12, 0.88, np.sqrt((x / 9.6) ** 2 + ((y + 8.6) / 5.6) ** 2)) * front
    blaze = np.sqrt((x / 2.3) ** 2 + ((y + 1.0) / 6.4) ** 2)
    brow = np.linalg.norm(np.stack([(x - 5.6) / 1.6, (y - 7.4) / 1.0], -1), axis=-1)
    w['blaze'] = np.maximum(smoothstep(1.15, 0.75, blaze) * front, 0.9 * smoothstep(1.2, 0.8, brow) * (z > 4))
    w['ear'] = on_ear
    w['tips'] = on_ear * smoothstep(*EARS[KIND].tip, out) if EARS[KIND] else 0 * x
    w['inner'] = inside * smoothstep(-0.1, 0.35, n[..., 2]) * on_ear
    w['cheeks'] = smoothstep(1.12, 0.9, np.hypot(x - 11.4, y + 7.0) / 2.6) * smoothstep(0, 3, z) * skin
    w['patches'] = smoothstep(1.1, 0.92, np.hypot((x - 7.4 + 0.12 * (y + 2)) / 6.3, (y + 1.9) / 7.0)) * front * skin
    bands = np.sin(1.75 * (y - 0.035 * x * x)) * smoothstep(5.5, 8, y) * smoothstep(9.5, 5.5, x)
    sides = np.sin(1.5 * (y + 0.35 * x)) * smoothstep(11.5, 13.5, x)
    w['stripes'] = smoothstep(0.1, 0.45, np.maximum(bands, sides)) * skin
    seeds = np.random.default_rng(3).normal(size=(90, 3))
    seeds /= np.linalg.norm(seeds, axis=1, keepdims=True)
    way = np.stack([p[..., 0], y, z], -1) / np.maximum(np.linalg.norm(p, axis=-1, keepdims=True), 1e-3)
    near = np.arccos(np.clip(way @ seeds.T, -1, 1)) / (0.085 + 0.06 * np.random.default_rng(4).random(90))
    w['spots'] = smoothstep(1.1, 0.85, near.min(-1)) * skin
    # Overlapping rows, like a fish's or a lizard's: darker toward each scale's lower edge.
    row = y / 1.5
    along = np.arctan2(p[..., 0], z) * 9 + 0.5 * (np.floor(row) % 2)
    low = 1 - (row - np.floor(row)) + 1.4 * (along - np.floor(along) - 0.5) ** 2
    w['scales'] = 0.7 * smoothstep(0.7, 1.05, low) * skin
    w['bolt'] = inside_shape(p[..., 0], y, BOLT, 0.25) * (z > 4)
    w['mane'] = smoothstep(13.0, 15.0, np.hypot(x, y + 0.5) + 0.35 * np.maximum(4 - z, 0)) * skin
    w['dark'] = in_mouth(p) * 1.0
    return np.stack([w[k] for k in LAYERS], -1).astype(np.float32)


def dress(w, look):
    """The layers in the colors of a look; a layer without a color isn't there."""
    c = np.broadcast_to(look['fur'], (*w.shape[:-1], 3)).astype(np.float32)
    for i, name in enumerate(LAYERS):
        if name in look:
            c = mix(c, look[name], w[..., i])
    return c


# --- Body -------------------------------------------------------------------------------------

TAIL = [((0, 11, -7), 3.6), ((5, 11, -15), 5.0), ((12, 17, -19), 7.2), ((17, 28, -18), 7.4), ((18, 39, -14), 3.4)]
SHOULDER, HAND = np.array([8.0, 27.5, 0]), np.array([17.0, 17.5, 2.5])
HIP, ANKLE = np.array([5.2, 11, 0]), np.array([6.0, 4.2, 0.5])


def tail(p):
    d = np.full(p.shape[:-1], 1e3, np.float32)
    for (a, ra), (b, rb) in zip(TAIL, TAIL[1:]):
        d = join(d, capsule(p, a, b, ra, rb), 2.5)
    return d


def body(p):
    q = mirror(p)
    d = ellipsoid(p, [0, 21, -0.5], [10.0, 13.5, 8.8])
    d = join(d, ellipsoid(p, [0, 15.5, 1.8], [11.0, 9.6, 9.6]), 4)
    leg = join(capsule(q, HIP, ANKLE, 5.2, 4.2), ellipsoid(q, [6.3, 3.0, 3.4], [4.4, 3.0, 6.2]), 1.5)
    d = join(d, leg, 1.6)
    arm = join(capsule(q, SHOULDER, HAND, 3.6, 3.2), ellipsoid(q, HAND + [0.8, -1.2, 0.4], [3.7, 4.0, 3.6]), 1.2)
    d = join(d, arm, 1.4)
    return join(d, tail(p), 1.5)


def body_fur(p, n):
    q = mirror(p)
    y = p[..., 1]
    on_tail = smoothstep(1.5, 0.2, tail(p)) * smoothstep(-8, -12, p[..., 2])
    length = np.full(y.shape, 1.5, np.float32)
    length += 1.0 * smoothstep(24, 31, y) * smoothstep(8, 4, q[..., 0])   # ruff at the neck
    length = length * (1 - on_tail) + on_tail * (2.6 + 1.6 * smoothstep(18, 38, y))
    paw = np.minimum(np.linalg.norm(q - HAND - [0.8, -1.2, 0.4], axis=-1), np.linalg.norm(q - [6.3, 2.5, 4.5], axis=-1))
    length *= 0.4 + 0.6 * smoothstep(4.0, 8.0, paw)
    length *= 0.15 + 0.85 * smoothstep(0.2, 2.0, y)
    lie = np.stack([p[..., 0] * 0.03, np.full(y.shape, -1.0), 0 * y], -1)
    lie = lie * (1 - on_tail)[..., None] + on_tail[..., None] * np.array([0.3, 0.9, -0.1])
    return length, lie


def body_color(p, n):
    q = mirror(p)
    x, y, z = q[..., 0], p[..., 1], p[..., 2]
    on_tail = smoothstep(1.5, 0.2, tail(p)) * smoothstep(-8, -12, z)
    c = np.broadcast_to(FUR, p.shape).copy()
    belly = np.sqrt((x / 7.2) ** 2 + ((y - 18) / 11.5) ** 2)
    c = mix(c, CREAM, smoothstep(1.08, 0.88, belly) * smoothstep(1, 4, z) * (1 - on_tail))
    c = mix(c, DEEP, smoothstep(5.8, 4.2, np.linalg.norm(q - HAND - [0.8, -1.2, 0.4], axis=-1)))
    c = mix(c, DEEP, smoothstep(5.0, 3.0, y) * (1 - on_tail))
    return mix(c, CREAM, on_tail * smoothstep(33, 37.5, y + 1.2 * np.sin(p[..., 0] * 1.7)))


def gradient(f, p, h=0.05):
    g = np.stack([f(p + d) - f(p - d) for d in np.eye(3, dtype=np.float32) * h], -1)
    return g / np.maximum(np.linalg.norm(g, axis=-1, keepdims=True), 1e-9)
