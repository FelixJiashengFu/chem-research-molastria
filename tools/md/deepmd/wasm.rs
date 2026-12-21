//! WebAssembly ABI. Exactly the same force and integrator sources as Particle/Dance.
mod dynamics;
mod network;
use dynamics::Frame;
use network::{Coordinates, Model};
use std::cell::RefCell;
struct State {
    model: Model,
    current: Option<Frame>,
    probe: Coordinates,
}
thread_local! {
    static STATE: RefCell<State> = RefCell::new(State {
        model: Model::load(), current:None, probe:[[0.;3];18]
    });
}

#[no_mangle]
pub extern "C" fn reset(k: f64) -> bool {
    STATE.with_borrow_mut(|s| {
        s.current = Frame::start(&s.model, k);
        s.current.is_some()
    })
}
#[no_mangle]
pub extern "C" fn advance() -> bool {
    STATE.with_borrow_mut(|s| {
        if let Some(next) = s.current.as_ref().and_then(|v| v.next(&s.model)) {
            s.current = Some(next);
            true
        } else {
            false
        }
    })
}
#[no_mangle]
pub extern "C" fn probe_atom(i: usize, x: f64, y: f64, z: f64) {
    if i < 18 {
        STATE.with_borrow_mut(|s| s.probe[i] = [x, y, z])
    }
}
#[no_mangle]
pub extern "C" fn single_point() -> bool {
    STATE.with_borrow_mut(|s| {
        let Some(f) = Frame::at(&s.model, s.probe) else {
            return false;
        };
        s.current = Some(f);
        true
    })
}
#[no_mangle]
pub extern "C" fn read_value(i: usize) -> f64 {
    STATE.with_borrow(|s| match &s.current {
        None => f64::NAN,
        Some(a) => match i {
            0..=53 => a.x[i / 3][i % 3],
            54..=107 => a.f[(i - 54) / 3][i % 3],
            108 => a.time(),
            109 => a.potential,
            110 => a.kinetic(),
            111 => a.total(),
            112 => a.temperature(),
            113 => a.mean_cc(),
            114 => dynamics::chair(&a.x),
            _ => f64::NAN,
        },
    })
}
