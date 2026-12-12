"""
Blade sub-assembly builder (Subagent Module 1).
Owns: Blade_Outer, Blade_Inner_Core, Blade_Axis_Filament.
Reads geometry strictly from `parts.json` + `sword_blueprint.json` with zero scale drift.
"""

from __future__ import annotations

from typing import Any
import bpy
import bmesh

from . import apply_bevel, finalize_faceted_mesh, three_to_blender


def _interp_station(stations: list[dict[str, float]], y: float) -> tuple[float, float, float]:
    """Interpolate (halfW, spineHalfZ, edgeHalfZ) at vertical height y (stations sorted high->low)."""
    if y >= stations[0]["y"]:
        s = stations[0]
        return s["halfW"], s["spineHalfZ"], s["edgeHalfZ"]
    if y <= stations[-1]["y"]:
        s = stations[-1]
        return s["halfW"], s["spineHalfZ"], s["edgeHalfZ"]
    for i in range(len(stations) - 1):
        a, b = stations[i], stations[i + 1]
        if a["y"] >= y >= b["y"]:
            span = a["y"] - b["y"]
            t = 0.0 if span < 1e-9 else (a["y"] - y) / span
            hw = a["halfW"] + (b["halfW"] - a["halfW"]) * t
            sz = a["spineHalfZ"] + (b["spineHalfZ"] - a["spineHalfZ"]) * t
            ez = a["edgeHalfZ"] + (b["edgeHalfZ"] - a["edgeHalfZ"]) * t
            return hw, sz, ez
    s = stations[-1]
    return s["halfW"], s["spineHalfZ"], s["edgeHalfZ"]


def _build_lofted_diamond_blade(
    name: str,
    stations: list[tuple[float, float, float, float]],
    mat: bpy.types.Material,
    bevel_width: float,
    bevel_segments: int,
    parent: bpy.types.Object,
    scene: bpy.types.Scene,
) -> bpy.types.Object:
    """
    Loft a watertight faceted diamond-cross-section crystal blade across stations
    [(y, halfW, spineHalfZ, edgeHalfZ), ...] ordered top -> bottom.
    Top and bottom collapse to razor points when halfW <= 1e-6.
    """
    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.parent = parent

    bm = bmesh.new()
    rings: list[list[bmesh.types.BMVert]] = []

    for y, hw, sz, ez in stations:
        if hw <= 1e-5 or sz <= 1e-5:
            rings.append([bm.verts.new(three_to_blender(0.0, y, 0.0))])
        else:
            # 6-vertex crisp chamfered-edge diamond ring (front spine, +X edge front/back, back spine, -X edge back/front)
            if ez > 1e-5:
                ring = [
                    bm.verts.new(three_to_blender(0.0, y, sz)),
                    bm.verts.new(three_to_blender(hw, y, ez)),
                    bm.verts.new(three_to_blender(hw, y, -ez)),
                    bm.verts.new(three_to_blender(0.0, y, -sz)),
                    bm.verts.new(three_to_blender(-hw, y, -ez)),
                    bm.verts.new(three_to_blender(-hw, y, ez)),
                ]
            else:
                ring = [
                    bm.verts.new(three_to_blender(0.0, y, sz)),
                    bm.verts.new(three_to_blender(hw, y, 0.0)),
                    bm.verts.new(three_to_blender(0.0, y, -sz)),
                    bm.verts.new(three_to_blender(-hw, y, 0.0)),
                ]
            rings.append(ring)

    # Connect adjacent rings
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        if len(r0) == 1 and len(r1) > 1:
            tip = r0[0]
            m = len(r1)
            for k in range(m):
                bm.faces.new((tip, r1[(k + 1) % m], r1[k]))
        elif len(r0) > 1 and len(r1) == 1:
            tip = r1[0]
            m = len(r0)
            for k in range(m):
                bm.faces.new((r0[k], r0[(k + 1) % m], tip))
        elif len(r0) == len(r1) and len(r0) > 1:
            m = len(r0)
            for k in range(m):
                k2 = (k + 1) % m
                bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))

    finalize_faceted_mesh(bm, mesh)
    obj.data.materials.append(mat)
    # Preserve exact top and bottom razor blade tips while beveling body ridges & edges
    zs = [v.co.z for v in mesh.vertices]
    z_lo, z_hi = min(zs), max(zs)
    tips = {
        v.index
        for v in mesh.vertices
        if abs(v.co.z - z_lo) < 1e-5 or abs(v.co.z - z_hi) < 1e-5
    }
    apply_bevel(obj, bevel_width, bevel_segments, tip_indices=tips)
    return obj


def build_blade_assembly(
    spec: dict[str, Any],
    bp: dict[str, Any],
    materials: dict[str, bpy.types.Material],
    root: bpy.types.Object,
    scene: bpy.types.Scene,
) -> list[bpy.types.Object]:
    parent = bpy.data.objects.new("Blade_Assembled", None)
    scene.collection.objects.link(parent)
    parent.parent = root

    by_id = {p["id"]: p for p in spec["parts"]}
    stations_raw = bp["spineStations"]
    built: list[bpy.types.Object] = []

    # 1. Blade_Outer
    p_outer = by_id["Blade_Outer"]
    outer_stations = [
        (s["y"], s["halfW"], s["spineHalfZ"], s["edgeHalfZ"]) for s in stations_raw
    ]
    built.append(
        _build_lofted_diamond_blade(
            "Blade_Outer",
            outer_stations,
            materials[p_outer["material"]],
            p_outer["dimensions"]["bevel_width"],
            p_outer["dimensions"]["bevel_segments"],
            parent,
            scene,
        )
    )

    # 2. Blade_Inner_Core (strictly enclosed coaxial inner crystal)
    p_core = by_id["Blade_Inner_Core"]
    cd = p_core["dimensions"]
    wr, tr = cd["width_ratio"], cd["thickness_ratio"]
    y_top, y_bot = cd["top_y"], cd["bottom_y"]

    core_stations: list[tuple[float, float, float, float]] = [(y_top, 0.0, 0.0, 0.0)]
    for s in stations_raw:
        if y_bot < s["y"] < y_top:
            core_stations.append((s["y"], s["halfW"] * wr, s["spineHalfZ"] * tr, 0.0))
    # Ensure exact interior stations near tips so loft stays tapered and inside outer blade
    for y_extra in (y_top - 0.16, y_bot + 0.16):
        if not any(abs(st[0] - y_extra) < 0.04 for st in core_stations):
            hw, sz, _ = _interp_station(stations_raw, y_extra)
            core_stations.append((y_extra, hw * wr * 0.85, sz * tr * 0.85, 0.0))
    core_stations.append((y_bot, 0.0, 0.0, 0.0))
    core_stations.sort(key=lambda item: item[0], reverse=True)

    built.append(
        _build_lofted_diamond_blade(
            "Blade_Inner_Core",
            core_stations,
            materials[p_core["material"]],
            cd["bevel_width"],
            cd["bevel_segments"],
            parent,
            scene,
        )
    )

    # 3. Blade_Axis_Filament (luminous diamond-prism core filament)
    p_fil = by_id["Blade_Axis_Filament"]
    fd = p_fil["dimensions"]
    r = fd["radius"]
    fil_stations = [
        (fd["top_y"], 0.0, 0.0, 0.0),
        (fd["top_y"] - 0.08, r, r, 0.0),
        (fd["bottom_y"] + 0.08, r, r, 0.0),
        (fd["bottom_y"], 0.0, 0.0, 0.0),
    ]
    built.append(
        _build_lofted_diamond_blade(
            "Blade_Axis_Filament",
            fil_stations,
            materials[p_fil["material"]],
            0.0,
            0,
            parent,
            scene,
        )
    )

    return built
