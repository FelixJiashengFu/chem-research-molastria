# Offline cyclohexane model

在分子动力学页打开“环己烷实验”，或展开 Particle/Dance 的 DeePMD 折叠区。经典预设的约化单位和轨迹独立保留。此模块以 WebAssembly 逐步计算，不调用远端服务。

The two entry points are `public/md/index.html#chm-deepmd` and `public/dance/index.html#dance-dp`. The static site loads the generated file on demand. The offline bundle includes the same bytes. Rebuild with `rustup target add wasm32-unknown-unknown`, then `node tools/md/deepmd/build.mjs`. Run `node --test tools/md/deepmd/test.mjs`. The Rust kernel and integrator match the Particle/Dance implementation. Its geometric preconditions are enforced before a user-facing rollout, not during raw out-of-domain testing.

## License and provenance

The shared Rust implementation is adapted from the local Particle/Dance feature branch, MIT, copyright (c) 2026 FelixJiashengFu. The model provenance and restrictions are below. The source license is reproduced in PARTICLE-LICENSE.

## Model and evaluation

The included 42,882-parameter model is restricted to local chair vibrations. It uses the smooth angular descriptor (cutoff 4.5 Å, switching start 0.8 Å), 6 C and 12 H slots, one-sided 8/16/32 embeddings, six axis features and a 64/64/64 energy network per species. The format is a fixed little-endian f64 table with header CHDP0001, inverse standard deviations, energy biases, network layers, initial coordinates and initial velocities. Each layer stores a residual flag, input-major weights and biases. No arbitrary model files are executed.

The training started with 576 DPA-labeled frames and continued with 464 PySCF DF-RKS PBE/def2-SVP energy and force labels, with full-batch L-BFGS refinement. Selection used 64 validation frames. Relative energy errors use one offset estimated on the training subset. Test results below refer to one molecule, not experimental measurements.

| Held-out region | Frames | Energy RMSE (meV/atom) | Force-component RMSE (eV/Å) |
|---|---:|---:|---:|
| Later times, same trajectory | 32 | 0.953 | 0.0734 |
| Independent trajectory, 450 K initial | 40 | 1.957 | 0.0942 |
| Twist-boat stress test, unguarded evaluation | 40 | 3.716 | 0.1774 |

The runtime rejects the twist-boat set. Do not infer barriers, rates, reactions or equilibrium populations. A geometric check cannot guarantee interpolation. Four 2 ps NVE runs at initial temperatures of 50, 150, 300 and 450 K stayed inside the guardrails. The raw native kernel matched the original DeePMD evaluation on 640 configurations within 3 × 10⁻¹² eV and 4 × 10⁻¹⁴ eV/Å. An additional 16 points from the compact model's own 300/450 K trajectories gave 0.0895 eV/Å against new DFT calculations.

Model package SHA-256 · `b0f3607a6c81e57f7fb77bbe6e19a4de37d966936c3ba75f81266fcb129f4aa1`

Source and attribution · [DeepModeling Community DPA-3.2-5M](https://huggingface.co/deepmodelingcommunity/DPA-3.2-5M), OMol25 branch, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Adapted by distillation and local DFT training. [DeePMD-kit cyclohexane tutorial](https://docs.deepmodeling.com/projects/deepmd/en/latest/getting-started/dpa3_cyclohexane_distillation.html). Preparation and inspection referenced Kassis et al. (2026), [Scientific Agent Skills](https://doi.org/10.48550/arXiv.2609.00065).
