"""Shared crystal preflight parsers and periodic geometry guards for crystal and phonon jobs."""
import io
import itertools
import re
import warnings

DEFAULT_MAX_ATOMS = 128


class CrystalError(ValueError):
    """Only these messages leave the subprocess or are shown to visitors."""


def parse_poscar(text, max_atoms=DEFAULT_MAX_ATOMS):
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
    if n > max_atoms:
        raise CrystalError(f"Use at most {max_atoms} atoms in the periodic cell.")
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


def parse_cif(text, max_atoms=DEFAULT_MAX_ATOMS):
    """Preflight CIF tags, bounds, occupancies, and symmetry expansion before returning ASE Atoms."""
    from ase import Atoms
    from ase.io.cif import parse_cif as ase_parse_cif

    # ASE otherwise overwrites repeated fields and drops malformed loop rows with a warning.
    tags = re.findall(r"(?m)^[ \t]*(_(?:atom_site|cell|space_group|symmetry)\S*)", text.lower())
    if len(set(tags)) != len(tags):
        raise CrystalError("Duplicate CIF structural fields. Supply one ordered structure.")
    with warnings.catch_warnings():
        warnings.filterwarnings("error", message="Wrong number|Duplicated loop tags|CIF v2")
        blocks = list(ase_parse_cif(io.StringIO(text)))
    if len(blocks) != 1:
        raise CrystalError("Supply exactly one CIF data block.")
    block = blocks[0]
    if (not all(0 < float(block["_cell_length_" + dim]) <= 150 for dim in "abc")
            or not all(0 < float(block["_cell_angle_" + angle]) < 180 for angle in ("alpha", "beta", "gamma"))):
        raise CrystalError("CIF cell lengths or angles are out of range.")
    labels = block.get("_atom_site_type_symbol", block.get("_atom_site_label"))
    if not isinstance(labels, list) or not 1 <= len(labels) <= max_atoms:
        raise CrystalError(f"Use an atom site loop with 1 to {max_atoms} labelled sites.")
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
    if len(sites) > max_atoms:
        raise CrystalError(f"Symmetry expansion exceeds {max_atoms} atoms. Use a smaller periodic cell.")
    return Atoms(numbers=base.numbers[kinds], scaled_positions=sites, cell=base.cell, pbc=True)


def guard(atoms, max_atoms=DEFAULT_MAX_ATOMS):
    """Bound periodic images and graph sizes *before* every call, also for a changing cell."""
    import numpy as np
    from scipy.spatial import cKDTree

    cell = atoms.cell.array
    if (not 1 <= len(atoms) <= max_atoms or not np.isfinite(cell).all() or np.max(atoms.cell.lengths()) > 150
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
