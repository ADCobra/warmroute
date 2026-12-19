"""Create an upload for AWS CloudShell from the compiled backend only."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

here = Path(__file__).resolve().parent
root = here.parent
dist = root / "backend" / "dist"
sources = list((root / "backend" / "src").glob("*.ts")) + [root / "shared" / "contract.ts"]
compiled = [dist / p.relative_to(root).with_suffix(".js") for p in sources]
for source, output in zip(sources, compiled):
    if not output.is_file() or source.stat().st_mtime > output.stat().st_mtime:
        raise SystemExit("Run npm test in backend/ before packaging")

files = compiled + [here / "template.yaml", here / "deploy.sh",
                    root / "backend" / "scripts" / "seed.mjs",
                    root / "backend" / "scripts" / "race-test.mjs"]
archive = here / "warmroute-cloudshell.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as z:
    for path in files:
        z.writestr(path.relative_to(root).as_posix(), path.read_bytes().replace(b"\r\n", b"\n"))
with ZipFile(archive) as z:
    assert z.testzip() is None
    print("Verified", archive, z.namelist())
