"""
One-click Google Colab GPU (L4 / G4 / T4) Cycles OptiX 4K Render Script for the 100-Shard Sword.

How to run in your connected Colab notebook (`suixing_sword_100shards_blender_render.ipynb`):
  1. Upload `pipeline/output/colab_sword_100shards.zip` to Colab `/content/`.
  2. Run in a cell:
       !unzip -o /content/colab_sword_100shards.zip -d /content/sword100
       !python3 /content/sword100/pipeline/colab_render_100shards.py --samples 256 --res 2048
  3. Download `/content/sword100_4k_renders.zip` from Colab Files panel.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

BLENDER_VERSION = "4.3.2"
BLENDER_TARBALL = f"blender-{BLENDER_VERSION}-linux-x64.tar.xz"
BLENDER_URL = f"https://download.blender.org/release/Blender4.3/{BLENDER_TARBALL}"
BLENDER_DIR = Path("/content/blender")


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print(f"[colab-render] $ {' '.join(cmd)}", flush=True)
    subprocess.run(cmd, cwd=str(cwd) if cwd else None, check=True)


def ensure_blender() -> Path:
    blender_bin = BLENDER_DIR / "blender"
    if blender_bin.exists():
        return blender_bin

    tar_path = Path("/content") / BLENDER_TARBALL
    if not tar_path.exists():
        print(f"[colab-render] Downloading {BLENDER_URL}...", flush=True)
        urllib.request.urlretrieve(BLENDER_URL, tar_path)

    extract_root = Path("/content/blender_tmp")
    if extract_root.exists():
        shutil.rmtree(extract_root)
    extract_root.mkdir(parents=True, exist_ok=True)
    run(["tar", "-xf", str(tar_path), "-C", str(extract_root)])

    unpacked = next(extract_root.glob("blender-*"))
    if BLENDER_DIR.exists():
        shutil.rmtree(BLENDER_DIR)
    shutil.move(str(unpacked), str(BLENDER_DIR))
    shutil.rmtree(extract_root, ignore_errors=True)
    return blender_bin


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--samples", type=int, default=256)
    parser.add_argument("--res", type=int, default=2048)
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    run(["nvidia-smi"])
    blender_bin = ensure_blender()

    run(
        [
            str(blender_bin),
            "--background",
            "--python-exit-code",
            "1",
            "--python",
            str(repo_root / "pipeline" / "assemble.py"),
            "--",
            "--build",
            "--audit",
            "--colab-hq",
            "--samples",
            str(args.samples),
            "--res",
            str(args.res),
            "--export",
        ],
        cwd=repo_root,
    )

    out_zip = Path("/content/sword100_photoreal_4k_renders")
    renders_dir = repo_root / "pipeline" / "output" / "renders"
    shutil.make_archive(str(out_zip), "zip", str(renders_dir))
    print(f"[colab-render] Done! Packaged Photoreal 4K renders -> {out_zip}.zip", flush=True)


if __name__ == "__main__":
    main()
