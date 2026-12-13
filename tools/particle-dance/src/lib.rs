//! Thin, filesystem-free adapter for the upstream Particle/Dance simulation and analytics crates.
//! One instance per dedicated worker. No WASI, network, DOM or native process imports.
use anyhow::{ensure, Context, Result};
use hive_analytics::{
    compute_rdf, compute_thermo, config_from_trajectory_frame,
    read_extended_xyz_frames_from_reader_with_budget, MsdTracker,
};
use hive_core::{
    builtin_presets, ensure_valid_config, parse_yaml_config, BoundaryMode, CpuSimulation,
    ParticleSnapshot,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{cell::RefCell, collections::VecDeque, fmt::Write};

// Simulation randomness comes exclusively from the supplied seed.
#[cfg(target_arch = "wasm32")]
fn no_entropy(_: &mut [u8]) -> std::result::Result<(), getrandom::Error> {
    Err(getrandom::Error::UNSUPPORTED)
}
#[cfg(target_arch = "wasm32")]
getrandom::register_custom_getrandom!(no_entropy);

const MAX_INPUT: usize = 20 * 1024 * 1024;
const MAX_POINTS: usize = 100_000;
const MAX_DRAW: usize = 6_000;
const MAX_FRAMES: usize = 120;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Request {
    Catalog,
    Load {
        yaml: String,
        seed: u32,
        parameter: Option<(String, f32)>,
    },
    Step {
        steps: u32,
    },
    Rdf,
    Export,
    Import {
        xyz: String,
    },
    Frame {
        index: usize,
    },
}

#[derive(Default)]
struct Lab {
    engine: Option<CpuSimulation>,
    msd: MsdTracker,
    frames: VecDeque<ParticleSnapshot>,
    samples: VecDeque<Value>,
    selected: usize,
}

impl Lab {
    fn execute(&mut self, req: Request) -> Result<Value> {
        match req {
            Request::Catalog => Ok(json!({
                "version": env!("CARGO_PKG_VERSION"),
                "presets": builtin_presets().iter().map(|p| json!({
                    "id":p.id, "name":p.name, "summary":p.summary, "yaml":p.yaml
                })).collect::<Vec<_>>()
            })),
            Request::Load {
                yaml,
                seed,
                parameter,
            } => {
                ensure!(yaml.len() <= 128 * 1024, "YAML > 128 KiB");
                let mut cfg = parse_yaml_config(&yaml)?;
                if let Some((path, value)) = parameter {
                    ensure!(
                        cfg.live_params
                            .iter()
                            .any(|p| p.path == path && (p.min..=p.max).contains(&value)),
                        "Parameter outside preset range"
                    );
                    ensure!(cfg.set_param_by_path(&path, value), "Unknown parameter");
                }
                let params = json!(&cfg.live_params);
                ensure!(cfg.species_count() <= 32, "Maximum 32 species");
                let count = cfg.simulation.count as usize;
                ensure!(
                    count > 0 && count <= MAX_POINTS,
                    "Expected 1–100000 particles"
                );
                ensure_valid_config(&cfg)?;
                let engine = CpuSimulation::try_new(&cfg, seed.into())?;
                *self = Lab {
                    engine: Some(engine),
                    ..Lab::default()
                };
                let mut frame = self.record()?;
                frame["params"] = params;
                Ok(frame)
            }
            Request::Step { steps } => {
                let engine = self.engine.as_mut().context("Load a simulation first")?;
                ensure!(
                    (1..=100).contains(&steps) && steps * engine.particle_count() <= 200_000,
                    "Reduce steps per sample"
                );
                engine.step(steps);
                self.record()
            }
            Request::Rdf => {
                let snap = self.frames.get(self.selected).context("No frame")?;
                let config;
                let cfg = match &self.engine {
                    Some(engine) => engine.config(),
                    None => {
                        config = config_from_trajectory_frame(snap, "XYZ".into());
                        &config
                    }
                };
                let dims = if snap.is_3d { 3 } else { 2 };
                let half = snap.box_size[..dims]
                    .iter()
                    .copied()
                    .fold(f32::INFINITY, f32::min)
                    / 2.;
                ensure!(half.is_finite() && half > 0., "Missing simulation box");
                Ok(json!(compute_rdf(snap, cfg, half.min(12.), 96)))
            }
            Request::Export => {
                ensure!(self.engine.is_some(), "Export from a simulation only");
                let mut xyz = String::new();
                for snap in &self.frames {
                    write_frame(&mut xyz, snap)?;
                }
                Ok(json!({"xyz":xyz}))
            }
            Request::Import { xyz } => {
                ensure!(xyz.len() <= 16 * 1024 * 1024, "XYZ > 16 MiB");
                let frames = read_extended_xyz_frames_from_reader_with_budget(
                    xyz.as_bytes(),
                    32 * 1024 * 1024,
                )?;
                ensure!(
                    !frames.is_empty() && frames.len() <= 1000,
                    "Expected 1–1000 frames"
                );
                ensure!(
                    frames.iter().all(|f| !f.snapshot.is_empty()
                        && f.snapshot.len() <= MAX_POINTS
                        && f.snapshot.species_names.len() <= 32),
                    "Expected 1–100000 particles, up to 32 species"
                );
                *self = Lab {
                    frames: frames.into_iter().map(|f| f.snapshot).collect(),
                    ..Lab::default()
                };
                self.frame(0)
            }
            Request::Frame { index } => self.frame(index),
        }
    }

    fn record(&mut self) -> Result<Value> {
        let engine = self.engine.as_ref().context("No simulation")?;
        let snap = engine.snapshot();
        ensure!(
            !snap.is_empty() && snap.len() <= MAX_POINTS,
            "Particle count out of range"
        );
        let thermo = compute_thermo(&snap, engine.config(), engine.stats().sum_virial);
        ensure!(
            thermo.total_energy.is_finite()
                && thermo.temperature.is_finite()
                && snap.positions.iter().flatten().all(|x| x.is_finite()),
            "Non-finite simulation. Reduce dT."
        );
        let msd = self.msd.sample(&snap).msd;
        while self.frames.len() >= MAX_FRAMES.min(MAX_POINTS / snap.len()) {
            self.frames.pop_front();
            self.samples.pop_front();
        }
        self.frames.push_back(snap);
        self.samples.push_back(json!({"thermo":thermo,"msd":msd}));
        self.frame(self.frames.len() - 1)
    }

    fn frame(&mut self, index: usize) -> Result<Value> {
        let snap = self.frames.get(index).context("Frame out of range")?;
        self.selected = index;
        let count = snap.len().min(MAX_DRAW);
        let points: Vec<_> = (0..count)
            .map(|i| {
                let j = i * snap.len() / count;
                (snap.positions[j], snap.types[j])
            })
            .collect();
        let colors: Vec<_> = self
            .engine
            .as_ref()
            .map(|e| e.config().particles.iter().map(|p| &p.def.color).collect())
            .unwrap_or_default();
        let bonds: Vec<_> = match &self.engine {
            Some(engine) if snap.len() <= 1024 && !engine.config().bond_rules.is_empty() => {
                hive_analytics::detect_bonds(snap, engine.config())
                    .iter()
                    .take(8192)
                    .map(|b| (b.a, b.b))
                    .collect()
            }
            _ => Vec::new(),
        };
        let sample = self.samples.get(index).unwrap_or(&Value::Null);
        Ok(json!({
            "bonds":bonds,"thermo":sample["thermo"],"msd":sample["msd"],
            "points": points, "count": snap.len(), "box": snap.box_size, "d3":snap.is_3d,
            "species": &*snap.species_names, "colors":colors, "step":snap.step,"time":snap.sim_time,
            "index":index, "frames":self.frames.len()
        }))
    }
}

// Upstream's file writer needs std::fs. Emit its columns in memory, ordered by stable id.
// Reject ambiguous tokens rather than silently changing the user's species names.
fn write_frame(out: &mut String, s: &ParticleSnapshot) -> Result<()> {
    let [x, y, depth] = s.box_size;
    let z = if s.is_3d { depth } else { 1.0 };
    let pbc = match (s.boundary, s.is_3d) {
        (BoundaryMode::Periodic, true) => "T T T",
        (BoundaryMode::Periodic, false) => "T T F",
        _ => "F F F",
    };
    let names = &s.species_names;
    ensure!(
        names.iter().all(|n| !n.is_empty()
            && n.len() <= 64
            && !n
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || ":\"=".contains(c))),
        "Invalid XYZ species name"
    );
    writeln!(out, "{}", s.len())?;
    write!(out,"Lattice=\"{x} 0 0 0 {y} 0 0 0 {z}\" pbc=\"{pbc}\" Properties=species:S:1:pos:R:3:velo:R:3:force:R:3:id:I:1:potential_energy:R:1:unwrapped_pos:R:3 Step={} Time={}",s.step,s.sim_time)?;
    for (key, values) in [
        ("SpeciesMasses", &s.species_masses),
        ("SpeciesRadii", &s.species_radii),
    ] {
        let list: Vec<_> = names
            .iter()
            .zip(values.iter())
            .map(|(n, v)| format!("{n}:{v}"))
            .collect();
        write!(out, " {key}=\"{}\"", list.join(" "))?;
    }
    out.push('\n');
    let mut ids: Vec<_> = (0..s.len()).collect();
    ids.sort_unstable_by_key(|&i| s.orig_ids[i]);
    for i in ids {
        let name = &names[s.types[i] as usize];
        write!(out, "{name}")?;
        for v in [s.positions[i], s.velocities[i], s.forces[i]] {
            write!(out, " {} {} {}", v[0], v[1], v[2])?;
        }
        let [a, b, c] = s.unwrapped_positions[i];
        writeln!(
            out,
            " {} {} {a} {b} {c}",
            s.orig_ids[i], s.potential_energies[i]
        )?;
        ensure!(out.len() <= 32 * 1024 * 1024, "XYZ > 32 MiB");
    }
    Ok(())
}

// Only the worker writes input bytes, then immediately copies out the UTF-8 result.
// Pointers refer to owned vectors and are valid until the next call.
thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static LAB: RefCell<Lab> = RefCell::new(Lab::default());
}

#[no_mangle]
pub extern "C" fn prepare(len: usize) -> *mut u8 {
    if len > MAX_INPUT {
        return std::ptr::null_mut();
    }
    BUFFER.with_borrow_mut(|b| {
        b.resize(len, 0);
        b.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn run() -> usize {
    BUFFER.with_borrow_mut(|buf| {
        let result = LAB.with_borrow_mut(|lab| lab.execute(serde_json::from_slice(buf)?));
        let reply = result.unwrap_or_else(|e| json!({"error":format!("{e:#}")}));
        *buf = serde_json::to_vec(&reply).expect("JSON");
        buf.len()
    })
}

#[no_mangle]
pub extern "C" fn output() -> *const u8 {
    BUFFER.with_borrow(|b| b.as_ptr())
}
