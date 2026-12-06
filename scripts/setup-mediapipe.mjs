import { copyFile, mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const WASM_SRC_DIR = path.join(projectRoot, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const PUBLIC_MEDIAPIPE_DIR = path.join(projectRoot, 'public', 'mediapipe');
const WASM_DEST_DIR = path.join(PUBLIC_MEDIAPIPE_DIR, 'wasm');
const MODEL_DEST_PATH = path.join(PUBLIC_MEDIAPIPE_DIR, 'hand_landmarker.task');
const MIN_MODEL_BYTES = 1024 * 1024; // 1 MB

const MODEL_URLS = [
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task',
  'https://hf-mirror.com/spaces/akhaliq/mediapipe-hand-landmarker/resolve/main/hand_landmarker.task',
];

async function copyWasmAssets() {
  await mkdir(WASM_DEST_DIR, { recursive: true });
  const entries = await readdir(WASM_SRC_DIR, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());

  if (files.length === 0) {
    throw new Error(`No WASM runtime files found in ${WASM_SRC_DIR}`);
  }

  for (const file of files) {
    const src = path.join(WASM_SRC_DIR, file.name);
    const dest = path.join(WASM_DEST_DIR, file.name);
    await copyFile(src, dest);
  }

  console.log(`[setup-mediapipe] Copied ${files.length} WASM files to ${WASM_DEST_DIR}`);
}

async function isExistingModelValid() {
  try {
    const info = await stat(MODEL_DEST_PATH);
    return info.isFile() && info.size > MIN_MODEL_BYTES;
  } catch {
    return false;
  }
}

async function downloadModelFromUrl(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);

  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength <= MIN_MODEL_BYTES) {
      throw new Error(`Downloaded payload too small (${buffer.byteLength} bytes, expected > ${MIN_MODEL_BYTES})`);
    }

    const tmpPath = `${MODEL_DEST_PATH}.tmp`;
    await writeFile(tmpPath, buffer);
    await rename(tmpPath, MODEL_DEST_PATH);
    return buffer.byteLength;
  } catch (error) {
    try {
      await unlink(`${MODEL_DEST_PATH}.tmp`);
    } catch {
      // ignore cleanup error
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function ensureModelAsset() {
  await mkdir(PUBLIC_MEDIAPIPE_DIR, { recursive: true });

  if (await isExistingModelValid()) {
    const info = await stat(MODEL_DEST_PATH);
    console.log(
      `[setup-mediapipe] Cached model verified: ${MODEL_DEST_PATH} (${(info.size / (1024 * 1024)).toFixed(2)} MB)`
    );
    return;
  }

  const errors = [];
  for (const url of MODEL_URLS) {
    try {
      console.log(`[setup-mediapipe] Downloading hand_landmarker.task from ${url} ...`);
      const bytes = await downloadModelFromUrl(url);
      console.log(
        `[setup-mediapipe] Saved ${MODEL_DEST_PATH} (${(bytes / (1024 * 1024)).toFixed(2)} MB)`
      );
      return;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      errors.push(`${url} -> ${reason}`);
      console.warn(`[setup-mediapipe] Failed (${url}): ${reason}`);
    }
  }

  throw new Error(
    `Unable to download hand_landmarker.task from any mirror:\n${errors.map((e) => `  - ${e}`).join('\n')}`
  );
}

async function main() {
  await copyWasmAssets();
  await ensureModelAsset();
}

main().catch((error) => {
  console.error(`[setup-mediapipe] Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
