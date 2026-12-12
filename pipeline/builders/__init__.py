"""Shared coordinate and geometry primitives for modular headless Blender builders."""

from __future__ import annotations

import math
import bpy
import bmesh
from mathutils import Vector, Euler


def three_to_blender(tx: float, ty: float, tz: float) -> Vector:
    """Exact inverse of glTF Y-up export: Three (x, y, z) -> Blender (x, -z, y)."""
    return Vector((tx, -tz, ty))


def blender_to_three(bx: float, by: float, bz: float) -> tuple[float, float, float]:
    """Exact glTF Y-up mapping: Blender (x, y, z) -> Three (x, z, -y)."""
    return (bx, bz, -by)


def three_euler_to_blender(rot_rad: list[float]) -> Euler:
    """Convert canonical Three.js Euler [rx, ry, rz] (for single-axis specs) to Blender Euler."""
    rx, ry, rz = rot_rad
    return Euler((rx, -rz, ry), "XYZ")


def apply_bevel(
    obj: bpy.types.Object,
    width: float,
    segments: int = 2,
    tip_indices: set[int] | None = None,
) -> None:
    """Apply a crisp jewel chamfer via bmesh while optionally keeping razor tip poles exact."""
    if width <= 0 or segments <= 0:
        return
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()

    tip_set = tip_indices or set()
    angle_rad = math.radians(18.0)
    target_edges = [
        e
        for e in bm.edges
        if len(e.link_faces) == 2
        and e.calc_face_angle(0.0) >= angle_rad
        and e.verts[0].index not in tip_set
        and e.verts[1].index not in tip_set
    ]
    if target_edges:
        bmesh.ops.bevel(
            bm,
            geom=target_edges,
            offset=width,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        obj.data.polygons.foreach_set("use_smooth", [False] * len(obj.data.polygons))
        obj.data.update()
    bm.free()


def finalize_faceted_mesh(bm: bmesh.types.BMesh, mesh: bpy.types.Mesh) -> None:
    """Recalculate outward normals, write flat-shaded crystal faces, and free bmesh."""
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [False] * len(mesh.polygons))
    mesh.update()


def build_octahedron_object(
    name: str,
    pos_len: float,
    neg_len: float,
    waist_r: float,
    axis: str,
    mat: bpy.types.Material,
    bevel_width: float,
    bevel_segments: int,
    parent: bpy.types.Object,
    scene: bpy.types.Scene,
) -> bpy.types.Object:
    """Build a watertight 3D faceted octahedron oriented along Three.js 'x' or 'y'."""
    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.parent = parent

    bm = bmesh.new()
    if axis == "y":
        v_top = bm.verts.new(three_to_blender(0.0, pos_len, 0.0))
        v_bot = bm.verts.new(three_to_blender(0.0, -neg_len, 0.0))
        ring = [
            bm.verts.new(three_to_blender(waist_r, 0.0, 0.0)),
            bm.verts.new(three_to_blender(0.0, 0.0, waist_r)),
            bm.verts.new(three_to_blender(-waist_r, 0.0, 0.0)),
            bm.verts.new(three_to_blender(0.0, 0.0, -waist_r)),
        ]
    else:  # axis == "x"
        v_top = bm.verts.new(three_to_blender(pos_len, 0.0, 0.0))
        v_bot = bm.verts.new(three_to_blender(-neg_len, 0.0, 0.0))
        ring = [
            bm.verts.new(three_to_blender(0.0, waist_r, 0.0)),
            bm.verts.new(three_to_blender(0.0, 0.0, waist_r)),
            bm.verts.new(three_to_blender(0.0, -waist_r, 0.0)),
            bm.verts.new(three_to_blender(0.0, 0.0, -waist_r)),
        ]

    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((v_top, ring[i], ring[j]))
        bm.faces.new((v_bot, ring[j], ring[i]))

    finalize_faceted_mesh(bm, mesh)
    obj.data.materials.append(mat)
    # Identify the two sharp pole vertices so beveling chamfers the waist without blunting tips
    axis_idx = 2 if axis == "y" else 0  # Three Y -> Blender Z (2); Three X -> Blender X (0)
    coords = [v.co[axis_idx] for v in mesh.vertices]
    lo, hi = min(coords), max(coords)
    tips = {
        v.index
        for v in mesh.vertices
        if abs(v.co[axis_idx] - lo) < 1e-5 or abs(v.co[axis_idx] - hi) < 1e-5
    }
    apply_bevel(obj, bevel_width, bevel_segments, tip_indices=tips)
    return obj
