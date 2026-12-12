"""
Shards sub-assembly builder (Subagent Module 4).
Owns: all 31 symmetrical acute crystal blade shards under Shards_Group.
"""

from __future__ import annotations

from typing import Any
import bpy
import bmesh

from . import apply_bevel, finalize_faceted_mesh, three_to_blender


def build_shards_assembly(
    spec: dict[str, Any],
    bp: dict[str, Any],
    materials: dict[str, bpy.types.Material],
    root: bpy.types.Object,
    scene: bpy.types.Scene,
) -> list[bpy.types.Object]:
    parent = bpy.data.objects.new("Shards_Group", None)
    scene.collection.objects.link(parent)
    parent.parent = root

    bp_shards = {s["id"]: s for s in bp["shards"]}
    built: list[bpy.types.Object] = []

    for part in spec["parts"]:
        if part["group"] != "shards_assembly":
            continue
        shard = bp_shards[part["id"]]
        poly = shard["polygon"]
        cx, cy = shard["centroid"]["x"], shard["centroid"]["y"]
        dims = part["dimensions"]

        mesh = bpy.data.meshes.new(f"{part['id']}_Mesh")
        obj = bpy.data.objects.new(part["id"], mesh)
        scene.collection.objects.link(obj)
        obj.parent = parent
        obj.location = three_to_blender(cx, cy, 0.0)

        bm = bmesh.new()
        front_verts: list[bmesh.types.BMVert] = []
        back_verts: list[bmesh.types.BMVert] = []
        is_pinched: list[bool] = []

        for pt in poly:
            lx = pt["x"] - cx
            ly = pt["y"] - cy
            hz = max(0.0, pt["halfZ"])
            if hz < 1e-5:
                v = bm.verts.new(three_to_blender(lx, ly, 0.0))
                front_verts.append(v)
                back_verts.append(v)
                is_pinched.append(True)
            else:
                front_verts.append(bm.verts.new(three_to_blender(lx, ly, hz)))
                back_verts.append(bm.verts.new(three_to_blender(lx, ly, -hz)))
                is_pinched.append(False)

        n = len(poly)
        # Front face (CCW in Three.js -> outward +Z)
        try:
            bm.faces.new(front_verts)
        except ValueError:
            pass
        # Back face (reversed winding -> outward -Z)
        try:
            bm.faces.new(list(reversed(back_verts)))
        except ValueError:
            pass

        # Side walls around perimeter
        for i in range(n):
            j = (i + 1) % n
            if is_pinched[i] and is_pinched[j]:
                continue
            elif is_pinched[i]:
                verts = (front_verts[i], back_verts[j], front_verts[j])
            elif is_pinched[j]:
                verts = (front_verts[i], back_verts[i], front_verts[j])
            else:
                verts = (front_verts[i], back_verts[i], back_verts[j], front_verts[j])
            try:
                bm.faces.new(verts)
            except ValueError:
                pass

        finalize_faceted_mesh(bm, mesh)
        obj.data.materials.append(materials[part["material"]])
        apply_bevel(obj, dims["bevel_width"], dims["bevel_segments"])
        built.append(obj)

    return built
