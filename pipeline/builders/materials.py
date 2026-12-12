"""Material library builder driven purely by `pipeline/parts.json['materials']`."""

from __future__ import annotations

from typing import Any
import bpy


def build_materials(spec: dict[str, Any]) -> dict[str, bpy.types.Material]:
    """Create glTF-compatible Principled BSDF materials for all material IDs in parts.json."""
    materials: dict[str, bpy.types.Material] = {}

    for mat_id, cfg in spec["materials"].items():
        mat = bpy.data.materials.new(name=mat_id)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        links = mat.node_tree.links
        nodes.clear()

        out = nodes.new("ShaderNodeOutputMaterial")
        out.location = (320, 0)

        bsdf = nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.location = (0, 0)
        bsdf.inputs["Base Color"].default_value = tuple(cfg["base_color"])
        bsdf.inputs["Roughness"].default_value = float(cfg["roughness"])
        bsdf.inputs["IOR"].default_value = float(cfg["ior"])

        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = float(cfg["transmission"])
        elif "Transmission" in bsdf.inputs:
            bsdf.inputs["Transmission"].default_value = float(cfg["transmission"])

        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = float(cfg["coat_weight"])
            bsdf.inputs["Coat Roughness"].default_value = float(cfg["coat_roughness"])

        if "Emission Color" in bsdf.inputs and cfg.get("emission_strength", 0.0) > 0.0:
            ec = cfg["emission_color"]
            bsdf.inputs["Emission Color"].default_value = (ec[0], ec[1], ec[2], 1.0)
            bsdf.inputs["Emission Strength"].default_value = float(cfg["emission_strength"])

        links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        materials[mat_id] = mat

    return materials
