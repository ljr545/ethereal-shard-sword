"""
Headless Blender Master Orchestrator for the 100-Shard Ethereal Shard Sword (Suixing).

Usage:
  blender --background --python pipeline/assemble.py -- --all
  blender --background --python pipeline/assemble.py -- --build --audit --export
  blender --background --python pipeline/assemble.py -- --render --samples 48 --res 1024
  blender --background --python pipeline/assemble.py -- --colab-hq --samples 256 --res 2048
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from pathlib import Path
from typing import Any

import bpy
from mathutils import Euler, Vector

# Ensure repo root is importable when invoked via `blender --background --python`
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.audit_mesh import run_mesh_audit
from pipeline.builders import three_to_blender
from pipeline.builders.blade_part import build_blade_assembly
from pipeline.builders.guards_part import build_guards_assembly
from pipeline.builders.hilt_part import build_hilt_assembly
from pipeline.builders.inclusions_part import build_internal_inclusions
from pipeline.builders.materials import build_materials
from pipeline.builders.shards_part import build_shards_assembly

PARTS_PATH = ROOT / "pipeline" / "parts.json"
BLUEPRINT_PATH = ROOT / "assets" / "sword_blueprint.json"
HDRI_CANDIDATES = [
    ROOT / "public" / "hdri" / "snowy_hillside_2k.hdr",
    ROOT / "assets" / "pbr" / "hdri" / "snowy_hillside_2k.hdr",
]
HDRI_PATH = next((p for p in HDRI_CANDIDATES if p.exists()), HDRI_CANDIDATES[0])
OUT_DIR = ROOT / "pipeline" / "output"
BLEND_PATH = OUT_DIR / "sword_master.blend"
AUDIT_PATH = OUT_DIR / "audit_report.json"
EXPORT_STATS_PATH = OUT_DIR / "export_stats.json"
RENDERS_DIR = OUT_DIR / "renders"
WEB_GLB_PATH = ROOT / "public" / "models" / "sword_parts.glb"
WEB_META_PATH = ROOT / "public" / "models" / "sword_parts_meta.json"


def log(msg: str) -> None:
    print(f"[assemble] {msg}", flush=True)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    p = argparse.ArgumentParser()
    p.add_argument("--all", action="store_true", help="Build, audit, render plates, and export GLB")
    p.add_argument("--build", action="store_true", help="Build modular parts & save sword_master.blend")
    p.add_argument("--audit", action="store_true", help="Run 3D mesh & BVH collision audit")
    p.add_argument("--render", action="store_true", help="Render 5 blind-review orthographic/hero plates")
    p.add_argument("--export", action="store_true", help="Decimate if needed and export GLB + meta")
    p.add_argument("--draco", action="store_true", help="Enable Draco compression on GLB export (requires DRACOLoader in Three.js)")
    p.add_argument("--colab-hq", action="store_true", help="High-res Cycles GPU photoreal quartz renders")
    p.add_argument("--photoreal", action="store_true", help="Use Cycles RGB-dispersion + Volume Absorption + HDRI + inclusions")
    p.add_argument("--samples", type=int, default=48, help="Cycles samples for inspection plates")
    p.add_argument("--res", type=int, default=1024, help="Base render height in pixels")
    args = p.parse_args(argv)

    if not any((args.all, args.build, args.audit, args.render, args.export, args.colab_hq)):
        args.all = True
    if args.all:
        args.build = args.audit = args.render = args.export = True
    if args.colab_hq:
        args.photoreal = True
    return args


def configure_cycles(scene: bpy.types.Scene, samples: int, res_x: int, res_y: int, photoreal: bool = False) -> None:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.012 if photoreal else 0.02
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 24 if photoreal else 10
    scene.cycles.transmission_bounces = 20 if photoreal else 8
    scene.cycles.glossy_bounces = 12 if photoreal else 4
    scene.cycles.transparent_max_bounces = 16 if photoreal else 8
    scene.cycles.volume_bounces = 4 if photoreal else 0
    scene.cycles.diffuse_bounces = 4 if photoreal else 2
    if photoreal:
        scene.cycles.caustics_reflective = True
        scene.cycles.caustics_refractive = True
        scene.cycles.sample_clamp_direct = 18.0
        scene.cycles.sample_clamp_indirect = 12.0
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast" if photoreal else "None"
    except Exception:
        pass

    # Try GPU backends (OPTIX -> CUDA -> HIP) and gracefully fall back to CPU
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for backend in ("OPTIX", "CUDA"):
            try:
                prefs.compute_device_type = backend
                prefs.get_devices()
                active = []
                for dev in prefs.devices:
                    if dev.type == backend:
                        dev.use = True
                        active.append(dev.name)
                    else:
                        dev.use = False
                if active:
                    scene.cycles.device = "GPU"
                    log(f"Cycles GPU active via {backend}: {', '.join(active)}")
                    return
            except Exception:
                continue
    except Exception:
        pass
    scene.cycles.device = "CPU"
    log("Cycles running on CPU")


def setup_studio_lighting(scene: bpy.types.Scene, photoreal: bool = False) -> None:
    """High-contrast jewelry photography studio: real 2K HDRI + narrow specular strips + negative-fill baffles."""
    world = bpy.data.worlds.new("AuditStudioWorld")
    scene.world = world
    world.use_nodes = True
    wnodes = world.node_tree.nodes
    wlinks = world.node_tree.links
    wnodes.clear()
    out = wnodes.new("ShaderNodeOutputWorld")
    out.location = (620, 0)

    if photoreal and HDRI_PATH.exists():
        # Reflection/refraction rays see the full 2K alpine HDRI; camera rays see deep luxury obsidian backdrop!
        tex_coord = wnodes.new("ShaderNodeTexCoord")
        tex_coord.location = (-560, 120)
        mapping = wnodes.new("ShaderNodeMapping")
        mapping.location = (-360, 120)
        mapping.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(38.0))
        wlinks.new(tex_coord.outputs["Generated"], mapping.inputs["Vector"])

        env_tex = wnodes.new("ShaderNodeTexEnvironment")
        env_tex.location = (-120, 140)
        env_tex.image = bpy.data.images.load(str(HDRI_PATH), check_existing=True)
        wlinks.new(mapping.outputs["Vector"], env_tex.inputs["Vector"])

        bg_hdri = wnodes.new("ShaderNodeBackground")
        bg_hdri.location = (160, 140)
        bg_hdri.inputs["Strength"].default_value = 1.55
        wlinks.new(env_tex.outputs["Color"], bg_hdri.inputs["Color"])

        bg_cam = wnodes.new("ShaderNodeBackground")
        bg_cam.location = (160, -80)
        bg_cam.inputs["Color"].default_value = (0.009, 0.013, 0.022, 1.0)
        bg_cam.inputs["Strength"].default_value = 0.85

        lp = wnodes.new("ShaderNodeLightPath")
        lp.location = (160, 320)

        mix_bg = wnodes.new("ShaderNodeMixShader")
        mix_bg.location = (400, 60)
        wlinks.new(lp.outputs["Is Camera Ray"], mix_bg.inputs["Fac"])
        wlinks.new(bg_hdri.outputs["Background"], mix_bg.inputs[1])
        wlinks.new(bg_cam.outputs["Background"], mix_bg.inputs[2])
        wlinks.new(mix_bg.outputs["Shader"], out.inputs["Surface"])
        log(f"Loaded real 2K HDRI environment: {HDRI_PATH.name}")
    else:
        bg = wnodes.new("ShaderNodeBackground")
        bg.inputs["Color"].default_value = (0.015, 0.022, 0.038, 1.0)
        bg.inputs["Strength"].default_value = 0.6
        wlinks.new(bg.outputs["Background"], out.inputs["Surface"])

    def add_area(name: str, pos_three: tuple[float, float, float], target_three: tuple[float, float, float],
                 energy: float, color: tuple[float, float, float], sx: float, sy: float) -> None:
        ldata = bpy.data.lights.new(name=name, type="AREA")
        ldata.energy = energy
        ldata.color = color
        ldata.shape = "RECTANGLE"
        ldata.size = sx
        ldata.size_y = sy
        lobj = bpy.data.objects.new(name, ldata)
        scene.collection.objects.link(lobj)
        pos = three_to_blender(*pos_three)
        tgt = three_to_blender(*target_three)
        lobj.location = pos
        lobj.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()

    if photoreal:
        # Jewelry-studio razor-narrow high-energy rim strips + physical matte-black negative-fill flags
        add_area("JewelryKeyStrip", (3.8, 1.6, 3.4), (0.0, 0.1, 0.0), 750.0, (1.0, 0.99, 0.98), 0.35, 6.2)
        add_area("JewelryRimLeft", (-4.0, 1.2, -2.4), (0.0, 0.0, 0.0), 580.0, (0.82, 0.94, 1.0), 0.30, 6.0)
        add_area("TopSpecEdge", (0.1, 5.4, 1.4), (0.0, 0.4, 0.0), 340.0, (1.0, 1.0, 1.0), 3.6, 0.35)
        add_area("WarmKicker", (2.8, -2.5, -3.4), (0.0, -1.0, 0.0), 220.0, (1.0, 0.91, 0.76), 0.45, 2.8)

        # Two matte-black negative-fill cards (invisible to camera, visible to refraction/glossy rays)
        black_mat = bpy.data.materials.new("NegativeFillBlack")
        black_mat.use_nodes = True
        b_bsdf = black_mat.node_tree.nodes.get("Principled BSDF")
        if b_bsdf:
            b_bsdf.inputs["Base Color"].default_value = (0.002, 0.002, 0.003, 1.0)
            b_bsdf.inputs["Roughness"].default_value = 1.0
        for side_idx, sx_pos in enumerate((-1.9, 2.3)):
            bpy.ops.mesh.primitive_plane_add(size=1.0, location=three_to_blender(sx_pos, 0.0, 2.1))
            card = bpy.context.active_object
            card.name = f"NegativeFillCard_{side_idx}"
            card.scale = (1.6, 5.4, 1.0)
            card.rotation_euler = (three_to_blender(0.0, 0.0, 0.0) - card.location).to_track_quat("-Z", "Y").to_euler()
            card.data.materials.append(black_mat)
            card.visible_camera = False
            card.visible_shadow = False

        # Restrained high-threshold compositor glare (only true HDR crystal fire sparkles)
        try:
            scene.use_nodes = True
            cnodes = scene.node_tree.nodes
            clinks = scene.node_tree.links
            rl = cnodes.get("Render Layers")
            comp = cnodes.get("Composite")
            if rl and comp:
                glare = cnodes.new("CompositorNodeGlare")
                glare.glare_type = "FOG_GLOW"
                glare.quality = "HIGH"
                glare.threshold = 2.2
                glare.mix = -0.35
                glare.size = 7
                clinks.new(rl.outputs["Image"], glare.inputs["Image"])
                clinks.new(glare.outputs["Image"], comp.inputs["Image"])
        except Exception:
            pass
    else:
        add_area("KeyStrip", (3.6, 1.8, 3.8), (0.0, 0.0, 0.0), 420.0, (0.94, 0.98, 1.0), 1.2, 6.5)
        add_area("RimCyan", (-3.8, 1.2, -2.8), (0.0, 0.0, 0.0), 340.0, (0.45, 0.85, 1.0), 1.0, 6.2)
        add_area("FillTop", (0.2, 5.2, 1.8), (0.0, 0.2, 0.0), 180.0, (0.88, 0.95, 1.0), 4.0, 1.2)
        add_area("WarmRim", (2.6, -2.8, -3.2), (0.0, -1.0, 0.0), 150.0, (1.0, 0.92, 0.78), 1.4, 3.2)


def _set_tree_visibility(root_name: str, visible: bool) -> None:
    obj = bpy.data.objects.get(root_name)
    if not obj:
        return
    obj.hide_viewport = not visible
    obj.hide_render = not visible
    for ch in obj.children_recursive:
        ch.hide_viewport = not visible
        ch.hide_render = not visible


def _apply_explode(spec: dict[str, Any], factor: float, groups: set[str] | None = None) -> None:
    for part in spec["parts"]:
        if groups is not None and part["group"] not in groups:
            continue
        obj = bpy.data.objects.get(part["id"])
        if not obj:
            continue
        base = part["transform"]["position"]
        ev = part["explode_vector"]
        tx = base[0] + ev[0] * factor
        ty = base[1] + ev[1] * factor
        tz = base[2] + ev[2] * factor
        obj.location = three_to_blender(tx, ty, tz)


def render_inspection_plates(
    scene: bpy.types.Scene,
    spec: dict[str, Any],
    samples: int,
    base_res: int,
    hq: bool = False,
    photoreal: bool = False,
) -> list[str]:
    RENDERS_DIR.mkdir(parents=True, exist_ok=True)
    cam_data = bpy.data.cameras.new("AuditCam")
    cam_obj = bpy.data.objects.new("AuditCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    def point_cam(pos_three: tuple[float, float, float], tgt_three: tuple[float, float, float],
                  ortho: bool, ortho_scale: float = 5.0, lens: float = 65.0) -> None:
        pos = three_to_blender(*pos_three)
        tgt = three_to_blender(*tgt_three)
        cam_obj.location = pos
        cam_obj.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()
        if ortho:
            cam_data.type = "ORTHO"
            cam_data.ortho_scale = ortho_scale
        else:
            cam_data.type = "PERSP"
            cam_data.lens = lens

    outputs: list[str] = []

    plates = [
        {
            "file": "01_front_assembled.png",
            "res": (int(base_res * 0.65), base_res),
            "pos": (0.18, 0.0, 6.0),
            "tgt": (0.18, 0.0, 0.0),
            "ortho": True,
            "ortho_scale": 4.85,
            "show_assembled": True,
            "show_shards": False,
            "explode": 0.0,
        },
        {
            "file": "02_side_assembled.png",
            "res": (int(base_res * 0.55), base_res),
            "pos": (6.0, 0.0, 0.0),
            "tgt": (0.0, 0.0, 0.0),
            "ortho": True,
            "ortho_scale": 4.85,
            "show_assembled": True,
            "show_shards": False,
            "explode": 0.0,
        },
        {
            "file": "03_front_100shards_exploded.png",
            "res": (int(base_res * 0.85), base_res),
            "pos": (0.15, 0.0, 6.5),
            "tgt": (0.15, 0.0, 0.0),
            "ortho": True,
            "ortho_scale": 5.4,
            "show_assembled": False,
            "show_shards": True,
            "explode": 0.42,
        },
        {
            "file": "04_hero_45.png",
            "res": (int(base_res * 0.78), base_res),
            "pos": (4.8, 0.25, 6.8),
            "tgt": (0.14, 0.0, 0.0),
            "ortho": False,
            "lens": 54.0,
            "show_assembled": True,
            "show_shards": False,
            "explode": 0.0,
        },
        {
            "file": "05_closeup_guard_hilt.png",
            "res": (base_res, base_res),
            "pos": (0.28, -1.18, 5.0),
            "tgt": (0.28, -1.18, 0.0),
            "ortho": True,
            "ortho_scale": 2.05,
            "show_assembled": True,
            "show_shards": False,
            "explode": 0.0,
        },
    ]

    if hq:
        plates.extend(
            [
                {
                    "file": "06_colab_4k_hero_100shards_burst.png",
                    "res": (base_res, int(base_res * 1.25)),
                    "pos": (4.8, 0.22, 7.2),
                    "tgt": (0.14, 0.0, 0.0),
                    "ortho": False,
                    "lens": 50.0,
                    "show_assembled": False,
                    "show_shards": True,
                    "explode": 0.28,
                },
                {
                    "file": "07_colab_macro_crystal_detail.png",
                    "res": (base_res, base_res),
                    "pos": (1.15, 0.72, 1.45),
                    "tgt": (0.0, 0.62, 0.0),
                    "ortho": False,
                    "lens": 85.0,
                    "show_assembled": True,
                    "show_shards": False,
                    "explode": 0.0,
                },
            ]
        )

    for pl in plates:
        _set_tree_visibility("Blade_Assembled", pl["show_assembled"])
        _set_tree_visibility("Shards_Group", pl["show_shards"])
        _set_tree_visibility("Hilt_Group", True)
        _set_tree_visibility("Guard_Group", True)
        _apply_explode(spec, pl["explode"])

        rx, ry = pl["res"]
        configure_cycles(scene, samples, rx, ry, photoreal=photoreal)
        point_cam(
            pl["pos"],
            pl["tgt"],
            pl["ortho"],
            pl.get("ortho_scale", 5.0),
            pl.get("lens", 65.0),
        )
        out_file = str(RENDERS_DIR / pl["file"])
        scene.render.filepath = out_file
        log(f"Rendering {pl['file']} ({rx}x{ry} @ {samples}spp)...")
        bpy.ops.render.render(write_still=True)
        outputs.append(out_file)

    # Restore exact rest pose & default visibility
    _apply_explode(spec, 0.0)
    _set_tree_visibility("Blade_Assembled", True)
    _set_tree_visibility("Shards_Group", True)
    return outputs


def export_web_glb_with_decimation(spec: dict[str, Any], root: bpy.types.Object, use_draco: bool = False) -> dict[str, Any]:
    """Enforce per-part web triangle budgets via Decimate when needed and export Draco GLB."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    decimation_log: list[dict[str, Any]] = []
    tris_before_total = 0
    tris_after_total = 0

    for part in spec["parts"]:
        obj = bpy.data.objects.get(part["id"])
        if obj is None or obj.type != "MESH":
            continue
        budget = int(part["web_tri_budget"])
        obj.data.calc_loop_triangles()
        tris_before = len(obj.data.loop_triangles)
        tris_before_total += tris_before

        if tris_before > budget and budget >= 12:
            ratio = max(0.15, min(0.98, budget / float(tris_before)))
            mod = obj.modifiers.new(name="WebDecimate", type="DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.modifier_apply(modifier=mod.name)
            obj.data.calc_loop_triangles()
            tris_after = len(obj.data.loop_triangles)
            decimation_log.append(
                {
                    "id": part["id"],
                    "before": tris_before,
                    "after": tris_after,
                    "budget": budget,
                    "ratio": round(ratio, 3),
                }
            )
        else:
            tris_after = tris_before
        tris_after_total += tris_after

    # Ensure every hierarchy object is visible & selected for clean export
    bpy.ops.object.select_all(action="DESELECT")

    def select_tree(o: bpy.types.Object) -> None:
        o.hide_viewport = False
        o.hide_render = False
        o.select_set(True)
        for ch in o.children:
            select_tree(ch)

    select_tree(root)
    WEB_GLB_PATH.parent.mkdir(parents=True, exist_ok=True)

    draco_used = False
    if use_draco:
        try:
            bpy.ops.export_scene.gltf(
                filepath=str(WEB_GLB_PATH),
                export_format="GLB",
                use_selection=True,
                export_yup=True,
                export_apply=True,
                export_draco_mesh_compression_enable=True,
                export_draco_mesh_compression_level=6,
                export_materials="EXPORT",
            )
            draco_used = True
        except Exception as exc:
            log(f"Draco unavailable ({exc}), falling back to standard GLB...")

    if not draco_used:
        bpy.ops.export_scene.gltf(
            filepath=str(WEB_GLB_PATH),
            export_format="GLB",
            use_selection=True,
            export_yup=True,
            export_apply=True,
            export_draco_mesh_compression_enable=False,
            export_materials="EXPORT",
        )

    size_kb = round(WEB_GLB_PATH.stat().st_size / 1024.0, 2)

    # Export lightweight Three.js runtime parts metadata (explode vectors + groups + budgets)
    meta = {
        "schema_version": spec["schema_version"],
        "project": spec["project"],
        "glb_path": "/models/sword_parts.glb",
        "part_count": len(spec["parts"]),
        "blade_shard_count": sum(1 for p in spec["parts"] if p["group"] == "shards_assembly"),
        "triangles_before": tris_before_total,
        "triangles_after": tris_after_total,
        "glb_size_kb": size_kb,
        "parts": {
            p["id"]: {
                "group": p["group"],
                "role": p["role"],
                "material": p["material"],
                "explode_vector": p["explode_vector"],
                "web_tri_budget": p["web_tri_budget"],
            }
            for p in spec["parts"]
        },
    }
    WEB_META_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(WEB_META_PATH, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)

    stats = {
        "glb_path": str(WEB_GLB_PATH),
        "glb_size_kb": size_kb,
        "draco_compressed": draco_used,
        "triangles_before": tris_before_total,
        "triangles_after": tris_after_total,
        "decimated_parts_count": len(decimation_log),
        "decimated_parts": decimation_log[:20],
    }
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(EXPORT_STATS_PATH, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)
    log(
        f"Exported {WEB_GLB_PATH.name}: {size_kb} KB, tris {tris_before_total} -> {tris_after_total} "
        f"(draco={draco_used}, decimated={len(decimation_log)} parts)"
    )
    return stats


def build_scene_from_parts(spec: dict[str, Any], bp: dict[str, Any], photoreal: bool = False) -> bpy.types.Object:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    setup_studio_lighting(scene, photoreal=photoreal)

    materials = build_materials(spec, photoreal=photoreal)
    root = bpy.data.objects.new("SuixingSword_100Shards_Root", None)
    scene.collection.objects.link(root)

    # Modular subagent builders
    build_blade_assembly(spec, bp, materials, root, scene)
    build_hilt_assembly(spec, materials, root, scene)
    build_guards_assembly(spec, materials, root, scene)
    build_shards_assembly(spec, bp, materials, root, scene)

    if photoreal and "mat_internal_cleavage" in materials:
        build_internal_inclusions(spec, bp, materials["mat_internal_cleavage"], scene)

    return root


def main() -> None:
    args = parse_args()
    with open(PARTS_PATH, "r", encoding="utf-8") as f:
        spec = json.load(f)
    with open(BLUEPRINT_PATH, "r", encoding="utf-8") as f:
        bp = json.load(f)

    root = None
    if args.build or args.photoreal or not BLEND_PATH.exists():
        log(f"Building {len(spec['parts'])} parts from {PARTS_PATH.name} (photoreal={args.photoreal})...")
        root = build_scene_from_parts(spec, bp, photoreal=args.photoreal)
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH))
        log(f"Saved master blend: {BLEND_PATH}")
    else:
        bpy.ops.wm.open_mainfile(filepath=str(BLEND_PATH))
        root = bpy.data.objects.get("SuixingSword_100Shards_Root")

    if args.audit:
        report = run_mesh_audit(spec, AUDIT_PATH)
        log(f"Mesh Audit PASSED={report['passed']} -> {AUDIT_PATH}")
        log(json.dumps(report["summary"], ensure_ascii=False))
        if not report["passed"]:
            sys.exit(2)

    if args.render or args.colab_hq:
        render_inspection_plates(
            bpy.context.scene,
            spec,
            samples=args.samples,
            base_res=args.res,
            hq=args.colab_hq,
            photoreal=args.photoreal,
        )

    if args.export:
        if root is None:
            raise RuntimeError("Missing SuixingSword_100Shards_Root for export")
        # Only export clean glTF Principled scene when not in Cycles-only photoreal shader mode
        if args.photoreal:
            log("Rebuilding glTF-clean Principled materials for web GLB export...")
            root = build_scene_from_parts(spec, bp, photoreal=False)
        export_web_glb_with_decimation(spec, root, use_draco=args.draco)

    log("PIPELINE COMPLETE!")


if __name__ == "__main__":
    main()
