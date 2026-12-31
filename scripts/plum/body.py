"""Builds Plum's body for the app: a padded, person-shaped body worn over the whole person (PlumBody.swift).

    pip install bpy numpy scipy pillow scikit-image fast_simplification xatlas usd-core
    python body.py <out folder>

Blender (from its Python package, no window) sculpts it from metaballs, gives it a skeleton and works out
which bones move each point. The fur is made as the head's is, in build.py, with the very same picture of
hairs (the app's plum-hair.png). Copy <out folder>/plum-body.usdz to modules/ar-camera/ios/assets.

Metres, y up, x to the character's left, z out of its chest. All bones hang from one root, so the app
sets each one on its own: every limb stretches along its own y axis to reach the person's next joint.
"""
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

import build as B
import shape as S

B.SHELLS = 5  # it often fills the whole picture

# --- Where the joints are at rest ---------------------------------------------------------------------
J = dict(hips=(0, 0.95, 0), chest=(0, 1.22, 0), neck=(0, 1.48, 0))
for side, x in (('L', 1), ('R', -1)):
    shoulder, arm = np.array([0.175 * x, 1.42, 0]), np.array([0.72 * x, -0.69, 0])
    arm /= np.linalg.norm(arm)
    J.update({
        'shoulder' + side: shoulder, 'elbow' + side: shoulder + arm * 0.28, 'wrist' + side: shoulder + arm * 0.53,
        'palm' + side: shoulder + arm * 0.63,
        'hip' + side: (0.10 * x, 0.92, 0), 'knee' + side: (0.12 * x, 0.5, 0.01), 'ankle' + side: (0.13 * x, 0.09, -0.01),
        'toe' + side: (0.145 * x, 0.04, 0.15),
    })
J = {k: np.array(v, float) for k, v in J.items()}
TAIL = [np.array(p) for p in ((0, 0.93, -0.13), (0.08, 0.86, -0.27), (0.22, 0.9, -0.36), (0.33, 1.08, -0.38), (0.35, 1.27, -0.33))]

# Name, start, end, parent (in Blender, for the weights only).
BONES = [('hips', J['hips'] - [0, 0.06, 0], J['chest'], None), ('chest', J['chest'], J['neck'], 'hips')]
for s in 'LR':
    BONES += [
        ('upperArm' + s, J['shoulder' + s], J['elbow' + s], 'chest'),
        ('foreArm' + s, J['elbow' + s], J['wrist' + s], 'upperArm' + s),
        ('hand' + s, J['wrist' + s], J['wrist' + s] + (J['palm' + s] - J['wrist' + s]) * 1.6, 'foreArm' + s),
        ('thigh' + s, J['hip' + s], J['knee' + s], 'hips'),
        ('shin' + s, J['knee' + s], J['ankle' + s], 'thigh' + s),
        ('foot' + s, J['ankle' + s], J['toe' + s], 'shin' + s),
    ]
BONES += [(f'tail{i}', TAIL[i], TAIL[i + 1], f'tail{i - 1}' if i else 'hips') for i in range(4)]


def along(way):
    """A bone's axes: y along it, z as near the front as can be (up, for a foot)."""
    y = way / np.linalg.norm(way)
    z = np.array([0, 0, 1.0]) if abs(y[2]) < 0.8 else np.array([0, 1.0, 0])
    z -= y * (z @ y)
    z /= np.linalg.norm(z)
    return np.stack([np.cross(y, z), y, z], 1)


def joints():
    """For the app: hips, chest and tail not turned; the chest turns about the shoulders' middle."""
    out = [('root', None, (0, 0, 0))]
    for name, start, end, _ in BONES:
        if name == 'hips':
            out.append((name, 'root', J['hips'] * 100))
        elif name == 'chest':
            out.append((name, 'root', (J['shoulderL'] + J['shoulderR']) * 50))
        elif name.startswith('tail'):
            out.append((name, 'root', start * 100))
        else:
            out.append((name, 'root', start * 100, along(end - start)))
    return out


def sculpt():
    """Points, triangles and each point's share of every bone."""
    import bpy
    blender = lambda p: (p[0], -p[2], p[1])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    link = bpy.context.collection.objects.link
    meta = bpy.data.metaballs.new('clay')
    meta.resolution, meta.threshold = 0.022, 0.08
    clay = bpy.data.objects.new('clay', meta)
    link(clay)

    def lump(at, radii):
        e = meta.elements.new(type='ELLIPSOID')
        e.co = blender(at)
        most = max(radii)
        e.radius = most / 0.80  # a ball's surface at this threshold is at 0.8 of its radius
        e.size_x, e.size_y, e.size_z = radii[0] / most, radii[2] / most, radii[1] / most
        e.stiffness = 2

    def limb(a, b, ra, rb, n):
        for t in np.linspace(0, 1, n):
            lump(a + (b - a) * t, [ra + (rb - ra) * t] * 3)

    lump((0, 1.30, -0.005), (0.185, 0.17, 0.135))
    lump((0, 1.10, 0.015), (0.18, 0.17, 0.15))
    lump((0, 0.97, 0), (0.185, 0.13, 0.145))
    lump((0, 1.45, -0.005), (0.10, 0.09, 0.09))
    for s, x in (('L', 1), ('R', -1)):
        limb(J['shoulder' + s], J['elbow' + s], 0.080, 0.070, 9)
        limb(J['elbow' + s], J['wrist' + s], 0.070, 0.060, 9)
        way = J['palm' + s] - J['wrist' + s]
        way /= np.linalg.norm(way)
        wrist, front = J['wrist' + s], np.array([0, 0, 1.0])
        # A round paw: what is seen of it on the phone is mostly its tip and its edge. Three soft toes, the middle
        # one longest, and a thumb.
        lump(wrist + way * 0.080, (0.060, 0.060, 0.060))
        for a, long in ((-0.038, 0.142), (0, 0.150), (0.038, 0.142)):
            limb(wrist + way * 0.09 + front * a * 0.8, wrist + way * long + front * a, 0.042, 0.038, 4)
        limb(wrist + way * 0.05 + front * 0.035, wrist + way * 0.095 + front * 0.078, 0.032, 0.029, 3)
        limb(J['hip' + s] + [0.01 * x, -0.02, 0], J['knee' + s], 0.112, 0.082, 12)
        limb(J['knee' + s], J['ankle' + s], 0.082, 0.062, 12)
        lump(J['ankle' + s] + [0, -0.03, 0.02], (0.062, 0.055, 0.08))
        lump(J['toe' + s] + [0, 0.01, -0.02], (0.066, 0.052, 0.085))
    for a, b, ra, rb in zip(TAIL, TAIL[1:], (0.05, 0.075, 0.10, 0.10), (0.075, 0.10, 0.10, 0.05)):
        limb(a, b, ra, rb, 4)

    mesh = bpy.data.meshes.new_from_object(clay.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    body = bpy.data.objects.new('body', mesh)
    link(body)
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    for kind, settings in (('REMESH', dict(mode='VOXEL', voxel_size=0.011)), ('SMOOTH', dict(factor=0.5, iterations=12)), ('DECIMATE', dict(ratio=0.35))):
        modifier = body.modifiers.new(kind, kind)
        for key, value in settings.items():
            setattr(modifier, key, value)
        bpy.ops.object.modifier_apply(modifier=modifier.name)

    armature = bpy.data.armatures.new('bones')
    rig = bpy.data.objects.new('rig', armature)
    link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name, start, end, parent in BONES:
        e = armature.edit_bones.new(name)
        e.head, e.tail = blender(start), blender(end)
        if parent:
            e.parent = armature.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')

    mesh = body.data
    mesh.calc_loop_triangles()
    v = np.array([p.co for p in mesh.vertices])
    v = np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1).astype(np.float32)
    t = np.array([t.vertices for t in mesh.loop_triangles])
    names = [b[0] for b in BONES]
    weights = np.zeros((len(v), len(names)))
    group = {g.index: names.index(g.name) for g in body.vertex_groups}
    for p in mesh.vertices:
        for g in p.groups:
            weights[p.index, group[g.group]] = g.weight
    assert (weights.sum(1) > 1e-3).all(), 'Blender left points that no bone moves'
    return v, t, dict(zip(names, (weights / weights.sum(1, keepdims=True)).T))


def normals(v, t):
    face = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    n = np.zeros_like(v)
    for i in range(3):
        np.add.at(n, t[:, i], face)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def coat(v, n):
    """Each point's colour and length of fur (metres)."""
    tail = np.min([S.capsule(v, a, b, 0, 0) for a, b in zip(TAIL, TAIL[1:])], 0)
    tail = S.smoothstep(0.13, 0.10, tail) * S.smoothstep(-0.14, -0.2, v[:, 2])
    tip = np.linalg.norm(v - TAIL[-1], axis=1)
    paw = np.full(len(v), -9.0)  # metres beyond the wrist
    for s in 'LR':
        wrist, way = J['wrist' + s], J['wrist' + s] - J['elbow' + s]
        near = np.linalg.norm(v - wrist, axis=1) < 0.26
        paw = np.where(near, (v - wrist) @ (way / np.linalg.norm(way)), paw)
    foot = v[:, 1] - J['ankleL'][1]

    c = np.broadcast_to(S.FUR, v.shape).copy()
    c = S.mix(c, S.LIGHT, 0.25 * S.smoothstep(0, 0.12, v[:, 2]))
    belly = np.hypot(v[:, 0] / 0.125, (v[:, 1] - 1.13) / 0.24)
    c = S.mix(c, S.CREAM, S.smoothstep(1.1, 0.88, belly) * S.smoothstep(0.2, 0.55, n[:, 2]))
    c = S.mix(c, S.DEEP, S.smoothstep(-0.03, 0.03, paw))
    c = S.mix(c, S.DEEP, S.smoothstep(0.05, -0.01, foot) * (1 - tail))
    c = S.mix(c, S.CREAM, tail * S.smoothstep(0.17, 0.10, tip))

    length = 0.026 + 0.010 * S.smoothstep(1.41, 1.47, v[:, 1]) * (abs(v[:, 0]) < 0.14) + 0.03 * tail
    length = length * (1 - 0.72 * S.smoothstep(-0.02, 0.05, paw)) * (1 - 0.5 * S.smoothstep(0.06, 0, foot) * (1 - tail))
    return c.astype(np.float32), length.astype(np.float32)


if __name__ == '__main__':
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    v, t, weights = sculpt()
    if (np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]) * (v[t[:, 0]] - v.mean(0))).sum() < 0:
        t = t[:, ::-1]
    n = normals(v, t)
    tint, length = coat(v, n)
    tree = cKDTree(v * 100)

    def color(p, _):
        far, i = tree.query(p, k=3)
        w = 1 / np.maximum(far, 1e-4)
        return np.einsum('nk,nkc->nc', w / w.sum(1, keepdims=True), tint[i])

    lie = np.tile(np.float32([0, -1, 0]), (len(v), 1))
    B.JOINT_NAMES['body'] = [j[0] for j in joints()]
    part = B.furry('body', [(v * 100, n.astype(np.float32), t.astype(np.uint32), length * 100, lie, weights)], color, out)
    B.write_usdz([part], joints(), out / 'plum-body.usdz', ['body-color.jpg', 'body-hair.png'])
