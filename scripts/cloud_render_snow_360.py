#!/usr/bin/env python3
"""
One-Click Multi-GPU Linux Cloud Renderer for Suixing Sword 360° Snow Peak (Blender 5.3 Cycles OptiX)

Works on AutoDL, RunPod, Vast.ai, Google Colab, or any Linux NVIDIA GPU host.
Automatically:
  1. Downloads & extracts Blender 5.3.0 Linux (auto-failover: Aliyun -> Tsinghua TUNA -> Official)
  2. Detects all available NVIDIA GPUs and shards frames in parallel (1 OptiX worker per GPU)
  3. Supports breakpoint resume (skips already-rendered frames)
  4. Encodes final 2K (2560x1440) 24fps H.264 MP4 (`sword_snow_360_2k.mp4`)

Quick Start on Cloud GPU:
  # 1) Render 3 proof frames (assembled / dispersed / flash) first (~15-35s on RTX 4090/5090)
  python3 cloud_render_snow_360.py --blend suixing_snow_peak_360_packed.blend --mode proofs --samples 96

  # 2) Render full 240-frame 10s 2K 24fps video + auto-encode MP4
  python3 cloud_render_snow_360.py --blend suixing_snow_peak_360_packed.blend --mode full --samples 96
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

BLENDER_VERSION = "5.3.0"
BLENDER_TARBALL = f"blender-{BLENDER_VERSION}-linux-x64.tar.xz"
MIRROR_URLS = {
    "cn": [
        f"https://mirrors.aliyun.com/blender/release/Blender5.3/{BLENDER_TARBALL}",
        f"https://mirrors.tuna.tsinghua.edu.cn/blender/release/Blender5.3/{BLENDER_TARBALL}",
        f"https://download.blender.org/release/Blender5.3/{BLENDER_TARBALL}",
    ],
    "global": [
        f"https://download.blender.org/release/Blender5.3/{BLENDER_TARBALL}",
        f"https://mirrors.tuna.tsinghua.edu.cn/blender/release/Blender5.3/{BLENDER_TARBALL}",
    ],
}

PROOF_FRAMES = [
    ("proof_01_assembled.png", 226),
    ("proof_02_dispersed.png", 108),
    ("proof_03_flash.png", 162),
]

WORKER_PY = r'''
import json
import os
import sys
import time
import bpy

argv = sys.argv[sys.argv.index("--") + 1 :]
cfg = json.loads(argv[0])

scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = int(cfg["samples"])
scene.render.resolution_x = 2560
scene.render.resolution_y = 1440
scene.render.resolution_percentage = int(cfg["res_scale"])

prefs = bpy.context.preferences.addons["cycles"].preferences
gpu_ok = False
for backend in ("OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        activated = []
        for dev in prefs.devices:
            if dev.type == backend:
                dev.use = True
                activated.append(dev.name)
            else:
                dev.use = False
        if activated:
            scene.cycles.device = "GPU"
            gpu_ok = True
            print(f"[worker-gpu{cfg['gpu_id']}] {backend} enabled: {', '.join(activated)}", flush=True)
            break
    except Exception as exc:
        print(f"[worker-gpu{cfg['gpu_id']}] {backend} init err: {exc}", flush=True)

if not gpu_ok:
    scene.cycles.device = "CPU"
    print(f"[worker-gpu{cfg['gpu_id']}] WARNING: CPU fallback!", flush=True)

tasks = cfg["tasks"]
for idx, (frame, out_path) in enumerate(tasks, 1):
    if os.path.exists(out_path) and os.path.getsize(out_path) > 10240 and not cfg["overwrite"]:
        print(f"[worker-gpu{cfg['gpu_id']}] Skip existing frame {frame} -> {out_path}", flush=True)
        continue
    t0 = time.time()
    scene.frame_set(int(frame))
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    dt = time.time() - t0
    print(f"[worker-gpu{cfg['gpu_id']}] ({idx}/{len(tasks)}) Frame {frame:03d} -> {os.path.basename(out_path)} in {dt:.1f}s", flush=True)
'''


def log(msg: str) -> None:
    print(f"[cloud-360] {msg}", flush=True)


def detect_gpus(explicit: str | None) -> list[int]:
    if explicit:
        return [int(x.strip()) for x in explicit.split(",") if x.strip()]
    try:
        out = subprocess.check_output(["nvidia-smi", "-L"], text=True)
        ids = [i for i, line in enumerate(out.strip().splitlines()) if "GPU " in line]
        if ids:
            log(f"Detected {len(ids)} NVIDIA GPU(s):\n{out.strip()}")
            return ids
    except Exception:
        pass
    log("No nvidia-smi output; defaulting to single device [0]")
    return [0]


def ensure_blender(install_dir: Path, mirror: str, explicit_bin: str | None) -> Path:
    if explicit_bin:
        p = Path(explicit_bin)
        if not p.exists():
            raise FileNotFoundError(f"Blender binary not found: {p}")
        return p

    blender_bin = install_dir / "blender"
    if blender_bin.exists():
        log(f"Using cached Blender -> {blender_bin}")
        return blender_bin

    install_dir.parent.mkdir(parents=True, exist_ok=True)
    tar_path = install_dir.parent / BLENDER_TARBALL
    if not tar_path.exists() or tar_path.stat().st_size < 100_000_000:
        urls = MIRROR_URLS["cn"] if mirror in ("auto", "cn") else MIRROR_URLS["global"]
        downloaded = False
        for url in urls:
            try:
                log(f"Downloading Blender {BLENDER_VERSION} from {url} ...")
                if shutil.which("curl"):
                    subprocess.run(["curl", "-fL", "--retry", "3", "-o", str(tar_path), url], check=True)
                elif shutil.which("wget"):
                    subprocess.run(["wget", "-O", str(tar_path), url], check=True)
                else:
                    urllib.request.urlretrieve(url, tar_path)
                if tar_path.exists() and tar_path.stat().st_size > 100_000_000:
                    downloaded = True
                    break
            except Exception as exc:
                log(f"Mirror failed ({exc}), trying next...")
        if not downloaded:
            raise RuntimeError("Failed to download Blender 5.3.0 Linux tarball from all mirrors.")

    tmp_dir = install_dir.parent / "_blender_extract_tmp"
    if tmp_dir.exists():
        shutil.rmtree(tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    log(f"Extracting {tar_path.name} ...")
    subprocess.run(["tar", "-xf", str(tar_path), "-C", str(tmp_dir)], check=True)
    unpacked = next(tmp_dir.glob("blender-*"))
    if install_dir.exists():
        shutil.rmtree(install_dir)
    shutil.move(str(unpacked), str(install_dir))
    shutil.rmtree(tmp_dir, ignore_errors=True)
    log(f"Blender {BLENDER_VERSION} ready -> {blender_bin}")
    return blender_bin


def encode_mp4(frames_dir: Path, out_mp4: Path, fps: int = 24) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        log("WARNING: ffmpeg not found on PATH. Install via `apt-get update && apt-get install -y ffmpeg` and encode manually:")
        log(f"  ffmpeg -y -framerate {fps} -i {frames_dir}/frame_%04d.png -c:v libx264 -profile:v high -crf 16 -pix_fmt yuv420p -movflags +faststart {out_mp4}")
        return
    cmd = [
        ffmpeg,
        "-y",
        "-framerate",
        str(fps),
        "-i",
        str(frames_dir / "frame_%04d.png"),
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-preset",
        "slow",
        "-crf",
        "16",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(out_mp4),
    ]
    log(f"Encoding 2K 24fps MP4 -> {out_mp4}")
    subprocess.run(cmd, check=True)
    size_mb = out_mp4.stat().st_size / (1024 * 1024)
    log(f"DONE! Video ready -> {out_mp4} ({size_mb:.2f} MB)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Multi-GPU Cloud Blender 5.3 Cycles Renderer")
    parser.add_argument("--blend", default="suixing_snow_peak_360_packed.blend", help="Path to packed .blend file")
    parser.add_argument("--mode", choices=("proofs", "full"), default="proofs")
    parser.add_argument("--samples", type=int, default=96)
    parser.add_argument("--res-scale", type=int, default=100, help="100 = 2560x1440")
    parser.add_argument("--start-frame", type=int, default=1)
    parser.add_argument("--end-frame", type=int, default=240)
    parser.add_argument("--out-dir", default="cloud_out")
    parser.add_argument("--blender-dir", default="/root/blender-5.3.0")
    parser.add_argument("--blender-bin", default=None)
    parser.add_argument("--mirror", choices=("auto", "cn", "global"), default="auto")
    parser.add_argument("--gpu-ids", default=None, help="Comma-separated GPU indices, e.g. 0,1,2,3")
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args()

    blend_path = Path(args.blend).resolve()
    if not blend_path.exists():
        raise FileNotFoundError(f"Blend file not found: {blend_path}")

    out_root = Path(args.out_dir).resolve()
    out_root.mkdir(parents=True, exist_ok=True)
    blender_bin = ensure_blender(Path(args.blender_dir), args.mirror, args.blender_bin)
    gpus = detect_gpus(args.gpu_ids)

    if args.mode == "proofs":
        proofs_dir = out_root / "proofs"
        proofs_dir.mkdir(parents=True, exist_ok=True)
        all_tasks = [(frame, str(proofs_dir / fname)) for fname, frame in PROOF_FRAMES]
    else:
        frames_dir = out_root / "frames"
        frames_dir.mkdir(parents=True, exist_ok=True)
        all_tasks = [
            (f, str(frames_dir / f"frame_{f:04d}.png"))
            for f in range(args.start_frame, args.end_frame + 1)
        ]

    # Round-robin shard across all GPUs so heavy & light frames balance evenly
    shards: dict[int, list[tuple[int, str]]] = {gid: [] for gid in gpus}
    for i, task in enumerate(all_tasks):
        gid = gpus[i % len(gpus)]
        shards[gid].append(task)

    import json

    t0 = time.time()
    with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False) as tf:
        tf.write(WORKER_PY)
        worker_script = tf.name

    procs: list[tuple[int, subprocess.Popen]] = []
    try:
        for gid, tasks in shards.items():
            if not tasks:
                continue
            env = os.environ.copy()
            env["CUDA_VISIBLE_DEVICES"] = str(gid)
            cfg = json.dumps(
                {
                    "gpu_id": gid,
                    "samples": args.samples,
                    "res_scale": args.res_scale,
                    "overwrite": args.overwrite,
                    "tasks": tasks,
                }
            )
            cmd = [
                str(blender_bin),
                "-b",
                str(blend_path),
                "--python-exit-code",
                "1",
                "--python",
                worker_script,
                "--",
                cfg,
            ]
            log(f"Launching GPU {gid} worker ({len(tasks)} frames)...")
            procs.append((gid, subprocess.Popen(cmd, env=env)))

        failed = []
        for gid, proc in procs:
            rc = proc.wait()
            if rc != 0:
                failed.append((gid, rc))
        if failed:
            raise RuntimeError(f"Worker failure(s): {failed}")
    finally:
        try:
            os.unlink(worker_script)
        except OSError:
            pass

    elapsed = time.time() - t0
    log(f"All {len(all_tasks)} frame(s) finished in {elapsed:.1f}s ({elapsed/max(1,len(all_tasks)):.1f}s/frame effective)!")

    if args.mode == "full":
        encode_mp4(out_root / "frames", out_root / "sword_snow_360_2k.mp4", fps=24)
    else:
        log(f"Proof frames saved in: {out_root / 'proofs'}")


if __name__ == "__main__":
    main()
