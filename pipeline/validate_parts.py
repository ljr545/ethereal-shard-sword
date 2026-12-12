"""
Pre-build pure-math & collision validator for `pipeline/parts.json` (Step 3 of workflow).

Runs in <1s WITHOUT Blender to catch coordinate errors, symmetry drift, containment
violations, floating-gap errors, and part-to-part collisions BEFORE invoking modeling agents.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
BLUEPRINT_PATH = ROOT / "assets" / "sword_blueprint.json"
PARTS_PATH = ROOT / "pipeline" / "parts.json"


def polygon_area_2d(pts: list[dict[str, float]]) -> float:
    area = 0.0
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        area += pts[i]["x"] * pts[j]["y"] - pts[j]["x"] * pts[i]["y"]
    return abs(area) * 0.5


def aabb_distance(a: dict[str, list[float]], b: dict[str, list[float]]) -> float:
    """Euclidean distance between two AABBs (0.0 if overlapping or touching)."""
    sq = 0.0
    for i in range(3):
        if a["max"][i] < b["min"][i]:
            d = b["min"][i] - a["max"][i]
            sq += d * d
        elif b["max"][i] < a["min"][i]:
            d = a["min"][i] - b["max"][i]
            sq += d * d
    return math.sqrt(sq)


def get_part_xy_polygon(part: dict[str, Any], bp: dict[str, Any]) -> list[tuple[float, float]]:
    """Return the exact CCW 2D XY silhouette convex/simple polygon of a disjoint part."""
    pid = part["id"]
    if pid == "Blade_Outer":
        return [(p["x"], p["y"]) for p in bp["outline2D"]]
    dims = part["dimensions"]
    pos = part["transform"]["position"]
    rot_z = part["transform"]["rotation_rad"][2]
    sc = part["transform"]["scale"][0]
    if dims.get("axis") == "y":
        local = [
            (0.0, dims["upper_length"]),
            (-dims["waist_radius"], 0.0),
            (0.0, -dims["lower_length"]),
            (dims["waist_radius"], 0.0),
        ]
    else:
        local = [
            (-dims["inner_length"], 0.0),
            (0.0, -dims["waist_radius"]),
            (dims["outer_length"], 0.0),
            (0.0, dims["waist_radius"]),
        ]
    cz, sz = math.cos(rot_z), math.sin(rot_z)
    return [
        (pos[0] + (x * cz - y * sz) * sc, pos[1] + (x * sz + y * cz) * sc)
        for x, y in local
    ]


def point_seg_dist(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx, dy = bx - ax, by - ay
    denom = dx * dx + dy * dy
    if denom <= 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denom))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def convex_polygons_sat_separated(
    poly_a: list[tuple[float, float]], poly_b: list[tuple[float, float]]
) -> bool:
    """True if two convex polygons are strictly separated by at least one edge normal."""
    for poly in (poly_a, poly_b):
        n = len(poly)
        for i in range(n):
            x1, y1 = poly[i]
            x2, y2 = poly[(i + 1) % n]
            nx, ny = -(y2 - y1), (x2 - x1)
            length = math.hypot(nx, ny)
            if length < 1e-12:
                continue
            nx /= length
            ny /= length
            projs_a = [p[0] * nx + p[1] * ny for p in poly_a]
            projs_b = [p[0] * nx + p[1] * ny for p in poly_b]
            if max(projs_a) < min(projs_b) or max(projs_b) < min(projs_a):
                return True
    return False


def polygons_min_edge_distance(
    poly_a: list[tuple[float, float]], poly_b: list[tuple[float, float]]
) -> float:
    best = float("inf")
    na, nb = len(poly_a), len(poly_b)
    for px, py in poly_a:
        for j in range(nb):
            ax, ay = poly_b[j]
            bx, by = poly_b[(j + 1) % nb]
            best = min(best, point_seg_dist(px, py, ax, ay, bx, by))
    for px, py in poly_b:
        for i in range(na):
            ax, ay = poly_a[i]
            bx, by = poly_a[(i + 1) % na]
            best = min(best, point_seg_dist(px, py, ax, ay, bx, by))
    return best


def aabb_overlap_depth(a: dict[str, list[float]], b: dict[str, list[float]]) -> float:
    """Positive minimum penetration depth if overlapping on all 3 axes, else 0.0."""
    overlaps = []
    for i in range(3):
        ov = min(a["max"][i], b["max"][i]) - max(a["min"][i], b["min"][i])
        if ov <= 0.0:
            return 0.0
        overlaps.append(ov)
    return min(overlaps)


def validate() -> dict[str, Any]:
    with open(PARTS_PATH, "r", encoding="utf-8") as f:
        spec = json.load(f)
    with open(BLUEPRINT_PATH, "r", encoding="utf-8") as f:
        bp = json.load(f)

    rules = spec["global_rules"]
    parts = spec["parts"]
    by_id = {p["id"]: p for p in parts}
    checks: list[dict[str, Any]] = []

    def record(name: str, passed: bool, detail: str) -> None:
        checks.append({"check": name, "passed": passed, "detail": detail})

    # 1. Unique IDs & valid material references
    ids = [p["id"] for p in parts]
    record(
        "unique_part_ids",
        len(ids) == len(set(ids)),
        f"{len(ids)} parts, {len(set(ids))} unique",
    )
    missing_mats = [p["id"] for p in parts if p["material"] not in spec["materials"]]
    record(
        "material_references",
        len(missing_mats) == 0,
        "all materials defined" if not missing_mats else f"missing: {missing_mats}",
    )

    # 2. Tip-to-tip floating gap between Blade_Outer and Hilt_Outer
    blade_bottom = by_id["Blade_Outer"]["expected_bounds"]["min"][1]
    hilt_top = by_id["Hilt_Outer"]["expected_bounds"]["max"][1]
    gap = blade_bottom - hilt_top
    record(
        "blade_hilt_floating_gap",
        gap >= rules["min_blade_hilt_gap_m"],
        f"gap = {gap:.4f} m (min required {rules['min_blade_hilt_gap_m']:.4f} m)",
    )

    # 3. Inner core containment checks
    for p in parts:
        host_id = p.get("enclosed_in")
        if not host_id:
            continue
        host = by_id[host_id]["expected_bounds"]
        inner = p["expected_bounds"]
        contained = all(
            inner["min"][i] >= host["min"][i] + 1e-4 and inner["max"][i] <= host["max"][i] - 1e-4
            for i in range(3)
        )
        record(
            f"containment:{p['id']}_in_{host_id}",
            contained,
            f"inner={inner['min']}..{inner['max']} vs host={host['min']}..{host['max']}",
        )

    # 4. Pairwise disjoint collision checks (AABB broadphase + exact SAT narrowphase)
    disjoint_ids = ["Blade_Outer", "Hilt_Outer"] + [f"Guard_Crystal_{i}" for i in range(1, 7)]
    polys = {pid: get_part_xy_polygon(by_id[pid], bp) for pid in disjoint_ids}
    min_clearance = float("inf")
    closest_pair = ""
    collisions = []
    for i in range(len(disjoint_ids)):
        for j in range(i + 1, len(disjoint_ids)):
            a_id, b_id = disjoint_ids[i], disjoint_ids[j]
            a_box = by_id[a_id]["expected_bounds"]
            b_box = by_id[b_id]["expected_bounds"]
            ov = aabb_overlap_depth(a_box, b_box)
            if ov > 0:
                if not convex_polygons_sat_separated(polys[a_id], polys[b_id]):
                    collisions.append(f"{a_id}<->{b_id} (SAT_INTERSECT)")
                    continue
            dist = polygons_min_edge_distance(polys[a_id], polys[b_id])
            if dist < min_clearance:
                min_clearance = dist
                closest_pair = f"{a_id}<->{b_id}"
    record(
        "disjoint_sat_clearance",
        len(collisions) == 0 and min_clearance >= rules["min_disjoint_clearance_m"],
        (
            f"zero collisions, min true clearance = {min_clearance:.4f} m ({closest_pair})"
            if not collisions
            else f"SAT collisions: {', '.join(collisions)}"
        ),
    )

    # 5. Bilateral symmetry of shard pairs
    pairs: dict[str, list[dict[str, Any]]] = {}
    for p in parts:
        if p.get("pair_id"):
            pairs.setdefault(p["pair_id"], []).append(p)
    max_sym_err = 0.0
    for pid, group in pairs.items():
        if len(group) != 2:
            max_sym_err = 999.0
            continue
        p0, p1 = group[0]["transform"]["position"], group[1]["transform"]["position"]
        err = max(abs(p0[0] + p1[0]), abs(p0[1] - p1[1]), abs(p0[2] - p1[2]))
        max_sym_err = max(max_sym_err, err)
    record(
        "shard_bilateral_symmetry",
        max_sym_err < 1e-5,
        f"{len(pairs)} shard pairs, max mirror error = {max_sym_err:.2e} m",
    )

    # 6. Conservation of 2D area (31 shards == full blade outline)
    blade_area = polygon_area_2d(bp["outline2D"])
    shards_area = sum(p["area_2d"] for p in parts if p["group"] == "shards_assembly")
    rel_err = abs(shards_area - blade_area) / blade_area
    record(
        "shard_area_conservation",
        rel_err <= rules["shard_area_tolerance_ratio"],
        f"shards={shards_area:.6f} vs blade={blade_area:.6f} (rel_err={rel_err:.4%})",
    )

    # 7. Web triangle budget check
    total_budget = sum(p["web_tri_budget"] for p in parts)
    record(
        "web_triangle_budget",
        total_budget <= rules["web_total_tri_budget"],
        f"sum of per-part budgets = {total_budget} <= {rules['web_total_tri_budget']}",
    )

    passed_all = all(c["passed"] for c in checks)
    return {"passed": passed_all, "part_count": len(parts), "checks": checks}


def main() -> None:
    report = validate()
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if not report["passed"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
