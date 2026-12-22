"""Optional independent regeneration check for the n-butane example.

Run with xTB on PATH and RDKit, PySCF and GoodVibes installed. Writes only to a temporary
directory. It compares actual calculations with the published excerpts, never updates them.
"""
import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from goodvibes.thermo import ThermoOptions, calc_bbe
from pyscf import dft, gto
from rdkit import Chem
from rdkit.Chem import AllChem, rdMolTransforms

FIXTURES = Path(__file__).resolve().with_name('thermo-fixtures')


def coordinates(path, angle):
    mol = Chem.AddHs(Chem.MolFromSmiles('CCCC'))
    params = AllChem.ETKDGv3()
    params.randomSeed, params.numThreads = 421, 1
    if AllChem.EmbedMolecule(mol, params) != 0:
        raise RuntimeError('RDKit embedding failed')
    rdMolTransforms.SetDihedralDeg(mol.GetConformer(), 0, 1, 2, 3, angle)
    if AllChem.MMFFOptimizeMolecule(mol, mmffVariant='MMFF94s', maxIters=500) != 0:
        raise RuntimeError('MMFF94s did not converge')
    Chem.MolToXYZFile(mol, str(path), precision=10)


def single_point(xyz):
    mol = gto.M(atom=str(xyz), unit='Angstrom', basis='def2-tzvp', spin=0, charge=0, verbose=0, max_memory=950)
    mf = dft.RKS(mol, xc='PBE0').density_fit()
    mf.grids.level = 3
    mf.conv_tol = 1e-10
    energy = mf.kernel()
    if not mf.converged:
        raise RuntimeError('PBE0 SCF did not converge')
    return energy


def check(root, xtb, name, angle):
    def run(folder, dest, *args):
        out = folder / dest
        command = [xtb, *args, '--acc', '0.1', '--norestart']
        env = {**os.environ, 'OMP_NUM_THREADS': '1', 'OPENBLAS_NUM_THREADS': '1', 'VECLIB_MAXIMUM_THREADS': '1'}
        with out.open('w') as f:
            subprocess.run(command, cwd=folder, env=env, stdout=f, stderr=subprocess.STDOUT, check=True, timeout=240)
        lines = out.read_text().splitlines()
        if 'normal termination of xtb' not in {s.strip() for s in lines} or any('[ERROR]' in s for s in lines):
            raise RuntimeError('Abnormal xTB termination')
        for line in lines:
            if 'IEEE_' in line:
                print(f'{name} {dest} {line.strip()}')
        return out

    def check_close(tag, value, reference, tolerance=1e-6):
        delta = abs(value - reference)
        print(f'{name} {tag} {value:.12f} Eh   absolute difference {delta:.3g} Eh')
        if not math.isfinite(value) or delta > tolerance:
            raise ValueError(f'{name} {tag} differs by more than {tolerance:g} Eh')

    root.mkdir()
    coordinates(root / 'input.xyz', angle)
    run(root, 'opt.out', 'input.xyz', '--opt', 'vtight', '--gfn', '2')
    run(root, 'hess.out', 'xtbopt.xyz', '--hess', '--gfn', '2')
    shutil.copyfile(root / 'xtbopt.xyz', root / 'hess.xyz')
    combo = root / 'combo'
    combo.mkdir()
    shutil.copyfile(root / 'input.xyz', combo / 'input.xyz')
    run(combo, 'ohess.out', 'input.xyz', '--gfn', '2', '--ohess', 'vtight')
    run(combo, 'ohess_sp.out', 'xtbopt.xyz', '--gfn', '1')

    for job, folder, sp in [('hess', root, None), ('ohess', combo, None), ('ohess', combo, 'sp')]:
        opts = ThermoOptions(freq_scale_factor=1., spc=sp)
        raw = calc_bbe.from_options(str(folder / (job + '.out')), opts)
        ref = calc_bbe.from_options(str(FIXTURES / f'xtb-{name}-{job}.out'), opts)
        if len(raw.frequency_wn) != 36 or raw.im_frequency_wn or raw.symmno != 2:
            raise ValueError(f'{name} unexpected modes or symmetry')
        tag = job if not sp else 'ohess with GFN1 single point'
        check_close(tag + ' qhG', raw.qh_gibbs_free_energy, ref.qh_gibbs_free_energy, 1e-5)
        check_close(tag + ' E', raw.sp_energy, ref.sp_energy)
    reference = json.loads((FIXTURES / 'butane-pbe0.json').read_text(encoding='utf8'))
    check_close('PBE0', single_point(combo / 'xtbopt.xyz'), reference['energy_Eh'][name])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--xtb', default='xtb', help='xTB 6.7.1 executable')
    binary = shutil.which(parser.parse_args().xtb)
    if not binary:
        parser.error('xTB executable not found')
    with TemporaryDirectory(prefix='molastria-butane-') as tmp:
        for name, angle in [('anti', 180.), ('gauche', 60.)]:
            check(Path(tmp) / name, str(Path(binary).resolve()), name, angle)
