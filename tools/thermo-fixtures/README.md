# 热化学的测试样本

`tools/thermo-test.mjs` 用这些真实频率输出核对 `public/code/thermo-core.js`（GoodVibes 的 JS 移植）。四种程序共 11 份频率输出，在八组选项下核对 ZPE、H、T·S、G 及准谐结果。测试保留原始数值，省略未参与计算的日志内容。

| 文件 | 来源 |
| --- | --- |
| `gaussian-h2o.out`、`gaussian-hcn-triplet.out`、`gaussian-al-atom.out`、`gaussian-allene.out` | GoodVibes 自带的例子 `goodvibes/examples/H2O.out`、`HCN_triplet.out`、`Al_298K.out`、`allene.out`（Gaussian 09；MIT 许可，Copyright 2017 Robert Paton, University of Oxford）。水（C2v，σ = 2）、三重态 HCN（直线形，一个虚频）、铝原子（单原子，二重态）、丙二烯（D2d，σ = 4） |
| `gaussian16-dvb-freq.out`、`orca5-dvb-freq.out`、`nwchem7-dvb-freq.out` | [cclib](https://github.com/cclib/cclib) 回归数据 `data/Gaussian/basicGaussian16/dvb_ir.out`、`data/ORCA/basicORCA5.0/dvb_ir.out`、`data/NWChem/basicNWChem7.0/dvb_ir.out`（BSD-3-Clause，© cclib 的作者们），二乙烯基苯（C2h）的频率计算 |
| `xtb-{anti,gauche}-hess.out` 与同名 `.xyz` | 正丁烷先优化后单独运行 `--hess`。坐标来自对应的 `xtbopt.xyz`，用同名文件配对。 |
| `xtb-{anti,gauche}-ohess.out` | 正丁烷一体化优化与 Hessian 输出，内含几何结构、质量和转动常数。网页示例直接读取这两份摘录。 |
| `xtb-{anti,gauche}-ohess_sp.out` | 在上述一体化计算的几何结构上运行 GFN1-xTB 单点，供 GoodVibes 的 `--spc sp` 对照使用。 |
| `butane-pbe0.json` | 同一体化计算结构上的 PySCF 单点能。GoodVibes 4.4.0 不直接解析这份 PySCF 输出，测试将能量差加到原热化学结果后调用 `get_boltz`。 |
| `goodvibes-ref.json` | 用 `tools/thermo-goodvibes.py` 和 GoodVibes 4.4.0 生成。另含 18 组系综对照数据。 |

## 正丁烷复算

[代码台](https://molastria.com/code/#ensemble) 和 [工作台](https://molastria.com/workbench/#spec) 共用同一实现。选择“试算正丁烷”可直接切换电子能。若自行导入，选择两份 `-ohess.out`，把 gauche 的简并度改为 2。也可同时选择两份 `-hess.out` 及其同名 `.xyz`。两种工作流的坐标和质量来源略有差异，请分别使用。

- RDKit 2026.09.3 从 `CCCC` 加氢并用 ETKDGv3 嵌入，随机种子 421，单线程。将 C₁–C₂–C₃–C₄ 二面角设为 180° 和 60° 后，用 MMFF94s 优化。xTB 6.7.1（edcfbbe）以 GFN2-xTB、`--acc 0.1 --norestart` 计算，优化阈值为 `vtight`。记录中的程序路径和编译主机名已移除。
- 一体化优化后两个二面角的绝对值约为 180.0°、67.2°。每份输出各有 36 个实振动模式，均为中性单重态，σ = 2。示例中 anti 代表单个极小点，gauche 代表互为镜像的两个极小点，g 分别为 1 和 2。若显式导入两支 gauche，应分别令 g = 1。
- 单点计算使用 PySCF 2.15.0，密度拟合 RKS PBE0/def2-TZVP，积分网格 level 3，收敛阈值 10⁻¹⁰。两次 SCF 都收敛，几何结构固定。
- xTB 原输出同时报告正常终止和 IEEE 浮点警告，摘录保留了两者。已核对实频数、能量和对照程序的热校正。这些是近似模型的计算示例，未用实验数据校准。1 mol/L 只调整标准态，未引入额外的溶剂化模型。

在 298.15 K、1 atm、频率因子 1、Grimme 准 RRHO 熵截止 100 cm⁻¹、谐振子焓下，三种电子能设置的结果如下。

| 电子能 | anti | 两支 gauche 合计 |
| --- | ---: | ---: |
| GFN2-xTB | 60.39% | 39.61% |
| GFN1-xTB 单点 | 50.77% | 49.23% |
| PBE0/def2-TZVP 单点 | 67.15% | 32.85% |

六个温度为 150、200、298.15、350、500、750 K。GoodVibes 的 `get_boltz` 分别计入两支 gauche，同时用 ⟨G⟩ − TS<sub>mix</sub> 交叉核对网页按配分函数计算的系综 G。

```sh
# 仅测试参考数据需要 GoodVibes。完整复算还需要上述版本的 RDKit、PySCF 和可执行的 xTB。
python3 -m pip install goodvibes==4.4.0
node --test tools/thermo-test.mjs tools/ensemble-test.mjs
python3 tools/thermo-reproduce.py --xtb xtb

# 维护样本时，先核对原始结果，再重新生成测试数据及网页内置示例。
python3 tools/thermo-goodvibes.py
node tools/pack-conformers.mjs conformers.html
```

Q-Chem、Psi4、CP2K 的频率输出未计入上述 11 份 GoodVibes 对照。另见 [代码台解析样本](../code-fixtures/README.md)。四份新增的 NWChem 7.3 输出用来验证 RHF、UHF、DFT 的电荷、多重度和转动温度。GoodVibes 4.4.0 读取这些完整日志中的 `0.00` 电荷时抛出整数转换异常，故单列测试。NWChem 这些输出的 Entropy 分项列出平动、转动和振动，本工具还包含 R ln(多重度) 的电子熵。关闭自动对称性时需人工核对 σ。

[GoodVibes](https://github.com/patonlab/GoodVibes) · [xTB Hessian and thermochemistry](https://xtb-docs.readthedocs.io/en/latest/hessian.html) · [PySCF density fitting](https://pyscf.org/user/df.html)
