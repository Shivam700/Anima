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
EAR_BASE = np.array([9.5, 8.5, -1.5], np.float32)
EAR_ANGLE = np.radians(38)  # above the horizon


def mouth_line(x):
    return -7.6 + 0.06 * x * x


def ear_space(q):
    """Coordinates along the ear: (length, width, thickness)."""
    d = q - EAR_BASE
    out = np.maximum(d[..., 0], 0)
    y = d[..., 1] + 0.022 * out * out  # the tip droops
    z = d[..., 2] + 0.006 * out * out
    c, s = np.cos(EAR_ANGLE), np.sin(EAR_ANGLE)
    along = d[..., 0] * c + y * s
    # Widest at the middle, then narrowing to a soft point: a leaf.
    narrow = 1 - 0.5 * smoothstep(9, 21, along)
    return np.stack([along, (-d[..., 0] * s + y * c) / narrow, z], -1)


def ear(q):
    e = ear_space(q)
    outer = ellipsoid(e, [10.0, 0, 0], [13.0, 6.8, 2.5])
    inner = ellipsoid(e, [10.3, -0.2, 3.0], [10.4, 5.0, 2.6])
    return cut(outer, inner, 1.0)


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
    q = mirror(p)
    e = ear_space(q)
    d = ear(q)
    on = smoothstep(1.2, 0.0, d) * smoothstep(0.5, 4.0, e[..., 0])
    inside = smoothstep(1.05, 0.72, np.hypot((e[..., 0] - 9.6) / 10.6, (e[..., 1] + 0.2) / 5.0))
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
    length = length * (1 - on_ear) + on_ear * (0.95 + 1.5 * smoothstep(14, 22, out))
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
    away = np.stack([np.sign(p[..., 0]) * np.cos(EAR_ANGLE), np.full(x.shape, np.sin(EAR_ANGLE) - 0.4), 0 * x], -1)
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


def head_color(p, n):
    q = mirror(p)
    x, y, z = q[..., 0], p[..., 1], p[..., 2]
    on_ear, out, inside = ear_parts(p)
    inside = inside * smoothstep(-0.1, 0.35, n[..., 2]) * on_ear
    c = mix(FUR, LIGHT, 0.55 * smoothstep(-4, 6, z) * smoothstep(10, 2, y))
    c = mix(c, DEEP, 0.75 * smoothstep(8, 15, y) * np.exp(-((x / 5.5) ** 2)) * (1 - on_ear))
    # Cream mask: muzzle, chin and lower cheeks, rising to a soft point between the eyes.
    m = np.sqrt((x / 9.6) ** 2 + ((y + 8.6) / 5.6) ** 2)
    blaze = np.sqrt((x / 2.3) ** 2 + ((y + 1.0) / 6.4) ** 2)
    cream = np.maximum(smoothstep(1.12, 0.88, m), smoothstep(1.15, 0.75, blaze)) * smoothstep(1, 5, z)
    brow = np.linalg.norm(np.stack([(x - 5.6) / 1.6, (y - 7.4) / 1.0], -1), axis=-1)
    cream = np.maximum(cream, 0.9 * smoothstep(1.2, 0.8, brow) * (z > 4))
    c = mix(c, CREAM, cream)
    c = mix(c, DEEP, on_ear * smoothstep(14.5, 20.5, out))
    c = mix(c, PEACH, inside)
    return np.where(in_mouth(p)[..., None], WINE, c)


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
