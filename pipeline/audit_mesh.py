"""
Post-build 3D Blender mesh & BVHTree collision auditor (Step 5a — Data Blind Audit).

Evaluates every generated Blender object against `pipeline/parts.json`:
- World-space AABB (mapped back to Three.js Y-up) vs `expected_bounds` within `bounds_tolerance_m`
- Manifold edge check, degenerate/zero-area face check, triangle count
- Real 3D BVHTree mesh-to-mesh overlap check across all disjoint solid parts
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import bpy
import bmesh
from mathutils.bvhtree import BVHTree

from .builders import blender_to_three


def _world_bmesh(obj: bpy.types.Object, depsgraph: bpy.types.Depsgraph) -> bmesh.types.BMesh:
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.transform(eval_obj.matrix_world)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    eval_obj.to_mesh_clear()
    return bm


def run_mesh_audit(spec: dict[str, Any], report_path: Path) -> dict[str, Any]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    tol = float(spec["global_rules"]["bounds_tolerance_m"])

    part_reports: list[dict[str, Any]] = []
    missing_parts: list[str] = []
    bounds_failures: list[dict[str, Any]] = []
    manifold_failures: list[dict[str, Any]] = []
    total_tris = 0
    group_tris: dict[str, int] = {}

    disjoint_ids = ["Blade_Outer", "Hilt_Outer"] + [f"Guard_Crystal_{i}" for i in range(1, 7)]
    disjoint_bvhs: dict[str, BVHTree] = {}

    for part in spec["parts"]:
        pid = part["id"]
        obj = bpy.data.objects.get(pid)
        if obj is None or obj.type != "MESH":
            missing_parts.append(pid)
            continue

        bm = _world_bmesh(obj, depsgraph)
        tri_count = len(bm.faces)
        total_tris += tri_count
        group_tris[part["group"]] = group_tris.get(part["group"], 0) + tri_count

        # Evaluated Three.js Y-up bounds
        pts_three = [blender_to_three(v.co.x, v.co.y, v.co.z) for v in bm.verts]
        xs = [p[0] for p in pts_three]
        ys = [p[1] for p in pts_three]
        zs = [p[2] for p in pts_three]
        actual_min = [round(min(xs), 6), round(min(ys), 6), round(min(zs), 6)]
        actual_max = [round(max(xs), 6), round(max(ys), 6), round(max(zs), 6)]

        exp = part["expected_bounds"]
        max_err = max(
            max(abs(actual_min[i] - exp["min"][i]) for i in range(3)),
            max(abs(actual_max[i] - exp["max"][i]) for i in range(3)),
        )
        bounds_ok = max_err <= tol
        if not bounds_ok:
            bounds_failures.append(
                {
                    "id": pid,
                    "max_err_m": round(max_err, 6),
                    "expected": exp,
                    "actual": {"min": actual_min, "max": actual_max},
                }
            )

        non_manifold = sum(1 for e in bm.edges if not e.is_manifold)
        zero_area = sum(1 for f in bm.faces if f.calc_area() < 1e-12)
        if non_manifold > 0:
            manifold_failures.append({"id": pid, "non_manifold_edges": non_manifold})

        if pid in disjoint_ids:
            disjoint_bvhs[pid] = BVHTree.FromBMesh(bm)

        part_reports.append(
            {
                "id": pid,
                "group": part["group"],
                "triangles": tri_count,
                "web_tri_budget": part["web_tri_budget"],
                "max_bounds_err_m": round(max_err, 6),
                "bounds_ok": bounds_ok,
                "non_manifold_edges": non_manifold,
                "zero_area_faces": zero_area,
            }
        )
        bm.free()

    # Real 3D BVH mesh-to-mesh collision check across all disjoint solid parts
    bvh_collisions: list[dict[str, Any]] = []
    keys = [k for k in disjoint_ids if k in disjoint_bvhs]
    for i in range(len(keys)):
        for j in range(i + 1, len(keys)):
            a, b = keys[i], keys[j]
            pairs = disjoint_bvhs[a].overlap(disjoint_bvhs[b])
            if pairs:
                bvh_collisions.append({"pair": f"{a}<->{b}", "overlapping_tri_pairs": len(pairs)})

    # Count blade shards
    shard_count = sum(1 for r in part_reports if r["group"] == "shards_assembly")
    max_bounds_err_global = max((r["max_bounds_err_m"] for r in part_reports), default=0.0)

    passed = (
        len(missing_parts) == 0
        and len(bounds_failures) == 0
        and len(manifold_failures) == 0
        and len(bvh_collisions) == 0
        and shard_count == 100
    )

    report = {
        "passed": passed,
        "summary": {
            "expected_part_count": len(spec["parts"]),
            "built_part_count": len(part_reports),
            "blade_shard_count": shard_count,
            "total_triangles_highpoly": total_tris,
            "group_triangles": group_tris,
            "max_bounds_err_m": round(max_bounds_err_global, 6),
            "bounds_tolerance_m": tol,
            "missing_parts": missing_parts,
            "bounds_failures_count": len(bounds_failures),
            "manifold_failures_count": len(manifold_failures),
            "bvh_3d_collisions": bvh_collisions,
        },
        "bounds_failures": bounds_failures,
        "manifold_failures": manifold_failures,
        "parts": part_reports,
    }

    report_path.parent.mkdir(parents=True, exist_ok=True)
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)

    return report
