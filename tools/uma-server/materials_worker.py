"""Persistent isolated CPU worker for periodic crystal jobs and probes. No downloads."""
from collections import OrderedDict
import hashlib
from importlib import metadata
import io
import itertools
import json
from pathlib import Path
import platform
import re
import sys
import warnings

if __name__ == "__main__":
    # -I ignores cwd, PYTHONPATH and the script directory. Trust only this package's sibling modules.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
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


class CrystalError(ValueError):
    """Only these messages leave the subprocess."""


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
    """Preflight every count before handing a file-like object to ASE (VASP 5 only)."""
    from ase.io.vasp import read_vasp_configuration

    lines = text.rstrip().splitlines()
    if len(lines) < 9:
        raise CrystalError("Incomplete POSCAR. Include a title, cell, species, counts and coordinates.")
    species, counts = lines[5].split(), lines[6].split()
    if (not species or len(species) != len(counts)
            or not all(re.fullmatch("[A-Z][a-z]?", s) for s in species)
            or not all(re.fullmatch("[1-9][0-9]{0,2}", n) for n in counts)):
        raise CrystalError("Use VASP 5 element names and one positive atom count per element.")
    n = sum(map(int, counts))
    if n > MAX_ATOMS:
        raise CrystalError(f"Use at most {MAX_ATOMS} atoms in the periodic cell.")
    if lines[7].strip().lower().startswith("s"):
        raise CrystalError("Selective dynamics is unsupported. Remove constraints explicitly.")
    if lines[7].strip().lower() not in ("d", "direct", "cartesian", "c", "k", "kpoints"):
        raise CrystalError("POSCAR positions must be Direct or Cartesian.")
    if (len(lines) != 8 + n or len(lines[1].split()) not in (1, 3)
            or any(len(line.split()) != 3 for line in lines[2:5])):
        raise CrystalError("Check POSCAR vector and atom counts. Omit flags, comments and velocities.")
    # pymatgen appends an element label to each position. Only accept a matching label.
    symbols = [s for s, count in zip(species, counts) for _ in range(int(count))]
    for symbol, line in zip(symbols, lines[8:]):
        parts = line.split()
        if len(parts) != 3 and not (len(parts) == 4 and parts[3] == symbol):
            raise CrystalError("Each POSCAR position needs three coordinates and an optional matching symbol.")
    return read_vasp_configuration(io.StringIO("\n".join(lines) + "\n"))


def _cif(text):
    from ase import Atoms
    from ase.io.cif import parse_cif

    # ASE otherwise overwrites repeated fields and drops malformed loop rows with a warning.
    tags = re.findall(r"(?m)^[ \t]*(_(?:atom_site|cell|space_group|symmetry)\S*)", text.lower())
    if len(set(tags)) != len(tags):
        raise CrystalError("Duplicate CIF structural fields. Supply one ordered structure.")
    with warnings.catch_warnings():
        warnings.filterwarnings("error", message="Wrong number|Duplicated loop tags|CIF v2")
        blocks = list(parse_cif(io.StringIO(text)))
    if len(blocks) != 1:
        raise CrystalError("Supply exactly one CIF data block.")
    block = blocks[0]
    if (not all(0 < float(block["_cell_length_" + dim]) <= 150 for dim in "abc")
            or not all(0 < float(block["_cell_angle_" + angle]) < 180 for angle in ("alpha", "beta", "gamma"))):
        raise CrystalError("CIF cell lengths or angles are out of range.")
    labels = block.get("_atom_site_type_symbol", block.get("_atom_site_label"))
    if not isinstance(labels, list) or not 1 <= len(labels) <= MAX_ATOMS:
        raise CrystalError(f"Use an atom site loop with 1 to {MAX_ATOMS} labelled sites.")
    pattern = r"[A-Z][a-z]?(?:\d*[+-]|[+-]\d*)?" if "_atom_site_type_symbol" in block else r"[A-Z][a-z]?(?:[_-]?\d+)?"
    if not all(isinstance(s, str) and re.fullmatch(pattern, s) for s in labels):
        raise CrystalError("Use unambiguous CIF element symbols in _atom_site_type_symbol.")
    for key in ("_atom_site_occupancy", "_atom_site.occupancy"):
        occ = block.get(key)
        if occ is not None and (not isinstance(occ, list) or len(occ) != len(labels)
                                or any(str(x) in ("?", ".") or float(x) != 1.0 for x in occ)):
            raise CrystalError("Partial, mixed or unknown occupancies are unsupported. Supply an ordered crystal.")
    for key in ("_space_group_symop_operation_xyz", "_space_group_symop.operation_xyz", "_symmetry_equiv_pos_as_xyz"):
        ops = block.get(key, [])
        if len(ops) > 192:
            raise CrystalError("Too many CIF symmetry operations.")
    # Do not silently merge duplicate sites, including mixed species at one position.
    base = block.get_unsymmetrized_structure()
    sg = block.get_spacegroup(subtrans_included=True)
    sites, kinds = sg.equivalent_sites(base.get_scaled_positions(), onduplicates="error", symprec=1e-5)
    if len(sites) > MAX_ATOMS:
        raise CrystalError(f"Symmetry expansion exceeds {MAX_ATOMS} atoms. Use a smaller periodic cell.")
    return Atoms(numbers=base.numbers[kinds], scaled_positions=sites, cell=base.cell, pbc=True)


def guard(atoms):
    """Bound periodic images and graph sizes *before* every call, also for a changing cell."""
    import numpy as np
    from scipy.spatial import cKDTree

    cell = atoms.cell.array
    if (not 1 <= len(atoms) <= MAX_ATOMS or not np.isfinite(cell).all() or np.max(atoms.cell.lengths()) > 150
            or not np.isfinite(atoms.positions).all() or np.max(np.abs(atoms.positions)) > 1e4):
        raise CrystalError("Invalid coordinates, atom count or lattice vectors (maximum length 150 A).")
    # Avoid nearly singular cells and unbounded neighbour lists, including self-images.
    if np.linalg.det(cell) < 2.5 * len(atoms) or np.linalg.cond(cell) > 100:
        raise CrystalError("Use a right-handed, well-conditioned cell with at least 2.5 A^3 per atom.")
    heights = 1.0 / np.linalg.norm(np.linalg.inv(cell), axis=0)
    if min(heights) < 1.4:
        raise CrystalError("Cell heights must be at least 1.4 A.")
    xyz = atoms.get_positions(wrap=True)
    spans = np.ceil(6.1 / heights).astype(int)
    offsets = np.array(list(itertools.product(*(range(-n, n + 1) for n in spans)))) @ cell
    tree = cKDTree((xyz[None, :, :] + offsets[:, None, :]).reshape(-1, 3))
    if tree.query(xyz, k=2)[0][:, 1].min() < 0.6:
        raise CrystalError("Periodic neighbours are closer than 0.6 A. Check for coincident sites.")
    neighbours = tree.query_ball_point(xyz, 6.1, return_length=True) - 1
    if max(neighbours) > 320 or sum(neighbours) > 18000:
        raise CrystalError("This cell has too many periodic neighbours. Use a smaller or less dense cell.")
    # CHGNet builds a directed graph of bond pairs. A dense cluster in a large box can
    # have a small average density but still have a prohibitively large angle graph.
    bonds = tree.query_ball_point(xyz, 3.1, return_length=True) - 1
    if int(bonds @ (bonds - 1)) > 120000:
        raise CrystalError("This crystal has too many close neighbour pairs. Check the local density.")
    if min(neighbours) == 0:
        raise CrystalError("An isolated site has no periodic neighbour within 6.1 A.")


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
