# Particle/Dance v0.14.0 in MolAstria

打开 [探索 → Particle/Dance](https://molastria.com/dance/) 或在单文件版中选择同一入口。单文件版也可以在地址末尾加 `#page=dance`。PWA 需先联网访问一次并等待缓存完成。浏览器的模拟运行在本机 CPU 的独立 Web Worker 内，无需账号、API 密钥或 WebGPU。

1. 用默认石墨烯按“单步”，检查 392 个粒子和时间步长 0.003。按“运行”后随时暂停。拖动三维模型可旋转，聚焦画布后也可用方向键和加减键。回看历史帧后继续计算会从末帧开始。
2. 选择“编辑 YAML”，修改后点“应用并重置”。原始 27 个预设来自上游注册表。旧 [Particle HIVE](https://molastria.com/particles/) 仍然独立工作。可以读取同一站点中最近的 HIVE 项目，也可以下载 YAML 再导入。两套实现的势函数和默认参数可能有差异，先检查模型和单位。
3. 在“参数扫描与多种子模拟”中选择带 `!param` 的参数，或只修改种子。最多 32 组，每组 1–10,000 步。每次重新初始化，表格显示末帧。单个末帧不足以判断相变或平衡性质。
4. 导出 CSV、扩展 XYZ 或 g(r) 数据。CSV 保存最近 10,000 个采样点，图显示最近 250 个。XYZ 保存最近 120 帧且合计最多 100,000 个坐标，10 万粒子基准仅保留末帧。导入扩展 XYZ 后可回放并计算 g(r)，没有原力场和完整状态时不续算，也不推算缺失的热力学量。
5. Windows x64 和 macOS 通用安装包中的 Studio、材料实验室可打开已应用的 YAML，另起原生会话，网页的速度、轨迹和当前步数不随配置转移。ZAO 页面有两个离线阿司匹林构象，可导出 SDF 和 XYZ。新 SMILES 构象需要原生 ZAO 面板和本地运行的 [ZAO Workbench](https://github.com/FelixJiashengFu/zao-workbench)，嵌入向量另需模型权限和权重。分子坐标是 Å，模拟体系使用约化单位。

6. 在页面顶部打开 [DeePMD · 环己烷](https://molastria.com/dance/#dance-dp)。这是单独运行的 DeepPot-SE 模型，使用 Å、fs 和 eV。调节初始温度会重置这条轨迹。只适用于孤立中性环己烷的椅式附近振动。桌面版可在“打开原生窗口”中启动独立 DeePMD 工作区，不传递下方经典模型的 YAML。[模型来源和验证](../tools/md/deepmd/README.md)。

## Build and verification

The browser uses [hive-core and hive-analytics at v0.14.0](https://github.com/FelixJiashengFu/particle-rust/tree/5a933f93f6d6fba2bde19ecff0a0897f4deb9a41) under MIT. The command below builds the pinned crates in a disposable directory. The type shuffle draws a `u64` on wasm32 so that its seeded stream matches the 64-bit binaries. There are no changes to force laws or integrators. The raw WASM and upstream aspirin fixture are in a local classic script so disk copies and the offline iframe do not require a server.

```sh
rustup target add wasm32-unknown-unknown
node tools/particle-dance/build.mjs
node --test tools/dance-test.mjs tools/particles-test.mjs tools/md/deepmd/test.mjs
npm ci --prefix tools/e2e
node tools/e2e/run.mjs 'Particle/Dance'
node tools/e2e/pwa.mjs
deno run --allow-read --allow-write tools/bundle-single.ts
```

The adapter accepts YAML up to 128 KiB, 32 species, 100,000 particles and Extended XYZ input up to 16 MiB. At most 6,000 points are drawn, while integration and thermodynamic measurements include all particles. Neighbor bonds are drawn from the preset rules up to 1,024 particles. The upstream RDF estimator samples at most 8,000 centers. Browser calculations use the CPU reference engine. GPU compute, full native tools and CLI workflows use the [native release](https://github.com/FelixJiashengFu/particle-rust/releases/latest).

On Windows and macOS, Tauri runs `desktop/stage-dance.mjs` before building or starting dev mode. It verifies pinned SHA-256 hashes before extracting just the executable. On macOS it also builds a universal binary with lipo. For offline builds set `DANCE_ARCHIVES` to the absolute directory containing the original archives. For direct Cargo builds stage both the web assets and binaries first. The Tauri command accepts only the local Dance page, four fixed GUI modes and a bounded configuration. The launch dialog is native. A private temporary YAML file is removed when the child exits normally. Local test packages are not installer updates. Official updater signatures come from the desktop release workflow.
