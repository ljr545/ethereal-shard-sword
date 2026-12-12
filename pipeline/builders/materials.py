"""
Material library builder for the 100-shard sword:
- Standard mode (`photoreal=False`): clean glTF-compatible Principled BSDF for WebGL export.
- Photoreal Cycles mode (`photoreal=True`): physical optical quartz with 3-channel Cauchy RGB
  chromatic dispersion, micro-polish roughness & growth-striation bump, Beer-Lambert physical
  Volume Absorption + subtle Volume Scatter, transparent caustic shadow rays, and internal
  cleavage fracture veil shader (ZERO fake self-glow on outer crystal!).
"""

from __future__ import annotations

from typing import Any
import bpy


def _build_photoreal_quartz_material(
    name: str,
    absorption_color: tuple[float, float, float] = (0.72, 0.90, 1.0),
    absorption_density: float = 3.2,
    scatter_density: float = 0.08,
    ior_center: float = 1.544,
    dispersion_delta: float = 0.011,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (1120, 0)

    # 1. Procedural 3D object-space coordinates for micro-polish variation & growth striations
    tex_coord = nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-920, 0)

    mapping = nodes.new("ShaderNodeMapping")
    mapping.location = (-720, 120)
    mapping.inputs["Scale"].default_value = (14.0, 14.0, 3.2)  # elongated along blade axis
    links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])

    noise_striation = nodes.new("ShaderNodeTexNoise")
    noise_striation.location = (-500, 140)
    noise_striation.inputs["Scale"].default_value = 9.0
    noise_striation.inputs["Detail"].default_value = 8.0
    noise_striation.inputs["Roughness"].default_value = 0.55
    links.new(mapping.outputs["Vector"], noise_striation.inputs["Vector"])

    # Micro-polish roughness map in [0.006 .. 0.032] (hand-polished optical quartz)
    rough_map = nodes.new("ShaderNodeMapRange")
    rough_map.location = (-260, 260)
    rough_map.inputs["From Min"].default_value = 0.25
    rough_map.inputs["From Max"].default_value = 0.75
    rough_map.inputs["To Min"].default_value = 0.006
    rough_map.inputs["To Max"].default_value = 0.032
    links.new(noise_striation.outputs["Fac"], rough_map.inputs["Value"])

    # Delicate natural quartz growth-striation micro-bump
    bump = nodes.new("ShaderNodeBump")
    bump.location = (-260, -20)
    bump.inputs["Strength"].default_value = 0.016
    bump.inputs["Distance"].default_value = 0.0015
    links.new(noise_striation.outputs["Fac"], bump.inputs["Height"])

    # 2. Three-channel Cauchy RGB Dispersion Glass (R/G/B slightly shifted IOR -> authentic prism fire!)
    channels = [
        ("Glass_R", (1.0, 0.0, 0.0, 1.0), ior_center - dispersion_delta, 240),
        ("Glass_G", (0.0, 1.0, 0.0, 1.0), ior_center, 40),
        ("Glass_B", (0.0, 0.0, 1.0, 1.0), ior_center + dispersion_delta * 1.25, -160),
    ]
    glass_nodes = []
    for label, col, ior_val, y_pos in channels:
        g = nodes.new("ShaderNodeBsdfGlass")
        g.name = label
        g.location = (60, y_pos)
        g.distribution = "MULTI_GGX"
        g.inputs["Color"].default_value = col
        g.inputs["IOR"].default_value = ior_val
        links.new(rough_map.outputs["Result"], g.inputs["Roughness"])
        links.new(bump.outputs["Normal"], g.inputs["Normal"])
        glass_nodes.append(g)

    add_rg = nodes.new("ShaderNodeAddShader")
    add_rg.location = (320, 140)
    links.new(glass_nodes[0].outputs["BSDF"], add_rg.inputs[0])
    links.new(glass_nodes[1].outputs["BSDF"], add_rg.inputs[1])

    add_rgb = nodes.new("ShaderNodeAddShader")
    add_rgb.location = (520, 40)
    links.new(add_rg.outputs["Shader"], add_rgb.inputs[0])
    links.new(glass_nodes[2].outputs["BSDF"], add_rgb.inputs[1])

    # 3. Clean caustic-friendly shadow pass (shadow rays see near-clear transmission instead of solid black)
    light_path = nodes.new("ShaderNodeLightPath")
    light_path.location = (480, 320)

    transp = nodes.new("ShaderNodeBsdfTransparent")
    transp.location = (520, -180)
    transp.inputs["Color"].default_value = (0.94, 0.97, 1.0, 1.0)

    mix_shadow = nodes.new("ShaderNodeMixShader")
    mix_shadow.location = (820, 80)
    links.new(light_path.outputs["Is Shadow Ray"], mix_shadow.inputs["Fac"])
    links.new(add_rgb.outputs["Shader"], mix_shadow.inputs[1])
    links.new(transp.outputs["BSDF"], mix_shadow.inputs[2])
    links.new(mix_shadow.outputs["Shader"], out.inputs["Surface"])

    # 4. Real Beer-Lambert physical volume absorption + ultra-subtle internal scatter
    vol_abs = nodes.new("ShaderNodeVolumeAbsorption")
    vol_abs.location = (520, -360)
    vol_abs.inputs["Color"].default_value = (*absorption_color, 1.0)
    vol_abs.inputs["Density"].default_value = absorption_density

    vol_scat = nodes.new("ShaderNodeVolumeScatter")
    vol_scat.location = (520, -520)
    vol_scat.inputs["Color"].default_value = (0.86, 0.96, 1.0, 1.0)
    vol_scat.inputs["Density"].default_value = scatter_density
    vol_scat.inputs["Anisotropy"].default_value = 0.78

    add_vol = nodes.new("ShaderNodeAddShader")
    add_vol.location = (820, -420)
    links.new(vol_abs.outputs["Volume"], add_vol.inputs[0])
    links.new(vol_scat.outputs["Volume"], add_vol.inputs[1])
    links.new(add_vol.outputs["Shader"], out.inputs["Volume"])

    return mat


def build_internal_cleavage_material() -> bpy.types.Material:
    """Thin internal natural-quartz fracture/cleavage plane shader (glinting refractive veil)."""
    mat = bpy.data.materials.new(name="mat_internal_cleavage")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (620, 0)

    fresnel = nodes.new("ShaderNodeLayerWeight")
    fresnel.location = (-80, 180)
    fresnel.inputs["Blend"].default_value = 0.35

    transp = nodes.new("ShaderNodeBsdfTransparent")
    transp.location = (120, 60)
    transp.inputs["Color"].default_value = (0.98, 0.99, 1.0, 1.0)

    glossy = nodes.new("ShaderNodeBsdfGlossy")
    glossy.location = (120, -120)
    glossy.inputs["Color"].default_value = (0.84, 0.95, 1.0, 1.0)
    glossy.inputs["Roughness"].default_value = 0.055

    mix = nodes.new("ShaderNodeMixShader")
    mix.location = (380, 0)
    links.new(fresnel.outputs["Facing"], mix.inputs["Fac"])
    links.new(transp.outputs["BSDF"], mix.inputs[1])
    links.new(glossy.outputs["BSDF"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return mat


def build_materials(spec: dict[str, Any], photoreal: bool = False) -> dict[str, bpy.types.Material]:
    """Create materials for all IDs in parts.json (glTF-safe Principled or Cycles Photoreal Quartz)."""
    materials: dict[str, bpy.types.Material] = {}

    if photoreal:
        materials["mat_quartz_outer"] = _build_photoreal_quartz_material(
            "mat_quartz_outer",
            absorption_color=(0.74, 0.91, 1.0),
            absorption_density=3.1,
            scatter_density=0.07,
            ior_center=1.544,
            dispersion_delta=0.012,
        )
        materials["mat_hilt_crystal"] = _build_photoreal_quartz_material(
            "mat_hilt_crystal",
            absorption_color=(0.68, 0.88, 1.0),
            absorption_density=2.6,
            scatter_density=0.09,
            ior_center=1.548,
            dispersion_delta=0.013,
        )
        materials["mat_guard_crystal"] = _build_photoreal_quartz_material(
            "mat_guard_crystal",
            absorption_color=(0.76, 0.92, 1.0),
            absorption_density=3.4,
            scatter_density=0.06,
            ior_center=1.544,
            dispersion_delta=0.012,
        )
        materials["mat_inner_core"] = _build_photoreal_quartz_material(
            "mat_inner_core",
            absorption_color=(0.32, 0.72, 1.0),
            absorption_density=6.5,
            scatter_density=0.22,
            ior_center=1.66,
            dispersion_delta=0.018,
        )
        # Delicate platinum-ice central filament (restrained luminance, never washes out dark facets)
        fil_mat = bpy.data.materials.new(name="mat_axis_filament")
        fil_mat.use_nodes = True
        fnodes = fil_mat.node_tree.nodes
        flinks = fil_mat.node_tree.links
        fnodes.clear()
        fout = fnodes.new("ShaderNodeOutputMaterial")
        fbsdf = fnodes.new("ShaderNodeBsdfPrincipled")
        fbsdf.inputs["Base Color"].default_value = (0.92, 0.97, 1.0, 1.0)
        fbsdf.inputs["Metallic"].default_value = 0.85
        fbsdf.inputs["Roughness"].default_value = 0.08
        if "Emission Color" in fbsdf.inputs:
            fbsdf.inputs["Emission Color"].default_value = (0.78, 0.93, 1.0, 1.0)
            fbsdf.inputs["Emission Strength"].default_value = 1.2
        flinks.new(fbsdf.outputs["BSDF"], fout.inputs["Surface"])
        materials["mat_axis_filament"] = fil_mat
        materials["mat_internal_cleavage"] = build_internal_cleavage_material()
        return materials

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
