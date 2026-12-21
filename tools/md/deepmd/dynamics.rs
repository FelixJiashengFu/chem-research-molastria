//! An isolated chair trajectory. Positions in Å, velocities in Å/fs, energies in eV.
//! The fixed atom order is C1..C6 then the two hydrogens of each carbon, in order.
use super::network::{Coordinates, Model};
use std::array::from_fn;

const ACC: f64 = 0.009648533290731906;
const KB: f64 = 8.617330337217213e-5;
pub const DT: f64 = 0.5;
pub const MAX_STEPS: usize = 4000;
pub const LINKS: [(usize, usize); 18] = [
    (0, 1),
    (1, 2),
    (2, 3),
    (3, 4),
    (4, 5),
    (5, 0),
    (0, 6),
    (0, 7),
    (1, 8),
    (1, 9),
    (2, 10),
    (2, 11),
    (3, 12),
    (3, 13),
    (4, 14),
    (4, 15),
    (5, 16),
    (5, 17),
];

#[derive(Clone)]
pub struct Frame {
    pub step: usize,
    pub x: Coordinates,
    pub v: Coordinates,
    pub f: Coordinates,
    pub potential: f64,
}
fn mass(i: usize) -> f64 {
    if i < 6 {
        12.011
    } else {
        1.008
    }
}
fn dist(a: [f64; 3], b: [f64; 3]) -> f64 {
    a.iter()
        .zip(b)
        .map(|(&u, v)| (u - v).powi(2))
        .sum::<f64>()
        .sqrt()
}

/// Absolute amplitude of the alternating six-ring puckering coordinate.
pub fn chair(x: &Coordinates) -> f64 {
    let s: [f64; 3] = from_fn(|i| x[1][i] + x[2][i] - x[4][i] - x[5][i]);
    let c: [f64; 3] = from_fn(|i| 2. * (x[0][i] - x[3][i]) + x[1][i] - x[2][i] - x[4][i] + x[5][i]);
    let n = [
        s[1] * c[2] - s[2] * c[1],
        s[2] * c[0] - s[0] * c[2],
        s[0] * c[1] - s[1] * c[0],
    ];
    let q: f64 = (0..3)
        .map(|i| n[i] * (x[0][i] - x[1][i] + x[2][i] - x[3][i] + x[4][i] - x[5][i]))
        .sum();
    q.abs() / (6. * n.iter().map(|v| v * v).sum::<f64>()).sqrt()
}

/// Conservative guardrails for the fixed molecular graph. These are not calibrated error bars.
pub fn accepts(x: &Coordinates) -> bool {
    if x.iter()
        .flatten()
        .any(|v| !v.is_finite() || v.abs() > 10000.)
        || !(0.30..=0.88).contains(&chair(x))
    {
        return false;
    }
    for (i, p) in x.iter().enumerate() {
        for (j, &q) in x.iter().enumerate().take(i) {
            let d = dist(*p, q);
            let ok = if i < 6 && (i - j == 1 || i - j == 5) {
                (1.31..=1.77).contains(&d)
            } else if i >= 6 && j == (i - 6) / 2 {
                (0.90..=1.28).contains(&d)
            } else {
                d >= 1.32
            };
            if !ok {
                return false;
            }
        }
    }
    true
}
impl Frame {
    pub fn mean_cc(&self) -> f64 {
        LINKS[..6]
            .iter()
            .map(|&(i, j)| dist(self.x[i], self.x[j]))
            .sum::<f64>()
            / 6.
    }
    pub fn kinetic(&self) -> f64 {
        self.v
            .iter()
            .enumerate()
            .map(|(i, v)| mass(i) * v.iter().map(|a| a * a).sum::<f64>())
            .sum::<f64>()
            / (2. * ACC)
    }
    pub fn temperature(&self) -> f64 {
        self.kinetic() / (24. * KB)
    }
    pub fn time(&self) -> f64 {
        self.step as f64 * DT
    }
    pub fn total(&self) -> f64 {
        self.potential + self.kinetic()
    }
    pub fn start(model: &Model, kelvin: f64) -> Option<Self> {
        if !(50.0..=450.0).contains(&kelvin) {
            return None;
        }
        let mut frame = Self::at(model, model.initial)?;
        frame.v = model.velocities;
        let scale = (kelvin / frame.temperature()).sqrt();
        for v in frame.v.iter_mut().flatten() {
            *v *= scale;
        }
        Some(frame)
    }
    pub fn at(model: &Model, x: Coordinates) -> Option<Self> {
        if !accepts(&x) {
            return None;
        }
        let (potential, f) = model.evaluate(&x);
        if !potential.is_finite() || f.iter().flatten().any(|a| !a.is_finite()) {
            return None;
        }
        Some(Frame {
            step: 0,
            x,
            v: [[0.; 3]; 18],
            potential,
            f,
        })
    }
    /// Velocity Verlet. A failed step leaves the last valid state unchanged.
    pub fn next(&self, model: &Model) -> Option<Self> {
        if self.step >= MAX_STEPS {
            return None;
        }
        let half = 0.5 * DT * ACC;
        let vh: Coordinates =
            from_fn(|i| from_fn(|k| self.v[i][k] + half * self.f[i][k] / mass(i)));
        let x = from_fn(|i| from_fn(|k| self.x[i][k] + DT * vh[i][k]));
        let mut candidate = Self::at(model, x)?;
        candidate.step = self.step + 1;
        candidate.v = from_fn(|i| from_fn(|k| vh[i][k] + half * candidate.f[i][k] / mass(i)));
        Some(candidate)
    }
}
