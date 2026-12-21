//! Forward and reverse passes for one fixed, exported DeePMD se_e2_a architecture.
//! All matrices are input-major. No pickle loader, network service or Python runtime.
use std::array::from_fn;

type Pair = [f64; 2];
struct Layer<const I: usize, const O: usize> {
    weights: Vec<[f64; O]>,
    bias: [f64; O],
    residual: bool,
}

struct Reader<'a>(&'a [u8]);

impl Reader<'_> {
    fn scalar(&mut self) -> f64 {
        let (n, tail) = self.0.split_at(8);
        self.0 = tail;
        f64::from_le_bytes(n.try_into().unwrap())
    }
    fn row<const N: usize>(&mut self) -> [f64; N] {
        from_fn(|_| self.scalar())
    }
    fn layer<const I: usize, const O: usize>(&mut self) -> Layer<I, O> {
        let residual = self.scalar() == 1.;
        Layer {
            weights: (0..I).map(|_| self.row()).collect(),
            bias: self.row(),
            residual,
        }
    }
}

impl<const I: usize, const O: usize> Layer<I, O> {
    fn linear(&self, x: &[f64; I], mut result: [f64; O]) -> [f64; O] {
        for (&xi, row) in x.iter().zip(&self.weights) {
            for (y, &w) in result.iter_mut().zip(row) {
                *y += xi * w;
            }
        }
        result
    }
    fn forward(&self, x: &[f64; I]) -> ([f64; O], [f64; O]) {
        let mut a = self.linear(x, self.bias);
        let mut derivative = [0.; O];
        for (j, y) in a.iter_mut().enumerate() {
            *y = y.tanh();
            derivative[j] = 1. - *y * *y;
            if self.residual {
                *y += x[j % I];
            }
        }
        (a, derivative)
    }
    fn dual(&self, (x, dx): ([f64; I], [f64; I])) -> ([f64; O], [f64; O]) {
        let (y, slope) = self.forward(&x);
        let mut dy = self.linear(&dx, [0.; O]);
        for j in 0..O {
            dy[j] *= slope[j];
            if self.residual {
                dy[j] += dx[j % I];
            }
        }
        (y, dy)
    }
    fn back(&self, dy: [f64; O], slope: [f64; O]) -> [f64; I] {
        let dz: [f64; O] = from_fn(|i| dy[i] * slope[i]);
        let mut result = from_fn(|i| dot(&self.weights[i], &dz));
        if self.residual {
            for (j, g) in dy.iter().enumerate() {
                result[j % I] += g;
            }
        }
        result
    }
}

fn dot<const N: usize>(x: &[f64; N], y: &[f64; N]) -> f64 {
    x.iter().zip(y).map(|(a, b)| a * b).sum()
}
struct Embedding(Layer<1, 8>, Layer<8, 16>, Layer<16, 32>);
struct Fitting(Layer<192, 64>, Layer<64, 64>, Layer<64, 64>, Layer<64, 1>);

impl Fitting {
    fn predict(&self, x: [f64; 192]) -> (f64, [f64; 192]) {
        let (a, sa) = self.0.forward(&x);
        let (b, sb) = self.1.forward(&a);
        let (c, sc) = self.2.forward(&b);
        let y = self.3.linear(&c, self.3.bias)[0];
        let dc = self.3.back([1.], [1.]);
        let db = self.2.back(dc, sc);
        let da = self.1.back(db, sb);
        (y, self.0.back(da, sa))
    }
}

pub type Coordinates = [[f64; 3]; 18];

pub struct Model {
    inv_std: [[Pair; 2]; 2],
    bias: Pair,
    embed: [Embedding; 2],
    fit: [Fitting; 2],
    pub initial: Coordinates,
    pub velocities: Coordinates,
}

impl Model {
    pub fn load() -> Self {
        let bytes = include_bytes!("cyclohexane.bin");
        assert_eq!(&bytes[..8], b"CHDP0001");
        let mut r = Reader(&bytes[8..]);
        let model = Self {
            inv_std: from_fn(|_| from_fn(|_| r.row())),
            bias: r.row(),
            embed: from_fn(|_| Embedding(r.layer(), r.layer(), r.layer())),
            fit: from_fn(|_| Fitting(r.layer(), r.layer(), r.layer(), r.layer())),
            initial: from_fn(|_| r.row()),
            velocities: from_fn(|_| r.row()),
        };
        assert!(r.0.is_empty());
        model
    }
    /// Full nonperiodic neighbor list for exactly C6H12. Unfilled descriptor slots
    /// contribute zero because the exported model has set_davg_zero enabled.
    pub fn evaluate(&self, x: &Coordinates) -> (f64, Coordinates) {
        let mut force = [[0.; 3]; 18];
        let mut energy = 0.;
        for (i, center) in x.iter().enumerate() {
            let species = usize::from(i >= 6);
            let mut nb = Vec::with_capacity(17);
            let mut scatter = [[0.; 32]; 4];
            for (j, position) in x.iter().enumerate() {
                if j == i {
                    continue;
                }
                let t = usize::from(j >= 6);
                let diff: [f64; 3] = from_fn(|k| position[k] - center[k]);
                let r = dot(&diff, &diff).sqrt();
                if r >= 4.5 {
                    continue;
                }
                let unit = diff.map(|v| v / r);
                let [s, ds] = radial(r);
                let [u, v] = self.inv_std[species][t];
                let rr = [s * u, s * v * unit[0], s * v * unit[1], s * v * unit[2]];
                let net = &self.embed[t];
                let (g, dg) = net.2.dual(net.1.dual(net.0.dual(([s * u], [u]))));
                for (row, component) in scatter.iter_mut().zip(rr) {
                    for (target, a) in row.iter_mut().zip(&g) {
                        *target += component * a / 18.;
                    }
                }
                nb.push((j, unit, r, s, ds, u, v, rr, g, dg));
            }
            // Form the rotationally invariant descriptor S^T S[:, :6].
            let descriptor = from_fn(|k| scatter.iter().map(|a| a[k / 6] * a[k % 6]).sum());
            let (local, grad) = self.fit[species].predict(descriptor);
            energy += local + self.bias[species];
            let mut adj = [[0.; 32]; 4];
            for (a, b) in scatter.iter().zip(&mut adj) {
                for (k, &w) in grad.iter().enumerate() {
                    b[k / 6] += a[k % 6] * w / 18.;
                    b[k % 6] += a[k / 6] * w / 18.;
                }
            }
            for (j, unit, r, s, ds, u, v, rr, g, dg) in nb {
                let q: [f64; 4] = from_fn(|k| dot(&adj[k], &g));
                let tang = [q[1], q[2], q[3]];
                let along = dot(&tang, &unit);
                let through_g: f64 = adj.iter().zip(rr).map(|(row, c)| dot(row, &dg) * c).sum();
                let radial_grad = ds * (u * q[0] + v * along + through_g);
                for k in 0..3 {
                    let change = radial_grad * unit[k] + s * v / r * (tang[k] - along * unit[k]);
                    force[i][k] += change;
                    force[j][k] -= change;
                }
            }
        }
        (energy, force)
    }
}

fn radial(r: f64) -> Pair {
    let t = ((r - 0.8) / 3.7).clamp(0., 1.);
    let switch = 1. - t.powi(3) * (10. - 15. * t + 6. * t * t);
    let ds = -30. * t * t * (1. - t).powi(2) / 3.7;
    [switch / r, (ds - switch / r) / r]
}
