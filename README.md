# 碎星（Ethereal Shard Sword）

基于 **Three.js + MediaPipe Hands** 构建的 3D 实时互动水晶碎刃长剑：
- **精确几何造型**：上下等宽纤细直刃、外凸两段折角上剑尖、平滑过渡下尖、尖对尖悬空的修长八面体剑柄，以及单侧「上圆下斜平」弧线上 6 片切线外指的八面体浮晶护手。
- **100 片锐角对称碎刃**：严格沿中轴左右对称（1 上剑尖 + 6 中脊菱晶 + 1 下剑尖 + 46 对镜像碎刃）、零缝隙拼合；完全合拢时无缝一体并在合拢瞬间触发斜裂纹闪光与星芒光爆。
- **高透石英水晶材质与粒子特效**：高折射透射 + 棱镜色散 + 深紫黑曜星穹背景 + 三层动态灵尘与星云粒子。
- **本地离线单手手势控制**：五指张开化作缓慢旋转的淡蓝水晶星云，握拳合拢闪光成剑，手部轻移带动剑体微幅旋转（模型权重本地加载，不上传画面；支持鼠标与滑块完整兜底）。
- **六步无头 Blender + 盲审建模管线 & 工程拆解视图**：通过 `pipeline/parts.json`（111 零件）+ 纯数学/SAT 防碰撞预验算 + 模块化无头 Blender Python 建模 + 三维 BVH 质检 + Colab GPU 4K 渲染脚本，导出 `public/models/sword_parts.glb`，网页端支持一键切换 **「Blender 100片拆解」** 并点击任意零件查看编号。
- **一键导出 `.glb`**：按当前画面姿态导出纯净的独立碎片、护手与剑柄 3D 模型。

## 照片级 4K Cycles 渲染展示（100 片碎刃版）

所有 7 张高精渲染图保存在 [`renders/colab_photoreal_100shards/`](renders/colab_photoreal_100shards/)（Colab A100 Cycles OPTIX 256 采样 / 24 弹射 / 3 通道 RGB 柯西色散 + `Volume Absorption` 物理吸光 + 内部冰裂）：

- 45° 英雄视图：[`04_hero_45.png`](renders/colab_photoreal_100shards/04_hero_45.png)
- 4K 100 片碎刃爆发：[`06_colab_4k_hero_100shards_burst.png`](renders/colab_photoreal_100shards/06_colab_4k_hero_100shards_burst.png)
- 晶体切面与内部冰裂微距：[`07_colab_macro_crystal_detail.png`](renders/colab_photoreal_100shards/07_colab_macro_crystal_detail.png)

## 本地运行

```bash
npm install
npm run setup:mediapipe   # 复制本地 WASM 并下载 hand_landmarker.task（如已存在则跳过）
npm run dev
```

浏览器打开 `http://localhost:5173/` 即可体验。

## 测试与构建

```bash
npm test
npm run build
```
