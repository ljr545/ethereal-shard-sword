"""
Natural-quartz internal cleavage & ice-fracture inclusion planes (Photoreal Cycles render layer).

Generates delicate angled hexagonal/triangular internal crystal cleavage flakes strictly inside
`Blade_Outer` and `Hilt_Outer` envelopes so Cycles raytracing catches authentic internal crystal
shimmer, veil depth, and micro-refraction flashes.
"""

from __future__ import annotations

import math
import random
from typing import Any

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

from . import finalize_faceted_mesh, three_to_blender
from .blade_part import _interp_station


def _make_cleavage_flake_mesh(
    bm: bmesh.types.BMesh,
    center_three: tuple[float, float, float],
    rx: float,
    ry: float,
    rot_euler_xyz: tuple[float, float, float],
    sides: int = 5,
) -> None:
    rot_mat = Euler(rot_euler_xyz, "XYZ").to_matrix()
    center_bl = three_to_blender(*center_three)
    verts = []
    for k in range(sides):
        ang = (2.0 * math.pi * k) / sides
        # Slightly irregular natural crystal cleavage facet
        jitter = 0.82 + 0.28 * math.sin(ang * 2.3 + center_three[1] * 7.0)
        lx = math.cos(ang) * rx * jitter
        ly = math.sin(ang) * ry * jitter
        v_local = rot_mat @ Vector((lx, 0.0, ly))
        verts.append(bm.verts.new(center_bl + v_local))
    try:
        bm.faces.new(verts)
    except ValueError:
        pass


def build_internal_inclusions(
    spec: dict[str, Any],
    bp: dict[str, Any],
    cleavage_mat: bpy.types.Material,
    scene: bpy.types.Scene,
    seed: int = 2026,
) -> list[bpy.types.Object]:
    """Attach strictly enclosed internal quartz cleavage veils to Blade_Assembled and Hilt_Group."""
    rng = random.Random(seed + 901)
    stations = bp["spineStations"]
    hilt = bp["hilt"]
    created: list[bpy.types.Object] = []

    # 1. Blade internal cleavage planes (attached under Blade_Assembled so visibility matches)
    blade_parent = bpy.data.objects.get("Blade_Assembled")
    if blade_parent is not None:
        mesh = bpy.data.meshes.new("Blade_Internal_Cleavage_Mesh")
        obj = bpy.data.objects.new("Blade_Internal_Cleavage", mesh)
        scene.collection.objects.link(obj)
        obj.parent = blade_parent

        bm = bmesh.new()
        # 24 angled internal crystal cleavage fractures distributed along y in [-0.42, 1.82]
        for i in range(24):
            y = -0.38 + (i / 23.0) * 2.16 + rng.uniform(-0.03, 0.03)
            hw, sz, _ = _interp_station(stations, y)
            if hw < 0.025 or sz < 0.008:
                continue
            # Keep strictly inside 65% of local blade diamond cross-section
            x = rng.uniform(-hw * 0.36, hw * 0.36)
            z = rng.uniform(-sz * 0.25, sz * 0.25)
            rx = min(hw * 0.34, rng.uniform(0.016, 0.034))
            ry = rng.uniform(0.045, 0.115)
            rot = (
                rng.uniform(-0.55, 0.55),
                rng.uniform(-0.42, 0.42),
                rng.uniform(-0.5, 0.5),
            )
            _make_cleavage_flake_mesh(bm, (x, y, z), rx, ry, rot, sides=rng.choice((3, 4, 5)))

        finalize_faceted_mesh(bm, mesh)
        obj.data.materials.append(cleavage_mat)
        created.append(obj)

    # 2. Hilt internal cleavage planes (attached under Hilt_Group)
    hilt_parent = bpy.data.objects.get("Hilt_Group")
    if hilt_parent is not None:
        mesh = bpy.data.meshes.new("Hilt_Internal_Cleavage_Mesh")
        obj = bpy.data.objects.new("Hilt_Internal_Cleavage", mesh)
        scene.collection.objects.link(obj)
        obj.parent = hilt_parent

        bm = bmesh.new()
        waist_y = hilt["waistY"]
        waist_r = hilt["waistHalfWidth"]
        for i in range(7):
            y = waist_y + rng.uniform(-0.48, 0.12)
            # Linear octahedron envelope radius at y
            if y >= waist_y:
                t = max(0.0, 1.0 - (y - waist_y) / max(1e-5, hilt["topY"] - waist_y))
            else:
                t = max(0.0, 1.0 - (waist_y - y) / max(1e-5, waist_y - hilt["bottomY"]))
            local_r = waist_r * t
            if local_r < 0.022:
                continue
            rx = local_r * rng.uniform(0.28, 0.46)
            ry = rng.uniform(0.04, 0.09)
            x = rng.uniform(-local_r * 0.22, local_r * 0.22)
            z = rng.uniform(-local_r * 0.22, local_r * 0.22)
            rot = (rng.uniform(-0.7, 0.7), rng.uniform(-0.7, 0.7), rng.uniform(-0.7, 0.7))
            _make_cleavage_flake_mesh(bm, (x, y, z), rx, ry, rot, sides=4)

        finalize_faceted_mesh(bm, mesh)
        obj.data.materials.append(cleavage_mat)
        created.append(obj)

    return created
