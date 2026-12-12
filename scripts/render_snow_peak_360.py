"""
Suixing Sword (碎星剑) — Snow Peak 360° Cinema Animation Pipeline (Blender 5.3 Cycles)
Builds upon `blender_export/suixing_snow_peak.blend`, `public/panoramas/snow_peak_360.hdr`,
and `assets/sword_blueprint.json` (100 exact blade shards + 6 single-side octahedron guards).

Preserves ALL silhouette red-lines verbatim:
  - Uniform-width straight blade (等宽直剑身)
  - Upper tip two outward-convex bevel angles (上尖两段外凸折角)
  - Lower tip curved tapering edge (下尖弧线收锋)
  - Tip-to-tip floating gap with NO thin white squiggly wire (剑柄尖对尖悬空断口、去掉细白扭线)
  - Single-side (+X) 6 disconnected octahedron guard crystals (单侧 6 片不相连八面体护手浮晶)
  - Octahedron hilt (八面体剑柄)

Usage:
  blender -b --python scripts/render_snow_peak_360.py -- --mode proofs --samples 128
  blender -b --python scripts/render_snow_peak_360.py -- --mode full --samples 96
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import sys
import time
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

ROOT = r"e:\幻想"
BASE_BLEND = os.path.join(ROOT, "blender_export", "suixing_snow_peak.blend")
OUT_BLEND = os.path.join(ROOT, "blender_export", "suixing_snow_peak_360.blend")
BLUEPRINT_PATH = os.path.join(ROOT, "assets", "sword_blueprint.json")
PANO_HDRI_PATH = os.path.join(ROOT, "public", "panoramas", "snow_peak_360.hdr")
PROOFS_DIR = os.path.join(ROOT, "renders", "snow_peak_360_proofs")
FRAMES_DIR = os.path.join(ROOT, "renders", "snow_peak_360_frames")
OUT_VIDEO = os.path.join(ROOT, "renders", "sword_snow_360_2k.mp4")

# Exact proportions matching blender_export/suixing_snow_peak.blend (zero silhouette drift)
BLADE_WIDTH_SCALE = 1.24
BLADE_THICKNESS_SCALE = 1.38

FPS = 24
TOTAL_FRAMES = 240  # 10.0s @ 24fps

# Timeline keyframes (frames 1..240)
F_FRACTURE = 42       # 1.75s: blade fractures into 100 shards
F_EXPAND_FULL = 66    # 2.75s: nebula fully expanded
F_PAUSE_START = 144   # 6.00s: 0.33s wind-up pause (Beat 1 start)
F_PULL_START = 152    # 6.33s: rapid radial convergence with motion blur
F_CONVERGE = 162      # 6.75s: exact convergence & flash peak (Beat 2)
F_FLASH_END = 165     # 6.88s: 4-frame high-exposure core ends (frames 162..165)
F_WAVE_END = 188      # 7.83s: 1.0s post-flash cyan-white energy sweep ends (Beat 3)

# Proof frames: assembled (45° hero side-backlight), dispersed (3-tier nebula mid-orbit), flash (impact)
PROOF_FRAMES = [
    ("proof_01_assembled.png", 226),
    ("proof_02_dispersed.png", 108),
    ("proof_03_flash.png", 162),
]


def log(msg: str) -> None:
    print(f"[snow-360] {msg}", flush=True)


def three_to_blender(tx: float, ty: float, tz: float) -> Vector:
    return Vector((tx, -tz, ty))


def clamp01(x: float) -> float:
    return max(0.0, min(1.0, x))


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-9:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def smootherstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-9:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    p = argparse.ArgumentParser()
    p.add_argument("--mode", choices=("proofs", "full", "blend-only"), default="proofs")
    p.add_argument("--samples", type=int, default=128)
    p.add_argument("--res-scale", type=int, default=100, help="Resolution percentage (100 = 2560x1440)")
    p.add_argument("--start-frame", type=int, default=1)
    p.add_argument("--end-frame", type=int, default=TOTAL_FRAMES)
    return p.parse_args(argv)


# ==============================================================================
# 1. CYCLES, AGX, AND BLENDER 5.3 COMPOSITOR (RESTRAINED BLOOM + ANAMORPHIC FLARE)
# ==============================================================================
def configure_cycles_and_agx(scene: bpy.types.Scene, samples: int, res_scale: int) -> None:
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    gpu_ok = False
    for backend in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = backend
            prefs.get_devices()
            activated = []
            for dev in prefs.devices:
                if dev.type == backend:
                    dev.use = True
                    activated.append(dev.name)
                else:
                    dev.use = False
            if activated:
                scene.cycles.device = "GPU"
                gpu_ok = True
                log(f"Cycles GPU enabled via {backend}: {', '.join(activated)}")
                break
        except Exception:
            pass
    if not gpu_ok:
        scene.cycles.device = "CPU"
        log("WARNING: Falling back to CPU")

    scene.render.resolution_x = 2560
    scene.render.resolution_y = 1440
    scene.render.resolution_percentage = res_scale
    scene.render.fps = FPS
    scene.render.fps_base = 1.0
    scene.frame_start = 1
    scene.frame_end = TOTAL_FRAMES
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"

    # Motion blur: crisp trails on orbiting shards & Beat-1 radial pull-in without smearing distant peaks
    scene.render.use_motion_blur = True
    scene.render.motion_blur_shutter = 0.32
    for owner in (scene.render, scene.cycles):
        if hasattr(owner, "motion_blur_position"):
            try:
                owner.motion_blur_position = "CENTER"
                break
            except Exception:
                pass

    # Cycles raytracing quality (calibrated for fast crisp 2K OptiX rendering)
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.018
    scene.cycles.samples = samples
    scene.cycles.max_bounces = 10
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 6
    scene.cycles.transmission_bounces = 10
    scene.cycles.transparent_max_bounces = 8
    scene.cycles.volume_bounces = 0
    scene.cycles.volume_step_rate = 3.0
    scene.cycles.volume_max_steps = 64
    scene.cycles.sample_clamp_direct = 18.0
    scene.cycles.sample_clamp_indirect = 8.0

    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
        scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    except Exception:
        pass

    # AgX cinema color management
    scene.view_settings.view_transform = "AgX"
    for look in ("AgX - Medium High Contrast", "AgX - Punchy", "None"):
        try:
            scene.view_settings.look = look
            break
        except Exception:
            continue
    scene.view_settings.exposure = -0.28
    scene.view_settings.gamma = 1.0


def setup_compositor_v5(scene: bpy.types.Scene) -> dict[str, bpy.types.Node]:
    """
    Blender 5.3 Compositor using scene.compositing_node_group:
    - Restrained Fog Glow (anti-overexposure bloom)
    - Animated 2-streak horizontal Anamorphic Lens Flare (peaks on convergence flash Beat 2)
    """
    scene.use_nodes = True
    ng = bpy.data.node_groups.new("SnowPeakCinemaComp", "CompositorNodeTree")
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = ng

    rl = ng.nodes.new("CompositorNodeRLayers")
    rl.location = (-480, 0)

    # 1. Restrained optical Fog Glow (prevents blowout while giving jewel bloom)
    fog = ng.nodes.new("CompositorNodeGlare")
    fog.name = "RestrainedFogGlow"
    fog.location = (-160, 0)
    fog.inputs["Type"].default_value = "Fog Glow"
    fog.inputs["Quality"].default_value = "High"
    fog.inputs["Threshold"].default_value = 2.6
    fog.inputs["Smoothness"].default_value = 0.25
    fog.inputs["Clamp"].default_value = True
    fog.inputs["Maximum"].default_value = 12.0
    fog.inputs["Strength"].default_value = 0.22
    fog.inputs["Size"].default_value = 0.62
    fog.inputs["Tint"].default_value = (0.86, 0.95, 1.0, 1.0)

    # 2. Horizontal Anamorphic Flare (2 crisp streaks @ 0 deg: subtle normally -> dramatic widescreen streak on Beat 2!)
    anam = ng.nodes.new("CompositorNodeGlare")
    anam.name = "AnamorphicFlare"
    anam.location = (160, 0)
    anam.inputs["Type"].default_value = "Streaks"
    anam.inputs["Quality"].default_value = "High"
    anam.inputs["Threshold"].default_value = 5.0
    anam.inputs["Smoothness"].default_value = 0.15
    anam.inputs["Clamp"].default_value = False
    anam.inputs["Maximum"].default_value = 24.0
    anam.inputs["Strength"].default_value = 0.10
    anam.inputs["Streaks"].default_value = 2
    anam.inputs["Streaks Angle"].default_value = 0.0  # pure horizontal widescreen anamorphic
    anam.inputs["Iterations"].default_value = 5
    anam.inputs["Fade"].default_value = 0.94
    anam.inputs["Color Modulation"].default_value = 0.05  # clean cool ice-white, zero rainbow artifacts
    anam.inputs["Tint"].default_value = (0.58, 0.90, 1.0, 1.0)

    out = ng.nodes.new("NodeGroupOutput")
    out.location = (480, 0)

    ng.links.new(rl.outputs["Image"], fog.inputs["Image"])
    ng.links.new(fog.outputs["Image"], anam.inputs["Image"])
    ng.links.new(anam.outputs["Image"], out.inputs["Image"])

    # Keyframe compositor flare & fog glow across the 3-beat flash
    def kf(node: bpy.types.Node, sock_name: str, frame: int, val: float) -> None:
        s = node.inputs[sock_name]
        s.default_value = val
        s.keyframe_insert(data_path="default_value", frame=frame)

    for f, f_str, f_thr, a_str, a_thr, a_fade in (
        (1, 0.16, 3.0, 0.08, 5.5, 0.88),
        (158, 0.18, 2.8, 0.10, 5.0, 0.90),
        (160, 0.24, 2.4, 0.45, 3.2, 0.94),
        (162, 0.36, 2.0, 1.45, 2.1, 0.968),   # Beat 2 peak: razor-sharp horizontal anamorphic flare + restrained bloom
        (164, 0.30, 2.2, 1.05, 2.5, 0.955),
        (166, 0.22, 2.5, 0.40, 3.6, 0.92),
        (178, 0.18, 2.8, 0.14, 4.8, 0.90),
        (192, 0.16, 3.0, 0.08, 5.5, 0.88),
        (240, 0.16, 3.0, 0.08, 5.5, 0.88),
    ):
        kf(fog, "Strength", f, f_str)
        kf(fog, "Threshold", f, f_thr)
        kf(anam, "Strength", f, a_str)
        kf(anam, "Threshold", f, a_thr)
        kf(anam, "Fade", f, a_fade)

    log("Blender 5.3 Compositor enabled (Restrained Fog Glow + Animated Horizontal Anamorphic Flare)")
    return {"fog": fog, "anam": anam}


# ==============================================================================
# 2. 360° PANORAMIC ENVIRONMENT SPHERE + ALPENGLOW LIGHTING + TERRAIN ENHANCEMENT
# ==============================================================================
def upgrade_world_360_hdri(scene: bpy.types.Scene) -> None:
    """
    Replaces world with true 360° equirectangular `snow_peak_360.hdr` sphere:
    - Zero 2D backdrop plates, zero black bars at any camera azimuth/elevation.
    - Separates IBL environment lighting from graded deep-twilight alpenglow camera sky
      so the crystal sword and snow peaks pop with rich cinema contrast.
    """
    world = scene.world or bpy.data.worlds.new("SnowPeak360World")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    # Align snow_peak_360.hdr golden horizon with our AlpenglowSun azimuth
    mp.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(-18.0))

    env = nt.nodes.new("ShaderNodeTexEnvironment")
    img = bpy.data.images.load(PANO_HDRI_PATH, check_existing=True)
    try:
        img.colorspace_settings.name = "Linear"
    except Exception:
        pass
    env.image = img

    # Blend 360° snow_peak_360.hdr with pure high-altitude twilight sapphire-to-alpenglow sky
    # (avoids muddy peach×blue brownish tint while keeping full 360° panorama continuity & IBL!)
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    sky_ramp = nt.nodes.new("ShaderNodeValToRGB")
    sky_ramp.color_ramp.elements[0].position = 0.0
    sky_ramp.color_ramp.elements[0].color = (0.36, 0.26, 0.24, 1.0)        # soft warm alpenglow horizon mist
    e_h = sky_ramp.color_ramp.elements.new(0.08)
    e_h.color = (0.14, 0.20, 0.38, 1.0)                                    # crisp twilight horizon blue
    e_mid = sky_ramp.color_ramp.elements.new(0.24)
    e_mid.color = (0.032, 0.082, 0.24, 1.0)                                # rich high-altitude alpine cobalt
    sky_ramp.color_ramp.elements[1].position = 0.58
    sky_ramp.color_ramp.elements[1].color = (0.008, 0.022, 0.085, 1.0)     # deep stratospheric indigo zenith

    cam_grade = nt.nodes.new("ShaderNodeMix")
    cam_grade.data_type = "RGBA"
    cam_grade.blend_type = "MIX"
    cam_grade.inputs["Factor"].default_value = 0.72

    bg_env = nt.nodes.new("ShaderNodeBackground")
    bg_env.inputs["Strength"].default_value = 0.65

    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_cam.inputs["Strength"].default_value = 0.88

    lp = nt.nodes.new("ShaderNodeLightPath")
    mix_s = nt.nodes.new("ShaderNodeMixShader")

    nt.links.new(tc.outputs["Generated"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], env.inputs["Vector"])
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], sky_ramp.inputs["Fac"])

    nt.links.new(env.outputs["Color"], cam_grade.inputs[6])
    nt.links.new(sky_ramp.outputs["Color"], cam_grade.inputs[7])

    nt.links.new(env.outputs["Color"], bg_env.inputs["Color"])
    nt.links.new(cam_grade.outputs[2], bg_cam.inputs["Color"])

    nt.links.new(lp.outputs["Is Camera Ray"], mix_s.inputs["Fac"])
    nt.links.new(bg_env.outputs["Background"], mix_s.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_s.inputs[2])
    nt.links.new(mix_s.outputs["Shader"], out.inputs["Surface"])

    log(f"360° World Environment mapped -> {PANO_HDRI_PATH}")


def upgrade_terrain_and_clouds(scene: bpy.types.Scene) -> None:
    """
    Enhances existing 3D snow peaks (`HeroSummitSpire`, `HimalayanRange`) and `VolumetricCloudSea`:
    - Boosts granite/snow contrast so alpenglow golden grazing light carves crisp sunlit ridges vs blue shadows
    - Adds a secondary soft low-altitude valley mist wrap (`LowCloudMist`) for foreground/midground depth
    """
    tmat = bpy.data.materials.get("HimalayanGraniteSnowPBR")
    if tmat and tmat.use_nodes:
        nt = tmat.node_tree
        bsdf = None
        nmap = None
        tc = None
        for n in nt.nodes:
            if n.type == "HUE_SAT":
                n.inputs["Value"].default_value = 0.09  # deep dark Himalayan slate-granite
            elif n.type == "NORMAL_MAP":
                n.inputs["Strength"].default_value = 1.65
                nmap = n
            elif n.type == "BSDF_PRINCIPLED":
                bsdf = n
                if "Specular IOR Level" in n.inputs:
                    n.inputs["Specular IOR Level"].default_value = 0.62
            elif n.type == "TEX_COORD":
                tc = n
        # Add multi-scale procedural glacial crag micro-bump so distant & near peaks read razor-sharp!
        if bsdf is not None and nmap is not None and tc is not None:
            crag_n = nt.nodes.new("ShaderNodeTexNoise")
            crag_n.noise_type = "MULTIFRACTAL"
            crag_n.inputs["Scale"].default_value = 1.45
            crag_n.inputs["Detail"].default_value = 10.0
            crag_n.inputs["Roughness"].default_value = 0.68
            nt.links.new(tc.outputs["Object"], crag_n.inputs["Vector"])

            crag_bump = nt.nodes.new("ShaderNodeBump")
            crag_bump.inputs["Strength"].default_value = 0.42
            crag_bump.inputs["Distance"].default_value = 0.25
            nt.links.new(crag_n.outputs["Fac"], crag_bump.inputs["Height"])
            nt.links.new(nmap.outputs["Normal"], crag_bump.inputs["Normal"])
            nt.links.new(crag_bump.outputs["Normal"], bsdf.inputs["Normal"])

    # Add Subdivision + sharp procedural ridge displacement to HimalayanRange & HeroSummitSpire
    # so 3D mountains read crisp and craggy at 2K instead of low-poly smooth!
    ridge_tex = bpy.data.textures.new("AlpineCragDispTex", type="CLOUDS")
    ridge_tex.noise_type = "HARD_NOISE"
    ridge_tex.noise_scale = 2.6
    ridge_tex.noise_depth = 5

    for tname, sub_lv, disp_str in (("HimalayanRange", 1, 2.2), ("HeroSummitSpire", 1, 0.22)):
        tobj = bpy.data.objects.get(tname)
        if tobj:
            sub = tobj.modifiers.new("AlpineSubdiv", type="SUBSURF")
            sub.levels = sub_lv
            sub.render_levels = sub_lv
            disp = tobj.modifiers.new("AlpineCragDisp", type="DISPLACE")
            disp.texture = ridge_tex
            disp.texture_coords = "OBJECT"
            disp.direction = "Z"
            disp.strength = disp_str
            disp.mid_level = 0.5

    # Enhance VolumetricCloudSea into billowing high-contrast alpine sea of clouds (never a flat beige sheet!)
    cloud_o = bpy.data.objects.get("VolumetricCloudSea")
    if cloud_o:
        cloud_o.location = (0.0, 0.0, -4.9)
        cloud_o.scale = (1.15, 1.15, 1.15)
        cmat = cloud_o.data.materials[0] if cloud_o.data.materials else None
        if cmat and cmat.use_nodes:
            for n in cmat.node_tree.nodes:
                if n.type == "VOLUME_PRINCIPLED":
                    n.inputs["Color"].default_value = (0.76, 0.87, 1.0, 1.0)
                    n.inputs["Anisotropy"].default_value = 0.58
                elif n.type == "TEX_NOISE":
                    n.inputs["Scale"].default_value = 0.11
                    n.inputs["Detail"].default_value = 9.0
                    n.inputs["Roughness"].default_value = 0.62
                    if "Distortion" in n.inputs:
                        n.inputs["Distortion"].default_value = 0.35
                elif n.type == "MAP_RANGE" and abs(n.inputs["To Max"].default_value - 0.095) < 0.08:
                    n.inputs["From Min"].default_value = 0.50
                    n.inputs["From Max"].default_value = 0.74
                    n.inputs["To Max"].default_value = 0.185

    # Thin low-altitude valley mist hugging below the summit crest (Z = -4.5..-2.3, safely below camera!)
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=24.0, depth=2.1, location=(0.0, 0.0, -3.45))
    mist = bpy.context.active_object
    mist.name = "LowCloudMist"
    mmat = bpy.data.materials.new("LowCloudMistVol")
    mmat.use_nodes = True
    nt = mmat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    vol = nt.nodes.new("ShaderNodeVolumePrincipled")
    vol.inputs["Color"].default_value = (0.76, 0.88, 0.98, 1.0)
    vol.inputs["Anisotropy"].default_value = 0.68

    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 0.24
    noise.inputs["Detail"].default_value = 5.0
    noise.inputs["Roughness"].default_value = 0.55
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])

    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Object"], sep.inputs["Vector"])
    # Vertical soft fade (thickest near Z=-3.4, vanishing smoothly above Z=-1.8)
    z_fade = nt.nodes.new("ShaderNodeMapRange")
    z_fade.clamp = True
    z_fade.inputs["From Min"].default_value = 1.15
    z_fade.inputs["From Max"].default_value = -0.85
    z_fade.inputs["To Min"].default_value = 0.0
    z_fade.inputs["To Max"].default_value = 1.0
    nt.links.new(sep.outputs["Z"], z_fade.inputs["Value"])

    # Radial soft fade: keep immediate sword core clean, fade out at outer edge
    xy = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(sep.outputs["X"], xy.inputs["X"])
    nt.links.new(sep.outputs["Y"], xy.inputs["Y"])
    rlen = nt.nodes.new("ShaderNodeVectorMath")
    rlen.operation = "LENGTH"
    nt.links.new(xy.outputs["Vector"], rlen.inputs[0])

    r_in = nt.nodes.new("ShaderNodeMapRange")
    r_in.clamp = True
    r_in.inputs["From Min"].default_value = 1.2
    r_in.inputs["From Max"].default_value = 4.2
    nt.links.new(rlen.outputs["Value"], r_in.inputs["Value"])

    r_out = nt.nodes.new("ShaderNodeMapRange")
    r_out.clamp = True
    r_out.inputs["From Min"].default_value = 10.5
    r_out.inputs["From Max"].default_value = 17.8
    r_out.inputs["To Min"].default_value = 1.0
    r_out.inputs["To Max"].default_value = 0.0
    nt.links.new(rlen.outputs["Value"], r_out.inputs["Value"])

    n_map = nt.nodes.new("ShaderNodeMapRange")
    n_map.clamp = True
    n_map.inputs["From Min"].default_value = 0.44
    n_map.inputs["From Max"].default_value = 0.78
    n_map.inputs["To Max"].default_value = 0.038
    nt.links.new(noise.outputs["Fac"], n_map.inputs["Value"])

    m1 = nt.nodes.new("ShaderNodeMath")
    m1.operation = "MULTIPLY"
    nt.links.new(n_map.outputs["Result"], m1.inputs[0])
    nt.links.new(z_fade.outputs["Result"], m1.inputs[1])

    m2 = nt.nodes.new("ShaderNodeMath")
    m2.operation = "MULTIPLY"
    nt.links.new(m1.outputs["Value"], m2.inputs[0])
    nt.links.new(r_in.outputs["Result"], m2.inputs[1])

    m3 = nt.nodes.new("ShaderNodeMath")
    m3.operation = "MULTIPLY"
    nt.links.new(m2.outputs["Value"], m3.inputs[0])
    nt.links.new(r_out.outputs["Result"], m3.inputs[1])

    nt.links.new(m3.outputs["Value"], vol.inputs["Density"])
    nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])
    mist.data.materials.append(mmat)


def upgrade_cinema_lights(scene: bpy.types.Scene) -> dict[str, bpy.types.Object]:
    """
    Warm/Cool cinema lighting fusion:
    - AlpenglowSun: dramatic low-grazing warm gold sun (~11.5° elevation) casting '日照金山' across peaks
      and creating 45° side-backlight rim on the crystal sword at the final hero angle!
    - GoldenAlpenglowRim: warm golden side-back specular strip reflecting alpine gold along beveled facets.
    - CoolAlpineSpecStrip: opposite crisp ice-blue specular strip for warm/cool facet contrast.
    - SacredRelicGlow: low-intensity cyan-blue point light at sword bottom lighting snow ridge & cloud sea,
      surging briefly during Beat 2/3 flash before subsiding.
    - FlashEnvPulse: wide-radius cyan-white flash light that briefly illuminates surrounding snow peaks & clouds.
    """
    # Remove old lights cleanly so we have exact calibrated cinema lighting
    for obj in list(bpy.data.objects):
        if obj.type == "LIGHT":
            bpy.data.objects.remove(obj, do_unlink=True)

    # 1. Alpenglow Sun at exact 116° raking side-back angle relative to final 45° hero camera (+X,-Y):
    #    Sun shines FROM (+0.291, +0.931, +0.221) -> half of every snow ridge blazes golden '日照金山'
    #    while opposite faces fall into deep cobalt shadow, and sword crystal bevels catch golden rim fire!
    sun_d = bpy.data.lights.new("AlpenglowSun", type="SUN")
    sun_d.energy = 10.5
    sun_d.color = (1.0, 0.58, 0.24)  # rich dramatic golden alpine sunset
    sun_d.angle = math.radians(1.0)
    sun_o = bpy.data.objects.new("AlpenglowSun", sun_d)
    scene.collection.objects.link(sun_o)
    sun_dir = Vector((-0.291, -0.931, -0.221)).normalized()
    sun_o.rotation_euler = sun_dir.to_track_quat("-Z", "Y").to_euler()

    # 2. Warm Golden Side-Back Rim Strip (catches razor golden alpenglow fire on crystal bevels & guards)
    gold_d = bpy.data.lights.new("GoldenAlpenglowRim", type="AREA")
    gold_d.energy = 620.0
    gold_d.color = (1.0, 0.66, 0.28)
    gold_d.shape = "RECTANGLE"
    gold_d.size = 1.2
    gold_d.size_y = 7.2
    gold_o = bpy.data.objects.new("GoldenAlpenglowRim", gold_d)
    scene.collection.objects.link(gold_o)
    gold_o.location = Vector((2.6, 5.8, 1.8))
    gold_o.rotation_euler = (Vector((0.0, 0.0, 0.2)) - gold_o.location).to_track_quat("-Z", "Y").to_euler()
    gold_o.visible_camera = False

    # 3. Cool Glacial Sky Specular Strip (clean cold-blue counter-reflection on opposite crystal facets)
    cool_d = bpy.data.lights.new("CoolAlpineSpecStrip", type="AREA")
    cool_d.energy = 180.0
    cool_d.color = (0.46, 0.82, 1.0)
    cool_d.shape = "RECTANGLE"
    cool_d.size = 1.6
    cool_d.size_y = 6.4
    cool_o = bpy.data.objects.new("CoolAlpineSpecStrip", cool_d)
    scene.collection.objects.link(cool_o)
    cool_o.location = Vector((-5.2, -3.4, 2.2))
    cool_o.rotation_euler = (Vector((0.0, 0.0, 0.1)) - cool_o.location).to_track_quat("-Z", "Y").to_euler()
    cool_o.visible_camera = False

    # 4. Low-intensity Cyan-Blue Point Light near sword bottom illuminating snow ridge & cloud sea below
    relic_d = bpy.data.lights.new("SacredRelicGlow", type="POINT")
    relic_d.energy = 115.0
    relic_d.color = (0.18, 0.78, 1.0)
    relic_d.shadow_soft_size = 0.42
    relic_o = bpy.data.objects.new("SacredRelicGlow", relic_d)
    scene.collection.objects.link(relic_o)
    relic_o.location = Vector((0.08, -0.35, -1.85))

    # 5. Flash Environment Pulse Light (off normally; surges during Beat 2/3 to light snow peaks & clouds!)
    flash_d = bpy.data.lights.new("FlashEnvPulse", type="POINT")
    flash_d.energy = 0.0
    flash_d.color = (0.58, 0.92, 1.0)
    flash_d.shadow_soft_size = 1.4
    flash_o = bpy.data.objects.new("FlashEnvPulse", flash_d)
    scene.collection.objects.link(flash_o)
    flash_o.location = Vector((0.0, 0.0, 0.55))

    # Animate RelicGlow + FlashEnvPulse across Beat 2 & Beat 3 (illuminates snow peaks & clouds without clipping!)
    for f, relic_e, flash_e, flash_z in (
        (1, 115.0, 0.0, 0.55),
        (158, 120.0, 0.0, 0.55),
        (160, 210.0, 320.0, 0.55),
        (162, 340.0, 2400.0, 0.55),   # Beat 2 peak: snow crest & valley clouds catch rich cyan-white bounce light
        (164, 280.0, 1700.0, -0.70),
        (168, 210.0, 980.0, -0.10),
        (176, 155.0, 520.0, 0.95),    # Beat 3 energy wave sweeping upward
        (184, 125.0, 180.0, 1.95),
        (192, 115.0, 0.0, 0.55),
        (240, 115.0, 0.0, 0.55),
    ):
        relic_d.energy = relic_e
        relic_d.keyframe_insert(data_path="energy", frame=f)
        flash_d.energy = flash_e
        flash_d.keyframe_insert(data_path="energy", frame=f)
        flash_o.location.z = flash_z
        flash_o.keyframe_insert(data_path="location", index=2, frame=f)

    return {
        "sun": sun_o,
        "gold_rim": gold_o,
        "cool_strip": cool_o,
        "relic": relic_o,
        "flash_env": flash_o,
    }


# ==============================================================================
# 3. DOUBLE-LAYER CRYSTAL SHADERS (QUARTZ DISPERSION ~0.0038 + ANIMATED STAR CORE)
# ==============================================================================
def upgrade_outer_quartz_material() -> bpy.types.Material:
    """
    Rebuilds `SuixingOuterQuartz`:
    - High-transparency optical quartz: IOR 1.544, Roughness 0.024..0.068 (within 0.02~0.08)
    - Quartz-realistic subtle dispersion (~0.0038 span: Abbe Number = 70.0, Scale = 0.28) — ZERO rainbow spots!
    - Clearcoat 1.0 (Roughness 0.014) for crisp warm golden alpenglow bevel glints
    - Fresnel cool glacial-blue edge rim glow (restrained, preserves crystal transparency)
    - Transparent shadow rays so outer shell never casts black shadows on the inner star-core
    """
    mat = bpy.data.materials.get("SuixingOuterQuartz") or bpy.data.materials.new("SuixingOuterQuartz")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    bsdf.inputs["Base Color"].default_value = (0.78, 0.94, 1.0, 1.0)
    bsdf.inputs["IOR"].default_value = 1.544
    bsdf.inputs["Transmission Weight"].default_value = 1.0
    bsdf.inputs["Specular IOR Level"].default_value = 0.92
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.012
    bsdf.inputs["Coat IOR"].default_value = 1.65

    # Realistic natural quartz dispersion (~0.0038, Abbe ~70, zero chromatic speckles!)
    if "Transmission Dispersion Scale" in bsdf.inputs:
        bsdf.inputs["Transmission Dispersion Scale"].default_value = 0.25
    if "Transmission Dispersion Abbe Number" in bsdf.inputs:
        bsdf.inputs["Transmission Dispersion Abbe Number"].default_value = 70.0

    # Micro-polish roughness variation strictly within [0.024 .. 0.068]
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (12.0, 12.0, 3.0)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 8.5
    noise.inputs["Detail"].default_value = 6.0
    noise.inputs["Roughness"].default_value = 0.55
    nt.links.new(mp.outputs["Vector"], noise.inputs["Vector"])

    rough_map = nt.nodes.new("ShaderNodeMapRange")
    rough_map.clamp = True
    rough_map.inputs["From Min"].default_value = 0.28
    rough_map.inputs["From Max"].default_value = 0.72
    rough_map.inputs["To Min"].default_value = 0.024
    rough_map.inputs["To Max"].default_value = 0.068
    nt.links.new(noise.outputs["Fac"], rough_map.inputs["Value"])
    nt.links.new(rough_map.outputs["Result"], bsdf.inputs["Roughness"])

    # Ultra-fine quartz growth-striation micro-bump
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.012
    bump.inputs["Distance"].default_value = 0.0012
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    # Cool glacial-blue Fresnel edge glow (restrained so golden rim reflections stay crisp)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.26
    fres_ramp = nt.nodes.new("ShaderNodeValToRGB")
    fres_ramp.color_ramp.elements[0].position = 0.45
    fres_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    fres_ramp.color_ramp.elements[1].position = 1.0
    fres_ramp.color_ramp.elements[1].color = (0.28, 0.80, 1.0, 1.0)
    nt.links.new(lw.outputs["Fresnel"], fres_ramp.inputs["Fac"])

    nt.links.new(fres_ramp.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 0.24

    # Caustic-friendly shadow transparency (inner star-core shines cleanly through outer blade)
    lp = nt.nodes.new("ShaderNodeLightPath")
    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    transp.inputs["Color"].default_value = (0.92, 0.97, 1.0, 1.0)
    mix_sh = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Shadow Ray"], mix_sh.inputs["Fac"])
    nt.links.new(bsdf.outputs["BSDF"], mix_sh.inputs[1])
    nt.links.new(transp.outputs["BSDF"], mix_sh.inputs[2])
    nt.links.new(mix_sh.outputs["Shader"], out.inputs["Surface"])

    # Rich aquamarine Beer-Lambert volume absorption for unmistakable crystal jewel depth
    vol_abs = nt.nodes.new("ShaderNodeVolumeAbsorption")
    vol_abs.inputs["Color"].default_value = (0.48, 0.84, 1.0, 1.0)
    vol_abs.inputs["Density"].default_value = 2.85
    nt.links.new(vol_abs.outputs["Volume"], out.inputs["Volume"])
    return mat


def upgrade_inner_core_and_filament_materials() -> dict[str, bpy.types.Node]:
    """
    Upgrades `SuixingInnerCore` + `SuixingAxisFilament`:
    - Cyan-blue to cool-white luminous star-core axis inside the crystal shell
    - Keyframed Beat-2 flash surge & Beat-3 1.0s energy pulse sweeping hilt (-2.1) -> blade tip (+2.15)
    """
    animated_nodes: dict[str, bpy.types.Node] = {}

    def build_pulsing_core(
        mat_name: str,
        base_strength: float,
        flash_strength: float,
        wave_strength: float,
        use_glass_base: bool,
    ) -> None:
        mat = bpy.data.materials.get(mat_name) or bpy.data.materials.new(mat_name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")

        geom = nt.nodes.new("ShaderNodeNewGeometry")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(geom.outputs["Position"], sep.inputs["Vector"])

        # Vertical cyan-blue -> cool-white star-core color gradient
        z_grad = nt.nodes.new("ShaderNodeMapRange")
        z_grad.clamp = True
        z_grad.inputs["From Min"].default_value = -2.0
        z_grad.inputs["From Max"].default_value = 2.0
        nt.links.new(sep.outputs["Z"], z_grad.inputs["Value"])

        col_ramp = nt.nodes.new("ShaderNodeValToRGB")
        col_ramp.color_ramp.elements[0].position = 0.0
        col_ramp.color_ramp.elements[0].color = (0.14, 0.72, 1.0, 1.0)     # cyan-blue at hilt/lower blade
        e_mid = col_ramp.color_ramp.elements.new(0.55)
        e_mid.color = (0.48, 0.90, 1.0, 1.0)
        col_ramp.color_ramp.elements[1].position = 1.0
        col_ramp.color_ramp.elements[1].color = (0.86, 0.97, 1.0, 1.0)     # cool star-white toward tip
        nt.links.new(z_grad.outputs["Result"], col_ramp.inputs["Fac"])

        # Animated Z-sweep wave: exp(-((Z - WaveZ)/0.45)^2) * WaveAmp
        wave_z = nt.nodes.new("ShaderNodeValue")
        wave_z.name = "WaveZ"
        wave_z.outputs[0].default_value = -3.5

        wave_amp = nt.nodes.new("ShaderNodeValue")
        wave_amp.name = "WaveAmp"
        wave_amp.outputs[0].default_value = 0.0

        flash_boost = nt.nodes.new("ShaderNodeValue")
        flash_boost.name = "FlashBoost"
        flash_boost.outputs[0].default_value = 0.0

        sub_z = nt.nodes.new("ShaderNodeMath")
        sub_z.operation = "SUBTRACT"
        nt.links.new(sep.outputs["Z"], sub_z.inputs[0])
        nt.links.new(wave_z.outputs[0], sub_z.inputs[1])

        abs_z = nt.nodes.new("ShaderNodeMath")
        abs_z.operation = "ABSOLUTE"
        nt.links.new(sub_z.outputs["Value"], abs_z.inputs[0])

        wave_band = nt.nodes.new("ShaderNodeMapRange")
        wave_band.clamp = True
        wave_band.inputs["From Min"].default_value = 0.52
        wave_band.inputs["From Max"].default_value = 0.0
        wave_band.inputs["To Min"].default_value = 0.0
        wave_band.inputs["To Max"].default_value = 1.0
        nt.links.new(abs_z.outputs["Value"], wave_band.inputs["Value"])

        wave_mul = nt.nodes.new("ShaderNodeMath")
        wave_mul.operation = "MULTIPLY"
        nt.links.new(wave_band.outputs["Result"], wave_mul.inputs[0])
        nt.links.new(wave_amp.outputs[0], wave_mul.inputs[1])

        # Total emission strength = base_strength + flash_boost + wave_mul
        add1 = nt.nodes.new("ShaderNodeMath")
        add1.operation = "ADD"
        add1.inputs[0].default_value = base_strength
        nt.links.new(flash_boost.outputs[0], add1.inputs[1])

        add_tot = nt.nodes.new("ShaderNodeMath")
        add_tot.operation = "ADD"
        nt.links.new(add1.outputs["Value"], add_tot.inputs[0])
        nt.links.new(wave_mul.outputs["Value"], add_tot.inputs[1])

        # Mix toward pure cool-white during flash/wave surge
        hot_fac = nt.nodes.new("ShaderNodeMapRange")
        hot_fac.clamp = True
        hot_fac.inputs["From Min"].default_value = base_strength
        hot_fac.inputs["From Max"].default_value = base_strength + max(flash_strength, wave_strength) * 0.6
        nt.links.new(add_tot.outputs["Value"], hot_fac.inputs["Value"])

        em_col = nt.nodes.new("ShaderNodeMix")
        em_col.data_type = "RGBA"
        em_col.inputs[7].default_value = (0.90, 0.98, 1.0, 1.0)
        nt.links.new(hot_fac.outputs["Result"], em_col.inputs["Factor"])
        nt.links.new(col_ramp.outputs["Color"], em_col.inputs[6])

        if use_glass_base:
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
            bsdf.inputs["Base Color"].default_value = (0.45, 0.88, 1.0, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.04
            bsdf.inputs["IOR"].default_value = 1.58
            bsdf.inputs["Transmission Weight"].default_value = 0.84
            bsdf.inputs["Coat Weight"].default_value = 0.85
            nt.links.new(em_col.outputs[2], bsdf.inputs["Emission Color"])
            nt.links.new(add_tot.outputs["Value"], bsdf.inputs["Emission Strength"])
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

            vol = nt.nodes.new("ShaderNodeVolumeAbsorption")
            vol.inputs["Color"].default_value = (0.14, 0.65, 1.0, 1.0)
            vol.inputs["Density"].default_value = 6.5
            nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])
        else:
            em = nt.nodes.new("ShaderNodeEmission")
            nt.links.new(em_col.outputs[2], em.inputs["Color"])
            nt.links.new(add_tot.outputs["Value"], em.inputs["Strength"])
            nt.links.new(em.outputs["Emission"], out.inputs["Surface"])

        # Keyframe flash & sweep wave
        def kf_v(node: bpy.types.Node, frame: int, val: float) -> None:
            node.outputs[0].default_value = val
            node.outputs[0].keyframe_insert(data_path="default_value", frame=frame)

        for f, fb, wz, wa in (
            (1, 0.0, -3.5, 0.0),
            (159, 0.0, -3.5, 0.0),
            (161, flash_strength * 0.55, -2.5, 0.0),
            (162, flash_strength, -2.2, 0.0),          # Beat 2 peak cool-white core
            (164, flash_strength * 0.72, -2.1, wave_strength * 0.5),
            (166, flash_strength * 0.22, -1.6, wave_strength),
            (172, 0.0, -0.3, wave_strength * 1.1),     # Beat 3 sweeping upward through gap & blade
            (180, 0.0, 1.2, wave_strength * 0.95),
            (188, 0.0, 2.35, 0.0),                     # Reaches tip & subsides cleanly
            (240, 0.0, 3.0, 0.0),
        ):
            kf_v(flash_boost, f, fb)
            kf_v(wave_z, f, wz)
            kf_v(wave_amp, f, wa)

        animated_nodes[mat_name] = wave_z

    build_pulsing_core("SuixingInnerCore", base_strength=0.95, flash_strength=18.0, wave_strength=8.5, use_glass_base=True)
    build_pulsing_core("SuixingAxisFilament", base_strength=2.2, flash_strength=48.0, wave_strength=14.0, use_glass_base=False)

    # Restrained internal fracture veins
    fmat = bpy.data.materials.get("SuixingCoreFractures")
    if fmat and fmat.use_nodes:
        for n in fmat.node_tree.nodes:
            if n.type == "EMISSION":
                n.inputs["Color"].default_value = (0.45, 0.88, 1.0, 1.0)
                n.inputs["Strength"].default_value = 1.2

    return animated_nodes


# ==============================================================================
# 4. 100-SHARD THREE-TIER NEBULA + STARDUST + SHOCKWAVE + DRIFTING SNOW
# ==============================================================================
def add_bevel_applied(obj: bpy.types.Object, width: float, segments: int = 2) -> None:
    mod = obj.modifiers.new("ShardBevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.profile = 0.5
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(15.0)
    mod.use_clamp_overlap = True
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)


def build_100_shards_and_nebula(
    bp: dict,
    outer_mat: bpy.types.Material,
    scene: bpy.types.Scene,
) -> tuple[bpy.types.Object, list[dict]]:
    """
    Builds all 100 exact blade shards from `assets/sword_blueprint.json` scaled by
    BLADE_WIDTH_SCALE / BLADE_THICKNESS_SCALE so they match `BladeOuterShell` 1:1.
    Partitions them into the exact 3 nebula tiers:
      - Inner (~25 largest shards): tight around sword axis, slow self-rotation
      - Middle (~45 medium shards): inclined 2-arm spiral star-ring, clear angle & speed diff
      - Outer (~30 fine crystal chips): wider orbital radius, faster sweep (motion blur + DOF)
    """
    parent = bpy.data.objects.new("Shards_100_Group", None)
    scene.collection.objects.link(parent)

    shards_raw = bp["shards"]
    assert len(shards_raw) == 100, f"Expected 100 shards in blueprint, got {len(shards_raw)}"

    # Sort indices by area descending to assign tiers cleanly: 25 inner / 45 middle / 30 outer
    ranked = sorted(range(len(shards_raw)), key=lambda i: shards_raw[i]["area"], reverse=True)
    tier_of: dict[int, int] = {}
    for rank, idx in enumerate(ranked):
        if rank < 25:
            tier_of[idx] = 0  # Inner: 25 large blade shards
        elif rank < 70:
            tier_of[idx] = 1  # Middle: 45 medium spiral-ring shards
        else:
            tier_of[idx] = 2  # Outer: 30 fine crystal chips

    rng = random.Random(202604)
    tilt_mat = Euler((math.radians(24.0), math.radians(-14.0), 0.0), "XYZ").to_matrix()
    center_z = 0.68  # vertical center of blade nebula

    shard_infos: list[dict] = []
    tier_counts = [0, 0, 0]

    for idx, s in enumerate(shards_raw):
        poly = s["polygon"]
        cx = s["centroid"]["x"] * BLADE_WIDTH_SCALE
        cy = s["centroid"]["y"]
        home_loc = three_to_blender(cx, cy, 0.0)

        mesh = bpy.data.meshes.new(f"Shard_{idx:03d}_Mesh")
        bm = bmesh.new()
        front_v = []
        back_v = []
        pinched = []
        for pt in poly:
            lx = pt["x"] * BLADE_WIDTH_SCALE - cx
            ly = pt["y"] - cy
            hz = max(0.0, pt["halfZ"] * BLADE_THICKNESS_SCALE)
            if hz < 1e-5:
                v = bm.verts.new(three_to_blender(lx, ly, 0.0))
                front_v.append(v)
                back_v.append(v)
                pinched.append(True)
            else:
                front_v.append(bm.verts.new(three_to_blender(lx, ly, hz)))
                back_v.append(bm.verts.new(three_to_blender(lx, ly, -hz)))
                pinched.append(False)

        n = len(poly)
        try:
            bm.faces.new(front_v)
        except ValueError:
            pass
        try:
            bm.faces.new(list(reversed(back_v)))
        except ValueError:
            pass
        for i in range(n):
            j = (i + 1) % n
            if pinched[i] and pinched[j]:
                continue
            elif pinched[i]:
                vs = (front_v[i], back_v[j], front_v[j])
            elif pinched[j]:
                vs = (front_v[i], back_v[i], front_v[j])
            else:
                vs = (front_v[i], back_v[i], back_v[j], front_v[j])
            try:
                bm.faces.new(vs)
            except ValueError:
                pass

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for f in bm.faces:
            f.smooth = False
        bm.to_mesh(mesh)
        bm.free()

        obj = bpy.data.objects.new(f"Shard_{idx:03d}", mesh)
        obj.data.materials.append(outer_mat)
        scene.collection.objects.link(obj)
        obj.parent = parent
        obj.location = home_loc
        add_bevel_applied(obj, 0.0018, segments=1)

        tier = tier_of[idx]
        t_idx = tier_counts[tier]
        tier_counts[tier] += 1

        if tier == 0:
            # Inner tier (~25 large shards): tight cylinder around sword axis, dignified slow orbit
            base_ang = (t_idx / 25.0) * math.tau + rng.uniform(-0.18, 0.18)
            radius = rng.uniform(0.36, 0.92)
            z_off = lerp(-0.55, 2.05, (t_idx + rng.uniform(0.15, 0.85)) / 25.0) - center_z
            omega = rng.uniform(0.38, 0.58)
            spin_rate = Vector((rng.uniform(-0.8, 0.8), rng.uniform(-0.8, 0.8), rng.uniform(0.4, 1.1)))
            use_tilt = False
            scale_peak = rng.uniform(1.02, 1.15)
        elif tier == 1:
            # Middle tier (~45 medium shards): 2-arm inclined spiral star-ring
            arm = t_idx % 2
            u = (t_idx // 2) / 22.5
            base_ang = arm * math.pi + u * math.pi * 2.15 + rng.uniform(-0.22, 0.22)
            radius = lerp(1.18, 2.55, u) + rng.uniform(-0.14, 0.14)
            z_off = rng.uniform(-0.42, 0.42) * (0.55 + 0.5 * u)
            omega = rng.uniform(0.92, 1.42)
            spin_rate = Vector((rng.uniform(-2.2, 2.2), rng.uniform(-2.2, 2.2), rng.uniform(-1.8, 2.4)))
            use_tilt = True
            scale_peak = rng.uniform(0.98, 1.12)
        else:
            # Outer tier (~30 fine crystal chips): wide tilted nebula halo, faster sweep -> motion blur + DOF
            base_ang = (t_idx / 30.0) * math.tau + rng.uniform(-0.3, 0.3)
            radius = rng.uniform(2.65, 4.35)
            z_off = rng.uniform(-1.25, 1.45)
            omega = rng.uniform(1.55, 2.25)
            spin_rate = Vector((rng.uniform(-3.6, 3.6), rng.uniform(-3.6, 3.6), rng.uniform(-3.2, 3.2)))
            use_tilt = True
            scale_peak = rng.uniform(0.82, 1.05)

        shard_infos.append(
            {
                "obj": obj,
                "tier": tier,
                "home": home_loc.copy(),
                "base_ang": base_ang,
                "radius": radius,
                "z_off": z_off,
                "omega": omega,
                "spin_rate": spin_rate,
                "use_tilt": use_tilt,
                "scale_peak": scale_peak,
                "phase": rng.uniform(0.0, math.tau),
                "tilt_mat": tilt_mat,
                "center_z": center_z,
            }
        )

    log(f"Built 100 exact blade shards (Inner={tier_counts[0]}, Middle={tier_counts[1]}, Outer={tier_counts[2]})")
    return parent, shard_infos


def build_outer_stardust_and_snow(scene: bpy.types.Scene) -> dict[str, bpy.types.Object]:
    """
    1. OuterStardustRing (~220 volumetric stardust crystal specks expanding with the outer nebula tier)
    2. DriftingSnowForeground (~320 soft alpine snowflakes drifting slowly across foreground/midground)
    3. FlashCoreColumn + ShockwaveAirRing (Beat 2 convergence flash & thin shockwave ring)
    """
    vfx = {}

    # --- 1. Outer Nebula Volumetric Stardust ---
    sd_mat = bpy.data.materials.new("NebulaStardustMat")
    sd_mat.use_nodes = True
    nt = sd_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (0.74, 0.94, 1.0, 1.0)
    em.inputs["Strength"].default_value = 3.8
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])

    rng = random.Random(9012)
    tilt_mat = Euler((math.radians(24.0), math.radians(-14.0), 0.0), "XYZ").to_matrix()
    bm = bmesh.new()
    for i in range(240):
        arm = i % 2
        u = rng.random()
        ang = arm * math.pi + u * math.tau * 1.4 + rng.uniform(-0.55, 0.55)
        rad = lerp(1.6, 4.9, u ** 0.75)
        z = rng.uniform(-1.3, 1.5)
        local_p = tilt_mat @ Vector((math.cos(ang) * rad, math.sin(ang) * rad, z))
        pos = Vector((local_p.x, local_p.y, local_p.z + 0.68))
        sz = rng.uniform(0.004, 0.013)
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=sz, matrix=Matrix.Translation(pos))
    sd_mesh = bpy.data.meshes.new("OuterStardustMesh")
    bm.to_mesh(sd_mesh)
    bm.free()
    sd_obj = bpy.data.objects.new("OuterStardust", sd_mesh)
    sd_obj.data.materials.append(sd_mat)
    scene.collection.objects.link(sd_obj)
    vfx["stardust"] = sd_obj

    # --- 2. Foreground / Midground Drifting Alpine Snowflakes ---
    snow_mat = bpy.data.materials.new("DriftingSnowMat")
    snow_mat.use_nodes = True
    nt = snow_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.86, 0.93, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.35
    bsdf.inputs["Emission Color"].default_value = (0.72, 0.86, 1.0, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.25
    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix_s = nt.nodes.new("ShaderNodeMixShader")
    mix_s.inputs["Fac"].default_value = 0.38
    nt.links.new(transp.outputs["BSDF"], mix_s.inputs[1])
    nt.links.new(bsdf.outputs["BSDF"], mix_s.inputs[2])
    nt.links.new(mix_s.outputs["Shader"], out.inputs["Surface"])

    rng_s = random.Random(4408)
    sbm = bmesh.new()
    for _ in range(180):
        ang = rng_s.uniform(0.0, math.tau)
        rad = rng_s.uniform(2.6, 13.5)
        z = rng_s.uniform(-2.6, 4.8)
        sz = rng_s.uniform(0.003, 0.0085)
        bmesh.ops.create_icosphere(
            sbm, subdivisions=1, radius=sz, matrix=Matrix.Translation(Vector((math.cos(ang) * rad, math.sin(ang) * rad, z)))
        )
    snow_mesh = bpy.data.meshes.new("DriftingSnowMesh")
    sbm.to_mesh(snow_mesh)
    sbm.free()
    snow_obj = bpy.data.objects.new("DriftingSnowForeground", snow_mesh)
    snow_obj.data.materials.append(snow_mat)
    scene.collection.objects.link(snow_obj)
    vfx["snow"] = snow_obj

    # --- 3. Beat 2 Crisp Compact Star-Core Spark (stays tight inside blade spine, never blobs silhouette!) ---
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, radius=1.0, location=(0.0, 0.0, 0.55))
    core_halo = bpy.context.active_object
    core_halo.name = "FlashCoreHalo"
    core_halo.scale = (0.06, 0.06, 0.45)
    core_halo.visible_shadow = False

    ch_mat = bpy.data.materials.new("FlashCoreHaloMat")
    ch_mat.use_nodes = True
    nt = ch_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.5
    inv = nt.nodes.new("ShaderNodeMath")
    inv.operation = "SUBTRACT"
    inv.inputs[0].default_value = 1.0
    nt.links.new(lw.outputs["Facing"], inv.inputs[1])

    falloff = nt.nodes.new("ShaderNodeMath")
    falloff.operation = "POWER"
    falloff.inputs[1].default_value = 4.0
    nt.links.new(inv.outputs["Value"], falloff.inputs[0])

    alpha_val = nt.nodes.new("ShaderNodeValue")
    alpha_val.name = "CoreAlpha"
    alpha_val.outputs[0].default_value = 0.0

    fac_mul = nt.nodes.new("ShaderNodeMath")
    fac_mul.operation = "MULTIPLY"
    nt.links.new(falloff.outputs["Value"], fac_mul.inputs[0])
    nt.links.new(alpha_val.outputs[0], fac_mul.inputs[1])

    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (0.86, 0.97, 1.0, 1.0)
    em.inputs["Strength"].default_value = 55.0  # pin-sharp high-exposure core triggering horizontal anamorphic streak!

    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(fac_mul.outputs["Value"], mix.inputs["Fac"])
    nt.links.new(transp.outputs["BSDF"], mix.inputs[1])
    nt.links.new(em.outputs["Emission"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    core_halo.data.materials.append(ch_mat)
    vfx["flash_core"] = core_halo
    vfx["flash_core_alpha"] = alpha_val

    # --- 4. Beat 2 Razor-Thin Wispy Shockwave Air-Ring (subtle refractive pressure wave, ZERO plastic hoop!) ---
    bpy.ops.mesh.primitive_torus_add(
        major_segments=128, minor_segments=16, major_radius=1.0, minor_radius=0.0055, location=(0.0, 0.0, 0.55)
    )
    shock = bpy.context.active_object
    shock.name = "ShockwaveAirRing"
    shock.rotation_euler = Euler((math.radians(14.0), math.radians(-8.0), 0.0), "XYZ")
    shock.visible_shadow = False

    sw_mat = bpy.data.materials.new("ShockwaveAirRingMat")
    sw_mat.use_nodes = True
    nt = sw_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")

    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.25
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wn = nt.nodes.new("ShaderNodeTexNoise")
    wn.inputs["Scale"].default_value = 6.5
    wn.inputs["Detail"].default_value = 6.0
    nt.links.new(tc.outputs["Object"], wn.inputs["Vector"])

    wisp_map = nt.nodes.new("ShaderNodeMapRange")
    wisp_map.clamp = True
    wisp_map.inputs["From Min"].default_value = 0.35
    wisp_map.inputs["From Max"].default_value = 0.75
    wisp_map.inputs["To Min"].default_value = 0.25
    wisp_map.inputs["To Max"].default_value = 1.0
    nt.links.new(wn.outputs["Fac"], wisp_map.inputs["Value"])

    sw_alpha = nt.nodes.new("ShaderNodeValue")
    sw_alpha.name = "ShockAlpha"
    sw_alpha.outputs[0].default_value = 0.0

    m_wisp = nt.nodes.new("ShaderNodeMath")
    m_wisp.operation = "MULTIPLY"
    nt.links.new(lw.outputs["Fresnel"], m_wisp.inputs[0])
    nt.links.new(wisp_map.outputs["Result"], m_wisp.inputs[1])

    rim_mul = nt.nodes.new("ShaderNodeMath")
    rim_mul.operation = "MULTIPLY"
    nt.links.new(m_wisp.outputs["Value"], rim_mul.inputs[0])
    nt.links.new(sw_alpha.outputs[0], rim_mul.inputs[1])

    refract = nt.nodes.new("ShaderNodeBsdfRefraction")
    refract.inputs["IOR"].default_value = 1.025
    refract.inputs["Roughness"].default_value = 0.03
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = (0.68, 0.93, 1.0, 1.0)
    em.inputs["Strength"].default_value = 4.2

    add_sh = nt.nodes.new("ShaderNodeAddShader")
    nt.links.new(refract.outputs["BSDF"], add_sh.inputs[0])
    nt.links.new(em.outputs["Emission"], add_sh.inputs[1])

    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(rim_mul.outputs["Value"], mix.inputs["Fac"])
    nt.links.new(transp.outputs["BSDF"], mix.inputs[1])
    nt.links.new(add_sh.outputs["Shader"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    shock.data.materials.append(sw_mat)
    vfx["shockwave"] = shock
    vfx["shock_alpha"] = sw_alpha

    return vfx


# ==============================================================================
# 5. KEYFRAME ANIMATION: 360° CAMERA RHYTHM + 100 SHARDS + 3-BEAT FLASH
# ==============================================================================
def eval_camera_pose(frame: int) -> tuple[Vector, Vector, float]:
    """
    Exact 4-phase 360° camera orbit around sword Z-axis (frames 1..240, 10.0s @ 24fps):
      - 0~2s (f1..48):   Low upward angle slow push-in
      - 2~6s (f48..144): Accelerate 360° orbit + slight pull-back as shards expand
      - 6~7s (f144..168): Decelerate wind-up + slight push-in & subtle micro-shake at flash (f162)
      - 7~10s (f168..240): Orbit to 45° hero side-backlight slow push-in finish
    """
    t = (frame - 1) / float(FPS)  # 0.0 .. 9.958s

    # Smooth piecewise-C1 azimuth (degrees): starts at +6° (clean front hero), orbits >360° -> +405° (= +45° hero side-backlight!)
    # Distances calibrated for 36mm lens so full sword [-2.11..+2.11] + summit ridge & cyan glow stay 100% framed with breathing room!
    if t <= 2.0:
        u = smootherstep(0.0, 2.0, t)
        az_deg = lerp(6.0, 32.0, u)
        radius = lerp(10.6, 9.2, u)
        cam_z = lerp(-0.95, -0.58, u)
        tgt_z = lerp(-0.08, -0.02, u)
    elif t <= 6.0:
        u = smoothstep(2.0, 6.0, t)
        # Accelerates around the full rear & opposite side of the snow valley
        az_deg = lerp(32.0, 275.0, u)
        radius = lerp(9.2, 12.6, math.sin(u * math.pi * 0.72) ** 0.85)
        cam_z = lerp(-0.58, 0.55, u) + 0.65 * math.sin(u * math.pi)
        tgt_z = lerp(-0.02, 0.35, math.sin(u * math.pi * 0.85))
    elif t <= 7.0:
        u = smootherstep(6.0, 7.0, t)
        # Wind-up deceleration into convergence + light push-in punch at flash (t=6.71s)
        az_deg = lerp(275.0, 338.0, u)
        punch = smootherstep(6.55, 6.95, t)
        radius = lerp(12.2, 10.2, u) - 0.65 * punch
        cam_z = lerp(0.55, -0.25, u)
        tgt_z = lerp(0.25, -0.04, u)
    else:
        u = smootherstep(7.0, 10.0, t)
        # Glide cleanly to 45° hero side-backlight (+405° = +45° mod 360°) with slow push-in finish
        az_deg = lerp(338.0, 405.0, u)
        radius = lerp(9.55, 8.85, u)
        cam_z = lerp(-0.25, -0.40, u)
        tgt_z = lerp(-0.04, -0.08, u)

    az = math.radians(az_deg)
    # Camera at az=0 is at (0, -R) looking toward +Y so +X is screen-right (6 guards visible on right!)
    cam_pos = Vector((math.sin(az) * radius, -math.cos(az) * radius, cam_z))
    tgt_pos = Vector((0.08 * math.cos(az), 0.0, tgt_z))

    # Subtle damped cinema micro-shake at Beat 2 flash impact (frames 161..174)
    if 161 <= frame <= 174:
        dt = frame - 161
        decay = math.exp(-dt * 0.28)
        amp = 0.055 * decay
        cam_pos += Vector(
            (
                math.sin(dt * 3.7) * amp,
                math.cos(dt * 4.3) * amp * 0.5,
                math.sin(dt * 5.1 + 1.1) * amp * 0.85,
            )
        )

    return cam_pos, tgt_pos, radius


def animate_scene(
    scene: bpy.types.Scene,
    shard_infos: list[dict],
    vfx: dict[str, bpy.types.Object],
) -> None:
    # 1. Setup & keyframe 360° hero camera
    cam_o = bpy.data.objects.get("SnowPeakHeroCam")
    if cam_o is None:
        cam_d = bpy.data.cameras.new("SnowPeakHeroCam")
        cam_o = bpy.data.objects.new("SnowPeakHeroCam", cam_d)
        scene.collection.objects.link(cam_o)
    cam_d = cam_o.data
    cam_d.lens = 36.0
    cam_d.clip_start = 0.1
    cam_d.clip_end = 500.0
    cam_d.dof.use_dof = True
    cam_d.dof.aperture_fstop = 8.0  # crisp sword & majestic alpine peaks; eases to f/5.0 during nebula dispersion
    scene.camera = cam_o

    for f in range(1, TOTAL_FRAMES + 1):
        pos, tgt, dist = eval_camera_pose(f)
        cam_o.location = pos
        cam_o.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()
        cam_d.dof.focus_distance = (tgt - pos).length
        disp_dof = smoothstep(F_FRACTURE, F_EXPAND_FULL, f) * (1.0 - smootherstep(F_PULL_START, F_CONVERGE, f))
        cam_d.dof.aperture_fstop = lerp(8.0, 6.2, disp_dof)
        cam_o.keyframe_insert(data_path="location", frame=f)
        cam_o.keyframe_insert(data_path="rotation_euler", frame=f)
        cam_d.dof.keyframe_insert(data_path="focus_distance", frame=f)
        cam_d.dof.keyframe_insert(data_path="aperture_fstop", frame=f)

    # 2. Seamless BladeOuterShell <-> 100 Shards visibility handoff
    blade_objs = [
        bpy.data.objects.get(n)
        for n in ("BladeOuterShell", "BladeInnerCore", "BladeAxisFilament", "CoreFractures")
    ]
    blade_objs = [o for o in blade_objs if o is not None]

    def set_vis(obj: bpy.types.Object, visible: bool, frame: int) -> None:
        obj.hide_render = not visible
        obj.hide_viewport = not visible
        obj.keyframe_insert(data_path="hide_render", frame=frame)
        obj.keyframe_insert(data_path="hide_viewport", frame=frame)

    for bo in blade_objs:
        set_vis(bo, True, 1)
        set_vis(bo, True, F_FRACTURE - 1)
        set_vis(bo, False, F_FRACTURE)
        set_vis(bo, False, F_CONVERGE - 1)
        set_vis(bo, True, F_CONVERGE)
        set_vis(bo, True, TOTAL_FRAMES)

    # 3. Animate all 100 shards across the 3 nebula tiers + Beat 1 pause & radial pull-in
    #    Precompute integrated orbital angle factor `orbit_clock(f)` that brakes sharply on frames 144..152!
    orbit_clock = [0.0] * (TOTAL_FRAMES + 1)
    acc = 0.0
    for f in range(1, TOTAL_FRAMES + 1):
        if f < F_FRACTURE:
            spd = 0.0
        elif f < F_PAUSE_START:
            spd = smoothstep(F_FRACTURE, F_EXPAND_FULL, f)
        elif f <= F_PULL_START:
            # Beat 1: dramatic 0.33s orbital brake / tension hover!
            spd = lerp(1.0, 0.06, smootherstep(F_PAUSE_START, F_PAUSE_START + 5, f))
        else:
            spd = 0.04
        acc += spd / float(FPS)
        orbit_clock[f] = acc

    for info in shard_infos:
        obj = info["obj"]
        home = info["home"]
        tier = info["tier"]
        base_ang = info["base_ang"]
        radius = info["radius"]
        z_off = info["z_off"]
        omega = info["omega"]
        spin_rate = info["spin_rate"]
        use_tilt = info["use_tilt"]
        scale_peak = info["scale_peak"]
        phase = info["phase"]
        tilt_mat = info["tilt_mat"]
        center_z = info["center_z"]

        # Visible only during dispersion/implosion (frames F_FRACTURE..F_CONVERGE-1)
        set_vis(obj, False, 1)
        set_vis(obj, False, F_FRACTURE - 1)
        set_vis(obj, True, F_FRACTURE)
        set_vis(obj, True, F_CONVERGE - 1)
        set_vis(obj, False, F_CONVERGE)

        # Keyframe every frame during active dispersion so Cycles motion blur evaluates true curved velocity!
        for f in range(F_FRACTURE - 1, F_CONVERGE + 1):
            if f <= F_FRACTURE:
                exp_fac = 0.0
                pull_stretch = 0.0
            elif f < F_PAUSE_START:
                # Smooth explosive bloom out into 3 tiers (outer lags slightly for layered wave)
                delay = tier * 2.5
                exp_fac = smootherstep(F_FRACTURE + delay, F_EXPAND_FULL + delay + 8.0, f)
                pull_stretch = 0.0
            elif f <= F_PULL_START:
                # Beat 1 (0.33s pause + slight outward inhale tension before snap-in)
                u_p = smootherstep(F_PAUSE_START, F_PULL_START, f)
                exp_fac = 1.0 + 0.05 * math.sin(u_p * math.pi)
                pull_stretch = u_p * 0.15
            else:
                # Beat 1 -> Beat 2: sharp accelerating radial rush back into assembled blade!
                u_in = clamp01((f - F_PULL_START) / float(F_CONVERGE - F_PULL_START))
                # Cubic ease-in for dramatic high-speed radial motion blur right before frame 162
                exp_fac = max(0.0, 1.0 - (u_in ** 2.6))
                pull_stretch = math.sin(u_in * math.pi) * 0.45

            ang = base_ang + omega * orbit_clock[f]
            breathe = 1.0 + 0.06 * math.sin(orbit_clock[f] * 1.8 + phase)
            r_now = radius * breathe
            local_p = Vector((math.cos(ang) * r_now, math.sin(ang) * r_now, z_off + 0.08 * math.sin(orbit_clock[f] * 2.1 + phase)))
            if use_tilt:
                local_p = tilt_mat @ local_p
            nebula_pos = Vector((local_p.x, local_p.y, local_p.z + center_z))

            pos = home.lerp(nebula_pos, exp_fac)
            obj.location = pos

            # Rotation: spins cleanly in nebula, snaps back to exact 0° alignment at convergence
            rot_blend = clamp01(exp_fac * 1.15)
            rot_e = Euler(
                (
                    spin_rate.x * orbit_clock[f] * rot_blend,
                    spin_rate.y * orbit_clock[f] * rot_blend,
                    spin_rate.z * orbit_clock[f] * rot_blend,
                ),
                "XYZ",
            )
            obj.rotation_euler = rot_e

            sc = lerp(1.0, scale_peak, exp_fac)
            obj.scale = (sc, sc, sc * (1.0 + pull_stretch * 0.12))

            obj.keyframe_insert(data_path="location", frame=f)
            obj.keyframe_insert(data_path="rotation_euler", frame=f)
            obj.keyframe_insert(data_path="scale", frame=f)

    # 4. Subtle resonant breathing on single-side 6 Guard crystals (strictly preserving right-side +X red-line!)
    for gi in range(1, 7):
        g = bpy.data.objects.get(f"Guard_{gi}")
        if g is None:
            continue
        base_loc = g.location.copy()
        for f in range(1, TOTAL_FRAMES + 1, 4):
            t = (f - 1) / float(FPS)
            disp_amt = smoothstep(F_FRACTURE, F_EXPAND_FULL, f) * (1.0 - smootherstep(F_PULL_START, F_CONVERGE, f))
            # Fan gently slightly further along +X during dispersion, snapping right back on convergence
            g.location = base_loc + Vector((0.12 * disp_amt * (0.6 + 0.1 * gi), 0.0, 0.025 * math.sin(t * 2.4 + gi)))
            g.keyframe_insert(data_path="location", frame=f)

    # 5. Animate Outer Stardust expansion & rotation synced with outer nebula tier
    sd = vfx["stardust"]
    for f in range(1, TOTAL_FRAMES + 1, 2):
        if f < F_FRACTURE:
            s = 0.01
            vis = False
        elif f < F_PAUSE_START:
            s = smootherstep(F_FRACTURE + 4, F_EXPAND_FULL + 10, f)
            vis = True
        elif f <= F_PULL_START:
            s = 1.03
            vis = True
        elif f < F_CONVERGE:
            u_in = clamp01((f - F_PULL_START) / float(F_CONVERGE - F_PULL_START))
            s = max(0.02, 1.0 - (u_in ** 2.4))
            vis = True
        else:
            s = 0.01
            vis = False
        sd.scale = (s, s, s)
        sd.rotation_euler = Euler((0.0, 0.0, orbit_clock[f] * 1.15), "XYZ")
        sd.hide_render = not vis
        sd.hide_viewport = not vis
        sd.keyframe_insert(data_path="scale", frame=f)
        sd.keyframe_insert(data_path="rotation_euler", frame=f)
        sd.keyframe_insert(data_path="hide_render", frame=f)

    # 6. Animate Foreground Drifting Snow (gentle alpine wind drift across all 10s)
    snow = vfx["snow"]
    for f, loc, rz in ((1, Vector((-0.6, 0.2, 0.4)), 0.0), (TOTAL_FRAMES, Vector((1.2, -0.5, -1.6)), math.radians(18.0))):
        snow.location = loc
        snow.rotation_euler = Euler((0.0, 0.0, rz), "XYZ")
        snow.keyframe_insert(data_path="location", frame=f)
        snow.keyframe_insert(data_path="rotation_euler", frame=f)

    # 7. Animate Beat 2 Pin-Sharp FlashCore & Razor-Thin Expanding ShockwaveAirRing
    fc = vfx["flash_core"]
    fc_a = vfx["flash_core_alpha"]
    for f, a, sx, sz in (
        (1, 0.0, 0.04, 0.25),
        (160, 0.0, 0.04, 0.25),
        (161, 0.35, 0.07, 0.45),
        (162, 0.85, 0.095, 0.65),   # Compact cool-white pin-core inside blade spine (preserves razor blade silhouette!)
        (163, 0.65, 0.08, 0.55),
        (164, 0.30, 0.06, 0.40),
        (165, 0.08, 0.05, 0.30),
        (166, 0.0, 0.04, 0.25),
        (240, 0.0, 0.04, 0.25),
    ):
        fc.hide_render = a <= 0.001
        fc.hide_viewport = a <= 0.001
        fc.scale = (sx, sx, sz)
        fc.keyframe_insert(data_path="hide_render", frame=f)
        fc.keyframe_insert(data_path="scale", frame=f)
        fc_a.outputs[0].default_value = a
        fc_a.outputs[0].keyframe_insert(data_path="default_value", frame=f)

    sw = vfx["shockwave"]
    sw_a = vfx["shock_alpha"]
    for f, rad, a in (
        (1, 0.20, 0.0),
        (160, 0.20, 0.0),
        (161, 1.72, 0.40),
        (162, 1.95, 0.55),   # Sleek razor-thin shockwave air-ring (delta ~0.23m -> ~7cm wispy blurred ring!)
        (163, 2.28, 0.48),
        (164, 2.75, 0.38),
        (167, 3.85, 0.22),
        (171, 5.10, 0.08),
        (175, 6.20, 0.0),
        (240, 6.20, 0.0),
    ):
        sw.hide_render = a <= 0.001
        sw.hide_viewport = a <= 0.001
        sw.scale = (rad, rad, max(0.4, 1.0 / (0.8 + rad * 0.15)))
        sw.keyframe_insert(data_path="hide_render", frame=f)
        sw.keyframe_insert(data_path="scale", frame=f)
        sw_a.outputs[0].default_value = a
        sw_a.outputs[0].keyframe_insert(data_path="default_value", frame=f)

    log("Keyframed 240-frame 360° orbit, 100-shard 3-tier nebula, and 3-beat flash!")


# ==============================================================================
# 6. MAIN PIPELINE
# ==============================================================================
def build_scene(args: argparse.Namespace) -> bpy.types.Scene:
    t0 = time.time()
    log(f"Opening base scene: {BASE_BLEND}")
    bpy.ops.wm.open_mainfile(filepath=BASE_BLEND)
    scene = bpy.context.scene

    # Remove thin squiggly white gap line (`GapGravityStream`), flat rings (`FrostRing_*`), & static bright `AlpineMotes`
    for remove_name in ("GapGravityStream", "FrostRing_0", "FrostRing_1", "AlpineMotes"):
        obj = bpy.data.objects.get(remove_name)
        if obj is not None:
            bpy.data.objects.remove(obj, do_unlink=True)
            log(f"Removed object: {remove_name}")

    # Load blueprint (100 exact blade shards)
    with open(BLUEPRINT_PATH, "r", encoding="utf-8") as fh:
        bp = json.load(fh)

    configure_cycles_and_agx(scene, samples=args.samples, res_scale=args.res_scale)
    setup_compositor_v5(scene)
    upgrade_world_360_hdri(scene)
    upgrade_terrain_and_clouds(scene)
    upgrade_cinema_lights(scene)

    outer_mat = upgrade_outer_quartz_material()
    upgrade_inner_core_and_filament_materials()

    # Ensure BladeOuterShell, Hilt, and all 6 right-side Guards share the upgraded quartz shader
    for name in ("BladeOuterShell", "Hilt", "Guard_1", "Guard_2", "Guard_3", "Guard_4", "Guard_5", "Guard_6"):
        o = bpy.data.objects.get(name)
        if o and o.data:
            o.data.materials.clear()
            o.data.materials.append(outer_mat)

    _, shard_infos = build_100_shards_and_nebula(bp, outer_mat, scene)
    vfx = build_outer_stardust_and_snow(scene)
    animate_scene(scene, shard_infos, vfx)

    # Save master animated blend file
    os.makedirs(os.path.dirname(OUT_BLEND), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    log(f"Saved animated 360° scene -> {OUT_BLEND} ({time.time() - t0:.1f}s)")
    return scene


def render_proofs(scene: bpy.types.Scene) -> None:
    os.makedirs(PROOFS_DIR, exist_ok=True)
    for fname, frame in PROOF_FRAMES:
        t0 = time.time()
        scene.frame_set(frame)
        out_path = os.path.join(PROOFS_DIR, fname)
        scene.render.filepath = out_path
        log(f"Rendering proof frame {frame} -> {out_path} ...")
        bpy.ops.render.render(write_still=True)
        log(f"Done {fname} in {time.time() - t0:.1f}s")


def render_full_sequence(scene: bpy.types.Scene, start_f: int, end_f: int) -> None:
    os.makedirs(FRAMES_DIR, exist_ok=True)
    for f in range(start_f, end_f + 1):
        out_path = os.path.join(FRAMES_DIR, f"frame_{f:04d}.png")
        if os.path.exists(out_path) and os.path.getsize(out_path) > 1024:
            continue
        t0 = time.time()
        scene.frame_set(f)
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        log(f"Frame {f:03d}/{end_f} rendered in {time.time() - t0:.1f}s")


def main() -> None:
    args = parse_args()
    scene = build_scene(args)
    if args.mode == "proofs":
        render_proofs(scene)
    elif args.mode == "full":
        render_full_sequence(scene, args.start_frame, args.end_frame)


if __name__ == "__main__":
    main()
