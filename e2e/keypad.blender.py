"""Renders the keys of the website.

blender -b -P e2e/keypad.blender.py -- <output folder> <samples> <pad|systems> <font.ttf>

The font is National Park Bold, a static instance of the one of the website.
Prints where each key of the pad is, in % of the picture (see Keypad.vue).
"""
import json
import sys
from math import radians
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1 :]
out = Path(args[0]).resolve()
samples = int(args[1])
pad = args[2] == "pad"
root = Path(__file__).resolve().parent.parent

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def rgb(value):
    c = [int(value[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1]


def material(name, color, rough=0.5, metal=0.0, coat=0.0, bump=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    tree = m.node_tree
    p = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    p.inputs["Base Color"].default_value = rgb(color)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    if bump:  # the fine grain of a PBT cap, or of blasted aluminium
        noise = tree.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 90
        node = tree.nodes.new("ShaderNodeBump")
        node.inputs["Strength"].default_value = bump
        node.inputs["Distance"].default_value = 0.01
        tree.links.new(noise.outputs["Fac"], node.inputs["Height"])
        tree.links.new(node.outputs["Normal"], p.inputs["Normal"])
    return m


def smooth_box(name, bottom, top, height, z, mat, radius, dish=0.0):
    """A block whose top is smaller than its foot, with round edges."""
    (bw, bd), (tw, td) = bottom, top
    signs = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    verts = [(x * bw / 2, y * bd / 2, 0) for x, y in signs]
    verts += [(x * tw / 2, y * td / 2, height) for x, y in signs]
    sides = [(k, (k + 1) % 4, 4 + (k + 1) % 4, 4 + k) for k in range(4)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], [(4, 5, 6, 7), *sides])
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    bevel = obj.modifiers.new("round", "BEVEL")
    bevel.width = radius
    bevel.segments = 10
    if dish:
        cut = obj.modifiers.new("cut", "SUBSURF")
        cut.subdivision_type = "SIMPLE"
        cut.levels = cut.render_levels = 4
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph))
    obj.modifiers.clear()
    obj.data = mesh
    for v in mesh.vertices:
        if dish and v.co.z > height - 0.01:
            v.co.z -= hollow(v.co.x, v.co.y, tw, td)
    mesh.shade_smooth()
    if not dish:
        obj.modifiers.new("flat", "WEIGHTED_NORMAL").keep_sharp = True
    mesh.materials.clear()
    mesh.materials.append(mat)
    obj.location.z = z
    return obj


DISH = 0.05


def hollow(x, y, width, depth):
    """How far the top of a cap is below its edges."""
    u, w = 2 * x / width, 2 * y / depth
    return DISH * max(0, 1 - u * u) * max(0, 1 - w * w)


INK = "#2b1230"
case_mat = material("case", "#4a1d59", 0.36, 0.35, 0.1, 0.12)
well_mat = material("well", "#1c0a22", 0.8)
ink = material("ink", INK, 0.6)
cream_ink = material("cream ink", "#fdeede", 0.6)
font = bpy.data.fonts.load(str(Path(args[3]).resolve()))

if pad:
    smooth_box("case", (6.95, 3.0), (6.75, 2.8), 0.62, 0, case_mat, 0.2)
    smooth_box("well", (6.22, 2.22), (6.22, 2.22), 0.05, 0.6, well_mat, 0.02)

keys = {
    "logo": (-2.25, 0.52, 1.5, "#2a2f36", None),
    "feature": (-0.75, 0.52, 1.5, "#c9a0f5", "Feature"),
    "release": (0.75, 0.52, 1.5, "#7fd6c2", "Release"),
    "hotfix": (2.25, 0.52, 1.5, "#ff6f61", "Hotfix"),
    "finish": (0.0, -0.52, 6.0, "#fdeede", "Finish"),
}
if not pad:
    keys = {
        "macos": (0, 0, 2.25, "#fdeede", "macOS"),
        "windows": (0, 0, 2.25, "#7fd6c2", "Windows"),
        "linux": (0, 0, 2.25, "#c9a0f5", "Linux"),
        "download": (0, 0, 3.5, "#4a1d59", None),
        "cmd": (-1.45, 0, 1.5, "#4a1d59", "Cmd"),
        "ctrl": (0.1, 0, 1.5, "#4a1d59", "Ctrl"),
        "k": (1.4, 0, 1, "#ff6f61", "K"),
    }
rest = 0.72 if pad else 0.02
parts = {}
for name, (x, y, width, color, label) in keys.items():
    cap = smooth_box(
        name,
        (width - 0.06, 0.96),
        (width - 0.34, 0.68),
        0.5,
        rest,
        material(name, color, 0.42, 0.85 if name == "logo" else 0, 0.15, 0.1),
        0.1,
        dish=DISH,
    )
    cap.location.x, cap.location.y = x, y + 0.02
    group = [cap]
    if label:
        curve = bpy.data.curves.new(label, "FONT")
        curve.body = label
        curve.size = {"finish": 0.36}.get(name, 0.3 if pad else 0.42)
        curve.align_x, curve.align_y = "CENTER", "CENTER"
        curve.extrude = 0.006
        curve.font = font
        curve.resolution_u = 24
        flat = bpy.data.objects.new(label, curve)
        scene.collection.objects.link(flat)
        bpy.context.view_layer.update()
        mesh = bpy.data.meshes.new_from_object(flat.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(flat)
        text = bpy.data.objects.new(label, mesh)
        scene.collection.objects.link(text)
        mesh.materials.clear()
        mesh.materials.append(cream_ink if color == "#4a1d59" else ink)
        # The top of a cap is hollow: the letters follow it, or their ends sink
        for v in mesh.vertices:
            v.co.z -= hollow(v.co.x, v.co.y, width - 0.34, 0.68)
        text.location = (x, y + 0.02, rest + 0.5)
        group.append(text)
    elif name == "logo":
        # The F of the app, as an inlay
        mesh = bpy.data.meshes.new("inlay")
        s = 0.31
        mesh.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
        uv = mesh.uv_layers.new()
        for loop, co in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop.uv = co
        plane = bpy.data.objects.new("inlay", mesh)
        scene.collection.objects.link(plane)
        plane.location = (x, y + 0.02, rest + 0.5 + 0.004)
        m = bpy.data.materials.new("inlay")
        m.use_nodes = True
        t = m.node_tree
        p = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
        image = t.nodes.new("ShaderNodeTexImage")
        image.image = bpy.data.images.load(str(root / "src-tauri/icons/icon.png"))
        t.links.new(image.outputs["Color"], p.inputs["Base Color"])
        t.links.new(image.outputs["Alpha"], p.inputs["Alpha"])
        t.links.new(image.outputs["Color"], p.inputs["Emission Color"])
        p.inputs["Emission Strength"].default_value = 0.9
        p.inputs["Roughness"].default_value = 0.35
        mesh.materials.append(m)
        group.append(plane)
    parts[name] = group

# The desk only catches the shadow: the page is the desk.
desk = smooth_box("desk", (60, 60), (60, 60), 0.01, -0.02, material("desk", "#ff9a5c", 0.9), 0.001)
desk.is_shadow_catcher = True
desk.visible_glossy = False


def light(name, location, size, power, color="#ffffff"):
    data = bpy.data.lights.new(name, "AREA")
    data.size = size
    data.energy = power
    data.color = rgb(color)[:3]
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (-Vector(location)).to_track_quat("-Z", "Y").to_euler()


light("key", (-5, 5.5, 7), 4.5, 720, "#fff1df")
light("fill", (6, -4, 6), 6, 260, "#ffd0b0")
light("rim", (3, 8, 3.5), 4, 300, "#ffe2f4")
world = bpy.data.worlds.new("world")
scene.world = world
world.use_nodes = True
background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
background.inputs["Color"].default_value = rgb("#ffd9c0")
background.inputs["Strength"].default_value = 0.45

camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.lens = 108 if pad else 300
camera.location = (0, -16.5, 25.5)
camera.rotation_euler = (Vector((0, -0.12, 0.4)) - camera.location).to_track_quat("-Z", "Y").to_euler()

scene.render.engine = "CYCLES"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    scene.cycles.device = "GPU"
except Exception as error:
    print("CPU render:", error)
scene.cycles.samples = samples
scene.cycles.use_denoising = True
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = (2600, 1200) if pad else (1200, 760)
scene.render.resolution_percentage = 100 if samples > 60 else 50
scene.view_settings.view_transform = "Standard"
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"



def shoot(name):
    scene.render.filepath = str(out / f"{name}.png")
    bpy.ops.render.render(write_still=True)


def move(state, dz):
    for obj in parts[state]:
        obj.location.z += dz


def place(name):
    """The box of a cap in the picture, from its foot to its top."""
    x, y, width, _, _ = keys[name]
    corners = [
        world_to_camera_view(scene, camera, Vector((x + sx * w, y + sy * d, z)))
        for sx in (-1, 1)
        for sy in (-1, 1)
        for w, d, z in [(width / 2 - 0.03, 0.48, rest), (width / 2 - 0.17, 0.34, rest + 0.5)]
    ]
    xs, ys = [c.x * 100 for c in corners], [100 - c.y * 100 for c in corners]
    return [round(v, 2) for v in (min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys))]


if pad:
    bpy.context.view_layer.update()
    print("KEYS", json.dumps({name: place(name) for name in keys}))
    shoot("idle")
    for state in ["feature", "release", "hotfix", "finish"]:
        move(state, -0.24)
        shoot(state)
        move(state, 0.24)
else:
    pictures = {name: [name] for name in ("macos", "windows", "linux", "download")}
    pictures["palette"] = ["cmd", "ctrl", "k"]
    camera.data.lens = 250
    bpy.context.view_layer.update()
    print("KEYS", json.dumps({"download": place("download")}))
    for picture, names in pictures.items():
        for name, group in parts.items():
            for obj in group:
                obj.hide_render = name not in names
        camera.data.lens = {"download": 250, "palette": 200}.get(picture, 300)
        shoot(picture)
    # Pressed: its foot is on the desk already, so it gets shorter
    camera.data.lens = 250
    for name, group in parts.items():
        for obj in group:
            obj.hide_render = name != "download"
    parts["download"][0].scale.z = 0.62
    shoot("download-down")
