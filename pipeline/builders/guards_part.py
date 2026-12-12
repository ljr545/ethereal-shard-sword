"""
Guards sub-assembly builder (Subagent Module 3).
Owns: Guard_Crystal_1 .. Guard_Crystal_6.
"""

from __future__ import annotations

from typing import Any
import bpy

from . import build_octahedron_object, three_euler_to_blender, three_to_blender


def build_guards_assembly(
    spec: dict[str, Any],
    materials: dict[str, bpy.types.Material],
    root: bpy.types.Object,
    scene: bpy.types.Scene,
) -> list[bpy.types.Object]:
    parent = bpy.data.objects.new("Guard_Group", None)
    scene.collection.objects.link(parent)
    parent.parent = root

    built: list[bpy.types.Object] = []
    for part in spec["parts"]:
        if part["group"] != "guards_assembly":
            continue
        dims = part["dimensions"]
        tr = part["transform"]
        obj = build_octahedron_object(
            name=part["id"],
            pos_len=dims["outer_length"],
            neg_len=dims["inner_length"],
            waist_r=dims["waist_radius"],
            axis=dims["axis"],
            mat=materials[part["material"]],
            bevel_width=dims["bevel_width"],
            bevel_segments=dims["bevel_segments"],
            parent=parent,
            scene=scene,
        )
        obj.location = three_to_blender(*tr["position"])
        obj.rotation_euler = three_euler_to_blender(tr["rotation_rad"])
        obj.scale = tuple(tr["scale"])
        built.append(obj)

    return built
