"""Persistent isolated CPU worker for periodic crystal jobs and probes. No downloads."""
from collections import OrderedDict
import hashlib
from importlib import metadata
import io
import json
from pathlib import Path
import platform
import sys

if __name__ == "__main__":
    # -I ignores cwd, PYTHONPATH and the script directory. Trust only this package's sibling modules.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
from crystal_guards import CrystalError, guard as _crystal_guard, parse_cif as _parse_cif, parse_poscar as _parse_poscar
from materials_backend import MAX_ATOMS, MODELS, validate_params

# Official MACE-MP-0a small (2023-12-10-mace-128-L0_energy_epoch-249.model)
# and the CHGNet 0.3.0 checkpoint distributed inside the chgnet wheel.
MACE_SHA256 = "2ddb079cee0e131eaaf6912ba581b394551ead283e95c99cfe78c605d10b5736"
CHGNET_SHA256 = "d14ab7c0f093efe64b60a7bcd540bca10e74fb7f46c86108a079af60524659d1"
EMT_METALS = {"Al", "Cu", "Ag", "Au", "Ni", "Pd", "Pt"}
KEEP_NEURAL = 2

_IDENTITY_CACHE = {}
_NEURAL_CACHE = OrderedDict()
_EMT_CALC = None


def _sha(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _copy_identity(data):
    copy = dict(data)
    copy["versions"] = dict(data["versions"])
    return copy


def _reset_calculator(calc):
    if hasattr(calc, "reset"):
        calc.reset()
    else:
        calc.results = {}
        if hasattr(calc, "atoms"):
            calc.atoms = None


def identity(model, checkpoint):
    """Fingerprint the exact solver and dependencies, including the file to be loaded."""
    cache_key = (model, str(checkpoint) if checkpoint else None)
    cached = _IDENTITY_CACHE.get(cache_key)
    if cached is not None:
        return _copy_identity(cached)
    packages = ["ase", "numpy", "scipy"]
    if model == "chgnet":
        packages.extend(["chgnet", "torch", "pymatgen"])
        path = metadata.distribution("chgnet").locate_file(
            "chgnet/pretrained/0.3.0/chgnet_0.3.0_e29f68s314m37.pth.tar")
        if _sha(path) != CHGNET_SHA256:
            raise CrystalError("Install the official CHGNet 0.3.0 checkpoint.")
        weights, name, dtype = CHGNET_SHA256, "CHGNet 0.3.0", "float32"
    elif model == "mace-mp-small":
        packages.extend(["mace-torch", "torch", "e3nn"])
        if not checkpoint or _sha(checkpoint) != MACE_SHA256:
            raise CrystalError("Install the official MACE-MP-0a small checkpoint.")
        weights, name, dtype = MACE_SHA256, "MACE-MP-0a small", "float64"
    elif model == "crystal-emt":
        weights, name, dtype = None, "ASE EMT", "float64"
    else:
        raise CrystalError("Unknown crystal model.")
    versions = {p: metadata.version(p) for p in packages}
    versions["python"] = platform.python_version()
    if model == "chgnet":
        try:
            versions["pymatgen-core"] = metadata.version("pymatgen-core")
        except metadata.PackageNotFoundError:
            pass  # earlier releases bundled the core
    data = dict(schema="molastria.crystal.v1", model=model, label=name, model_sha256=weights,
                versions=versions, device="cpu", dtype=dtype, worker_sha256=_sha(__file__))
    data["fingerprint"] = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    _IDENTITY_CACHE[cache_key] = _copy_identity(data)
    return data


def probe(checkpoint):
    out = {}
    for key in MODELS:
        try:
            out[key] = identity(key, checkpoint)["fingerprint"]
        except (OSError, metadata.PackageNotFoundError, CrystalError):
            continue
    return out


def _poscar(text):
    return _parse_poscar(text, max_atoms=MAX_ATOMS)


def _cif(text):
    return _parse_cif(text, max_atoms=MAX_ATOMS)


def guard(atoms):
    return _crystal_guard(atoms, max_atoms=MAX_ATOMS)


def parse_structure(params):
    try:
        atoms = (_poscar if params["format"] == "poscar" else _cif)(params["structure"])
        if (atoms.numbers == 0).any():
            raise CrystalError("Use real elements only.")
        guard(atoms)
        atoms.wrap()
        return atoms
    except CrystalError:
        raise
    except Exception:
        raise CrystalError("Could not read one ordered periodic structure. Check symbols, sites and cell.") from None


def calculator(model, checkpoint, atoms):
    global _EMT_CALC
    if model == "crystal-emt":
        if set(atoms.get_chemical_symbols()) - EMT_METALS:
            raise CrystalError("EMT is limited to Al, Cu, Ag, Au, Ni, Pd and Pt.")
        if _EMT_CALC is None:
            from ase.calculators.emt import EMT

            _EMT_CALC = EMT()
        _reset_calculator(_EMT_CALC)
        return _EMT_CALC
    if model == "chgnet" and max(atoms.numbers) > 94:
        raise CrystalError("CHGNet supports atomic numbers 1 through 94.")
    cache_key = (model, str(checkpoint) if checkpoint else None)
    calc = _NEURAL_CACHE.get(cache_key)
    if calc is not None:
        _NEURAL_CACHE.move_to_end(cache_key)
    else:
        import torch

        torch.set_num_threads(2)
        while len(_NEURAL_CACHE) >= KEEP_NEURAL:
            _NEURAL_CACHE.popitem(last=False)
        if model == "chgnet":
            from chgnet.model.dynamics import CHGNetCalculator
            from chgnet.model.model import CHGNet

            network = CHGNet.load(model_name="0.3.0", use_device="cpu", verbose=False)
            calc = CHGNetCalculator(model=network, use_device="cpu", on_isolated_atoms="error")
        else:
            from mace.calculators import MACECalculator

            # identity() checked the hash. Pass a list so MACE never expands shell-style path patterns.
            calc = MACECalculator(model_paths=[checkpoint], device="cpu", default_dtype="float64")
        _NEURAL_CACHE[cache_key] = calc
    if model == "mace-mp-small" and set(atoms.numbers) - set(calc.z_table.zs):
        raise CrystalError("This structure includes elements outside the MACE-MP-0a checkpoint.")
    _reset_calculator(calc)
    return calc


def poscar(atoms):
    from ase.io.vasp import write_vasp

    buf = io.StringIO()
    write_vasp(buf, atoms, direct=True, sort=False, vasp5=True)
    return buf.getvalue()


def calculate(model, params, checkpoint):
    import numpy as np
    from ase import units
    from ase.filters import FrechetCellFilter
    from ase.optimize import FIRE

    p = validate_params(params)
    atoms = parse_structure(p)
    provenance = identity(model, checkpoint)
    initial = poscar(atoms)
    atoms.calc = calculator(model, checkpoint, atoms)
    mode = p["relax"]
    target = FrechetCellFilter(atoms) if mode == "cell" else atoms
    optimizer = FIRE(target, logfile=None, maxstep=0.1) if mode != "none" else None
    history, converged = [], None
    for step in range(p["steps"] + 1):
        if step:
            guard(atoms)
        energy = float(atoms.get_potential_energy())
        forces = atoms.get_forces()
        stress = atoms.get_stress(voigt=False) / units.GPa
        if not (np.isfinite(energy) and np.isfinite(forces).all() and np.isfinite(stress).all()):
            raise CrystalError("The model returned non-finite values. Check the crystal geometry.")
        fmax = float(np.linalg.norm(forces, axis=1).max())
        pressure = float(-np.trace(stress) / 3)
        volume = float(atoms.get_volume())
        history.append(dict(step=step, energy_ev=energy, max_force_ev_a=fmax,
                            volume_a3=volume, pressure_gpa=pressure))
        if optimizer is None:
            break
        # For variable cells also require the ASE generalized cell forces to converge.
        residual = max(fmax, float(np.linalg.norm(target.get_forces(), axis=1).max()))
        history[-1]["residual_ev_a"] = residual
        converged = residual <= p["fmax"]
        if converged or step == p["steps"]:
            break
        optimizer.step()
    provenance.update(params=p, input_sha256=hashlib.sha256(p["structure"].encode("ascii")).hexdigest(),
                      optimizer="ASE FIRE" if optimizer else None, maxstep_a=0.1 if optimizer else None,
                      cell_filter="FrechetCellFilter" if mode == "cell" else None, threads=2,
                      stress_convention="tensile positive, pressure = -trace(stress)/3, GPa",
                      boundary="periodic xyz", prediction="Interatomic potential, not DFT")
    return dict(model=model, method=provenance["label"], formula=atoms.get_chemical_formula(empirical=True),
                n_atoms=len(atoms), symbols=atoms.get_chemical_symbols(),
                energy_ev=energy, energy_per_atom_ev=energy / len(atoms), forces_ev_a=forces.tolist(),
                max_force_ev_a=fmax, stress_gpa=stress.tolist(), pressure_gpa=pressure, volume_a3=volume,
                cell_a=atoms.cell.array.tolist(), positions_a=atoms.positions.tolist(),
                initial_poscar=initial, final_poscar=poscar(atoms), relax=mode, converged=converged,
                steps=step, history=history, provenance=provenance)


def main():
    protocol, sys.stdout = sys.stdout, sys.stderr
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            path = request["checkpoint"]
            op = request["op"]
            if op == "probe":
                result = probe(path)
            elif op == "run":
                result = calculate(request["model"], request["params"], path)
            else:
                raise CrystalError("Unknown materials operation.")
            message = {"result": result}
        except CrystalError as e:
            message = {"input_error": str(e)}
        except Exception:  # noqa: BLE001 - never leak host paths or internal tracebacks
            message = {"error": True}
        protocol.write(json.dumps(message, allow_nan=False) + "\n")
        protocol.flush()


if __name__ == "__main__":
    main()
