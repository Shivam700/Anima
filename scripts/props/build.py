"""Builds the 3D props that are held in the hand, in Blender without a window.

    pip install bpy
    python build.py <out folder> [name ...]        # writes prop-<name>.usdz and a picture of each

Copy the .usdz files to modules/ar-camera/ios/assets. Everything is modelled here: no downloads.

Each one is in metres, life size, and stands the way HandGrip.swift holds it: the origin is where the
hand grips it, z is up (out of the thumb's side of the fist), -y is toward the camera, and the rest of a
mug is toward -x. USD turns that into y up and z toward the camera.
"""
import math
import sys
from pathlib import Path

import bpy  # first: it brings bmesh and mathutils
import bmesh
from mathutils import Matrix, Vector

OUT = Path(sys.argv[1]).resolve()
WANTED = sys.argv[2:]


def material(name, color, rough=0.4, metal=0.0, coat=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = 0.08
    return m


def add(name, verts, faces, mat, smooth=40):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(smooth))
    o.select_set(False)
    return o


def lathe(name, profile, mat, at=(0, 0, 0), n=64, smooth=40):
    """profile: (radius, height) points, turned round z."""
    verts = [(at[0] + r * math.cos(a), at[1] + r * math.sin(a), at[2] + z)
             for r, z in profile for a in (2 * math.pi * i / n for i in range(n))]
    faces = [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i)
             for k in range(len(profile) - 1) for i in range(n)]
    return add(name, verts, faces, mat, smooth)


def tube(name, path, size, mat, n=20, closed=False, normal=(0, 1, 0)):
    """An oval bar along a path. size: half its width across the path's plane, half its thickness in it."""
    p = [Vector(q) for q in path]
    up = Vector(normal)
    verts, faces, rings = [], [], len(p)
    for i, q in enumerate(p):
        a = p[(i - 1) % rings] if closed or i else q
        b = p[(i + 1) % rings] if closed or i < rings - 1 else q
        side = up.cross((b - a).normalized())
        w, t = size(i / (rings - 1)) if callable(size) else size
        verts += [q + up * w * math.cos(2 * math.pi * k / n) + side * t * math.sin(2 * math.pi * k / n) for k in range(n)]
    for i in range(rings if closed else rings - 1):
        j = (i + 1) % rings
        faces += [(i * n + k, i * n + (k + 1) % n, j * n + (k + 1) % n, j * n + k) for k in range(n)]
    if not closed:
        faces += [tuple(range(n)), tuple(range((rings - 1) * n, rings * n))]
    return add(name, verts, faces, mat, 60)


def arc(cx, cz, rx, rz, start, end, n=32, power=1.0):
    """Points on an oval in the x-z plane; power below 1 squares it off."""
    out = []
    for i in range(n + 1):
        a = math.radians(start + (end - start) * i / n)
        c, s = math.cos(a), math.sin(a)
        out.append((cx + rx * math.copysign(abs(c) ** power, c), 0, cz + rz * math.copysign(abs(s) ** power, s)))
    return out


def mug():
    glaze = material('glaze', (0.86, 0.84, 0.79), 0.22, coat=0.6)
    inside = material('inside', (0.80, 0.77, 0.70), 0.3, coat=0.4)
    coffee = material('coffee', (0.055, 0.022, 0.008), 0.12, coat=0.5)
    clay = material('clay', (0.42, 0.24, 0.13), 0.8)
    r, h = 0.041, 0.095
    x = -(r + 0.021)  # the handle's bar runs through the fist, at the origin
    z = -h / 2
    outer = [(0, 0.003), (0.030, 0.003), (0.031, 0.0), (0.0345, 0.0), (0.0385, 0.004), (0.0405, 0.011), (r, 0.02), (r, 0.088),
             (0.0407, 0.0925), (0.0397, 0.0948), (0.0385, 0.0952), (0.0375, 0.0942), (0.0369, 0.091)]
    lathe('foot', [(p[0], p[1]) for p in outer[:6]], clay, (x, 0, z), 72)
    lathe('body', outer[5:], glaze, (x, 0, z), 72)
    lathe('inside', [(0.0369, 0.091), (0.0367, 0.070), (0.0366, 0.03)], inside, (x, 0, z), 72)
    lathe('coffee', [(0.0367, 0.0735), (0.036, 0.0728), (0, 0.0728)], coffee, (x, 0, z), 72)
    tube('handle', arc(-0.022, 0.001, 0.0235, 0.030, 112, -112, 40, 0.8),
         lambda t: (0.0068 + 0.0015 * abs(2 * t - 1) ** 3, 0.0042 + 0.002 * abs(2 * t - 1) ** 6), glaze)


def blade(name, spine, edge, thick, mat, bevel=0.45, smooth=12):
    """A blade up z. spine, edge: x at each height, [(z, spine x, edge x), ...]; it thins from the bevel to the edge."""
    rows = [(z, a, b) for (z, a), (_, b) in zip(spine, edge)]
    verts, faces = [], []
    for i, (z, a, b) in enumerate(rows):
        t = thick(i / (len(rows) - 1)) / 2
        m = a + (b - a) * bevel
        verts += [(a, -t, z), (m, -t, z), (b, 0, z), (m, t, z), (a, t, z)]
    for i in range(len(rows) - 1):
        faces += [(i * 5 + k, i * 5 + (k + 1) % 5, i * 5 + 5 + (k + 1) % 5, i * 5 + 5 + k) for k in range(5)]
    faces += [tuple(range(5)), tuple(range(len(rows) * 5 - 5, len(rows) * 5))]
    return add(name, verts, faces, mat, smooth)


STEEL = ((0.78, 0.79, 0.82), 0.22, 1.0)


def knife():
    # A chef's knife, 30 cm: the fist round the handle, the edge away from the palm.
    steel, bright = material('steel', *STEEL), material('rivet', (0.75, 0.72, 0.62), 0.25, 1.0)
    wood = material('wood', (0.11, 0.045, 0.022), 0.42, coat=0.25)
    top, n = 0.255, 28
    zs = [0.062 + (top - 0.062) * i / n for i in range(n + 1)]
    spine = [(z, 0.011 - 0.018 * max(0, (z - 0.17) / 0.085) ** 2.2) for z in zs]
    edge = [(z, -0.034 + 0.0275 * ((z - 0.062) / (top - 0.062)) ** 3.2) for z in zs]
    blade('blade', spine, edge, lambda t: 0.0026 - 0.0016 * t, steel, smooth=2)
    lathe('bolster', [(0, 0.0), (0.0105, 0.0), (0.0112, 0.004), (0.0098, 0.015), (0.0, 0.015)], steel, (0, 0, 0.049), 32)
    path = [(0.0015 * math.sin((z + 0.06) * 26), 0, z) for z in (-0.062 + 0.114 * i / 30 for i in range(31))]
    def grip(t):
        end = min(1, math.sqrt(max(0, 1 - max(0, 1 - t / 0.09) ** 2)))
        return (0.0085 * end + 0.0002, (0.0135 + 0.0022 * math.cos(t * 7.5)) * end + 0.0002)
    tube('handle', path, grip, wood, 28)
    for z in (-0.036, -0.004, 0.030):
        lathe('rivet', [(0, -0.0092), (0.0032, -0.0092), (0.0032, 0.0092), (0, 0.0092)], bright, (0, 0, 0), 20)
        bpy.context.view_layer.objects.active.data.transform(Matrix.Translation((0, 0, z)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))


def scissors():
    # Orange handles, 19 cm, a little open: the fingers in the loops, the blades along them.
    steel, orange = material('steel', *STEEL), material('orange', (0.85, 0.16, 0.02), 0.32, coat=0.4)
    screw = material('screw', (0.5, 0.5, 0.52), 0.3, 1.0)
    pivot = (0, 0, 0.055)
    for s in (-1, 1):
        n = 20
        zs = [0.045 + 0.095 * i / n for i in range(n + 1)]
        inner = [(z, s * -0.002) for z in zs]
        outer = [(z, s * (0.0095 - 0.0085 * ((z - 0.045) / 0.095) ** 1.8)) for z in zs]
        parts = [blade('blade', outer, inner, lambda t: 0.0024 - 0.0008 * t, steel, 0.8, 2)]
        side = -s
        loop = arc(side * 0.024, -0.004, 0.0185, 0.0275 if s > 0 else 0.0235, 0, 360, 44)[:-1]
        parts.append(tube('loop', loop, (0.0052, 0.0044), orange, 18, closed=True))
        neck = [(side * (0.0135 * (1 - t) ** 1.5 + 0.0), 0, 0.017 + 0.036 * t) for t in (i / 12 for i in range(13))]
        parts.append(tube('neck', neck, lambda t: (0.0052 - 0.0022 * t, 0.0066 - 0.0006 * t), orange, 18))
        turn = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(s * 7), 4, 'Y') @ Matrix.Translation([-v for v in pivot])
        for o in parts:
            o.data.transform(Matrix.Translation((0, s * 0.0013, 0)) @ turn)
    lathe('screw', [(0, -0.0042), (0.0036, -0.0042), (0.0042, -0.0034), (0.0042, 0.0034), (0.0036, 0.0042), (0, 0.0042)], screw, (0, 0, 0), 28)
    bpy.context.view_layer.objects.active.data.transform(Matrix.Translation(pivot) @ Matrix.Rotation(math.pi / 2, 4, 'X'))


def sword():
    # A knight's sword, 78 cm.
    steel, gold = material('steel', *STEEL), material('gold', (0.86, 0.56, 0.16), 0.26, 1.0)
    leather, gem = material('leather', (0.10, 0.018, 0.014), 0.6), material('gem', (0.55, 0.01, 0.03), 0.08, coat=1.0)
    rows = [0.062 + 0.61 * i / 40 for i in range(41)]
    verts, faces = [], []
    for z in rows:
        t = (z - 0.062) / 0.61
        w = 0.0235 * (1 - 0.32 * t) * (1 if t < 0.88 else math.sqrt(max(0, 1 - ((t - 0.88) / 0.12) ** 2)) * 0.98 + 0.02)
        d, f = 0.0034 * min(1, w / 0.012), max(0.0, 1 - max(0, t - 0.6) * 12)
        ring = [(-w, 0), (-w * 0.42, -d), (-w * 0.22, -d + 0.0018 * f), (w * 0.22, -d + 0.0018 * f), (w * 0.42, -d), (w, 0),
                (w * 0.42, d), (w * 0.22, d - 0.0018 * f), (-w * 0.22, d - 0.0018 * f), (-w * 0.42, d)]
        verts += [(x, y, z) for x, y in ring]
    for i in range(len(rows) - 1):
        faces += [(i * 10 + k, i * 10 + (k + 1) % 10, i * 10 + 10 + (k + 1) % 10, i * 10 + 10 + k) for k in range(10)]
    faces += [tuple(range(10)), tuple(range(len(verts) - 10, len(verts)))]
    add('blade', verts, faces, steel, 3)
    guard = [(-0.088 + 0.176 * i / 40, 0, 0.055 + 0.016 * (abs(i / 20 - 1) ** 2.2)) for i in range(41)]
    tube('guard', guard, lambda t: (0.0075 + 0.004 * (1 - abs(2 * t - 1)) , 0.0062 + 0.003 * abs(2 * t - 1) ** 4), gold, 24)
    grip = []
    for i in range(121):
        t = i / 120
        grip.append((0.0128 + 0.0014 * math.sin(math.pi * t) + 0.0009 * abs(math.sin(t * math.pi * 14)), -0.052 + 0.102 * t))
    lathe('grip', grip, leather, n=40)
    lathe('collar', [(0.0128, -0.056), (0.0155, -0.055), (0.0155, -0.050), (0.0128, -0.049)], gold, n=40)
    lathe('pommel', [(0.0, -0.092), (0.010, -0.091), (0.0185, -0.083), (0.0205, -0.074), (0.0185, -0.065), (0.011, -0.057), (0.0, -0.056)], gold, n=48)
    for y in (-0.011, 0.011):
        lathe('gem', [(0, 0.0055), (0.004, 0.0047), (0.0068, 0.002), (0.0072, 0), (0.0068, -0.002), (0.004, -0.0047), (0, -0.0055)], gem, n=32)
        bpy.context.view_layer.objects.active.data.transform(Matrix.Translation((0, y * 1.75, -0.074)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))


def crown():
    # Stands on the head: the origin is the middle of its bottom edge.
    gold = material('gold', (0.90, 0.60, 0.17), 0.22, 1.0)
    red, blue, pearl = material('red', (0.6, 0.01, 0.03), 0.08, coat=1.0), material('blue', (0.02, 0.06, 0.5), 0.08, coat=1.0), material('pearl', (0.88, 0.85, 0.78), 0.25, coat=0.7)
    r, points, n = 0.082, 8, 192
    def at(a, h, out=0.0):
        k = r + 0.012 * (h / 0.07) + out  # wider at the top
        return (k * math.cos(a), k * math.sin(a), h)
    def height(a):
        p = (a * points / (2 * math.pi)) % 1
        return 0.030 + 0.040 * abs(2 * p - 1) ** 1.5
    verts, faces, rows = [], [], 7
    for out in (0.0, -0.0024):
        for j in range(rows):
            for i in range(n):
                a = 2 * math.pi * i / n
                verts.append(at(a, height(a) * j / (rows - 1), out))
    for s in (0, 1):
        for j in range(rows - 1):
            for i in range(n):
                k, o = (i + 1) % n, s * rows * n
                faces.append((o + j * n + i, o + j * n + k, o + (j + 1) * n + k, o + (j + 1) * n + i))
    top = (rows - 1) * n
    faces += [(top + i, top + (i + 1) % n, rows * n + top + (i + 1) % n, rows * n + top + i) for i in range(n)]
    add('band', verts, faces, gold, 35)
    for h, w in ((0.003, 0.0036), (0.021, 0.0026)):
        ring = [at(2 * math.pi * i / 96, h, 0.0006) for i in range(96)]
        tube('ring', ring, (w, w * 0.8), gold, 14, closed=True, normal=(0, 0, 1))
    def ball(where, size, mat, flat=1.0):
        prof = [(size * math.sin(math.pi * i / 12), size * -math.cos(math.pi * i / 12)) for i in range(13)]
        lathe('stone', prof, mat, n=24)
        a = math.atan2(where[1], where[0])
        bpy.context.view_layer.objects.active.data.transform(Matrix.Translation(where) @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Diagonal((flat, 1, 1, 1)))
    for i in range(points):
        a = 2 * math.pi * i / points
        ball(at(a, 0.0745, -0.001), 0.0058, pearl)
        ball(at(a, 0.012, 0.0008), 0.0066, red if i % 2 else blue, 0.6)
        ball(at(a, 0.040, 0.0004), 0.0042, blue if i % 2 else red, 0.6)
        ball(at(a + math.pi / points, 0.012, 0.0006), 0.0034, pearl, 0.8)


MODELS = {'mug': mug, 'knife': knife, 'scissors': scissors, 'sword': sword, 'crown': crown}


def picture(path):
    """A look at it from where the camera is, tipped a little as the app does."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 48
    scene.cycles.use_denoising = False
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = 700
    scene.view_settings.view_transform = 'Standard'
    world = scene.world or bpy.data.worlds.new('world')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.72, 0.68, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 0.55
    box = [o.matrix_world @ v.co for o in scene.objects if o.type == 'MESH' for v in o.data.vertices]
    low = [min(v[i] for v in box) for i in range(3)]
    high = [max(v[i] for v in box) for i in range(3)]
    middle = [(a + b) / 2 for a, b in zip(low, high)]
    reach = max(b - a for a, b in zip(low, high)) * 1.15
    from mathutils import Euler
    turn = Euler((math.radians(90 - 20), 0, math.radians(20)), 'XYZ')
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = reach
    cam.rotation_euler = turn
    cam.location = Vector(middle) + turn.to_matrix() @ Vector((0, 0, 2))
    cam.data.clip_end = 10
    scene.collection.objects.link(cam)
    scene.camera = cam
    for at, power, size in [((-0.8, -0.9, 1.2), 14, 0.5), ((1.0, -0.4, 0.6), 5, 0.8)]:
        light = bpy.data.objects.new('light', bpy.data.lights.new('light', 'AREA'))
        light.data.energy, light.data.size = power, size
        light.location = at
        light.rotation_euler = (Vector(middle) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(light)
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


OUT.mkdir(parents=True, exist_ok=True)
for name in WANTED or MODELS:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MODELS[name]()
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.wm.usd_export(filepath=str(OUT / f'prop-{name}.usdz'), selected_objects_only=True, export_animation=False,
                          convert_orientation=True, export_global_forward_selection='NEGATIVE_Z', export_global_up_selection='Y',
                          generate_preview_surface=True, export_materials=True, export_normals=True)
    picture(OUT / f'{name}.png')
