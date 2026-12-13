# 计算材料实验室 · Computational Materials Lab

[打开实验室](https://molastria.com/workbench/#materials) · [API](https://molastria.com/api/#compute) · [硅晶胞报告](../public/workbench/si-mace-report.json)

## 在网页上复算

1. 在“晶体与表面”选择“硅（金刚石型）”，点击“载入”和“送到计算材料实验室”。实验室与编辑器共用一个晶胞。也可以直接导入有序晶体的 CIF 或 POSCAR。
2. 选择 MACE-MP-0a small 和“弛豫原子和晶胞”，设 40 步、0.05 eV/Å。点击运行前，展开 POSCAR，核对 8 个 Si 和 5.431 Å 的立方晶胞。提交的是当前帧，原子按元素分组，编辑器中的原始文件名不会发送。
3. 查看曲线、末步力和应力。这个算例的归档结果在第 7 步收敛，总能量约 −42.966772 eV，体积约 162.650 Å³。硬件、浮点精度和依赖版本可能影响末位。点击“载入输出结构”检查结果，点击“恢复输入与参数”准备复算。
4. “查看硅晶胞算例”读取随网站提供的真实报告，无需提交任务。实验室按浏览器保存最近 12 份完成的报告。工作台项目文件和报告各自保存。清除网站数据或更换设备前请导出 JSON，在另一台设备用“导入报告”打开。原子力 CSV 和最终 POSCAR 可分别下载。

The editor and Materials Lab share the current frame. Only Run submits the periodic cell. A single point uses one quota unit. Either relaxation mode uses five. The shared server may be offline. Refreshing the same tab during a job resumes polling with the original job identifier if session storage is available. The browser keeps the last 12 completed reports locally. Export JSON to keep a portable copy. Report checksums detect accidental changes, but they do not certify authorship.

## 物理量与适用范围

- 三维周期边界。有序、中性晶胞，最多 128 个原子。模型不接受指定的净电荷、外加自旋态、冻结约束或部分占据。含真空层的表面建议固定晶胞。浏览器需要显式的对称操作或 P1 全胞。程序可直接向 API 提交带空间群信息的 CIF。
- `none` 在给定坐标上算能量、力和应力。`positions` 固定晶胞，用 ASE FIRE 弛豫原子。`cell` 在零外压下用 FIRE 和 FrechetCellFilter 同时优化原子和晶胞，其收敛判据包括晶胞广义力。达到步数上限时仍返回结果和逐步记录，请检查 `converged`。
- Energy is per cell in eV, with a separate eV/atom field. Forces are Cartesian eV/Å in the returned site order. The symmetric stress tensor is in GPa, tensile positive. Pressure is −tr(σ)/3. A nonzero final pressure is possible at a finite force tolerance. Absolute energy zeros differ between potentials. Compare structures within the same model and check important predictions with reference calculations or experiments.
- [CHGNet 0.3.0](https://github.com/CederGroupHub/chgnet/tree/main/chgnet/pretrained/0.3.0) 和 [MACE-MP-0a small](https://github.com/ACEsuit/mace-foundations) 使用固定的预训练权重。ASE EMT 只接受 Al、Cu、Ag、Au、Ni、Pd 和 Pt，供金属模型对照。每项任务只使用选定的势。模型预测不能替代 DFT 验证。

## 服务安装与核对

Use an isolated Python 3.12 environment. Install the CPU PyTorch build first. For example on Windows with uv, from the repository root

```powershell
uv venv --python 3.12 .materials-env
$py = (Resolve-Path .materials-env\Scripts\python.exe).Path
uv pip install --python $py torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
uv pip install --python $py chgnet==0.4.2 mace-torch==0.3.17 ase==3.30.0 numpy==1.26.4 pymatgen==2026.10.24 spglib==2.8.0
$env:MOLASTRIA_MATERIALS_PYTHON = $py
$env:MOLASTRIA_MACE_MP_MODEL = (Resolve-Path "$HOME\.cache\mace\2023-12-10-mace-128-L0_energy_epoch-249.model").Path
& $py -X utf8 -m unittest tools/uma-server/test_materials_backend.py -v
node --test tools/materials-test.mjs tools/materials-structure-test.mjs
```

Before setting the checkpoint path, place the [official original small checkpoint](https://github.com/ACEsuit/mace-mp/releases/download/mace_mp_0/2023-12-10-mace-128-L0_energy_epoch-249.model) at that location or choose a path outside the checkout. The worker requires SHA-256 `2ddb079cee0e131eaaf6912ba581b394551ead283e95c99cfe78c605d10b5736`. CHGNet ships its own weights with the package. No public request can select a checkpoint or executable. Use the two environment variables above or the corresponding [launcher options](RUNBOOK.md) with the existing model service. Restart after changing weights, dependencies or worker code.

A JSON report holds the submitted `request`, the server `result`, receipt time, cache status and a SHA-256 over the UTF-8 compact JavaScript JSON representation before the checksum field is appended. The provenance object records engine and weight fingerprints, versions, settings and a SHA-256 of the exact structure text. To rerun through the API, submit only `request` to `POST /v1/jobs` with your own API credentials. Keep the file private if its structure is sensitive. The server caches calculation results. No credentials are included in the report.
