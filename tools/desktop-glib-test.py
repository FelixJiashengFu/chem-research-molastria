"""Guard the desktop Cargo lock against GHSA-wrw7-89jp-8q8g.

Run with Python 3.11+. On Linux, --exercise also runs the affected string
iterator operations in an optimized build with the locked glib version.
"""
import argparse
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import tomllib


LOCK = Path(__file__).resolve().parents[1] / "desktop/src-tauri/Cargo.lock"


def check_lock(path):
    with path.open("rb") as f:
        packages = tomllib.load(f)["package"]
    versions = {p["version"] for p in packages if p["name"] == "glib"}
    for version in sorted(versions):
        # Fail closed on prerelease/unknown versions. The first fixed release is 0.20.0.
        if not re.fullmatch(r"\d+\.\d+\.\d+", version) or tuple(map(int, version.split("."))) < (0, 20, 0):
            raise SystemExit(f"glib {version} rejected. Require a stable release >= 0.20.0 (RUSTSEC-2024-0429).")
    print("Desktop glib versions:", ", ".join(sorted(versions)) or "not present", flush=True)
    return versions


def exercise(version):
    # An isolated consumer avoids compiling Tauri's entire Linux WebKit stack.
    with tempfile.TemporaryDirectory(prefix="molastria-glib-") as tmp:
        root = Path(tmp)
        shutil.copyfile(LOCK, root / "Cargo.lock")
        (root / "Cargo.toml").write_text(
            '[package]\nname = "molastria-glib-check"\nversion = "0.1.0"\nedition = "2021"\n'
            f'[dependencies]\nglib = "={version}"\n', encoding="utf-8")
        (root / "src").mkdir()
        (root / "src/main.rs").write_text("""
use glib::{prelude::*, Variant};

fn main() {
    let values = ["H2O", "乙醇", "", "CO2", "CH4", "NaCl"];
    let v = Variant::array_from_iter::<String>(values.map(|s| s.to_variant()));
    let mut strings = v.array_iter_str().unwrap();
    assert_eq!(strings.next(), Some("H2O"));
    assert_eq!(strings.next_back(), Some("NaCl"));
    assert_eq!(strings.nth(0), Some("乙醇"));
    assert_eq!(strings.nth_back(1), Some("CO2"));
    assert_eq!(strings.last(), Some(""));
    assert_eq!(v.array_iter_str().unwrap().collect::<Vec<_>>(), values);
}
""", encoding="utf-8")
        subprocess.run(["cargo", "run", "--release"], cwd=root, check=True)
        if check_lock(root / "Cargo.lock") != {version}:
            raise SystemExit("The iterator check used an unexpected glib version")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--exercise", action="store_true")
    args = parser.parse_args()
    versions = check_lock(LOCK)
    if args.exercise:
        for version in sorted(versions):
            exercise(version)
