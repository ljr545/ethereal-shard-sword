"""
Generate the single-source-of-truth `pipeline/parts.json` manifest from `assets/sword_blueprint.json`.

Following the Chase AI 6-step workflow:
- Every part declares exact ID, parent, owning Python builder module, material ID,
  transform, analytical expected 3D bounds (Three.js Y-up), explode vector,
  clearance constraints, and triangle budgets (highpoly + web).
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
BLUEPRINT_PATH = ROOT / "assets" / "sword_blueprint.json"
PARTS_OUT_PATH = ROOT / "pipeline" / "parts.json"


def compute_octahedron_world_bounds(
    pos: tuple[float, float, float],
    rot_z: float,
    scale: float,
    pos_len: float,
    neg_len: float,
    waist_r: float,
    axis: str = "x",
    rot_y: float = 0.0,
) -> dict[str, list[float]]:
    """Compute exact world-space AABB of an axis-aligned octahedron after scale + rotation + translation."""
    if axis == "x":
        local_verts = [
            (-neg_len, 0.0, 0.0),
            (pos_len, 0.0, 0.0),
            (0.0, waist_r, 0.0),
            (0.0, -waist_r, 0.0),
            (0.0, 0.0, waist_r),
            (0.0, 0.0, -waist_r),
        ]
    else:  # axis == "y"
        local_verts = [
            (0.0, pos_len, 0.0),
            (0.0, -neg_len, 0.0),
            (waist_r, 0.0, 0.0),
            (-waist_r, 0.0, 0.0),
            (0.0, 0.0, waist_r),
            (0.0, 0.0, -waist_r),
        ]

    cz, sz = math.cos(rot_z), math.sin(rot_z)
    cy, sy = math.cos(rot_y), math.sin(rot_y)
    xs, ys, zs = [], [], []
    for vx, vy, vz in local_verts:
        vx *= scale
        vy *= scale
        vz *= scale
        # Rotate Y first, then Z
        x1 = vx * cy + vz * sy
        y1 = vy
        z1 = -vx * sy + vz * cy
        x2 = x1 * cz - y1 * sz
        y2 = x1 * sz + y1 * cz
        z2 = z1
        xs.append(x2 + pos[0])
        ys.append(y2 + pos[1])
        zs.append(z2 + pos[2])

    return {
        "min": [round(min(xs), 6), round(min(ys), 6), round(min(zs), 6)],
        "max": [round(max(xs), 6), round(max(ys), 6), round(max(zs), 6)],
    }


def build_parts_manifest(bp: dict[str, Any]) -> dict[str, Any]:
    outline = bp["outlineWithThickness"]
    spine = bp["spineStations"]
    hilt = bp["hilt"]
    guards = bp["guards"]
    shards = bp["shards"]

    blade_min_x = min(p["x"] for p in outline)
    blade_max_x = max(p["x"] for p in outline)
    blade_min_y = min(p["y"] for p in outline)
    blade_max_y = max(p["y"] for p in outline)
    blade_max_z = max(s["spineHalfZ"] for s in spine)

    # Coaxial blade core spans strictly within the outer blade envelope
    core_y_min = round(blade_min_y + 0.14, 6)
    core_y_max = round(blade_max_y - 0.18, 6)
    core_width_ratio = 0.56
    core_thick_ratio = 0.56

    filament_y_min = round(blade_min_y + 0.16, 6)
    filament_y_max = round(blade_max_y - 0.20, 6)
    filament_radius = 0.0045

    hilt_upper = hilt["topY"] - hilt["waistY"]
    hilt_lower = hilt["waistY"] - hilt["bottomY"]
    hilt_waist_r = hilt["waistHalfWidth"]
    hilt_core_ratio = 0.58
    hilt_core_rot_y = round(math.radians(15.0), 6)

    materials = {
        "mat_quartz_outer": {
            "base_color": [0.82, 0.94, 1.0, 1.0],
            "roughness": 0.045,
            "ior": 1.544,
            "transmission": 0.94,
            "coat_weight": 0.85,
            "coat_roughness": 0.02,
            "emission_color": [0.45, 0.84, 1.0],
            "emission_strength": 0.04,
            "description": "High-clarity icy quartz crystal outer shell",
        },
        "mat_inner_core": {
            "base_color": [0.46, 0.84, 1.0, 1.0],
            "roughness": 0.12,
            "ior": 1.62,
            "transmission": 0.55,
            "coat_weight": 0.4,
            "coat_roughness": 0.06,
            "emission_color": [0.38, 0.82, 1.0],
            "emission_strength": 0.65,
            "description": "Coaxial refractive inner crystal energy core",
        },
        "mat_axis_filament": {
            "base_color": [0.92, 0.98, 1.0, 1.0],
            "roughness": 0.05,
            "ior": 1.5,
            "transmission": 0.0,
            "coat_weight": 0.0,
            "coat_roughness": 0.0,
            "emission_color": [0.86, 0.96, 1.0],
            "emission_strength": 3.5,
            "description": "Central crystalline spine filament",
        },
        "mat_hilt_crystal": {
            "base_color": [0.76, 0.90, 0.99, 1.0],
            "roughness": 0.06,
            "ior": 1.544,
            "transmission": 0.90,
            "coat_weight": 0.9,
            "coat_roughness": 0.02,
            "emission_color": [0.35, 0.78, 0.98],
            "emission_strength": 0.05,
            "description": "Faceted solid octahedron hilt crystal",
        },
        "mat_guard_crystal": {
            "base_color": [0.78, 0.93, 1.0, 1.0],
            "roughness": 0.05,
            "ior": 1.544,
            "transmission": 0.92,
            "coat_weight": 0.85,
            "coat_roughness": 0.02,
            "emission_color": [0.42, 0.86, 1.0],
            "emission_strength": 0.08,
            "description": "Tangent-splayed floating guard crystal",
        },
    }

    parts: list[dict[str, Any]] = []

    # 1. Blade Outer Shell
    parts.append(
        {
            "id": "Blade_Outer",
            "group": "blade_assembly",
            "parent": "Blade_Assembled",
            "module": "pipeline.builders.blade_part",
            "material": "mat_quartz_outer",
            "symmetry": "bilateral_x",
            "role": "outer_shell",
            "transform": {
                "position": [0.0, 0.0, 0.0],
                "rotation_rad": [0.0, 0.0, 0.0],
                "scale": [1.0, 1.0, 1.0],
            },
            "dimensions": {
                "top_y": round(blade_max_y, 6),
                "bottom_y": round(blade_min_y, 6),
                "max_half_width": round(blade_max_x, 6),
                "max_half_thickness": round(blade_max_z, 6),
                "bevel_width": 0.0014,
                "bevel_segments": 2,
            },
            "expected_bounds": {
                "min": [round(blade_min_x, 6), round(blade_min_y, 6), round(-blade_max_z, 6)],
                "max": [round(blade_max_x, 6), round(blade_max_y, 6), round(blade_max_z, 6)],
            },
            "explode_vector": [0.0, 0.28, 0.42],
            "web_tri_budget": 1200,
        }
    )

    # 2. Blade Coaxial Inner Core
    parts.append(
        {
            "id": "Blade_Inner_Core",
            "group": "blade_assembly",
            "parent": "Blade_Assembled",
            "module": "pipeline.builders.blade_part",
            "material": "mat_inner_core",
            "symmetry": "bilateral_x",
            "role": "inner_core",
            "enclosed_in": "Blade_Outer",
            "transform": {
                "position": [0.0, 0.0, 0.0],
                "rotation_rad": [0.0, 0.0, 0.0],
                "scale": [1.0, 1.0, 1.0],
            },
            "dimensions": {
                "top_y": core_y_max,
                "bottom_y": core_y_min,
                "width_ratio": core_width_ratio,
                "thickness_ratio": core_thick_ratio,
                "bevel_width": 0.0008,
                "bevel_segments": 1,
            },
            "expected_bounds": {
                "min": [
                    round(blade_min_x * core_width_ratio, 6),
                    core_y_min,
                    round(-blade_max_z * core_thick_ratio, 6),
                ],
                "max": [
                    round(blade_max_x * core_width_ratio, 6),
                    core_y_max,
                    round(blade_max_z * core_thick_ratio, 6),
                ],
            },
            "explode_vector": [0.0, 0.28, 0.0],
            "web_tri_budget": 600,
        }
    )

    # 3. Blade Axis Filament
    parts.append(
        {
            "id": "Blade_Axis_Filament",
            "group": "blade_assembly",
            "parent": "Blade_Assembled",
            "module": "pipeline.builders.blade_part",
            "material": "mat_axis_filament",
            "symmetry": "bilateral_x",
            "role": "axis_filament",
            "enclosed_in": "Blade_Inner_Core",
            "transform": {
                "position": [0.0, 0.0, 0.0],
                "rotation_rad": [0.0, 0.0, 0.0],
                "scale": [1.0, 1.0, 1.0],
            },
            "dimensions": {
                "top_y": filament_y_max,
                "bottom_y": filament_y_min,
                "radius": filament_radius,
            },
            "expected_bounds": {
                "min": [-filament_radius, filament_y_min, -filament_radius],
                "max": [filament_radius, filament_y_max, filament_radius],
            },
            "explode_vector": [0.0, 0.28, -0.32],
            "web_tri_budget": 160,
        }
    )

    # 4. Hilt Outer Octahedron
    hilt_bounds = compute_octahedron_world_bounds(
        pos=(0.0, hilt["waistY"], 0.0),
        rot_z=0.0,
        scale=1.0,
        pos_len=hilt_upper,
        neg_len=hilt_lower,
        waist_r=hilt_waist_r,
        axis="y",
    )
    parts.append(
        {
            "id": "Hilt_Outer",
            "group": "hilt_assembly",
            "parent": "Hilt_Group",
            "module": "pipeline.builders.hilt_part",
            "material": "mat_hilt_crystal",
            "symmetry": "bilateral_x",
            "role": "hilt_outer",
            "transform": {
                "position": [0.0, round(hilt["waistY"], 6), 0.0],
                "rotation_rad": [0.0, 0.0, 0.0],
                "scale": [1.0, 1.0, 1.0],
            },
            "dimensions": {
                "upper_length": round(hilt_upper, 6),
                "lower_length": round(hilt_lower, 6),
                "waist_radius": round(hilt_waist_r, 6),
                "axis": "y",
                "bevel_width": 0.0022,
                "bevel_segments": 2,
            },
            "expected_bounds": hilt_bounds,
            "explode_vector": [0.0, -0.45, 0.22],
            "web_tri_budget": 400,
        }
    )

    # 5. Hilt Coaxial Inner Core (rotated 15 deg around vertical Y)
    hilt_core_bounds = compute_octahedron_world_bounds(
        pos=(0.0, hilt["waistY"], 0.0),
        rot_z=0.0,
        scale=1.0,
        pos_len=hilt_upper * hilt_core_ratio,
        neg_len=hilt_lower * hilt_core_ratio,
        waist_r=hilt_waist_r * hilt_core_ratio,
        axis="y",
        rot_y=hilt_core_rot_y,
    )
    parts.append(
        {
            "id": "Hilt_Inner_Core",
            "group": "hilt_assembly",
            "parent": "Hilt_Group",
            "module": "pipeline.builders.hilt_part",
            "material": "mat_inner_core",
            "symmetry": "axial_y",
            "role": "hilt_core",
            "enclosed_in": "Hilt_Outer",
            "transform": {
                "position": [0.0, round(hilt["waistY"], 6), 0.0],
                "rotation_rad": [0.0, hilt_core_rot_y, 0.0],
                "scale": [1.0, 1.0, 1.0],
            },
            "dimensions": {
                "upper_length": round(hilt_upper * hilt_core_ratio, 6),
                "lower_length": round(hilt_lower * hilt_core_ratio, 6),
                "waist_radius": round(hilt_waist_r * hilt_core_ratio, 6),
                "axis": "y",
                "bevel_width": 0.0012,
                "bevel_segments": 1,
            },
            "expected_bounds": hilt_core_bounds,
            "explode_vector": [0.0, -0.45, -0.22],
            "web_tri_budget": 200,
        }
    )

    # 6. Six Disconnected Tangent-Splayed Guard Crystals
    for g in guards:
        idx1 = g["index"] + 1
        gx = g["position"]["x"]
        gy = g["position"]["y"]
        rot_z = g["rotationRad"]
        sc = g["scale"]
        bounds = compute_octahedron_world_bounds(
            pos=(gx, gy, 0.0),
            rot_z=rot_z,
            scale=sc,
            pos_len=g["outerLength"],
            neg_len=g["innerLength"],
            waist_r=g["waistRadius"],
            axis="x",
        )
        # Explode radially outward along each guard's pointing direction
        ex = round(math.cos(rot_z) * 0.42 + 0.24, 4)
        ey = round(math.sin(rot_z) * 0.42, 4)
        parts.append(
            {
                "id": f"Guard_Crystal_{idx1}",
                "group": "guards_assembly",
                "parent": "Guard_Group",
                "module": "pipeline.builders.guards_part",
                "material": "mat_guard_crystal",
                "symmetry": "asymmetric_plus_x",
                "role": "guard_crystal",
                "guard_index": g["index"],
                "transform": {
                    "position": [round(gx, 6), round(gy, 6), 0.0],
                    "rotation_rad": [0.0, 0.0, round(rot_z, 6)],
                    "scale": [sc, sc, sc],
                },
                "dimensions": {
                    "inner_length": round(g["innerLength"], 6),
                    "outer_length": round(g["outerLength"], 6),
                    "waist_radius": round(g["waistRadius"], 6),
                    "axis": "x",
                    "bevel_width": 0.0016,
                    "bevel_segments": 2,
                },
                "expected_bounds": bounds,
                "explode_vector": [ex, ey, 0.0],
                "web_tri_budget": 240,
            }
        )

    # 7. Thirty-One Symmetrical Acute Blade Shards
    for idx, shard in enumerate(shards):
        poly = shard["polygon"]
        cx = shard["centroid"]["x"]
        cy = shard["centroid"]["y"]
        xs = [p["x"] for p in poly]
        ys = [p["y"] for p in poly]
        max_hz = max(p["halfZ"] for p in poly)
        # Explode shards cleanly sideways & vertically according to role
        if shard["role"] == "left":
            ex_vec = [round(-0.45 + cx * 2.2, 4), round((cy - 0.75) * 0.22, 4), round(((idx % 3) - 1) * 0.14, 4)]
        elif shard["role"] == "right":
            ex_vec = [round(0.45 + cx * 2.2, 4), round((cy - 0.75) * 0.22, 4), round(((idx % 3) - 1) * 0.14, 4)]
        else:
            ex_vec = [0.0, round((cy - 0.75) * 0.28 + 0.18, 4), round(-0.24 if idx % 2 else 0.24, 4)]

        parts.append(
            {
                "id": shard["id"],
                "group": "shards_assembly",
                "parent": "Shards_Group",
                "module": "pipeline.builders.shards_part",
                "material": "mat_quartz_outer",
                "symmetry": "bilateral_x",
                "role": shard["role"],
                "pair_id": shard["pairId"],
                "shard_index": idx,
                "area_2d": shard["area"],
                "transform": {
                    "position": [round(cx, 6), round(cy, 6), 0.0],
                    "rotation_rad": [0.0, 0.0, 0.0],
                    "scale": [1.0, 1.0, 1.0],
                },
                "dimensions": {
                    "vertex_count_2d": len(poly),
                    "max_half_z": round(max_hz, 6),
                    "bevel_width": 0.0007,
                    "bevel_segments": 1,
                },
                "expected_bounds": {
                    "min": [round(min(xs), 6), round(min(ys), 6), round(-max_hz, 6)],
                    "max": [round(max(xs), 6), round(max(ys), 6), round(max_hz, 6)],
                },
                "explode_vector": ex_vec,
                "web_tri_budget": 160,
            }
        )

    manifest = {
        "schema_version": "1.0.0",
        "project": "Ethereal Shard Sword (Suixing - 100 Blade Shards)",
        "source_blueprint": "assets/sword_blueprint.json",
        "coordinate_system": {
            "canonical": "three_yup",
            "units": "meters",
            "blender_conversion": "three(x, y, z) -> blender(x, -z, y)",
            "symmetry_plane": "x = 0",
        },
        "global_rules": {
            "bounds_tolerance_m": 0.004,
            "min_blade_hilt_gap_m": 0.20,
            "min_disjoint_clearance_m": 0.010,
            "shard_area_tolerance_ratio": 0.005,
            "web_total_tri_budget": 20000,
        },
        "materials": materials,
        "parts": parts,
    }
    return manifest


def main() -> None:
    with open(BLUEPRINT_PATH, "r", encoding="utf-8") as f:
        bp = json.load(f)
    manifest = build_parts_manifest(bp)
    PARTS_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(PARTS_OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    print(f"[generate_parts_spec] Wrote {len(manifest['parts'])} parts -> {PARTS_OUT_PATH}")


if __name__ == "__main__":
    main()
